package com.vibeaudio.app.tools

import android.content.Intent
import android.net.Uri
import android.os.Handler
import android.os.Looper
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
import com.vibeaudio.app.ai.OvernightSrtWorker
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import java.io.File
import java.util.Locale

/**
 * Phase 2 + Phase 3 native power tools bridge:
 * - Audio Clip Export (1–60s .m4a / .opus via `ffmpeg-kit-audio:8.1.7`)
 * - Batch MP3 -> Opus Storage Saver (battery guard + duration verification)
 * - USB / Secondary SAF Incremental Backup (skips unchanged files + backup JSON snapshot)
 * - In-App Tag Editor (`jaudiotagger-android:2.3.14`)
 * - Tokenized LAN/Cast HTTP 206 Range Stream Server (`nanohttpd:2.3.1`)
 * - WorkManager Overnight Full-Chapter `.srt` Pre-Gen (`requiresCharging = true`)
 */
@CapacitorPlugin(name = "VibeTools")
class VibeToolsPlugin : Plugin() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val mainHandler = Handler(Looper.getMainLooper())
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

    private fun resolveReadablePath(uriStr: String): Pair<String, File?>? {
        val uri = Uri.parse(uriStr)
        return when (uri.scheme?.lowercase()) {
            "file" -> {
                val p = uri.path ?: return null
                if (!File(p).exists()) null else p to null
            }
            "content" -> {
                val tmp = File(clipsDir(), "in_${System.currentTimeMillis()}.audio")
                val copied = try {
                    context.contentResolver.openInputStream(uri)?.use { input ->
                        tmp.outputStream().use { out -> input.copyTo(out) }
                    }
                    tmp.exists() && tmp.length() > 0L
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
        val startMs = (call.getLong("startMs") ?: 0L).coerceAtLeast(0L)
        val requestedEndMs = call.getLong("endMs") ?: (startMs + 15_000L)
        val durationMs = (requestedEndMs - startMs).coerceIn(1_000L, 60_000L)
        val format = if (call.getString("format") == "opus") "opus" else "m4a"
        val shareNow = call.getBoolean("share", true) ?: true

        if (!fileUri.startsWith("file://") && !fileUri.startsWith("content://")) {
            return call.resolve(
                JSObject().put("ok", false).put("reason", "Download this chapter offline or open a local file to export audio clips.")
            )
        }

        scope.launch {
            val resolved = resolveReadablePath(fileUri)
            if (resolved == null) {
                return@launch call.resolve(
                    JSObject().put("ok", false).put("reason", "Could not read audio source file.")
                )
            }
            val (inputPath, tempInput) = resolved
            val safeName = "vibeaudio_clip_${System.currentTimeMillis()}.$format"
            val outFile = File(clipsDir(), safeName)

            val codecArgs = if (format == "opus") {
                "-c:a libopus -b:a 64k -vbr on"
            } else {
                "-c:a aac -b:a 96k -movflags +faststart"
            }

            val escapedIn = inputPath.replace("\"", "\\\"")
            val escapedOut = outFile.absolutePath.replace("\"", "\\\"")
            val cmd = "-y -ss ${fmtSec(startMs)} -t ${fmtSec(durationMs)} -i \"$escapedIn\" -vn -map_metadata -1 $codecArgs \"$escapedOut\""

            val session = FFmpegKit.execute(cmd)
            tempInput?.delete()

            if (!ReturnCode.isSuccess(session.returnCode) || !outFile.exists() || outFile.length() == 0L) {
                outFile.delete()
                return@launch call.resolve(
                    JSObject().put("ok", false).put("reason", "Clip export failed (FFmpeg rc=${session.returnCode}).")
                )
            }

            if (shareNow) {
                val shareUri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", outFile)
                val mime = if (format == "opus") "audio/ogg" else "audio/mp4"
                val shareIntent = Intent(Intent.ACTION_SEND).apply {
                    type = mime
                    putExtra(Intent.EXTRA_STREAM, shareUri)
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
                val chooser = Intent.createChooser(shareIntent, "Share audio clip").apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                context.startActivity(chooser)
            }

            call.resolve(
                JSObject().apply {
                    put("ok", true)
                    put("fileUri", Uri.fromFile(outFile).toString())
                    put("sizeBytes", outFile.length())
                    put("durationMs", durationMs)
                    put("format", format)
                }
            )
        }
    }

    @PluginMethod
    fun convertMp3ToOpus(call: PluginCall) {
        val folderUri = call.getString("folderUri") ?: return call.resolve(
            JSObject().put("ok", false).put("reason", "Pick a local audiobook folder first.")
        )
        val bitrate = call.getInt("bitrateKbps", 32) ?: 32
        val keepOriginals = call.getBoolean("keepOriginals", true) ?: true
        val minBattery = call.getInt("minBatteryPct", 25) ?: 25
        val preserveCovers = call.getBoolean("preserveCovers", true) ?: true

        call.resolve(JSObject().put("ok", true).put("started", true))
        scope.launch {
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
        val backupJson = call.getString("backupJson")

        call.resolve(JSObject().put("ok", true).put("started", true))
        scope.launch {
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

    @PluginMethod
    fun startCastServer(call: PluginCall) {
        val fileUri = call.getString("fileUri") ?: return call.resolve(
            JSObject().put("ok", false).put("reason", "Open a local or offline-downloaded chapter to stream over LAN.")
        )
        if (!fileUri.startsWith("file://") && !fileUri.startsWith("content://")) {
            return call.resolve(
                JSObject().put("ok", false).put("reason", "Download chapter offline first to stream locally.")
            )
        }
        val mime = call.getString("mimeType") ?: "audio/mpeg"
        stopCastServerInternal()
        try {
            val srv = LocalCastHttpServer(context, fileUri, mime)
            srv.start(5000, false)
            castServer = srv
            call.resolve(
                JSObject()
                    .put("ok", true)
                    .put("url", srv.buildStreamUrl())
            )
        } catch (e: Throwable) {
            call.resolve(
                JSObject().put("ok", false).put("reason", e.message ?: "Could not start LAN stream server")
            )
        }
    }

    @PluginMethod
    fun stopCastServer(call: PluginCall) {
        stopCastServerInternal()
        call.resolve(JSObject().put("ok", true))
    }

    private fun stopCastServerInternal() {
        try { castServer?.stop() } catch (_: Throwable) {}
        castServer = null
    }

    @PluginMethod
    fun scheduleOvernightSrt(call: PluginCall) {
        val bookId = call.getString("bookId") ?: return call.resolve(JSObject().put("ok", false).put("reason", "Missing bookId"))
        val chapterIndex = call.getInt("chapterIndex", 0) ?: 0
        val fileUri = call.getString("fileUri") ?: return call.resolve(JSObject().put("ok", false).put("reason", "Local/offline file required."))
        val modelId = call.getString("modelId") ?: "whisper-base-en-hi"
        val lang = call.getString("lang") ?: "auto"
        val maxSec = call.getInt("maxSec", 900) ?: 900

        if (!fileUri.startsWith("file://") && !fileUri.startsWith("content://")) {
            return call.resolve(JSObject().put("ok", false).put("reason", "Download this chapter offline first."))
        }

        val input = Data.Builder()
            .putString(OvernightSrtWorker.KEY_BOOK_ID, bookId)
            .putInt(OvernightSrtWorker.KEY_CHAPTER_INDEX, chapterIndex)
            .putString(OvernightSrtWorker.KEY_FILE_URI, fileUri)
            .putString(OvernightSrtWorker.KEY_MODEL_ID, modelId)
            .putString(OvernightSrtWorker.KEY_LANG, lang)
            .putInt(OvernightSrtWorker.KEY_MAX_SEC, maxSec)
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

    override fun handleOnDestroy() {
        opusWorker.cancel()
        usbWorker.cancel()
        stopCastServerInternal()
        scope.cancel()
        super.handleOnDestroy()
    }
}
