package com.vibeaudio.app.ai

import com.k2fsa.sherpa.onnx.OfflineSpeechDenoiser
import com.k2fsa.sherpa.onnx.OfflineSpeechDenoiserConfig
import com.k2fsa.sherpa.onnx.OfflineSpeechDenoiserDpdfNetModelConfig
import com.k2fsa.sherpa.onnx.OfflineSpeechDenoiserGtcrnModelConfig
import com.k2fsa.sherpa.onnx.OfflineSpeechDenoiserModelConfig
import java.io.File

/**
 * Neural speech enhancement engine powered by `sherpa-onnx` v2.0.4:
 * - `"light"`: GTCRN (0.5 MB, ultra-low CPU)
 * - `"studio"`: DPDFNet baseline (8.4 MB, high-clarity speech enhancement)
 * Returns original audio transparently on any failure or disabled state.
 */
class NeuralDenoiserEngine(private val downloader: ModelPackDownloader) {
    @Volatile private var denoiser: OfflineSpeechDenoiser? = null
    @Volatile private var mode: String = "off" // "off" | "light" | "studio"

    fun isReady(targetMode: String = "light"): Boolean = when (targetMode) {
        "studio" -> downloader.isPackReady("dpdfnet-denoise")
        else -> downloader.isPackReady("gtcrn-denoise")
    }

    @Synchronized
    fun setMode(newMode: String): Boolean {
        val normalized = when (newMode) {
            "studio" -> "studio"
            "light" -> "light"
            else -> "off"
        }
        if (normalized == "off") {
            mode = "off"
            denoiser?.release()
            denoiser = null
            return true
        }
        if (mode == normalized && denoiser != null) {
            return true
        }
        denoiser?.release()
        denoiser = null

        val modelCfg = when (normalized) {
            "studio" -> {
                if (!downloader.isPackReady("dpdfnet-denoise")) return false
                val file = File(downloader.packDir("dpdfnet-denoise"), "dpdfnet_baseline.onnx")
                if (!file.exists()) return false
                OfflineSpeechDenoiserModelConfig(
                    dpdfnet = OfflineSpeechDenoiserDpdfNetModelConfig(model = file.absolutePath, attenuationLimitDb = 18.0f),
                    numThreads = 2,
                    debug = false,
                    provider = "cpu"
                )
            }
            else -> {
                if (!downloader.isPackReady("gtcrn-denoise")) return false
                val file = File(downloader.packDir("gtcrn-denoise"), "gtcrn_simple.onnx")
                if (!file.exists()) return false
                OfflineSpeechDenoiserModelConfig(
                    gtcrn = OfflineSpeechDenoiserGtcrnModelConfig(model = file.absolutePath),
                    numThreads = 2,
                    debug = false,
                    provider = "cpu"
                )
            }
        }
        return try {
            denoiser = OfflineSpeechDenoiser(null, OfflineSpeechDenoiserConfig(model = modelCfg))
            mode = normalized
            true
        } catch (_: Throwable) {
            denoiser = null
            mode = "off"
            false
        }
    }

    fun getMode(): String = mode

    /** Enhance PCM float chunk if active. Falls back cleanly on any error. */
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
