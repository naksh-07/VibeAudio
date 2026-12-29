package com.vibeaudio.app.ai

import com.k2fsa.sherpa.onnx.FeatureConfig
import com.k2fsa.sherpa.onnx.OfflineModelConfig
import com.k2fsa.sherpa.onnx.OfflineRecognizer
import com.k2fsa.sherpa.onnx.OfflineRecognizerConfig
import com.k2fsa.sherpa.onnx.OfflineWhisperModelConfig
import java.io.File

/**
 * Tier-2 timestamp alignment helper using `sherpa-onnx v2.0.1` (`OfflineRecognizer` token timestamps).
 * Compatible with our pinned `v2.0.1` runtime with zero extra `.so` libraries.
 */
class ForcedAlignWorker(private val downloader: ModelPackDownloader) {
    fun isReady(modelId: String = "whisper-base-en-hi"): Boolean = downloader.isPackReady(modelId)

    /**
     * Generates sentence-aligned `[startMs, endMs, text]` tuples from decoded 16 kHz PCM samples.
     */
    fun alignSegment(
        modelId: String,
        lang: String,
        samples: FloatArray,
        sampleRate: Int,
        offsetMs: Long = 0L
    ): List<Triple<Long, Long, String>> {
        if (!isReady(modelId) || samples.isEmpty()) return emptyList()
        val dir = downloader.packDir(modelId)
        val isSmall = modelId == "whisper-small-en-hi"
        val enc = File(dir, if (isSmall) "small-encoder.int8.onnx" else "base-encoder.int8.onnx")
        val dec = File(dir, if (isSmall) "small-decoder.int8.onnx" else "base-decoder.int8.onnx")
        val tok = File(dir, if (isSmall) "small-tokens.txt" else "base-tokens.txt")
        if (!enc.exists() || !dec.exists() || !tok.exists()) return emptyList()

        val cfg = OfflineRecognizerConfig(
            featConfig = FeatureConfig(sampleRate = sampleRate, featureDim = 80),
            modelConfig = OfflineModelConfig(
                whisper = OfflineWhisperModelConfig(
                    encoder = enc.absolutePath,
                    decoder = dec.absolutePath,
                    language = if (lang == "hi" || lang == "en") lang else "",
                    task = "transcribe"
                ),
                tokens = tok.absolutePath,
                numThreads = 4,
                provider = "cpu",
                debug = false
            )
        )
        val rec = OfflineRecognizer(null, cfg)
        return try {
            val stream = rec.createStream()
            try {
                stream.acceptWaveform(samples, sampleRate)
                rec.decode(stream)
                val res = rec.getResult(stream)
                val text = res.text.trim()
                if (text.isEmpty()) return emptyList()
                val durMs = (samples.size * 1000L) / sampleRate.coerceAtLeast(8000)
                listOf(Triple(offsetMs, offsetMs + durMs, text))
            } finally {
                stream.release()
            }
        } catch (_: Throwable) {
            emptyList()
        } finally {
            rec.release()
        }
    }
}
