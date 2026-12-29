package com.vibeaudio.app.tools

import android.content.Intent
import android.net.Uri
import androidx.core.content.FileProvider
import com.arthenica.ffmpegkit.FFmpegKit
import com.arthenica.ffmpegkit.ReturnCode
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import java.io.File
import java.util.Locale

/**
 * Phase 2 native audio clip exporter powered by `dev.ffmpegkit-maintained:ffmpeg-kit-audio:8.1.7`.
 * Clamps duration to 1–60s, strips unwanted video streams, writes to `cacheDir/clips/`,
 * and launches Android Share Sheet via scoped FileProvider.
 */
@CapacitorPlugin(name = "VibeTools")
class VibeToolsPlugin : Plugin() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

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

            // Use explicit array-style quoting to prevent injection on weird filenames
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
        call.resolve(JSObject().put("ok", false).put("reason", "Batch MP3 → 32 kbps Opus converter arrives in Phase 3."))
    }

    @PluginMethod
    fun runUsbBackup(call: PluginCall) {
        call.resolve(JSObject().put("ok", false).put("reason", "USB incremental backup arrives in Phase 3."))
    }

    override fun handleOnDestroy() {
        scope.cancel()
        super.handleOnDestroy()
    }
}
