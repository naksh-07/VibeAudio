package com.vibeaudio.app.ai

import android.os.Handler
import android.os.Looper
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.vibeaudio.app.optIntSafe
import com.vibeaudio.app.optLongSafe
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.withLock

/**
 * Native Capacitor bridge for VibeAudio AI stack:
 * - On-demand resumable HuggingFace / k2-fsa model packs w/ SHA-256 verification
 * - Lookahead `sherpa-onnx` v2.0.4 ASR (Whisper Base/Small, IndicConformer, Hinglish) + Silero VAD + `.srt` merge cache
 * - Dual neural speech enhancement (GTCRN Light 0.5 MB + DPDFNet Studio 8.4 MB)
 * - 100% offline local SQLite Spoiler-Free RAG ("Ask Book")
 */
@CapacitorPlugin(name = "VibeAi")
class VibeAiPlugin : Plugin() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val mainHandler = Handler(Looper.getMainLooper())
    private lateinit var downloader: ModelPackDownloader
    private lateinit var ragIndex: RagIndexManager
    private lateinit var asrWorker: LookaheadAsrWorker
    private lateinit var denoiser: NeuralDenoiserEngine

    override fun load() {
        super.load()
        val appCtx = context.applicationContext
        downloader = ModelPackDownloader(appCtx)
        ragIndex = RagIndexManager.getInstance(appCtx)
        asrWorker = LookaheadAsrWorker(appCtx, downloader, ragIndex)
        synchronized(denoiserLock) {
            isPluginAlive = true
            denoiser = activeDenoiser ?: NeuralDenoiserEngine(downloader).also { activeDenoiser = it }
        }
        scope.launch { downloader.verifyLegacyPacks() }
    }

    @PluginMethod
    fun listModelPacks(call: PluginCall) {
        val arr = JSArray()
        for (spec in ModelPackCatalog.ALL) {
            val ready = downloader.isPackReady(spec.id)
            val bytes = downloader.getDownloadedBytes(spec.id)
            arr.put(JSObject().apply {
                put("id", spec.id)
                put("name", spec.name)
                put("script", spec.script)
                put("runtime", spec.runtime)
                put("sizeMb", spec.sizeMb)
                put("chargingOnly", spec.chargingOnly)
                put("status", if (ready) "ready" else "not_downloaded")
                put("downloadedBytes", bytes)
            })
        }
        call.resolve(JSObject().apply {
            put("supported", true)
            put("packs", arr)
            put("denoiseMode", denoiser.getMode())
        })
    }

    @PluginMethod
    fun downloadModelPack(call: PluginCall) {
        val id = call.getString("id") ?: return call.reject("Missing model pack id")
        if (ModelPackCatalog.find(id) == null) return call.resolve(
            JSObject().put("ok", false).put("reason", "Unknown model pack: $id")
        )
        call.resolve(JSObject().put("ok", true).put("started", true))

        scope.launch {
            val emitProgress = { obj: JSObject ->
                mainHandler.post { notifyListeners("modelDownloadProgress", obj) }
            }
            emitProgress(JSObject().apply {
                put("id", id)
                put("percent", 0)
                put("status", "downloading")
                put("downloadedBytes", 0L)
            })
            val result = downloader.downloadPack(id) { pct, dlBytes, totalBytes, fileName ->
                emitProgress(JSObject().apply {
                    put("id", id)
                    put("percent", pct)
                    put("status", if (pct >= 100) "ready" else "downloading")
                    put("downloadedBytes", dlBytes)
                    put("totalBytes", totalBytes)
                    put("fileName", fileName)
                })
            }
            if (result.isFailure) {
                val msg = result.exceptionOrNull()?.message ?: "Download failed"
                emitProgress(JSObject().apply {
                    put("id", id)
                    put("percent", 0)
                    put("status", "error")
                    put("error", msg)
                })
            }
        }
    }

    @PluginMethod
    fun cancelModelDownload(call: PluginCall) {
        val id = call.getString("id") ?: return call.resolve(JSObject().put("ok", false))
        downloader.cancelDownload(id)
        call.resolve(JSObject().put("ok", true))
    }

    @PluginMethod
    fun deleteModelPack(call: PluginCall) {
        val id = call.getString("id") ?: return call.resolve(JSObject().put("ok", false))
        if (ModelPackCatalog.find(id) == null) return call.resolve(JSObject().put("ok", false))
        if (id == "gtcrn-denoise" && denoiser.getMode() == "light") denoiser.setMode("off")
        if (id == "dpdfnet-denoise" && denoiser.getMode() == "studio") denoiser.setMode("off")
        val isAsrOrVad = id != "gtcrn-denoise" && id != "dpdfnet-denoise"
        if (isAsrOrVad) asrWorker.stop()
        scope.launch {
            val deleted = if (isAsrOrVad) {
                if (id == "silero-vad") asrWorker.releaseVad() else asrWorker.releaseRecognizer()
                LookaheadAsrWorker.asrMutex.withLock {
                    runCatching { downloader.deletePack(id) }.getOrDefault(false)
                }
            } else {
                runCatching { downloader.deletePack(id) }.getOrDefault(false)
            }
            call.resolve(JSObject().put("ok", deleted))
        }
    }

    @PluginMethod
    fun setDenoiseMode(call: PluginCall) {
        val mode = call.getString("mode") ?: "off"
        if (mode == "light" && !denoiser.isReady("light")) {
            return call.resolve(
                JSObject()
                    .put("ok", false)
                    .put("mode", "off")
                    .put("reason", "Download the GTCRN Speech Denoiser pack (0.5 MB) first.")
            )
        }
        if (mode == "studio" && !denoiser.isReady("studio")) {
            return call.resolve(
                JSObject()
                    .put("ok", false)
                    .put("mode", "off")
                    .put("reason", "Download the DPDFNet Studio Enhancer pack (8.4 MB) first.")
            )
        }
        val ok = denoiser.setMode(mode)
        if (ok) {
            com.vibeaudio.app.VibeServiceActions.denoiseResetHook?.invoke()
        }
        call.resolve(JSObject().put("ok", ok).put("mode", denoiser.getMode()))
    }

    @PluginMethod
    fun getCachedSrt(call: PluginCall) {
        val bookId = call.getString("bookId") ?: return call.resolve(JSObject().put("found", false))
        val chIdx = call.optIntSafe("chapterIndex", 0)
        scope.launch(Dispatchers.IO) {
            val file = asrWorker.cacheFile(bookId, chIdx)
            if (!file.exists()) return@launch call.resolve(JSObject().put("found", false))
            val text = runCatching { file.readText() }.getOrNull()
            if (text == null) call.resolve(JSObject().put("found", false))
            else call.resolve(JSObject().put("found", true).put("srt", text))
        }
    }

    @PluginMethod
    fun clearCachedSrt(call: PluginCall) {
        val bookId = call.getString("bookId") ?: return call.resolve(JSObject().put("cleared", false))
        val chIdx = call.optIntSafe("chapterIndex", 0)
        scope.launch {
            asrWorker.stop()
            val cleared = LookaheadAsrWorker.asrMutex.withLock {
                val removed = asrWorker.clearCache(bookId, chIdx)
                runCatching {
                    val prefs = context.getSharedPreferences("vibeaudio_overnight_srt", android.content.Context.MODE_PRIVATE)
                    val editor = prefs.edit()
                    val prefix = "offset_${bookId}_${chIdx}_"
                    prefs.all.keys.filter { it.startsWith(prefix) }.forEach { editor.remove(it) }
                    editor.apply()
                }
                runCatching { ragIndex.indexChapterCues(bookId, chIdx, emptyList()) }
                removed
            }
            call.resolve(JSObject().put("cleared", cleared))
        }
    }

    @PluginMethod
    fun startLookaheadSubtitles(call: PluginCall) {
        val bookId = call.getString("bookId") ?: return call.resolve(JSObject().put("ok", false).put("reason", "Missing bookId"))
        val chapterIndex = call.optIntSafe("chapterIndex", 0)
        val fileUri = call.getString("fileUri") ?: return call.resolve(JSObject().put("ok", false).put("reason", "Only local or offline-downloaded chapters support on-device AI subtitles."))
        val modelId = call.getString("modelId") ?: "whisper-base-en-hi"
        val lang = call.getString("lang") ?: "auto"
        val startMs = call.optLongSafe("startMs", 0L)
        val chapterOffsetMs = call.optLongSafe("chapterOffsetMs", 0L).coerceAtLeast(0L)
        val lookaheadSec = call.optIntSafe("lookaheadSec", 60)
        val keepRecognizerLoaded = call.getBoolean("keepRecognizerLoaded", false) ?: false
        val replaceExisting = call.getBoolean("replaceExisting", false) ?: false

        if (fileUri.startsWith("file://")) {
            if (com.vibeaudio.app.SafeUriResolver.resolveAllowedLocalFile(context, fileUri) == null) {
                return call.resolve(
                    JSObject()
                        .put("ok", false)
                        .put("reason", "File path is outside allowed VibeAudio offline media storage.")
                )
            }
        } else if (!fileUri.startsWith("content://")) {
            return call.resolve(
                JSObject()
                    .put("ok", false)
                    .put("reason", "Download this chapter offline first (or play a local file) for on-device AI subtitles.")
            )
        }
        if (!downloader.isPackReady(modelId)) {
            return call.resolve(
                JSObject()
                    .put("ok", false)
                    .put("reason", "Download '$modelId' in Model Packs first.")
            )
        }

        asrWorker.start(
            bookId = bookId,
            chapterIndex = chapterIndex,
            fileUri = fileUri,
            modelId = modelId,
            lang = lang,
            startMs = startMs,
            lookaheadSec = lookaheadSec,
            keepRecognizerLoaded = keepRecognizerLoaded,
            chapterOffsetMs = chapterOffsetMs,
            replaceExisting = replaceExisting,
            onCue = { index, cueStart, cueEnd, text ->
                val obj = JSObject().apply {
                    put("bookId", bookId)
                    put("chapterIndex", chapterIndex)
                    put("index", index)
                    put("startMs", cueStart)
                    put("endMs", cueEnd)
                    put("text", text)
                }
                mainHandler.post { notifyListeners("subtitleCue", obj) }
            },
            onStatus = { status, message ->
                val obj = JSObject().apply {
                    put("bookId", bookId)
                    put("chapterIndex", chapterIndex)
                    put("status", status)
                    put("message", message)
                }
                mainHandler.post { notifyListeners("subtitleStatus", obj) }
            }
        )
        call.resolve(JSObject().put("ok", true))
    }

    @PluginMethod
    fun stopLookaheadSubtitles(call: PluginCall) {
        asrWorker.stop()
        call.resolve(JSObject().put("ok", true))
    }

    @PluginMethod
    fun releaseAsrMemory(call: PluginCall) {
        asrWorker.stop()
        scope.launch {
            asrWorker.releaseRecognizer()
        }
        call.resolve(JSObject().put("ok", true))
    }

    @PluginMethod
    fun indexBookCues(call: PluginCall) {
        val bookId = call.getString("bookId") ?: return call.reject("Missing bookId")
        val chapterIndex = call.optIntSafe("chapterIndex", 0)
        val rawCues = call.getArray("cues") ?: return call.resolve(JSObject().put("indexed", 0))
        val rows = mutableListOf<RagCueRow>()
        for (i in 0 until rawCues.length()) {
            val obj = rawCues.optJSONObject(i) ?: continue
            rows.add(
                RagCueRow(
                    chapterIndex = chapterIndex,
                    startMs = obj.optLong("startMs", 0L),
                    endMs = obj.optLong("endMs", 0L),
                    text = obj.optString("text", "")
                )
            )
        }
        scope.launch {
            try {
                ragIndex.indexChapterCues(bookId, chapterIndex, rows)
                call.resolve(JSObject().put("indexed", rows.size))
            } catch (e: Throwable) {
                call.reject("Index error: ${e.message ?: e.javaClass.simpleName}")
            }
        }
    }

    @PluginMethod
    fun querySpoilerFreeRag(call: PluginCall) {
        val bookId = call.getString("bookId") ?: return call.reject("Missing bookId")
        val maxChapter = call.optIntSafe("maxChapterIndex", 0)
        val maxPosMs = call.optLongSafe("maxPositionMs", 0L)
        val query = call.getString("query") ?: ""
        val limit = call.optIntSafe("limit", 6)

        scope.launch {
            try {
                val totalIndexed = ragIndex.countIndexedCues(bookId)
                val hits = ragIndex.searchSpoilerFree(bookId, maxChapter, maxPosMs, query, limit)
                val arr = JSArray()
                hits.forEach { h ->
                    arr.put(JSObject().apply {
                        put("chapterIndex", h.chapterIndex)
                        put("startMs", h.startMs)
                        put("endMs", h.endMs)
                        put("text", h.text)
                    })
                }
                val answer = when {
                    totalIndexed == 0 -> "No transcript indexed yet for this book. Import a .srt file or run Live AI Subtitles first."
                    hits.isEmpty() -> "No matches found strictly before your current position (spoiler-guarded)."
                    else -> "Found ${hits.size} spoiler-free moment${if (hits.size == 1) "" else "s"} from earlier playback."
                }
                call.resolve(JSObject().apply {
                    put("supported", true)
                    put("totalIndexed", totalIndexed)
                    put("answer", answer)
                    put("hits", arr)
                })
            } catch (e: Throwable) {
                call.reject("Search error: ${e.message ?: e.javaClass.simpleName}")
            }
        }
    }

    @androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)
    override fun handleOnDestroy() {
        asrWorker.release()
        synchronized(denoiserLock) {
            isPluginAlive = false
            // Keep activeDenoiser alive if Media3AudioService is still running in the background;
            // Media3AudioService.onDestroy() will release it under the same lock when playback exits.
            if (com.vibeaudio.app.Media3AudioService.instance == null) {
                denoiser.release()
                activeDenoiser = null
            }
        }
        scope.cancel()
        super.handleOnDestroy()
    }

    companion object {
        val denoiserLock = Any()
        @Volatile var activeDenoiser: NeuralDenoiserEngine? = null
        @Volatile var isPluginAlive: Boolean = false
    }
}
