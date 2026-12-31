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
import kotlin.math.PI
import kotlin.math.cos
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
    // Reusable per-channel scratch buffers & LPF state to avoid GC churn/clicks on ExoPlayer's audio thread
    private var lpfPrevL = 0f
    private var lpfPrevR = 0f
    private var lpfInitL = false
    private var lpfInitR = false
    private var scratchFiltL = FloatArray(0)
    private var scratchFiltR = FloatArray(0)
    private var scratch16kL = FloatArray(0)
    private var scratch16kR = FloatArray(0)
    private var scratchOutL = FloatArray(0)
    private var scratchOutR = FloatArray(0)
    // Periodic Hann window (divisor = olaFrameSize, NOT olaFrameSize - 1) guarantees exact COLA sum == 1.0
    private val olaFrameSize = 512
    private val olaHopSize = 256
    private val hannWindow = FloatArray(olaFrameSize) { i ->
        (0.5 * (1.0 - cos(2.0 * PI * i / olaFrameSize))).toFloat()
    }
    private var prevTailL = FloatArray(olaHopSize)
    private var prevTailR = FloatArray(olaHopSize)
    private var prevDryTailL = FloatArray(olaHopSize)
    private var prevDryTailR = FloatArray(olaHopSize)
    private var olaInitL = false
    private var olaInitR = false
    private var olaRejoinL = false
    private var olaRejoinR = false
    private var lastOutL = 0f
    private var lastOutR = 0f

    fun resetFilterState() = lock.write {
        lpfInitL = false
        lpfInitR = false
        lpfPrevL = 0f
        lpfPrevR = 0f
        prevTailL.fill(0f)
        prevTailR.fill(0f)
        prevDryTailL.fill(0f)
        prevDryTailR.fill(0f)
        olaInitL = false
        olaInitR = false
        olaRejoinL = false
        olaRejoinR = false
        lastOutL = 0f
        lastOutR = 0f
    }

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
        if (mode == normalized && denoiserLeft != null && denoiserRight != null) {
            return@write true
        }
        runCatching { denoiserLeft?.release() }
        runCatching { denoiserRight?.release() }
        denoiserLeft = null
        denoiserRight = null
        resetFilterState()

        val cfg = buildModelConfig(normalized) ?: run {
            mode = "off"
            return@write false
        }
        var left: OfflineSpeechDenoiser? = null
        var right: OfflineSpeechDenoiser? = null
        return@write try {
            left = OfflineSpeechDenoiser(null, OfflineSpeechDenoiserConfig(model = cfg))
            right = OfflineSpeechDenoiser(null, OfflineSpeechDenoiserConfig(model = cfg))
            denoiserLeft = left
            denoiserRight = right
            mode = normalized
            true
        } catch (_: Throwable) {
            runCatching { left?.release() }
            runCatching { right?.release() }
            runCatching { denoiserLeft?.release() }
            runCatching { denoiserRight?.release() }
            denoiserLeft = null
            denoiserRight = null
            mode = "off"
            false
        }
    }

    fun getMode(): String = mode

    private fun resampleInto(src: FloatArray, srcLen: Int, dst: FloatArray, targetLen: Int) {
        if (srcLen <= 0 || targetLen <= 0) return
        if (srcLen == targetLen) {
            System.arraycopy(src, 0, dst, 0, targetLen)
            return
        }
        if (srcLen == 1) {
            dst.fill(src[0], 0, targetLen)
            return
        }
        val scale = (srcLen - 1).toDouble() / (targetLen - 1).coerceAtLeast(1).toDouble()
        for (i in 0 until targetLen) {
            val pos = i * scale
            val i0 = floor(pos).toInt().coerceIn(0, srcLen - 1)
            val i1 = (i0 + 1).coerceAtMost(srcLen - 1)
            val frac = (pos - i0).toFloat()
            dst[i] = src[i0] + (src[i1] - src[i0]) * frac
        }
    }

    private fun prepare16k(samples: FloatArray, sampleRate: Int, isLeft: Boolean): FloatArray {
        if (sampleRate == 16_000 || samples.isEmpty()) return samples
        val targetLen = (samples.size.toLong() * 16_000L / sampleRate.toLong()).toInt().coerceAtLeast(1)
        val input16k = if (isLeft) {
            if (scratch16kL.size != targetLen) scratch16kL = FloatArray(targetLen)
            scratch16kL
        } else {
            if (scratch16kR.size != targetLen) scratch16kR = FloatArray(targetLen)
            scratch16kR
        }
        if (sampleRate > 16_000) {
            val filt = if (isLeft) {
                if (scratchFiltL.size < samples.size) scratchFiltL = FloatArray(samples.size)
                scratchFiltL
            } else {
                if (scratchFiltR.size < samples.size) scratchFiltR = FloatArray(samples.size)
                scratchFiltR
            }
            val dt = 1.0 / sampleRate.toDouble()
            val rc = 1.0 / (2.0 * Math.PI * 6_500.0)
            val alpha = (dt / (rc + dt)).toFloat()
            var prev = if (isLeft) {
                if (lpfInitL) lpfPrevL else samples[0]
            } else {
                if (lpfInitR) lpfPrevR else samples[0]
            }
            for (i in samples.indices) {
                prev += alpha * (samples[i] - prev)
                filt[i] = prev
            }
            if (isLeft) { lpfPrevL = prev; lpfInitL = true } else { lpfPrevR = prev; lpfInitR = true }
            resampleInto(filt, samples.size, input16k, targetLen)
        } else {
            // Upsample < 16 kHz audio too so sherpa-onnx never allocates a C++ resampler per chunk
            resampleInto(samples, samples.size, input16k, targetLen)
        }
        return input16k
    }

    private fun runSingle(instance: OfflineSpeechDenoiser, samples: FloatArray, sampleRate: Int, isLeft: Boolean): FloatArray {
        val input16k = prepare16k(samples, sampleRate, isLeft)
        val n = input16k.size
        val out16k: FloatArray
        if (n >= olaHopSize) {
            // 50% Hann COLA overlap-add with 1-hop (16 ms) lookahead delay:
            // blends prevWet ([t-256, t)) with den[0..255] (same [t-256, t) region!) using hannWindow.
            val prevWet = if (isLeft) prevTailL else prevTailR
            val prevDry = if (isLeft) prevDryTailL else prevDryTailR
            val isInit = if (isLeft) olaInitL else olaInitR
            val padded = if (isInit) {
                FloatArray(olaHopSize + n).also {
                    System.arraycopy(prevDry, 0, it, 0, olaHopSize)
                    System.arraycopy(input16k, 0, it, olaHopSize, n)
                }
            } else {
                input16k
            }
            val den = instance.run(padded, 16_000).samples
            if (den.size == padded.size) {
                val blended = FloatArray(n)
                if (isInit) {
                    // den[0..olaHopSize) covers the SAME [t-256, t) window as prevWet
                    for (i in 0 until olaHopSize) {
                        val fadeOut = hannWindow[olaHopSize + i]
                        val fadeIn = hannWindow[i]
                        blended[i] = prevWet[i] * fadeOut + den[i] * fadeIn
                    }
                    // Emit den[olaHopSize..n), holding den[n..n+olaHopSize) as next prevWet
                    val bodyLen = n - olaHopSize
                    if (bodyLen > 0) {
                        System.arraycopy(den, olaHopSize, blended, olaHopSize, bodyLen)
                    }
                    System.arraycopy(den, n, prevWet, 0, olaHopSize)
                } else {
                    if (isLeft && olaRejoinL || !isLeft && olaRejoinR) {
                        // Mid-stream rejoin after short/mismatched chunk: ramp smoothly from last output
                        // sample instead of injecting a 256-sample (16 ms) zero-silence preroll dropout.
                        System.arraycopy(den, 0, blended, 0, n)
                        val anchor = if (isLeft) lastOutL else lastOutR
                        val rampLen = minOf(64, n)
                        for (i in 0 until rampLen) {
                            val w = (i + 1).toFloat() / rampLen.toFloat()
                            blended[i] = anchor * (1f - w) + blended[i] * w
                        }
                        if (isLeft) olaRejoinL = false else olaRejoinR = false
                    } else {
                        // True stream-start preroll: 1-hop silent delay so exact output length matches input
                        val bodyLen = n - olaHopSize
                        if (bodyLen > 0) {
                            System.arraycopy(den, 0, blended, olaHopSize, bodyLen)
                        }
                    }
                    System.arraycopy(den, n - olaHopSize, prevWet, 0, olaHopSize)
                    if (isLeft) olaInitL = true else olaInitR = true
                }
                System.arraycopy(input16k, n - olaHopSize, prevDry, 0, olaHopSize)
                out16k = blended
            } else if (den.isEmpty()) {
                return samples
            } else {
                // Never resample mismatched length back onto samples.size (prevents pitch/tempo warp);
                // mark rejoin so next normal frame ramps in smoothly with zero 16 ms silence gap.
                if (isLeft) { olaInitL = false; olaRejoinL = true } else { olaInitR = false; olaRejoinR = true }
                out16k = FloatArray(n)
                val copyOffset = if (isInit && den.size >= olaHopSize + n) olaHopSize else 0
                val copyLen = minOf(n, (den.size - copyOffset).coerceAtLeast(0))
                if (copyLen > 0) System.arraycopy(den, copyOffset, out16k, 0, copyLen)
            }
        } else {
            // Short chunk (< olaHopSize): mark rejoin so next normal chunk won't crossfade stale tail or zero-fill 16 ms
            if (isLeft) { olaInitL = false; olaRejoinL = true } else { olaInitR = false; olaRejoinR = true }
            val out = instance.run(input16k, 16_000)
            if (out.samples.isEmpty()) return samples
            out16k = if (out.samples.size == n) {
                out.samples
            } else {
                FloatArray(n).also { dstShort ->
                    System.arraycopy(out.samples, 0, dstShort, 0, minOf(n, out.samples.size))
                }
            }
        }

        if (out16k.isNotEmpty()) {
            if (isLeft) lastOutL = out16k[out16k.size - 1] else lastOutR = out16k[out16k.size - 1]
        }

        if (out16k.size == samples.size) return out16k
        val dst = if (isLeft) {
            if (scratchOutL.size < samples.size) scratchOutL = FloatArray(samples.size)
            scratchOutL
        } else {
            if (scratchOutR.size < samples.size) scratchOutR = FloatArray(samples.size)
            scratchOutR
        }
        resampleInto(out16k, out16k.size, dst, samples.size)
        return dst
    }

    /** Enhance mono PCM float chunk under read lock; always preserves exact `samples.size`. */
    fun process(samples: FloatArray, sampleRate: Int): FloatArray = lock.read {
        if (mode == "off" || samples.isEmpty()) return@read samples
        val active = denoiserLeft ?: return@read samples
        return@read try {
            runSingle(active, samples, sampleRate, isLeft = true)
        } catch (_: Throwable) {
            samples
        }
    }

    /** Enhance stereo L/R independently (never shares mutable native state between channels). */
    fun processStereo(left: FloatArray, right: FloatArray, sampleRate: Int): Pair<FloatArray, FloatArray> = lock.read {
        if (mode == "off" || left.isEmpty() || right.isEmpty()) return@read left to right
        val dL = denoiserLeft ?: return@read left to right
        val dR = denoiserRight ?: return@read left to right
        return@read try {
            val outL = runSingle(dL, left, sampleRate, isLeft = true)
            val outR = runSingle(dR, right, sampleRate, isLeft = false)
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
