package com.vibeaudio.app.ai

import com.k2fsa.sherpa.onnx.OfflineSpeechDenoiser
import com.k2fsa.sherpa.onnx.OfflineSpeechDenoiserConfig
import com.k2fsa.sherpa.onnx.OfflineSpeechDenoiserGtcrnModelConfig
import com.k2fsa.sherpa.onnx.OfflineSpeechDenoiserModelConfig
import java.io.File

/**
 * GTCRN neural speech enhancement engine powered by `sherpa-onnx` v2.0.4.
 * Runs synchronously only on short buffered PCM windows when explicitly enabled & downloaded;
 * returns original audio transparently on any failure or disabled state (zero audio glitches).
 */
class NeuralDenoiserEngine(private val downloader: ModelPackDownloader) {
    @Volatile private var denoiser: OfflineSpeechDenoiser? = null
    @Volatile private var mode: String = "off" // "off" | "light"

    fun isReady(): Boolean = downloader.isPackReady("gtcrn-denoise")

    @Synchronized
    fun setMode(newMode: String): Boolean {
        val normalized = if (newMode == "light" || newMode == "studio") "light" else "off"
        if (normalized == "off") {
            mode = "off"
            denoiser?.release()
            denoiser = null
            return true
        }
        if (denoiser != null) {
            mode = "light"
            return true
        }
        if (!isReady()) return false
        val modelFile = File(downloader.packDir("gtcrn-denoise"), "gtcrn_simple.onnx")
        if (!modelFile.exists()) return false
        return try {
            val cfg = OfflineSpeechDenoiserConfig(
                model = OfflineSpeechDenoiserModelConfig(
                    gtcrn = OfflineSpeechDenoiserGtcrnModelConfig(model = modelFile.absolutePath),
                    numThreads = 2,
                    debug = false,
                    provider = "cpu"
                )
            )
            denoiser = OfflineSpeechDenoiser(null, cfg)
            mode = "light"
            true
        } catch (_: Throwable) {
            denoiser = null
            mode = "off"
            false
        }
    }

    fun getMode(): String = mode

    /** Enhance PCM float chunk in-place/copy if active. Falls back cleanly on any error. */
    fun process(samples: FloatArray, sampleRate: Int): FloatArray {
        val active = denoiser ?: return samples
        if (mode == "off" || samples.isEmpty()) return samples
        return try {
            val out = active.run(samples, sampleRate)
            if (out.samples.isNotEmpty()) out.samples else samples
        } catch (_: Throwable) {
            samples
        }
    }

    @Synchronized
    fun release() {
        mode = "off"
        denoiser?.release()
        denoiser = null
    }
}
