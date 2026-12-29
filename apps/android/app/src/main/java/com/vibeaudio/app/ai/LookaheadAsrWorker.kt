package com.vibeaudio.app.ai

import android.content.Context
import com.k2fsa.sherpa.onnx.FeatureConfig
import com.k2fsa.sherpa.onnx.OfflineModelConfig
import com.k2fsa.sherpa.onnx.OfflineNemoEncDecCtcModelConfig
import com.k2fsa.sherpa.onnx.OfflineRecognizer
import com.k2fsa.sherpa.onnx.OfflineRecognizerConfig
import com.k2fsa.sherpa.onnx.OfflineWhisperModelConfig
import com.k2fsa.sherpa.onnx.SileroVadModelConfig
import com.k2fsa.sherpa.onnx.Vad
import com.k2fsa.sherpa.onnx.VadModelConfig
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import java.io.File
import java.util.Locale

/**
 * Lookahead on-device ASR worker powered by `k2-fsa/sherpa-onnx` v2.0.4 (CPU INT8, 4 threads for Poco F5).
 * Decodes ahead of ExoPlayer playhead, segments with Silero VAD when available, streams live subtitle cues,
 * writes permanent `<bookId>_ch<chapterIndex>.srt` cache (0% CPU on re-listens), and updates SQLite FTS5 RAG.
 */
