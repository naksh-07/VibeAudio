package com.vibeaudio.app

import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.StatFs
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import okhttp3.Call
import okhttp3.Dns
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.net.Inet4Address
import java.net.Inet6Address
import java.net.InetAddress
import java.net.URI
import java.net.UnknownHostException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

/**
 * Hardened resumable OkHttp chapter downloader storing offline audio in app-private storage.
 * - Custom DNS resolver blocks loopback, private, link-local, ULA (`fc00::/7`), CGNAT (`100.64.0.0/10`),
 *   IPv4-mapped IPv6, and multicast right at connect time (prevents DNS rebinding TOCTOU)
 * - Active-download Mutex + cancel API + Content-Range validation + HTTP 416 recovery + StatFs check
 * - Returns evicted `{bookId, chapterIndex}` entries from `enforceCacheCap()` so Dexie stays synced
 */
@CapacitorPlugin(name = "VibeDownloader")
class VibeDownloaderPlugin : Plugin() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val mainHandler = Handler(Looper.getMainLooper())
    private val cacheMutex = Mutex()
    private val activeKeys = ConcurrentHashMap.newKeySet<String>()
    private val activeCalls = ConcurrentHashMap<String, Call>()
    private val cancelledKeys = ConcurrentHashMap.newKeySet<String>()

    private val safeDns = object : Dns {
        override fun lookup(hostname: String): List<InetAddress> {
            val clean = hostname.trim().trimEnd('.').lowercase()
            if (clean == "localhost" || clean.endsWith(".local")) {
                throw UnknownHostException("Local host downloads are blocked")
            }
            val resolved = Dns.SYSTEM.lookup(clean)
            val filtered = resolved.filter { !isDisallowedAddress(it) }
            if (filtered.isEmpty()) {
                throw UnknownHostException("Private network download target blocked")
            }
            return filtered
        }
    }

    private val client = OkHttpClient.Builder()
        .dns(safeDns)
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(45, TimeUnit.SECONDS)
        .callTimeout(30, TimeUnit.MINUTES)
        .followRedirects(false)
        .build()

    private val maxDownloadBytes = 2L * 1024L * 1024L * 1024L // 2 GB cap per file
    private val maxRedirects = 5

    private fun isDisallowedAddress(addr: InetAddress): Boolean {
        if (addr.isLoopbackAddress || addr.isAnyLocalAddress || addr.isLinkLocalAddress ||
            addr.isSiteLocalAddress || addr.isMulticastAddress
        ) return true
        val bytes = addr.address
        return when (addr) {
            is Inet4Address -> {
                val b0 = bytes[0].toInt() and 0xFF
                val b1 = bytes[1].toInt() and 0xFF
                // 0.0.0.0/8, 100.64.0.0/10 (CGNAT), 169.254.0.0/16, 172.16.0.0/12, 192.168.0.0/16, 10.0.0.0/8
                b0 == 0 || b0 == 10 || b0 == 127 ||
                    (b0 == 100 && b1 in 64..127) ||
                    (b0 == 169 && b1 == 254) ||
                    (b0 == 172 && b1 in 16..31) ||
                    (b0 == 192 && b1 == 168)
            }
            is Inet6Address -> {
                val b0 = bytes[0].toInt() and 0xFF
                val b1 = bytes[1].toInt() and 0xFF
                // fc00::/7 (Unique Local Address), 2002::/16 (6to4), 2001:0000::/32 (Teredo)
                if ((b0 and 0xFE) == 0xFC) return true
                if (b0 == 0x20 && b1 == 0x02) return true
                if (b0 == 0x20 && b1 == 0x01 && bytes[2] == 0.toByte() && bytes[3] == 0.toByte()) return true
                // 64:ff9b::/96 & 64:ff9b:1::/48 (NAT64)
                if (b0 == 0x00 && b1 == 0x64 && bytes[2] == 0xFF.toByte() && bytes[3] == 0x9B.toByte()) return true
                // ::ffff:a.b.c.d IPv4-mapped IPv6 and ::a.b.c.d IPv4-compatible IPv6
                val prefixZero = (0 until 10).all { bytes[it] == 0.toByte() }
                val isV4Mapped = prefixZero && bytes[10] == 0xFF.toByte() && bytes[11] == 0xFF.toByte()
                val isV4Compat = prefixZero && bytes[10] == 0.toByte() && bytes[11] == 0.toByte()
                if (isV4Mapped || isV4Compat) {
                    val v4 = InetAddress.getByAddress(bytes.copyOfRange(12, 16))
                    return isDisallowedAddress(v4)
                }
                false
            }
            else -> true
        }
    }

    private fun offlineRoot(): File = File(context.filesDir, "offline").apply { mkdirs() }

    private fun sanitizeSegment(raw: String, fallback: String): String? {
        val trimmed = raw.trim()
        if (trimmed.isEmpty() || trimmed == "." || trimmed == ".." || trimmed.contains("..") || trimmed.contains('/') || trimmed.contains('\\')) {
            return null
        }
        val sanitized = trimmed.replace(Regex("[^a-zA-Z0-9._-]"), "_")
        val clean = if (sanitized.length <= 96) {
            sanitized
        } else {
            val suffixMatch = Regex("(_\\d+\\.[a-zA-Z0-9]{1,8})$").find(sanitized)
            if (suffixMatch != null) {
                val suf = suffixMatch.value
                val stemMax = (96 - suf.length).coerceAtLeast(1)
                sanitized.substring(0, suffixMatch.range.first).take(stemMax) + suf
            } else {
                sanitized.take(96)
            }
        }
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
        val host = parsed.host?.trim()?.trimEnd('.')?.lowercase() ?: throw IllegalArgumentException("Missing host")
        if (host == "localhost" || host.endsWith(".local")) {
            throw IllegalArgumentException("Local host downloads are blocked")
        }
        return rawUrl.trim()
    }

    private fun executeWithSafeRedirects(
        dlKey: String,
        initialUrl: String,
        existingBytes: Long,
        lastModifiedOrEtag: String?
    ): okhttp3.Response {
        var currentUrl = validateHttpsUrl(initialUrl)
        repeat(maxRedirects + 1) {
            if (cancelledKeys.contains(dlKey)) throw CancellationException("Cancelled")
            val reqBuilder = Request.Builder().url(currentUrl)
            if (existingBytes > 0L) {
                reqBuilder.header("Range", "bytes=$existingBytes-")
                if (!lastModifiedOrEtag.isNullOrBlank()) {
                    reqBuilder.header("If-Range", lastModifiedOrEtag)
                }
            }
            val call = client.newCall(reqBuilder.build())
            activeCalls[dlKey] = call
            val resp = call.execute()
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

    private fun hasFreeSpace(dir: File, neededBytes: Long): Boolean {
        return try {
            val st = StatFs(dir.absolutePath)
            st.availableBytes > neededBytes + 32L * 1024L * 1024L
        } catch (_: Throwable) {
            true
        }
    }

    private fun matchesChapterIndex(fileName: String, chapterIndex: Int): Boolean {
        val baseName = fileName.removeSuffix(".part").removeSuffix(".etag")
        val m = CHAPTER_SUFFIX_REGEX.find(baseName) ?: return false
        return m.groupValues[1].toIntOrNull() == chapterIndex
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
        val dlKey = "${dir.name}:$chapterIndex"

        if (!activeKeys.add(dlKey)) {
            return call.resolve(JSObject().put("ok", true).put("alreadyRunning", true))
        }
        cancelledKeys.remove(dlKey)
        call.resolve(JSObject().put("ok", true))

        scope.launch {
            emitProgress(bookId, chapterIndex, 0, "downloading", null, null, null)
            try {
                var retried416 = false
                while (true) {
                    val existingBytes = if (partFile.exists()) partFile.length() else 0L
                    val savedValidator = if (metaFile.exists()) metaFile.readText().trim().ifEmpty { null } else null

                    val finished = executeWithSafeRedirects(dlKey, url, existingBytes, savedValidator).use { resp ->
                        if (resp.code == 416 && !retried416) {
                            partFile.delete()
                            metaFile.delete()
                            retried416 = true
                            return@use false
                        }
                        if (!resp.isSuccessful && resp.code != 206) {
                            throw IllegalStateException("HTTP ${resp.code}")
                        }
                        val contentType = resp.header("Content-Type")?.lowercase().orEmpty()
                        if (contentType.startsWith("text/html") || contentType.startsWith("application/xhtml")) {
                            throw IllegalStateException("Server returned HTML instead of audio")
                        }
                        val body = resp.body ?: throw IllegalStateException("Empty response body")
                        var append = false
                        if (resp.code == 206 && existingBytes > 0L) {
                            val cr = resp.header("Content-Range").orEmpty()
                            if (cr.startsWith("bytes $existingBytes-")) {
                                append = true
                            } else {
                                partFile.delete()
                                metaFile.delete()
                                if (!retried416) {
                                    retried416 = true
                                    return@use false
                                }
                                throw IllegalStateException("Invalid Content-Range header")
                            }
                        }

                        val validator = resp.header("ETag") ?: resp.header("Last-Modified")
                        if (!validator.isNullOrBlank()) {
                            metaFile.writeText(validator)
                        }

                        val contentLen = body.contentLength().coerceAtLeast(0L)
                        val totalBytes = (if (append) existingBytes else 0L) + contentLen
                        if (totalBytes > maxDownloadBytes) {
                            throw IllegalStateException("File exceeds maximum allowed size")
                        }
                        if (!hasFreeSpace(dir, contentLen)) {
                            throw IllegalStateException("Insufficient storage space")
                        }

                        var written = if (append) existingBytes else 0L
                        var lastPct = -1

                        body.byteStream().use { input ->
                            FileOutputStream(partFile, append).use { output ->
                                val buf = ByteArray(16 * 1024)
                                while (true) {
                                    if (cancelledKeys.contains(dlKey)) throw CancellationException("Cancelled")
                                    val read = input.read(buf)
                                    if (read == -1) break
                                    written += read
                                    if (written > maxDownloadBytes) {
                                        throw IllegalStateException("Download exceeded size limit")
                                    }
                                    output.write(buf, 0, read)
                                    if (contentLen > 0L && totalBytes > 0L) {
                                        val pct = ((written * 100L) / totalBytes).toInt().coerceIn(0, 99)
                                        if (pct != lastPct && pct % 5 == 0) {
                                            lastPct = pct
                                            emitProgress(bookId, chapterIndex, pct, "downloading", null, written, null)
                                        }
                                    } else if (written - lastPct.coerceAtLeast(0).toLong() >= 256L * 1024L) {
                                        lastPct = written.coerceAtMost(Int.MAX_VALUE.toLong()).toInt()
                                        emitProgress(bookId, chapterIndex, 0, "downloading", null, written, null)
                                    }
                                }
                            }
                        }

                        if (contentLen > 0L && written != totalBytes) {
                            throw IOException("Truncated download ($written/$totalBytes bytes)")
                        }

                        cacheMutex.withLock {
                            if (targetFile.exists() && !targetFile.delete()) {
                                throw IllegalStateException("Could not replace existing file")
                            }
                            if (!partFile.renameTo(targetFile)) {
                                partFile.copyTo(targetFile, overwrite = true)
                                partFile.delete()
                            }
                            metaFile.delete()
                        }
                        emitProgress(bookId, chapterIndex, 100, "downloaded", Uri.fromFile(targetFile).toString(), targetFile.length(), null)
                        true
                    }
                    if (finished) break
                }
            } catch (_: CancellationException) {
                if (!cancelledKeys.contains(dlKey)) {
                    emitProgress(bookId, chapterIndex, 0, "failed", null, null, "Download cancelled")
                }
            } catch (e: Exception) {
                if (!cancelledKeys.contains(dlKey)) {
                    emitProgress(bookId, chapterIndex, 0, "failed", null, null, "Download failed: ${e.javaClass.simpleName}")
                }
            } finally {
                activeCalls.remove(dlKey)
                activeKeys.remove(dlKey)
                cancelledKeys.remove(dlKey)
            }
        }
    }

    @PluginMethod
    fun cancelChapterDownload(call: PluginCall) {
        val bookId = call.getString("bookId") ?: return call.resolve(JSObject().put("ok", false))
        val chapterIndex = call.getInt("chapterIndex", 0) ?: 0
        val safeBook = sanitizeSegment(bookId, "") ?: return call.resolve(JSObject().put("ok", false))
        val dlKey = "$safeBook:$chapterIndex"
        cancelledKeys.add(dlKey)
        activeCalls.remove(dlKey)?.cancel()
        call.resolve(JSObject().put("ok", true))
    }

    @PluginMethod
    fun deleteChapterFile(call: PluginCall) {
        val bookId = call.getString("bookId") ?: return call.resolve(JSObject().put("deleted", false))
        val chapterIndex = call.getInt("chapterIndex", 0) ?: 0
        val dir = resolveSafeBookDir(bookId) ?: return call.resolve(JSObject().put("deleted", false))
        val dlKey = "${dir.name}:$chapterIndex"
        cancelledKeys.add(dlKey)
        activeCalls.remove(dlKey)?.cancel()
        scope.launch {
            cacheMutex.withLock {
                val matched = dir.listFiles()?.filter { matchesChapterIndex(it.name, chapterIndex) } ?: emptyList()
                var deleted = false
                matched.forEach { if (it.delete()) deleted = true }
                call.resolve(JSObject().put("deleted", deleted))
            }
        }
    }

    @PluginMethod
    fun deleteBookFiles(call: PluginCall) {
        val bookId = call.getString("bookId") ?: return call.resolve(JSObject().put("deletedCount", 0))
        val dir = resolveSafeBookDir(bookId) ?: return call.resolve(JSObject().put("deletedCount", 0))
        activeKeys.filter { it.startsWith("${dir.name}:") }.forEach {
            cancelledKeys.add(it)
            activeCalls.remove(it)?.cancel()
        }
        scope.launch {
            cacheMutex.withLock {
                var count = 0
                dir.listFiles()?.forEach { if (it.delete()) count += 1 }
                dir.delete()
                call.resolve(JSObject().put("deletedCount", count))
            }
        }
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
        val maxBytes = call.optLongSafe("maxBytes", 4L * 1024L * 1024L * 1024L)
        val rawProtectBook = call.getString("protectBookId", "") ?: ""
        val protectBookDirName = if (rawProtectBook.isNotBlank()) sanitizeSegment(rawProtectBook, "") ?: "" else ""
        val protectChIdx = call.getInt("protectChapterIndex", -1) ?: -1
        scope.launch {
            cacheMutex.withLock {
                val root = offlineRoot()
                val files = root.walkTopDown()
                    .filter { it.isFile }
                    .sortedBy { it.lastModified() }
                    .toList()
                var total = files.sumOf { it.length() }
                var evicted = 0
                var freedBytes = 0L
                val evictedItems = JSArray()
                if (total > maxBytes) {
                    for (f in files) {
                        if (total <= maxBytes) break
                        val dirName = f.parentFile?.name ?: continue
                        val baseName = f.name.removeSuffix(".part").removeSuffix(".etag")
                        val isTemp = baseName != f.name
                        val chIdx = CHAPTER_SUFFIX_REGEX.find(baseName)?.groupValues?.get(1)?.toIntOrNull()
                        val isActive = chIdx != null && activeKeys.contains("$dirName:$chIdx")
                        val isProtected = protectBookDirName.isNotEmpty() &&
                            dirName == protectBookDirName &&
                            (protectChIdx < 0 || chIdx == protectChIdx)
                        if (isProtected || isActive) continue
                        val len = f.length()
                        if (f.delete()) {
                            total -= len
                            freedBytes += len
                            if (!isTemp) {
                                evicted += 1
                                if (chIdx != null) {
                                    evictedItems.put(JSObject().apply {
                                        put("bookIdDir", dirName)
                                        put("chapterIndex", chIdx)
                                    })
                                }
                            }
                        }
                    }
                }
                call.resolve(JSObject().apply {
                    put("evictedCount", evicted)
                    put("freedBytes", freedBytes)
                    put("usedBytes", total)
                    put("evictedItems", evictedItems)
                })
            }
        }
    }

    override fun handleOnDestroy() {
        activeCalls.values.forEach { it.cancel() }
        activeCalls.clear()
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
        mainHandler.post { notifyListeners("downloadProgress", obj) }
    }

    companion object {
        private val CHAPTER_SUFFIX_REGEX = Regex("_(\\d+)\\.[^.]+$")
    }
}
