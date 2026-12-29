package com.vibeaudio.app

import android.net.Uri
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.io.FileOutputStream

/**
 * Resumable OkHttp chapter downloader storing offline MP3/M4A/M4B files in app-private storage.
 * Zero WebView OPFS quota eviction risk.
 */
@CapacitorPlugin(name = "VibeDownloader")
class VibeDownloaderPlugin : Plugin() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val client = OkHttpClient.Builder().followRedirects(true).build()

    private fun bookDir(bookId: String): File {
        val safe = bookId.replace(Regex("[^a-zA-Z0-9._-]"), "_")
        return File(context.filesDir, "offline/$safe").apply { mkdirs() }
    }

    @PluginMethod
    fun enqueueChapter(call: PluginCall) {
        val bookId = call.getString("bookId") ?: return call.reject("Missing bookId")
        val chapterIndex = call.getInt("chapterIndex", 0) ?: 0
        val url = call.getString("url") ?: return call.reject("Missing url")
        val fileName = (call.getString("fileName") ?: "${bookId}_${chapterIndex}.mp3")
            .replace(Regex("[^a-zA-Z0-9._-]"), "_")

        call.resolve(JSObject().put("ok", true))

        scope.launch {
            val targetFile = File(bookDir(bookId), fileName)
            val partFile = File(bookDir(bookId), "$fileName.part")

            emitProgress(bookId, chapterIndex, 0, "downloading", null, null, null)
            try {
                val existingBytes = if (partFile.exists()) partFile.length() else 0L
                val reqBuilder = Request.Builder().url(url)
                if (existingBytes > 0L) {
                    reqBuilder.header("Range", "bytes=$existingBytes-")
                }
                client.newCall(reqBuilder.build()).execute().use { resp ->
                    if (!resp.isSuccessful && resp.code != 206) {
                        throw IllegalStateException("HTTP ${resp.code}")
                    }
                    val body = resp.body ?: throw IllegalStateException("Empty body")
                    val append = resp.code == 206 && existingBytes > 0L
                    val totalBytes = (if (append) existingBytes else 0L) + body.contentLength().coerceAtLeast(0L)
                    var written = if (append) existingBytes else 0L
                    var lastPct = -1

                    body.byteStream().use { input ->
                        FileOutputStream(partFile, append).use { output ->
                            val buf = ByteArray(16 * 1024)
                            while (true) {
                                val read = input.read(buf)
                                if (read == -1) break
                                output.write(buf, 0, read)
                                written += read
                                if (totalBytes > 0L) {
                                    val pct = ((written * 100L) / totalBytes).toInt().coerceIn(0, 99)
                                    if (pct != lastPct && pct % 5 == 0) {
                                        lastPct = pct
                                        emitProgress(bookId, chapterIndex, pct, "downloading", null, written, null)
                                    }
                                }
                            }
                        }
                    }

                    if (targetFile.exists()) targetFile.delete()
                    partFile.renameTo(targetFile)
                    emitProgress(bookId, chapterIndex, 100, "downloaded", Uri.fromFile(targetFile).toString(), targetFile.length(), null)
                }
            } catch (e: Exception) {
                emitProgress(bookId, chapterIndex, 0, "failed", null, null, e.message ?: "Download failed")
            }
        }
    }

    @PluginMethod
    fun deleteChapterFile(call: PluginCall) {
        val bookId = call.getString("bookId") ?: return call.resolve(JSObject().put("deleted", false))
        val chapterIndex = call.getInt("chapterIndex", 0) ?: 0
        val dir = bookDir(bookId)
        val matched = dir.listFiles()?.filter { it.name.contains("_${chapterIndex}.") } ?: emptyList()
        var deleted = false
        matched.forEach { if (it.delete()) deleted = true }
        call.resolve(JSObject().put("deleted", deleted))
    }

    @PluginMethod
    fun deleteBookFiles(call: PluginCall) {
        val bookId = call.getString("bookId") ?: return call.resolve(JSObject().put("deletedCount", 0))
        val dir = bookDir(bookId)
        var count = 0
        dir.listFiles()?.forEach { if (it.delete()) count += 1 }
        dir.delete()
        call.resolve(JSObject().put("deletedCount", count))
    }

    @PluginMethod
    fun getStorageStats(call: PluginCall) {
        val root = File(context.filesDir, "offline")
        var totalBytes = 0L
        var fileCount = 0
        if (root.exists()) {
            root.walkTopDown().filter { it.isFile && !it.name.endsWith(".part") }.forEach {
                totalBytes += it.length()
                fileCount += 1
            }
        }
        call.resolve(JSObject().apply {
            put("usedBytes", totalBytes)
            put("fileCount", fileCount)
        })
    }

    private fun emitProgress(
        bookId: String,
        chapterIndex: Int,
        pct: Int,
        status: String,
        localUri: String?,
        sizeBytes: Long?,
        error: String?
    ) {
        val obj = JSObject().apply {
            put("bookId", bookId)
            put("chapterIndex", chapterIndex)
            put("progressPercent", pct)
            put("status", status)
            if (localUri != null) put("localUri", localUri)
            if (sizeBytes != null) put("sizeBytes", sizeBytes)
            if (error != null) put("error", error)
        }
        notifyListeners("downloadProgress", obj)
    }
}
