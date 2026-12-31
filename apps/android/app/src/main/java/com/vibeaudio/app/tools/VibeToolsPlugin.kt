package com.vibeaudio.app.tools

import android.content.ClipData
import android.content.Intent
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.StatFs
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.work.Constraints
import androidx.work.Data
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import com.arthenica.ffmpegkit.FFmpegKit
import com.arthenica.ffmpegkit.ReturnCode
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.vibeaudio.app.optIntSafe
import com.vibeaudio.app.optLongSafe
import com.vibeaudio.app.SafeUriResolver
import com.vibeaudio.app.ai.OvernightSrtWorker
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import java.io.File
import java.util.Locale
import java.util.UUID
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Hardened native power tools bridge:
 * - Audio Clip Export (`executeWithArguments`, `SafeUriResolver`, `StatFs`, main-thread chooser)
 * - Single-flight Batch MP3 -> Opus Storage Saver
 * - Single-flight USB / SAF Incremental Backup
 * - Safe In-App Tag Editor
 * - Hardened Tokenized LAN/VLC HTTP 206 Range Stream Server
 * - WorkManager Overnight `.srt` Batch Pre-Gen
 */
@CapacitorPlugin(name = "VibeTools")
class VibeToolsPlugin : Plugin() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val mainHandler = Handler(Looper.getMainLooper())
    private val opusRunning = AtomicBoolean(false)
    private val usbRunning = AtomicBoolean(false)
    private lateinit var opusWorker: OpusBatchWorker
    private lateinit var usbWorker: UsbBackupWorker
    private lateinit var tagEditor: AudioTagEditor
    private var castServer: LocalCastHttpServer? = null

    override fun load() {
        super.load()
        opusWorker = OpusBatchWorker(context)
        usbWorker = UsbBackupWorker(context)
        tagEditor = AudioTagEditor(context)
    }

    private fun clipsDir(): File = File(context.cacheDir, "clips").apply { mkdirs() }

    private fun fmtSec(ms: Long): String = String.format(Locale.US, "%.2f", (ms.coerceAtLeast(0L)) / 1000.0)

    private fun hasFreeSpace(dir: File, minBytes: Long): Boolean {
        return try {
            StatFs(dir.absolutePath).availableBytes > minBytes
        } catch (_: Throwable) {
            true
        }
    }

    private fun resolveReadablePath(uriStr: String): Pair<String, File?>? {
        val uri = Uri.parse(uriStr)
        return when (uri.scheme?.lowercase()) {
            "file" -> {
                val safe = SafeUriResolver.resolveAllowedLocalFile(context, uriStr) ?: return null
                safe.absolutePath to null
            }
            "content" -> {
                if (uri.authority == "${context.packageName}.fileprovider") return null
                if (!SafeUriResolver.isUnderPersistedSafTree(context, uri, requireWrite = false)) return null
                val dir = clipsDir()
                val estLen = runCatching {
                    context.contentResolver.openAssetFileDescriptor(uri, "r")?.use { it.length } ?: 0L
                }.getOrDefault(0L)
                if (estLen > MAX_CLIP_COPY_BYTES) return null
                if (estLen > 0L && !hasFreeSpace(dir, estLen + 8L * 1024 * 1024)) return null
                val tmp = File(dir, "in_${UUID.randomUUID()}.audio")
                val copied = try {
                    var totalCopied = 0L
                    context.contentResolver.openInputStream(uri)?.use { input ->
                        tmp.outputStream().use { out ->
                            val buf = ByteArray(64 * 1024)
                            while (true) {
                                val read = input.read(buf)
                                if (read <= 0) break
                                totalCopied += read
                                if (totalCopied > MAX_CLIP_COPY_BYTES) {
                                    throw IllegalStateException("Source exceeds 1.5 GB safe clip cache limit.")
                                }
                                out.write(buf, 0, read)
                            }
                            out.flush()
                        }
                    }
                    tmp.exists() && totalCopied > 0L
                } catch (_: Throwable) {
                    false
                }
                if (!copied) {
                    tmp.delete()
                    null
                } else {
                    tmp.absolutePath to tmp
                }
            }
            else -> null
        }
    }

    @PluginMethod
    fun exportAudioClip(call: PluginCall) {
        val fileUri = call.getString("fileUri") ?: return call.resolve(
            JSObject().put("ok", false).put("reason", "Missing audio file URI.")
        )
        val startMs = call.optLongSafe("startMs", 0L).coerceAtLeast(0L)
        val requestedEndMs = call.optLongSafe("endMs", startMs + 15_000L)
        val durationMs = (requestedEndMs - startMs).coerceIn(1_000L, 60_000L)
        val format = if (call.getString("format") == "opus") "opus" else "m4a"
        val shareNow = call.getBoolean("share", true) ?: true

        val lowerUri = fileUri.lowercase(Locale.ROOT)
        if (!lowerUri.startsWith("file://") && !lowerUri.startsWith("content://")) {
            return call.resolve(
                JSObject().put("ok", false).put("reason", "Download this chapter offline or open a local file to export audio clips.")
            )
        }
        scope.launch {
            var tempInput: File? = null
            var outFile: File? = null
            try {
                val resolved = resolveReadablePath(fileUri)
                    ?: return@launch call.resolve(
                        JSObject().put("ok", false).put("reason", "Could not read audio source file.")
                    )
                val inputPath = resolved.first
                tempInput = resolved.second
                val safeName = "vibeaudio_clip_${UUID.randomUUID()}.$format"
                val outTarget = File(clipsDir(), safeName)
                outFile = outTarget

                val args = if (format == "opus") {
                    arrayOf(
                        "-y", "-protocol_whitelist", "file",
                        "-ss", fmtSec(startMs), "-t", fmtSec(durationMs),
                        "-i", inputPath,
                        "-vn", "-map_metadata", "-1",
                        "-c:a", "libopus", "-b:a", "64k", "-vbr", "on",
                        outTarget.absolutePath
                    )
                } else {
                    arrayOf(
                        "-y", "-protocol_whitelist", "file",
                        "-ss", fmtSec(startMs), "-t", fmtSec(durationMs),
                        "-i", inputPath,
                        "-vn", "-map_metadata", "-1",
                        "-c:a", "aac", "-b:a", "96k", "-movflags", "+faststart",
                        outTarget.absolutePath
                    )
                }

                val session = FFmpegKit.executeWithArguments(args)
                if (!ReturnCode.isSuccess(session.returnCode) || !outTarget.exists() || outTarget.length() == 0L) {
                    outTarget.delete()
                    return@launch call.resolve(
                        JSObject().put("ok", false).put("reason", "Clip export failed (FFmpeg rc=${session.returnCode}).")
                    )
                }

                if (shareNow) {
                    val shareUri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", outTarget)
                    val mime = if (format == "opus") "audio/ogg" else "audio/mp4"
                    val shareIntent = Intent(Intent.ACTION_SEND).apply {
                        type = mime
                        putExtra(Intent.EXTRA_STREAM, shareUri)
                        clipData = ClipData.newRawUri("", shareUri)
                        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    }
                    val chooser = Intent.createChooser(shareIntent, "Share audio clip").apply {
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    }
                    mainHandler.post {
                        runCatching { context.startActivity(chooser) }
                    }
                }

                call.resolve(
                    JSObject().apply {
                        put("ok", true)
                        put("fileUri", Uri.fromFile(outTarget).toString())
                        put("sizeBytes", outTarget.length())
                        put("durationMs", durationMs)
                        put("format", format)
                    }
                )
            } catch (e: Throwable) {
                runCatching { outFile?.delete() }
                call.resolve(
                    JSObject().put("ok", false).put("reason", "Clip export failed: ${e.message ?: e.javaClass.simpleName}")
                )
            } finally {
                tempInput?.delete()
            }
        }
    }

    @PluginMethod
    fun convertMp3ToOpus(call: PluginCall) {
        val folderUri = call.getString("folderUri") ?: return call.resolve(
            JSObject().put("ok", false).put("reason", "Pick a local audiobook folder first.")
        )
        if (!opusRunning.compareAndSet(false, true)) {
            return call.resolve(JSObject().put("ok", false).put("reason", "An Opus conversion is already running."))
        }
        val bitrate = call.optIntSafe("bitrateKbps", 32)
        val keepOriginals = call.getBoolean("keepOriginals", true) ?: true
        val minBattery = call.optIntSafe("minBatteryPct", 25)
        val preserveCovers = call.getBoolean("preserveCovers", true) ?: true

        call.resolve(JSObject().put("ok", true).put("started", true))
        scope.launch {
            try {
                val result = opusWorker.run(folderUri, bitrate, keepOriginals, minBattery, preserveCovers) { idx, total, name, saved, status ->
                    val obj = JSObject().apply {
                        put("index", idx)
                        put("total", total)
                        put("fileName", name)
                        put("savedBytes", saved)
                        put("status", status)
                    }
                    mainHandler.post { notifyListeners("opusProgress", obj) }
                }
                val doneObj = JSObject().apply {
                    put("status", "finished")
                    put("converted", result.converted)
                    put("skipped", result.skipped)
                    put("failed", result.failed)
                    put("savedBytes", result.savedBytes)
                    if (result.stoppedReason != null) put("reason", result.stoppedReason)
                }
                mainHandler.post { notifyListeners("opusProgress", doneObj) }
            } finally {
                opusRunning.set(false)
            }
        }
    }

    @PluginMethod
    fun cancelOpusBatch(call: PluginCall) {
        opusWorker.cancel()
        call.resolve(JSObject().put("ok", true))
    }

    @PluginMethod
    fun runUsbBackup(call: PluginCall) {
        val rootUri = call.getString("rootUri") ?: return call.resolve(
            JSObject().put("ok", false).put("reason", "Select a source library folder.")
        )
        val targetUri = call.getString("targetUri") ?: return call.resolve(
            JSObject().put("ok", false).put("reason", "Select a USB/backup destination folder.")
        )
        if (!usbRunning.compareAndSet(false, true)) {
            return call.resolve(JSObject().put("ok", false).put("reason", "A USB backup is already running."))
        }
        val backupJson = call.getString("backupJson")

        call.resolve(JSObject().put("ok", true).put("started", true))
        scope.launch {
            try {
                val res = usbWorker.run(rootUri, targetUri, backupJson) { copied, skipped, fileName, bytes ->
                    val obj = JSObject().apply {
                        put("status", "running")
                        put("copied", copied)
                        put("skipped", skipped)
                        put("fileName", fileName)
                        put("copiedBytes", bytes)
                    }
                    mainHandler.post { notifyListeners("usbBackupProgress", obj) }
                }
                val doneObj = JSObject().apply {
                    put("status", "finished")
                    put("copied", res.copied)
                    put("skipped", res.skipped)
                    put("failed", res.failed)
                    put("copiedBytes", res.copiedBytes)
                    if (res.stoppedReason != null) put("reason", res.stoppedReason)
                }
                mainHandler.post { notifyListeners("usbBackupProgress", doneObj) }
            } finally {
                usbRunning.set(false)
            }
        }
    }

    @PluginMethod
    fun cancelUsbBackup(call: PluginCall) {
        usbWorker.cancel()
        call.resolve(JSObject().put("ok", true))
    }

    @PluginMethod
    fun editAudioTags(call: PluginCall) {
        val uri = call.getString("uri") ?: return call.resolve(
            JSObject().put("ok", false).put("reason", "Missing local file URI.")
        )
        val title = call.getString("title") ?: ""
        val author = call.getString("author") ?: ""
        val narrator = call.getString("narrator")
        val series = call.getString("series")
        val year = call.getString("year")
        val comment = call.getString("comment")

        scope.launch {
            val res = tagEditor.writeTags(uri, title, author, narrator, series, year, comment)
            if (res.isSuccess) {
                call.resolve(JSObject().put("ok", true))
            } else {
                call.resolve(
                    JSObject()
                        .put("ok", false)
                        .put("reason", res.exceptionOrNull()?.message ?: "Unable to update audio tags")
                )
            }
        }
    }

    @Synchronized
    @PluginMethod
    fun startCastServer(call: PluginCall) {
        val fileUri = call.getString("fileUri") ?: return call.resolve(
            JSObject().put("ok", false).put("reason", "Open a local or offline-downloaded chapter to stream over LAN.")
        )
        val lower = fileUri.lowercase(Locale.ROOT)
        if (lower.startsWith("file://") && SafeUriResolver.resolveAllowedLocalFile(context, fileUri) == null) {
            return call.resolve(JSObject().put("ok", false).put("reason", "File path is outside app audiobook storage."))
        }
        if (!lower.startsWith("file://") && !lower.startsWith("content://")) {
            return call.resolve(
                JSObject().put("ok", false).put("reason", "Download chapter offline first to stream locally.")
            )
        }
        val mime = call.getString("mimeType") ?: "audio/mpeg"
        stopCastServerInternal()
        var srv: LocalCastHttpServer? = null
        try {
            srv = LocalCastHttpServer(context.applicationContext, fileUri, mime)
            srv.start(5000, true)
            val streamUrl = srv.buildStreamUrl()
                ?: run {
                    srv.stop()
                    return call.resolve(JSObject().put("ok", false).put("reason", "Connect to Wi-Fi LAN first to start local stream."))
                }
            castServer = srv
            call.resolve(JSObject().put("ok", true).put("url", streamUrl))
        } catch (e: Throwable) {
            runCatching { srv?.stop() }
            call.resolve(JSObject().put("ok", false).put("reason", e.message ?: "Could not start LAN stream server"))
        }
    }

    @Synchronized
    @PluginMethod
    fun stopCastServer(call: PluginCall) {
        stopCastServerInternal()
        call.resolve(JSObject().put("ok", true))
    }

    @Synchronized
    private fun stopCastServerInternal() {
        try { castServer?.stop() } catch (_: Throwable) {}
        castServer = null
    }

    @PluginMethod
    fun scheduleOvernightSrt(call: PluginCall) {
        val bookId = call.getString("bookId") ?: return call.resolve(JSObject().put("ok", false).put("reason", "Missing bookId"))
        val chapterIndex = call.optIntSafe("chapterIndex", 0)
        val fileUri = call.getString("fileUri") ?: return call.resolve(JSObject().put("ok", false).put("reason", "Local/offline file required."))
        val modelId = call.getString("modelId") ?: "whisper-base-en-hi"
        val lang = call.getString("lang") ?: "auto"
        val maxSec = call.optIntSafe("maxSec", 900).coerceIn(30, 1800)
        val startOffsetMs = call.optLongSafe("startOffsetMs", 0L).coerceAtLeast(0L)

        val lower = fileUri.lowercase(Locale.ROOT)
        if (!lower.startsWith("file://") && !lower.startsWith("content://")) {
            return call.resolve(JSObject().put("ok", false).put("reason", "Download this chapter offline first."))
        }
        if (lower.startsWith("file://") && SafeUriResolver.resolveAllowedLocalFile(context, fileUri) == null) {
            return call.resolve(JSObject().put("ok", false).put("reason", "File path is outside app audiobook storage."))
        }
        // Reset persisted offset when replacing scheduled job so changed model/lang/fileUri starts cleanly
        context.getSharedPreferences("vibeaudio_overnight_srt", android.content.Context.MODE_PRIVATE)
            .edit()
            .remove("offset_${bookId}_${chapterIndex}_${modelId}_${lang}")
            .apply()

        val input = Data.Builder()
            .putString(OvernightSrtWorker.KEY_BOOK_ID, bookId)
            .putInt(OvernightSrtWorker.KEY_CHAPTER_INDEX, chapterIndex)
            .putString(OvernightSrtWorker.KEY_FILE_URI, fileUri)
            .putString(OvernightSrtWorker.KEY_MODEL_ID, modelId)
            .putString(OvernightSrtWorker.KEY_LANG, lang)
            .putInt(OvernightSrtWorker.KEY_MAX_SEC, maxSec)
            .putLong(OvernightSrtWorker.KEY_START_OFFSET_MS, startOffsetMs)
            .build()

        val constraints = Constraints.Builder()
            .setRequiresCharging(true)
            .setRequiresBatteryNotLow(true)
            .setRequiredNetworkType(NetworkType.NOT_REQUIRED)
            .build()

        val req = OneTimeWorkRequestBuilder<OvernightSrtWorker>()
            .setInputData(input)
            .setConstraints(constraints)
            .build()

        WorkManager.getInstance(context)
            .enqueueUniqueWork("srt_${bookId}_$chapterIndex", ExistingWorkPolicy.REPLACE, req)

        call.resolve(JSObject().put("ok", true))
    }

    @PluginMethod
    fun getOvernightSrtStatus(call: PluginCall) {
        val bookId = call.getString("bookId") ?: return call.resolve(JSObject().put("state", "none"))
        val chapterIndex = call.optIntSafe("chapterIndex", 0)
        try {
            val future = WorkManager.getInstance(context).getWorkInfosForUniqueWork("srt_${bookId}_$chapterIndex")
            future.addListener({
                try {
                    val info = future.get().firstOrNull()
                    if (info == null) {
                        call.resolve(JSObject().put("state", "none"))
                    } else {
                        call.resolve(JSObject().put("state", info.state.name.lowercase(Locale.ROOT)))
                    }
                } catch (_: Throwable) {
                    call.resolve(JSObject().put("state", "none"))
                }
            }, ContextCompat.getMainExecutor(context))
        } catch (_: Throwable) {
            call.resolve(JSObject().put("state", "none"))
        }
    }

    @PluginMethod
    fun cancelOvernightSrt(call: PluginCall) {
        val bookId = call.getString("bookId") ?: return call.resolve(JSObject().put("ok", false))
        val chapterIndex = call.optIntSafe("chapterIndex", 0)
        WorkManager.getInstance(context).cancelUniqueWork("srt_${bookId}_$chapterIndex")
        val prefs = context.getSharedPreferences("vibeaudio_overnight_srt", android.content.Context.MODE_PRIVATE)
        val prefix = "offset_${bookId}_${chapterIndex}_"
        val edit = prefs.edit()
        for (k in prefs.all.keys) {
            if (k.startsWith(prefix)) edit.remove(k)
        }
        edit.apply()
        call.resolve(JSObject().put("ok", true))
    }

    private fun pruneExportsDir(dir: File) {
        val now = System.currentTimeMillis()
        val files = dir.listFiles()?.filter { it.isFile }?.sortedByDescending { it.lastModified() } ?: return
        files.forEachIndexed { idx, file ->
            val ageMs = now - file.lastModified()
            if (ageMs > 24L * 60L * 60L * 1000L || idx >= 5) {
                runCatching { file.delete() }
            }
        }
    }

    private fun exportsDir(): File = File(context.cacheDir, "exports").apply { mkdirs() }

    @PluginMethod
    fun saveAndShareFile(call: PluginCall) {
        val rawName = call.getString("filename") ?: return call.resolve(JSObject().put("ok", false).put("reason", "Missing filename."))
        val mimeType = call.getString("mimeType") ?: "application/octet-stream"
        val base64Data = call.getString("base64") ?: return call.resolve(JSObject().put("ok", false).put("reason", "Missing file data."))

        val allowedMimes = setOf(
            "image/png",
            "image/jpeg",
            "application/json",
            "application/xml",
            "text/xml",
            "text/plain",
            "application/x-subrip"
        )
        if (mimeType !in allowedMimes) {
            return call.resolve(JSObject().put("ok", false).put("reason", "Unsupported export file type."))
        }
        if (rawName.contains('/') || rawName.contains('\\') || rawName.contains("..")) {
            return call.resolve(JSObject().put("ok", false).put("reason", "Invalid filename."))
        }
        if (base64Data.length > 16 * 1024 * 1024) {
            return call.resolve(JSObject().put("ok", false).put("reason", "Export file exceeds 12 MB limit."))
        }
        val safeName = rawName.replace(Regex("[^a-zA-Z0-9._-]"), "_").take(96).ifBlank { "vibeaudio_export" }

        scope.launch {
            try {
                val bytes = android.util.Base64.decode(base64Data, android.util.Base64.DEFAULT)
                if (bytes.isEmpty() || bytes.size > 12 * 1024 * 1024) {
                    return@launch call.resolve(JSObject().put("ok", false).put("reason", "Invalid export size."))
                }
                val dir = exportsDir()
                pruneExportsDir(dir)
                if (!hasFreeSpace(dir, bytes.size.toLong() + 4L * 1024 * 1024)) {
                    return@launch call.resolve(JSObject().put("ok", false).put("reason", "Not enough free storage to export."))
                }
                val outFile = File(dir, safeName)
                outFile.writeBytes(bytes)
                val shareUri = androidx.core.content.FileProvider.getUriForFile(
                    context,
                    "${context.packageName}.fileprovider",
                    outFile
                )
                val shareIntent = android.content.Intent(android.content.Intent.ACTION_SEND).apply {
                    type = mimeType
                    putExtra(android.content.Intent.EXTRA_STREAM, shareUri)
                    clipData = android.content.ClipData.newRawUri("", shareUri)
                    addFlags(android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
                val chooser = android.content.Intent.createChooser(shareIntent, "Share or Save $safeName").apply {
                    addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK or android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
                mainHandler.post {
                    runCatching { context.startActivity(chooser) }
                }
                call.resolve(JSObject().put("ok", true).put("uri", shareUri.toString()).put("sizeBytes", bytes.size))
            } catch (e: Throwable) {
                call.resolve(JSObject().put("ok", false).put("reason", e.message ?: "Export failed."))
            }
        }
    }

    @PluginMethod
    fun getTaskerSecurity(call: PluginCall) {
        val prefs = context.getSharedPreferences(com.vibeaudio.app.VibeServiceActions.AUTO_PREFS, android.content.Context.MODE_PRIVATE)
        call.resolve(JSObject().apply {
            put("hasToken", prefs.getString("tasker_token", "").orEmpty().trim().isNotEmpty())
            put("requireTokenForAll", prefs.getBoolean("tasker_require_token", true))
        })
    }

    @PluginMethod
    fun setTaskerSecurity(call: PluginCall) {
        val token = call.getString("token")
        val requireAll = call.getBoolean("requireTokenForAll")
        val prefs = context.getSharedPreferences(com.vibeaudio.app.VibeServiceActions.AUTO_PREFS, android.content.Context.MODE_PRIVATE).edit()
        if (token != null) {
            val clean = token.trim()
            if (clean.isEmpty()) prefs.remove("tasker_token") else prefs.putString("tasker_token", clean)
        }
        if (requireAll != null) prefs.putBoolean("tasker_require_token", requireAll)
        prefs.apply()
        call.resolve(JSObject().put("ok", true))
    }

    companion object {
        private const val MAX_CLIP_COPY_BYTES = 1536L * 1024L * 1024L
    }

    override fun handleOnDestroy() {
        opusWorker.cancel()
        usbWorker.cancel()
        stopCastServerInternal()
        scope.cancel()
        super.handleOnDestroy()
    }
}
