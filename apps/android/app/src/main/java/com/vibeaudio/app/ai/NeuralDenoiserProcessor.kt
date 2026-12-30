package com.vibeaudio.app.ai

import com.k2fsa.sherpa.onnx.OfflineSpeechDenoiser
import com.k2fsa.sherpa.onnx.OfflineSpeechDenoiserConfig
import com.k2fsa.sherpa.onnx.OfflineSpeechDenoiserDpdfNetModelConfig
import com.k2fsa.sherpa.onnx.OfflineSpeechDenoiserGtcrnModelConfig
import com.k2fsa.sherpa.onnx.OfflineSpeechDenoiserModelConfig
import java.io.File
import java.util.concurrent.locks.ReentrantReadWriteLock
import kotlin.concurrent.read
import kotlin.concurrent.write
import kotlin.math.floor

/**
 * Thread-safe neural speech enhancement engine powered by `sherpa-onnx`:
 * - `"light"`: GTCRN (0.5 MB, ultra-low CPU)
 * - `"studio"`: DPDFNet baseline (8.4 MB, high-clarity speech enhancement)
 *
 * Uses a `ReentrantReadWriteLock` so `release()` / `setMode()` can never free native C++ handles
 * while `process()` is running (prevents JNI SIGSEGV), and linearly resamples output back to the
 * exact input `samples.size` & `sampleRate` (GTCRN/DPDFNet return 16 kHz audio).
 */
class NeuralDenoiserEngine(private val downloader: ModelPackDownloader) {
    private val lock = ReentrantReadWriteLock()
    private var denoiserLeft: OfflineSpeechDenoiser? = null
    private var denoiserRight: OfflineSpeechDenoiser? = null
    @Volatile private var mode: String = "off" // "off" | "light" | "studio"

    fun isReady(targetMode: String = "light"): Boolean = when (targetMode) {
        "studio" -> downloader.isPackReady("dpdfnet-denoise")
        else -> downloader.isPackReady("gtcrn-denoise")
    }

    private fun buildModelConfig(normalized: String): OfflineSpeechDenoiserModelConfig? {
        return when (normalized) {
            "studio" -> {
                if (!downloader.isPackReady("dpdfnet-denoise")) return null
                val file = File(downloader.packDir("dpdfnet-denoise"), "dpdfnet_baseline.onnx")
                if (!file.exists()) return null
                OfflineSpeechDenoiserModelConfig(
                    dpdfnet = OfflineSpeechDenoiserDpdfNetModelConfig(
                        model = file.absolutePath,
                        attenuationLimitDb = 18.0f
                    ),
                    numThreads = 2,
                    debug = false,
                    provider = "cpu"
                )
            }
            else -> {
                if (!downloader.isPackReady("gtcrn-denoise")) return null
                val file = File(downloader.packDir("gtcrn-denoise"), "gtcrn_simple.onnx")
                if (!file.exists()) return null
                OfflineSpeechDenoiserModelConfig(
                    gtcrn = OfflineSpeechDenoiserGtcrnModelConfig(model = file.absolutePath),
                    numThreads = 2,
                    debug = false,
                    provider = "cpu"
                )
            }
        }
    }

    fun setMode(newMode: String): Boolean = lock.write {
        val normalized = when (newMode) {
            "studio" -> "studio"
            "light" -> "light"
            else -> "off"
        }
        if (normalized == "off") {
            mode = "off"
            runCatching { denoiserLeft?.release() }
            runCatching { denoiserRight?.release() }
            denoiserLeft = null
            denoiserRight = null
            return@write true
        }
        if (mode == normalized && denoiserLeft != null) {
            return@write true
        }
        runCatching { denoiserLeft?.release() }
        runCatching { denoiserRight?.release() }
        denoiserLeft = null
        denoiserRight = null

        val cfg = buildModelConfig(normalized) ?: run {
            mode = "off"
            return@write false
        }
        return@write try {
            val left = OfflineSpeechDenoiser(null, OfflineSpeechDenoiserConfig(model = cfg))
            val right = OfflineSpeechDenoiser(null, OfflineSpeechDenoiserConfig(model = cfg))
            denoiserLeft = left
            denoiserRight = right
            mode = normalized
            true
        } catch (_: Throwable) {
            runCatching { denoiserLeft?.release() }
            runCatching { denoiserRight?.release() }
            denoiserLeft = null
            denoiserRight = null
            mode = "off"
            false
        }
    }