class LookaheadAsrWorker(
    private val context: Context,
    private val downloader: ModelPackDownloader,
    private val ragIndex: RagIndexManager
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private var activeJob: Job? = null
    private var recognizer: OfflineRecognizer? = null
    private var loadedModelId: String? = null
    private var vad: Vad? = null

    @Volatile var isRunning: Boolean = false
        private set

    fun cacheFile(bookId: String, chapterIndex: Int): File {
        val safeId = bookId.replace(Regex("[^a-zA-Z0-9._-]"), "_")
        val dir = File(context.filesDir, "subtitles").apply { mkdirs() }
        return File(dir, "${safeId}_ch${chapterIndex}.srt")
    }

    private fun ensureRecognizer(modelId: String, lang: String): OfflineRecognizer? {
        if (recognizer != null && loadedModelId == modelId) return recognizer
        recognizer?.release()
        recognizer = null
        loadedModelId = null

        val dir = downloader.packDir(modelId)
        val modelCfg = when (modelId) {
            "whisper-base-en-hi" -> OfflineModelConfig(
                whisper = OfflineWhisperModelConfig(
                    encoder = File(dir, "base-encoder.int8.onnx").absolutePath,
                    decoder = File(dir, "base-decoder.int8.onnx").absolutePath,
                    language = if (lang == "hi" || lang == "en") lang else "",
                    task = "transcribe"
                ),
                tokens = File(dir, "base-tokens.txt").absolutePath,
                numThreads = 4,
                provider = "cpu",
                debug = false
            )
            "whisper-small-en-hi" -> OfflineModelConfig(
                whisper = OfflineWhisperModelConfig(
                    encoder = File(dir, "small-encoder.int8.onnx").absolutePath,
                    decoder = File(dir, "small-decoder.int8.onnx").absolutePath,
                    language = if (lang == "hi" || lang == "en") lang else "",
                    task = "transcribe"
                ),
                tokens = File(dir, "small-tokens.txt").absolutePath,
                numThreads = 4,
                provider = "cpu",
                debug = false
            )
            "indic-conformer-hi" -> OfflineModelConfig(
                nemo = OfflineNemoEncDecCtcModelConfig(
                    model = File(dir, "model.int8.onnx").absolutePath
                ),
                tokens = File(dir, "tokens.txt").absolutePath,
                numThreads = 4,
                provider = "cpu",
                debug = false
            )
            "whisper-hinglish-int8" -> OfflineModelConfig(
                whisper = OfflineWhisperModelConfig(
                    encoder = File(dir, "encoder.int8.onnx").absolutePath,
                    decoder = File(dir, "decoder.int8.onnx").absolutePath,
                    language = "",
                    task = "transcribe"
                ),
                tokens = File(dir, "tokens.txt").absolutePath,
                numThreads = 4,
                provider = "cpu",
                debug = false
            )
            else -> return null
        }

        val cfg = OfflineRecognizerConfig(
            featConfig = FeatureConfig(sampleRate = PcmLookaheadDecoder.TARGET_SAMPLE_RATE, featureDim = 80),
            modelConfig = modelCfg
        )
        return try {
            val rec = OfflineRecognizer(null, cfg)
            recognizer = rec
            loadedModelId = modelId
            rec
        } catch (_: Throwable) {
            null
        }
    }

    private fun ensureVad(): Vad? {
        if (vad != null) return vad
        if (!downloader.isPackReady("silero-vad")) return null
        val vadFile = File(downloader.packDir("silero-vad"), "silero_vad.onnx")
        if (!vadFile.exists()) return null
        return try {
            val v = Vad(
                null,
                VadModelConfig(
                    sileroVadModelConfig = SileroVadModelConfig(
                        model = vadFile.absolutePath,
                        threshold = 0.48f,
                        minSilenceDuration = 0.45f,
                        minSpeechDuration = 0.25f,
                        windowSize = 512,
                        maxSpeechDuration = 12f
                    ),
                    sampleRate = PcmLookaheadDecoder.TARGET_SAMPLE_RATE,
                    numThreads = 1,
                    provider = "cpu",
                    debug = false
                )
            )
            vad = v
            v
        } catch (_: Throwable) {
            null
        }
    }

    private fun formatSrtTime(ms: Long): String {
        val safe = ms.coerceAtLeast(0L)
        val h = safe / 3_600_000L
        val m = (safe % 3_600_000L) / 60_000L
        val s = (safe % 60_000L) / 1000L
        val milli = safe % 1000L
        return String.format(Locale.US, "%02d:%02d:%02d,%03d", h, m, s, milli)
    }

    private fun parseSrtTimeToMs(raw: String): Long {
        val m = Regex("(\\d+):(\\d+):(\\d+)[,.](\\d+)").find(raw.trim()) ?: return 0L
        val (h, min, s, ms) = m.destructured
        return h.toLong() * 3_600_000L + min.toLong() * 60_000L + s.toLong() * 1000L + ms.padEnd(3, '0').take(3).toLong()
    }

    private fun readExistingCues(file: File, chapterIndex: Int): List<RagCueRow> {
        if (!file.exists()) return emptyList()
        return try {
            val blocks = file.readText().trim().split(Regex("\\r?\\n\\r?\\n+"))
            blocks.mapNotNull { block ->
                val lines = block.lines().map { it.trim() }.filter { it.isNotEmpty() }
                val timeIdx = lines.indexOfFirst { it.contains("-->") }
                if (timeIdx < 0) return@mapNotNull null
                val parts = lines[timeIdx].split("-->")
                if (parts.size != 2) return@mapNotNull null
                val text = lines.drop(timeIdx + 1).joinToString(" ").trim()
                if (text.isEmpty()) return@mapNotNull null
                val start = parseSrtTimeToMs(parts[0])
                val end = parseSrtTimeToMs(parts[1]).coerceAtLeast(start + 500L)
                RagCueRow(chapterIndex, start, end, text)
            }
        } catch (_: Throwable) {
            emptyList()
        }
    }

    fun start(
        bookId: String,
        chapterIndex: Int,
        fileUri: String,
        modelId: String,
        lang: String,
        startMs: Long,
        lookaheadSec: Int,
        onCue: (index: Int, startMs: Long, endMs: Long, text: String) -> Unit,
        onStatus: (status: String, message: String) -> Unit
    ) {
        stop()
        if (!downloader.isPackReady(modelId)) {
            onStatus("error", "Model pack '$modelId' is not downloaded yet.")
            return
        }
        if (downloader.isBatteryLowAndUnplugged()) {
            onStatus("paused", "Battery below 20% — plug in charger for live AI subtitles.")
            return
        }

        val cappedLookaheadMs = lookaheadSec.coerceIn(15, 3600) * 1000L
        val endMs = startMs + cappedLookaheadMs
        isRunning = true

        activeJob = scope.launch {
            onStatus("running", "Loading $modelId (4 CPU threads)...")
            val rec = ensureRecognizer(modelId, lang)
            if (rec == null) {
                isRunning = false
                onStatus("error", "Failed to initialize sherpa-onnx recognizer.")
                return@launch
            }
            val activeVad = ensureVad()
            activeVad?.reset()

            val collected = mutableListOf<RagCueRow>()
            var cueIdx = 1
            val chunkBuffer = mutableListOf<Float>()
            var chunkStartMs = startMs
            val chunkSamplesMax = PcmLookaheadDecoder.TARGET_SAMPLE_RATE * 10 // 10s fallback window

            fun transcribeAndEmit(samples: FloatArray, segStartMs: Long, segEndMs: Long) {
                if (samples.size < PcmLookaheadDecoder.TARGET_SAMPLE_RATE / 3) return
                val stream = rec.createStream()
                try {
                    stream.acceptWaveform(samples, PcmLookaheadDecoder.TARGET_SAMPLE_RATE)
                    rec.decode(stream)
                    val text = rec.getResult(stream).text.trim()
                    if (text.isNotEmpty()) {
                        val row = RagCueRow(chapterIndex, segStartMs, segEndMs.coerceAtLeast(segStartMs + 500L), text)
                        collected.add(row)
                        onCue(cueIdx++, row.startMs, row.endMs, row.text)
                    }
                } finally {
                    stream.release()
                }
            }

            try {
                onStatus("running", if (activeVad != null) "Transcribing ahead (Silero VAD + INT8)..." else "Transcribing ahead (INT8)...")
                PcmLookaheadDecoder.decodeSegment(context, fileUri, startMs, endMs) { samples, cStart ->
                    if (!isActive || !isRunning || downloader.isBatteryLowAndUnplugged()) return@decodeSegment false
                    if (activeVad != null) {
                        var offset = 0
                        while (offset < samples.size) {
                            val take = minOf(512, samples.size - offset)
                            if (take < 512) break
                            val win = samples.copyOfRange(offset, offset + 512)
                            activeVad.acceptWaveform(win)
                            offset += 512
                            while (!activeVad.empty()) {
                                val seg = activeVad.front()
                                activeVad.pop()
                                val segStart = startMs + (seg.start * 1000L / PcmLookaheadDecoder.TARGET_SAMPLE_RATE)
                                val segEnd = segStart + (seg.samples.size * 1000L / PcmLookaheadDecoder.TARGET_SAMPLE_RATE)
                                transcribeAndEmit(seg.samples, segStart, segEnd)
                            }
                        }
                    } else {
                        if (chunkBuffer.isEmpty()) chunkStartMs = cStart
                        for (s in samples) chunkBuffer.add(s)
                        if (chunkBuffer.size >= chunkSamplesMax) {
                            val arr = chunkBuffer.toFloatArray()
                            val segEnd = chunkStartMs + (arr.size * 1000L / PcmLookaheadDecoder.TARGET_SAMPLE_RATE)
                            chunkBuffer.clear()
                            transcribeAndEmit(arr, chunkStartMs, segEnd)
                        }
                    }
                    true
                }

                // Flush trailing audio
                if (isRunning && isActive) {
                    if (activeVad != null) {
                        activeVad.flush()
                        while (!activeVad.empty()) {
                            val seg = activeVad.front()
                            activeVad.pop()
                            val segStart = startMs + (seg.start * 1000L / PcmLookaheadDecoder.TARGET_SAMPLE_RATE)
                            val segEnd = segStart + (seg.samples.size * 1000L / PcmLookaheadDecoder.TARGET_SAMPLE_RATE)
                            transcribeAndEmit(seg.samples, segStart, segEnd)
                        }
                    } else if (chunkBuffer.size >= PcmLookaheadDecoder.TARGET_SAMPLE_RATE / 2) {
                        val arr = chunkBuffer.toFloatArray()
                        val segEnd = chunkStartMs + (arr.size * 1000L / PcmLookaheadDecoder.TARGET_SAMPLE_RATE)
                        transcribeAndEmit(arr, chunkStartMs, segEnd)
                    }
                }

                if (collected.isNotEmpty()) {
                    // Merge into existing cached .srt (never clobber earlier cues when generating subsequent windows)
                    val targetFile = cacheFile(bookId, chapterIndex)
                    val merged = (readExistingCues(targetFile, chapterIndex) + collected)
                        .sortedBy { it.startMs }
                        .fold(mutableListOf<RagCueRow>()) { acc, row ->
                            val prev = acc.lastOrNull()
                            if (prev != null && kotlin.math.abs(prev.startMs - row.startMs) < 1200L) {
                                acc[acc.lastIndex] = if (row.text.length >= prev.text.length) row else prev
                            } else {
                                acc.add(row)
                            }
                            acc
                        }
                    val srt = buildString {
                        merged.forEachIndexed { idx, row ->
                            append(idx + 1).append('\n')
                            append(formatSrtTime(row.startMs)).append(" --> ").append(formatSrtTime(row.endMs)).append('\n')
                            append(row.text).append("\n\n")
                        }
                    }
                    targetFile.writeText(srt)
                    ragIndex.indexChapterCues(bookId, chapterIndex, merged)
                }
                onStatus("done", "Generated ${collected.size} new subtitle cues (merged offline).")
            } catch (e: Exception) {
                onStatus("error", "Transcription stopped: ${e.javaClass.simpleName}")
            } finally {
                isRunning = false
            }
        }
    }

    fun stop() {
        isRunning = false
        activeJob?.cancel()
        activeJob = null
    }

    fun release() {
        stop()
        recognizer?.release()
        recognizer = null
        vad?.release()
        vad = null
        scope.cancel()
    }
}
