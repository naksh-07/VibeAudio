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
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.io.File
import java.util.Locale

/**
 * Lookahead on-device ASR worker powered by `k2-fsa/sherpa-onnx` v2.0.4 (CPU INT8, 4 threads for Poco F5).
 * Serializes all native recognizer/VAD access via a process-wide `asrMutex`, retains the 512-sample Silero VAD
 * residual buffer (zero drift), anchors timestamps to decoded `ptsMs`, preserves multi-line cues, and writes
 * permanent `<bookId>_ch<chapterIndex>.srt` atomically via `.srt.tmp` rename.
 */
class LookaheadAsrWorker(
    private val context: Context,
    private val downloader: ModelPackDownloader,
    private val ragIndex: RagIndexManager
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private var activeJob: Job? = null
    private var recognizer: OfflineRecognizer? = null
    private var loadedModelKey: String? = null
    private var vad: Vad? = null

    private val runGeneration = java.util.concurrent.atomic.AtomicInteger(0)

    @Volatile var isRunning: Boolean = false
        private set

    fun cacheFile(bookId: String, chapterIndex: Int): File {
        val safeId = safeCachePrefix(bookId)
        val dir = File(context.filesDir, "subtitles").apply { mkdirs() }
        return File(dir, "${safeId}_ch${chapterIndex}.srt")
    }

    fun clearCache(bookId: String, chapterIndex: Int): Boolean {
        val target = cacheFile(bookId, chapterIndex)
        val words = File(target.parentFile, "${target.nameWithoutExtension}.words.json")
        val tmpSrt = File(target.parentFile, "${target.name}.tmp")
        val tmpWords = File(target.parentFile, "${target.nameWithoutExtension}.words.json.tmp")
        var removed = false
        if (target.exists()) removed = target.delete() || removed
        if (words.exists()) removed = words.delete() || removed
        if (tmpSrt.exists()) tmpSrt.delete()
        if (tmpWords.exists()) tmpWords.delete()
        return removed
    }

    private fun ensureRecognizer(modelId: String, lang: String): OfflineRecognizer? {
        val cacheKey = "$modelId:$lang"
        if (recognizer != null && loadedModelKey == cacheKey) return recognizer
        runCatching { recognizer?.release() }
        recognizer = null
        loadedModelKey = null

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
                    language = if (lang == "hi" || lang == "en") lang else "",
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
            loadedModelKey = "$modelId:$lang"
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
            val blocks = file.readText().trim().split(Regex("\\r?\\n[ \\t]*\\r?\\n+"))
            blocks.mapNotNull { block ->
                val lines = block.lines().map { it.trimEnd() }.filter { it.isNotBlank() }
                val timeIdx = lines.indexOfFirst { SRT_TIME_LINE_REGEX.matches(it.trim()) }
                if (timeIdx < 0) return@mapNotNull null
                val parts = lines[timeIdx].trim().split(Regex("\\s*-->\\s*"))
                if (parts.size != 2) return@mapNotNull null
                val text = lines.drop(timeIdx + 1).joinToString("\n").trim()
                if (text.isEmpty()) return@mapNotNull null
                val start = parseSrtTimeToMs(parts[0])
                val end = parseSrtTimeToMs(parts[1]).coerceAtLeast(start + 500L)
                RagCueRow(chapterIndex, start, end, text)
            }
        } catch (_: Throwable) {
            emptyList()
        }
    }

    private fun hasRepetitionLoop(text: String): Boolean {
        val words = text.lowercase(Locale.ROOT).split(Regex("\\s+")).filter { it.isNotBlank() }
        if (words.size < 9) return false
        val counts = HashMap<String, Int>()
        for (i in 0..words.size - 3) {
            val gram = "${words[i]} ${words[i + 1]} ${words[i + 2]}"
            val next = (counts[gram] ?: 0) + 1
            if (next >= 3) return true
            counts[gram] = next
        }
        return false
    }

    private fun mergeCues(existing: List<RagCueRow>, added: List<RagCueRow>): List<RagCueRow> {
        return (existing + added)
            .sortedBy { it.startMs }
            .fold(mutableListOf()) { acc, row ->
                val prev = acc.lastOrNull()
                if (prev != null) {
                    val overlapMs = minOf(prev.endMs, row.endMs) - maxOf(prev.startMs, row.startMs)
                    val shorterDur = minOf(prev.endMs - prev.startMs, row.endMs - row.startMs).coerceAtLeast(1L)
                    if (kotlin.math.abs(prev.startMs - row.startMs) < 1200L || overlapMs > shorterDur / 2L) {
                        val rowLoop = hasRepetitionLoop(row.text)
                        val prevLoop = hasRepetitionLoop(prev.text)
                        acc[acc.lastIndex] = when {
                            prevLoop && !rowLoop -> row
                            !prevLoop && rowLoop -> prev
                            else -> if (row.text.length >= prev.text.length) row else prev
                        }
                        return@fold acc
                    }
                }
                acc.add(row)
                acc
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
        keepRecognizerLoaded: Boolean = false,
        chapterOffsetMs: Long = 0L,
        replaceExisting: Boolean = false,
        onCue: (index: Int, startMs: Long, endMs: Long, text: String) -> Unit,
        onStatus: (status: String, message: String) -> Unit
    ) {
        if (!downloader.isPackReady(modelId)) {
            onStatus("error", "Model pack '$modelId' is not downloaded yet.")
            return
        }
        if (downloader.isBatteryLowAndUnplugged()) {
            onStatus("paused", "Battery below 20% — plug in charger for live AI subtitles.")
            return
        }

        val prevJob = activeJob
        prevJob?.cancel()
        val safeOffsetMs = chapterOffsetMs.coerceAtLeast(0L)
        val decodeStartMs = safeOffsetMs + startMs.coerceAtLeast(0L)
        val cappedLookaheadMs = lookaheadSec.coerceIn(15, 3600) * 1000L
        val endMs = decodeStartMs + cappedLookaheadMs
        val myGen = runGeneration.incrementAndGet()
        isRunning = true

        activeJob = scope.launch {
            // Always join the previous worker before touching native sherpa-onnx handles!
            prevJob?.cancelAndJoin()
            asrMutex.withLock {
                if (!isActive || !isRunning || runGeneration.get() != myGen) {
                    onStatus("cancelled", "Transcription cancelled.")
                    return@withLock
                }
                onStatus("running", "Loading $modelId (4 CPU threads)...")
                val rec = ensureRecognizer(modelId, lang)
                if (rec == null) {
                    if (runGeneration.get() == myGen) isRunning = false
                    onStatus("error", "Failed to initialize sherpa-onnx recognizer.")
                    return@withLock
                }
                val activeVad = ensureVad()
                activeVad?.reset()

                val collected = mutableListOf<RagCueRow>()
                var cueIdx = 1
                val chunkBuffer = mutableListOf<Float>()
                var chunkStartMs = decodeStartMs
                val chunkSamplesMax = PcmLookaheadDecoder.TARGET_SAMPLE_RATE * 10 // 10s fallback window

                // 512-sample Silero VAD residual buffer with gap re-anchoring to prevent monotonic drift
                val vadResidual = FloatArray(512)
                var vadResidualLen = 0
                var vadOriginMs: Long? = null
                var expectedNextChunkMs: Long? = null
                val wordRows = mutableListOf<String>()
                var lastCheckpointCount = 0
                val targetFile = cacheFile(bookId, chapterIndex)

                fun flushCheckpointToDisk(allowReplace: Boolean, indexRag: Boolean) {
                    if (collected.isEmpty()) return
                    val tmpFile = File(targetFile.parentFile, "${targetFile.name}.tmp")
                    try {
                        val merged = if (allowReplace) {
                            collected.sortedBy { it.startMs }
                        } else {
                            mergeCues(readExistingCues(targetFile, chapterIndex), collected)
                        }
                        val srt = buildString {
                            merged.forEachIndexed { idx, row ->
                                append(idx + 1).append('\n')
                                append(formatSrtTime(row.startMs)).append(" --> ").append(formatSrtTime(row.endMs)).append('\n')
                                append(row.text).append("\n\n")
                            }
                        }
                        tmpFile.writeText(srt, Charsets.UTF_8)
                        // POSIX atomic rename replaces targetFile without deleting it first
                        if (!tmpFile.renameTo(targetFile)) {
                            tmpFile.copyTo(targetFile, overwrite = true)
                            runCatching { tmpFile.delete() }
                        }
                        if (indexRag) {
                            ragIndex.indexChapterCues(bookId, chapterIndex, merged)
                        }
                        lastCheckpointCount = collected.size
                    } catch (_: Throwable) {
                        runCatching { tmpFile.delete() }
                    }
                }

                fun transcribeAndEmit(samples: FloatArray, segStartMs: Long, segEndMs: Long) {
                    if (samples.size < PcmLookaheadDecoder.TARGET_SAMPLE_RATE / 3) return
                    val stream = rec.createStream()
                    try {
                        stream.acceptWaveform(samples, PcmLookaheadDecoder.TARGET_SAMPLE_RATE)
                        rec.decode(stream)
                        val result = rec.getResult(stream)
                        val text = result.text.trim()
                        val effectiveLang = if (modelId == "indic-conformer-hi") "hi" else lang
                        if (text.isNotEmpty() && !hasRepetitionLoop(text) && !isHallucinatedScript(text, effectiveLang)) {
                            val relStart = (segStartMs - safeOffsetMs).coerceAtLeast(0L)
                            val relEnd = (segEndMs - safeOffsetMs).coerceAtLeast(relStart + 500L)
                            val row = RagCueRow(chapterIndex, relStart, relEnd, text)
                            collected.add(row)
                            // Preserve optional token/word timestamps sidecar when model emits them (e.g., CTC models)
                            val tokens = result.tokens
                            val times = result.timestamps
                            if (tokens.isNotEmpty() && tokens.size == times.size) {
                                val arr = org.json.JSONArray()
                                for (i in tokens.indices) {
                                    val wStart = relStart + (times[i] * 1000f).toLong().coerceAtLeast(0L)
                                    val nextT = if (i + 1 < times.size) times[i + 1] else ((segEndMs - segStartMs) / 1000f)
                                    val wEnd = (relStart + (nextT * 1000f).toLong()).coerceAtLeast(wStart + 40L)
                                    arr.put(org.json.JSONObject().put("t", tokens[i]).put("s", wStart).put("e", wEnd))
                                }
                                wordRows.add(org.json.JSONObject().put("startMs", relStart).put("endMs", relEnd).put("tokens", arr).toString())
                            }
                            onCue(cueIdx++, row.startMs, row.endMs, row.text)
                            // Periodic crash/seek-safe checkpoint during continuous whole-chapter generation
                            if (collected.size - lastCheckpointCount >= 10) {
                                flushCheckpointToDisk(allowReplace = false, indexRag = false)
                            }
                            // Smart thermal pacing once ~2-3 min of captions are buffered ahead
                            if (collected.size > 18 && isRunning && runGeneration.get() == myGen) {
                                runCatching { Thread.sleep(55L) }
                            }
                        }
                    } finally {
                        stream.release()
                    }
                }

                fun drainVadSegments(baseMs: Long) {
                    if (activeVad == null) return
                    while (!activeVad.empty()) {
                        val seg = activeVad.front()
                        activeVad.pop()
                        val segStart = baseMs + (seg.start * 1000L / PcmLookaheadDecoder.TARGET_SAMPLE_RATE)
                        val segEnd = segStart + (seg.samples.size * 1000L / PcmLookaheadDecoder.TARGET_SAMPLE_RATE)
                        transcribeAndEmit(seg.samples, segStart, segEnd)
                    }
                }

                try {
                    onStatus("running", if (activeVad != null) "Transcribing ahead (Silero VAD + INT8)..." else "Transcribing ahead (INT8)...")
                    val outcome = PcmLookaheadDecoder.decodeSegment(
                        context = context,
                        uriStr = fileUri,
                        startMs = decodeStartMs,
                        endMs = endMs,
                        shouldAbort = {
                            when {
                                !isActive || !isRunning || runGeneration.get() != myGen -> PcmLookaheadDecoder.DecodeOutcome.CANCELLED
                                downloader.isBatteryLowAndUnplugged() -> PcmLookaheadDecoder.DecodeOutcome.BATTERY_LOW
                                else -> null
                            }
                        }
                    ) { samples, cStart ->
                        if (!isActive || !isRunning || runGeneration.get() != myGen || downloader.isBatteryLowAndUnplugged()) return@decodeSegment false
                        if (activeVad != null) {
                            val chunkDurMs = (samples.size * 1000L) / PcmLookaheadDecoder.TARGET_SAMPLE_RATE
                            val exp = expectedNextChunkMs
                            // Re-anchor VAD origin whenever decoder skips a gap/corrupt frame (>100ms drift)
                            if (vadOriginMs == null || (exp != null && kotlin.math.abs(cStart - exp) > 100L)) {
                                if (vadOriginMs != null) {
                                    activeVad.flush()
                                    drainVadSegments(vadOriginMs ?: decodeStartMs)
                                    activeVad.reset()
                                    vadResidualLen = 0
                                }
                                vadOriginMs = cStart
                            }
                            expectedNextChunkMs = cStart + chunkDurMs
                            val baseMs = vadOriginMs ?: decodeStartMs
                            var offset = 0
                            while (offset < samples.size) {
                                val need = 512 - vadResidualLen
                                val take = minOf(need, samples.size - offset)
                                System.arraycopy(samples, offset, vadResidual, vadResidualLen, take)
                                vadResidualLen += take
                                offset += take
                                if (vadResidualLen == 512) {
                                    activeVad.acceptWaveform(vadResidual.copyOf())
                                    vadResidualLen = 0
                                    drainVadSegments(baseMs)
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

                    // Flush trailing audio only on clean decode completion
                    if (outcome == PcmLookaheadDecoder.DecodeOutcome.OK && isRunning && isActive && runGeneration.get() == myGen) {
                        if (activeVad != null) {
                            val baseMs = vadOriginMs ?: decodeStartMs
                            if (vadResidualLen > 0) {
                                for (i in vadResidualLen until 512) vadResidual[i] = 0f
                                activeVad.acceptWaveform(vadResidual.copyOf())
                                vadResidualLen = 0
                            }
                            activeVad.flush()
                            drainVadSegments(baseMs)
                        } else if (chunkBuffer.size >= PcmLookaheadDecoder.TARGET_SAMPLE_RATE / 2) {
                            val arr = chunkBuffer.toFloatArray()
                            val segEnd = chunkStartMs + (arr.size * 1000L / PcmLookaheadDecoder.TARGET_SAMPLE_RATE)
                            transcribeAndEmit(arr, chunkStartMs, segEnd)
                        }
                    }

                    if (collected.isNotEmpty() && (outcome == PcmLookaheadDecoder.DecodeOutcome.OK || outcome == PcmLookaheadDecoder.DecodeOutcome.BATTERY_LOW || outcome == PcmLookaheadDecoder.DecodeOutcome.CANCELLED)) {
                        // Only allow destructive replaceExisting overwrite when decode completed OK (R5-05)
                        val allowReplace = shouldAllowDestructiveReplace(replaceExisting, outcome)
                        flushCheckpointToDisk(allowReplace = allowReplace, indexRag = true)
                        val wordsFile = File(targetFile.parentFile, "${targetFile.nameWithoutExtension}.words.json")
                        if (allowReplace && wordRows.isEmpty()) {
                            runCatching { if (wordsFile.exists()) wordsFile.delete() }
                        } else if (wordRows.isNotEmpty()) {
                            runCatching {
                                val tmpWordsFile = File(targetFile.parentFile, "${targetFile.nameWithoutExtension}.words.json.tmp")
                                val mergedWords = LinkedHashMap<String, org.json.JSONObject>()
                                fun ingestJsonArray(rawJson: String) {
                                    val arr = runCatching { org.json.JSONArray(rawJson) }.getOrNull() ?: return
                                    for (i in 0 until arr.length()) {
                                        val obj = arr.optJSONObject(i) ?: continue
                                        val sMs = obj.optLong("startMs", -1L)
                                        if (sMs < 0L) continue
                                        val eMs = obj.optLong("endMs", sMs)
                                        val word = obj.optString("word", obj.optString("text", ""))
                                        mergedWords["$sMs:$eMs:$word"] = obj
                                    }
                                }
                                if (!allowReplace && wordsFile.exists()) {
                                    ingestJsonArray(wordsFile.readText(Charsets.UTF_8))
                                }
                                ingestJsonArray("[${wordRows.joinToString(",")}]")
                                val sorted = mergedWords.values.sortedWith(
                                    compareBy<org.json.JSONObject>({ it.optLong("startMs", 0L) }, { it.optLong("endMs", 0L) })
                                )
                                val outArr = org.json.JSONArray()
                                sorted.forEach { outArr.put(it) }
                                tmpWordsFile.writeText(outArr.toString(), Charsets.UTF_8)
                                if (!tmpWordsFile.renameTo(wordsFile)) {
                                    tmpWordsFile.copyTo(wordsFile, overwrite = true)
                                    runCatching { tmpWordsFile.delete() }
                                }
                            }
                        }
                    }
                    if (runGeneration.get() == myGen) {
                        when (outcome) {
                            PcmLookaheadDecoder.DecodeOutcome.OK -> {
                                if (isActive && isRunning) {
                                    val modeNote = if (replaceExisting) "replaced" else "merged offline"
                                    onStatus("done", "Generated ${collected.size} subtitle cues ($modeNote · $modelId).")
                                }
                            }
                            PcmLookaheadDecoder.DecodeOutcome.BATTERY_LOW -> {
                                onStatus("paused", "Battery below 20% — paused transcription (${collected.size} cues saved).")
                            }
                            PcmLookaheadDecoder.DecodeOutcome.STALL -> {
                                onStatus("error", "Audio decoder stalled before finishing segment.")
                            }
                            PcmLookaheadDecoder.DecodeOutcome.BAD_SOURCE -> {
                                onStatus("error", "Unreadable audio source.")
                            }
                            PcmLookaheadDecoder.DecodeOutcome.CANCELLED -> {
                                onStatus("cancelled", "Transcription cancelled.")
                            }
                        }
                    }
                } catch (ce: kotlinx.coroutines.CancellationException) {
                    throw ce
                } catch (e: Exception) {
                    if (runGeneration.get() == myGen) {
                        onStatus("error", "Transcription stopped: ${e.javaClass.simpleName}")
                    }
                } finally {
                    if (runGeneration.get() == myGen) {
                        isRunning = false
                        if (!keepRecognizerLoaded) {
                            // Release Whisper/Conformer INT8 ONNX arena immediately after run completes (~250-350 MB native heap)
                            runCatching { recognizer?.release() }
                            recognizer = null
                            loadedModelKey = null
                        }
                    }
                }
            }
        }
    }

    suspend fun releaseRecognizer() {
        asrMutex.withLock {
            runCatching { recognizer?.release() }
            recognizer = null
            loadedModelKey = null
        }
    }

    suspend fun releaseVad() {
        asrMutex.withLock {
            runCatching { vad?.release() }
            vad = null
        }
    }

    fun stop() {
        isRunning = false
        activeJob?.cancel()
    }

    suspend fun releaseAndWait() {
        isRunning = false
        val jobToJoin = activeJob
        activeJob = null
        jobToJoin?.cancelAndJoin()
        asrMutex.withLock {
            runCatching { recognizer?.release() }
            recognizer = null
            loadedModelKey = null
            runCatching { vad?.release() }
            vad = null
        }
        scope.cancel()
    }

    fun release() {
        isRunning = false
        val jobToJoin = activeJob
        activeJob = null
        scope.launch {
            jobToJoin?.cancelAndJoin()
            asrMutex.withLock {
                runCatching { recognizer?.release() }
                recognizer = null
                loadedModelKey = null
                runCatching { vad?.release() }
                vad = null
            }
        }.invokeOnCompletion { scope.cancel() }
    }

    companion object {
        val asrMutex = Mutex()
        private val SRT_TIME_LINE_REGEX = Regex("^\\d{2,}:\\d{2}:\\d{2}[,.]\\d{1,3}\\s*-->\\s*\\d{2,}:\\d{2}:\\d{2}[,.]\\d{1,3}.*$")

        /**
         * Rejects common Whisper cross-script hallucinations (e.g., Arabic/Urdu for Hindi audio,
         * Cyrillic/CJK/Hangul/Thai on quiet/music frames) while preserving valid Devanagari & Latin text.
         */
        internal fun safeCachePrefix(bookId: String): String {
            val sanitized = bookId.replace(Regex("[^a-zA-Z0-9._-]"), "_")
            if (sanitized == bookId) return sanitized
            val digest = java.security.MessageDigest.getInstance("SHA-256")
                .digest(bookId.toByteArray(Charsets.UTF_8))
            val hex = digest.take(4).joinToString("") { "%02x".format(it) }
            return "${sanitized}_$hex"
        }

        internal fun shouldAllowDestructiveReplace(
            replaceExisting: Boolean,
            outcome: PcmLookaheadDecoder.DecodeOutcome
        ): Boolean = replaceExisting && outcome == PcmLookaheadDecoder.DecodeOutcome.OK

        internal fun isHallucinatedScript(text: String, expectedLang: String): Boolean {
            var letterCount = 0
            var arabicCount = 0
            var cyrillicCount = 0
            var foreignCjkCount = 0
            for (ch in text) {
                if (!ch.isLetter()) continue
                letterCount++
                val code = ch.code
                when {
                    code in 0x0600..0x06FF || code in 0x0750..0x077F || code in 0xFB50..0xFDFF || code in 0xFE70..0xFEFF -> arabicCount++
                    code in 0x0400..0x04FF -> cyrillicCount++
                    code in 0x0E00..0x0E7F || code in 0x1100..0x11FF || code in 0x3040..0x30FF || code in 0x4E00..0x9FFF || code in 0xAC00..0xD7AF -> foreignCjkCount++
                }
            }
            if (letterCount == 0) return false
            val ratio = { n: Int -> n.toFloat() / letterCount.toFloat() }
            if (ratio(cyrillicCount) > 0.25f || ratio(foreignCjkCount) > 0.25f) return true
            if ((expectedLang == "hi" || expectedLang == "en") && ratio(arabicCount) > 0.25f) return true
            return false
        }
    }
}