    fun getMode(): String = mode

    private fun resampleToLength(src: FloatArray, targetLen: Int): FloatArray {
        if (src.isEmpty() || targetLen <= 0) return FloatArray(0)
        if (src.size == targetLen) return src
        if (src.size == 1) return FloatArray(targetLen) { src[0] }
        val dst = FloatArray(targetLen)
        val scale = (src.size - 1).toDouble() / (targetLen - 1).coerceAtLeast(1).toDouble()
        for (i in 0 until targetLen) {
            val pos = i * scale
            val i0 = floor(pos).toInt().coerceIn(0, src.size - 1)
            val i1 = (i0 + 1).coerceAtMost(src.size - 1)
            val frac = (pos - i0).toFloat()
            dst[i] = src[i0] + (src[i1] - src[i0]) * frac
        }
        return dst
    }

    private fun downsampleTo16k(src: FloatArray, sampleRate: Int): FloatArray {
        if (src.isEmpty() || sampleRate <= 16_000) return src
        // Lightweight 1-pole low-pass anti-aliasing filter (~7 kHz cutoff) before downsampling
        val dt = 1.0 / sampleRate.toDouble()
        val rc = 1.0 / (2.0 * Math.PI * 7_000.0)
        val alpha = (dt / (rc + dt)).toFloat()
        val filtered = FloatArray(src.size)
        var prev = src[0]
        filtered[0] = prev
        for (i in 1 until src.size) {
            prev += alpha * (src[i] - prev)
            filtered[i] = prev
        }
        val targetLen = (src.size.toLong() * 16_000L / sampleRate.toLong()).toInt().coerceAtLeast(1)
        return resampleToLength(filtered, targetLen)
    }

    private fun runSingle(instance: OfflineSpeechDenoiser?, samples: FloatArray, sampleRate: Int): FloatArray {
        val active = instance ?: return samples
        // Feed 16 kHz directly so sherpa-onnx never allocates a new C++ resampler per audio chunk
        val input16k = if (sampleRate > 16_000) downsampleTo16k(samples, sampleRate) else samples
        val feedRate = if (sampleRate > 16_000) 16_000 else sampleRate
        val out = active.run(input16k, feedRate)
        if (out.samples.isEmpty()) return samples
        return if (out.samples.size != samples.size) {
            resampleToLength(out.samples, samples.size)
        } else {
            out.samples
        }
    }

    /** Enhance mono PCM float chunk under read lock; always preserves exact `samples.size`. */
    fun process(samples: FloatArray, sampleRate: Int): FloatArray = lock.read {
        if (mode == "off" || samples.isEmpty()) return@read samples
        val active = denoiserLeft ?: return@read samples
        return@read try {
            runSingle(active, samples, sampleRate)
        } catch (_: Throwable) {
            samples
        }
    }

    /** Enhance stereo L/R independently (preserves stereo imaging) under read lock. */
    fun processStereo(left: FloatArray, right: FloatArray, sampleRate: Int): Pair<FloatArray, FloatArray> = lock.read {
        if (mode == "off" || left.isEmpty() || right.isEmpty()) return@read left to right
        val dL = denoiserLeft ?: return@read left to right
        val dR = denoiserRight ?: dL
        return@read try {
            val outL = runSingle(dL, left, sampleRate)
            val outR = runSingle(dR, right, sampleRate)
            outL to outR
        } catch (_: Throwable) {
            left to right
        }
    }

    fun release() = lock.write {
        mode = "off"
        runCatching { denoiserLeft?.release() }
        runCatching { denoiserRight?.release() }
        denoiserLeft = null
        denoiserRight = null
    }
}
