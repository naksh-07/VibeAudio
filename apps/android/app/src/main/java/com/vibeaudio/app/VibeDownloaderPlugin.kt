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
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.io.FileOutputStream
import java.net.InetAddress
import java.net.URI
import java.util.concurrent.TimeUnit

/**
 * Hardened resumable OkHttp chapter downloader storing offline audio in app-private storage.
 * - Rejects path traversal (`..`, `/`, `\`) and verifies canonical path stays inside `filesDir/offline`
 * - Enforces HTTPS + blocks loopback/private/link-local SSRF targets
 * - Applies timeouts, 2 GB max size cap, MIME guard, If-Range resume, and checked file swap
 */
@CapacitorPlugin(name = "VibeDownloader")
class VibeDownloaderPlugin : Plugin() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val client = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(45, TimeUnit.SECONDS)
        .callTimeout(30, TimeUnit.MINUTES)
        .followRedirects(false)
        .build()

    private val maxDownloadBytes = 2L * 1024L * 1024L * 1024L // 2 GB cap per file
    private val maxRedirects = 5

    private fun offlineRoot(): File = File(context.filesDir, "offline").apply { mkdirs() }

    private fun sanitizeSegment(raw: String, fallback: String): String? {
        val trimmed = raw.trim()
        if (trimmed.isEmpty() || trimmed == "." || trimmed == ".." || trimmed.contains("..") || trimmed.contains('/') || trimmed.contains('\\')) {
            return null
        }
        val clean = trimmed.replace(Regex("[^a-zA-Z0-9._-]"), "_")
        return if (clean.isEmpty() || clean == "." || clean == "..") fallback else clean
    }

    private fun resolveSafeBookDir(bookId: String): File? {
        val safeId = sanitizeSegment(bookId, "") ?: return null
        val root = offlineRoot().canonicalFile
        val dir = File(root, safeId).canonicalFile
        if (!dir.path.startsWith(root.path + File.separator)) return null
        if (!dir.exists()) dir.mkdirs()
        return dir
    }

    private fun resolveSafeFile(dir: File, fileName: String): File? {
        val safeName = sanitizeSegment(fileName, "") ?: return null
        val dirCanon = dir.canonicalFile
        val file = File(dirCanon, safeName).canonicalFile
        return if (file.path.startsWith(dirCanon.path + File.separator)) file else null
    }

    private fun validateHttpsUrl(rawUrl: String): String {
        val parsed = try {
            URI(rawUrl.trim())
        } catch (_: Exception) {
            throw IllegalArgumentException("Invalid download URL")
        }
        if (!parsed.scheme.equals("https", ignoreCase = true)) {
            throw IllegalArgumentException("Only HTTPS downloads are allowed")
        }
        val host = parsed.host?.lowercase() ?: throw IllegalArgumentException("Missing host")
        if (host == "localhost" || host.endsWith(".local")) {
            throw IllegalArgumentException("Local host downloads are blocked")
        }
        val addrs = InetAddress.getAllByName(host)
        for (addr in addrs) {
            if (addr.isLoopbackAddress || addr.isAnyLocalAddress || addr.isLinkLocalAddress || addr.isSiteLocalAddress || addr.isMulticastAddress) {
                throw IllegalArgumentException("Private network download target blocked")
            }
        }
        return rawUrl.trim()
    }

    private fun executeWithSafeRedirects(initialUrl: String, existingBytes: Long, lastModifiedOrEtag: String?): okhttp3.Response {
        var currentUrl = validateHttpsUrl(initialUrl)
        repeat(maxRedirects + 1) {
            val reqBuilder = Request.Builder().url(currentUrl)
            if (existingBytes > 0L) {
                reqBuilder.header("Range", "bytes=$existingBytes-")
                if (!lastModifiedOrEtag.isNullOrBlank()) {
                    reqBuilder.header("If-Range", lastModifiedOrEtag)
                }
            }
            val resp = client.newCall(reqBuilder.build()).execute()
            if (resp.code in listOf(301, 302, 303, 307, 308)) {
                val loc = resp.header("Location")
                resp.close()
                if (loc.isNullOrBlank()) throw IllegalStateException("Redirect missing Location")
                val resolved = URI(currentUrl).resolve(loc).toString()
                currentUrl = validateHttpsUrl(resolved)
            } else {
                return resp
            }
        }
        throw IllegalStateException("Too many redirects")
    }

    @PluginMethod
    fun enqueueChapter(call: PluginCall) {
        val bookId = call.getString("bookId") ?: return call.reject("Missing bookId")
        val chapterIndex = call.getInt("chapterIndex", 0) ?: 0
        val url = call.getString("url") ?: return call.reject("Missing url")
        val requestedName = call.getString("fileName") ?: "${bookId}_${chapterIndex}.mp3"

        val dir = resolveSafeBookDir(bookId) ?: return call.reject("Invalid bookId")
        val targetFile = resolveSafeFile(dir, requestedName) ?: return call.reject("Invalid fileName")
        val partFile = File(dir, "${targetFile.name}.part")
        val metaFile = File(dir, "${targetFile.name}.etag")

        call.resolve(JSObject().put("ok", true))

        scope.launch {
            emitProgress(bookId, chapterIndex, 0, "downloading", null, null, null)
            try {
                val existingBytes = if (partFile.exists()) partFile.length() else 0L
                val savedValidator = if (metaFile.exists()) metaFile.readText().trim().ifEmpty { null } else null

                executeWithSafeRedirects(url, existingBytes, savedValidator).use { resp ->
                    if (!resp.isSuccessful && resp.code != 206) {
                        throw IllegalStateException("HTTP ${resp.code}")
                    }
                    val contentType = resp.header("Content-Type")?.lowercase().orEmpty()
                    if (contentType.startsWith("text/html") || contentType.startsWith("application/xhtml")) {
                        throw IllegalStateException("Server returned HTML instead of audio")
                    }
                    val body = resp.body ?: throw IllegalStateException("Empty response body")
                    val validator = resp.header("ETag") ?: resp.header("Last-Modified")
                    if (!validator.isNullOrBlank()) {
                        metaFile.writeText(validator)
                    }

                    val append = resp.code == 206 && existingBytes > 0L
                    val contentLen = body.contentLength().coerceAtLeast(0L)
                    val totalBytes = (if (append) existingBytes else 0L) + contentLen
                    if (totalBytes > maxDownloadBytes) {
                        throw IllegalStateException("File exceeds maximum allowed size")
                    }

                    var written = if (append) existingBytes else 0L
                    var lastPct = -1

                    body.byteStream().use { input ->
                        FileOutputStream(partFile, append).use { output ->
                            val buf = ByteArray(16 * 1024)
                            while (true) {
                                val read = input.read(buf)
                                if (read == -1) break
                                written += read
                                if (written > maxDownloadBytes) {
                                    throw IllegalStateException("Download exceeded size limit")
                                }
                                output.write(buf, 0, read)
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

                    if (targetFile.exists() && !targetFile.delete()) {
                        throw IllegalStateException("Could not replace existing file")
                    }
                    if (!partFile.renameTo(targetFile)) {
                        partFile.copyTo(targetFile, overwrite = true)
                        partFile.delete()
                    }
                    metaFile.delete()
                    emitProgress(bookId, chapterIndex, 100, "downloaded", Uri.fromFile(targetFile).toString(), targetFile.length(), null)
                }
            } catch (e: Exception) {
                emitProgress(bookId, chapterIndex, 0, "failed", null, null, "Download failed: ${e.javaClass.simpleName}")
            }
        }
    }

    @PluginMethod
    fun deleteChapterFile(call: PluginCall) {
        val bookId = call.getString("bookId") ?: return call.resolve(JSObject().put("deleted", false))
        val chapterIndex = call.getInt("chapterIndex", 0) ?: 0
        val dir = resolveSafeBookDir(bookId) ?: return call.resolve(JSObject().put("deleted", false))
        val matched = dir.listFiles()?.filter { it.name.contains("_${chapterIndex}.") } ?: emptyList()
        var deleted = false
        matched.forEach { if (it.delete()) deleted = true }
        call.resolve(JSObject().put("deleted", deleted))
    }

    @PluginMethod
    fun deleteBookFiles(call: PluginCall) {
        val bookId = call.getString("bookId") ?: return call.resolve(JSObject().put("deletedCount", 0))
        val dir = resolveSafeBookDir(bookId) ?: return call.resolve(JSObject().put("deletedCount", 0))
        var count = 0
        dir.listFiles()?.forEach { if (it.delete()) count += 1 }
        dir.delete()
        call.resolve(JSObject().put("deletedCount", count))
    }

    @PluginMethod
    fun getStorageStats(call: PluginCall) {
        scope.launch {
            val root = offlineRoot()
            var totalBytes = 0L
            var fileCount = 0
            if (root.exists()) {
                root.walkTopDown().filter { it.isFile && !it.name.endsWith(".part") && !it.name.endsWith(".etag") }.forEach {
                    totalBytes += it.length()
                    fileCount += 1
                }
            }
            call.resolve(JSObject().apply {
                put("usedBytes", totalBytes)
                put("fileCount", fileCount)
            })
        }
    }

    @PluginMethod
    fun enforceCacheCap(call: PluginCall) {
        val maxBytes = call.getLong("maxBytes", 4L * 1024L * 1024L * 1024L) ?: (4L * 1024L * 1024L * 1024L)
        val protectBookId = call.getString("protectBookId", "") ?: ""
        val protectChIdx = call.getInt("protectChapterIndex", -1) ?: -1
        scope.launch {
            val root = offlineRoot()
            val files = root.walkTopDown()
                .filter { it.isFile && !it.name.endsWith(".part") && !it.name.endsWith(".etag") }
                .sortedBy { it.lastModified() }
                .toList()
            var total = files.sumOf { it.length() }
            var evicted = 0
            var freedBytes = 0L
            if (total > maxBytes) {
                for (f in files) {
                    if (total <= maxBytes) break
                    val isProtected = protectBookId.isNotEmpty() &&
                        f.parentFile?.name == protectBookId &&
                        (protectChIdx < 0 || f.name.contains("_${protectChIdx}."))
                    if (isProtected) continue
                    val len = f.length()
                    if (f.delete()) {
                        total -= len
                        freedBytes += len
                        evicted += 1
                    }
                }
            }
            call.resolve(JSObject().apply {
                put("evictedCount", evicted)
                put("freedBytes", freedBytes)
                put("usedBytes", total)
            })
        }
    }

    override fun handleOnDestroy() {
        scope.cancel()
        super.handleOnDestroy()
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
