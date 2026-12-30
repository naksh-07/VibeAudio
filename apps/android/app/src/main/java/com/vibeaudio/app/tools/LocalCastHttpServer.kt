package com.vibeaudio.app.tools

import android.content.Context
import android.net.Uri
import com.vibeaudio.app.SafeUriResolver
import fi.iki.elonen.NanoHTTPD
import java.io.File
import java.io.FileInputStream
import java.io.InputStream
import java.io.RandomAccessFile
import java.net.Inet4Address
import java.net.InetAddress
import java.net.NetworkInterface
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.concurrent.Executors
import java.util.concurrent.Semaphore
import java.util.concurrent.TimeUnit

/**
 * Hardened tokenized LAN HTTP 206 Range streaming server (`org.nanohttpd:nanohttpd:2.3.1`):
 * - Schedules 30-min idle shutdown inside `start(timeout, daemon)` (daemon executor)
 * - Confines `file://` URIs via `SafeUriResolver`
 * - Constant-time token compare + RFC1918/loopback client guard + `nosniff` / `no-store`
 * - RFC 9110 single-range parser (`416` on OOB/inverted/multi-range, suffix `-N`, `RandomAccessFile.seek()`)
 */
class LocalCastHttpServer(
    private val context: Context,
    private val sourceUriStr: String,
    rawMimeType: String
) : NanoHTTPD(0) {
    private val mimeType: String = if (ALLOWED_MIMES.contains(rawMimeType.lowercase())) rawMimeType else "audio/mpeg"

    @Volatile var lastRequestAtMs: Long = System.currentTimeMillis()
        private set

    private val idleScheduler = Executors.newSingleThreadScheduledExecutor { r ->
        Thread(r, "va-cast-idle").apply { isDaemon = true }
    }
    private val connPermits = Semaphore(6)
    @Volatile private var idleScheduled = false

    val sessionToken: String = ByteArray(16).let { bytes ->
        SecureRandom().nextBytes(bytes)
        bytes.joinToString("") { "%02x".format(it) }
    }
    private val sessionTokenBytes = sessionToken.toByteArray(Charsets.UTF_8)

    override fun start() {
        start(SOCKET_READ_TIMEOUT, true)
    }

    override fun start(timeout: Int, daemon: Boolean) {
        super.start(timeout, daemon)
        if (!idleScheduled) {
            idleScheduled = true
            idleScheduler.scheduleAtFixedRate({
                if (System.currentTimeMillis() - lastRequestAtMs > 30L * 60_000L) {
                    try { stop() } catch (_: Throwable) {}
                }
            }, 5, 5, TimeUnit.MINUTES)
        }
    }

    override fun stop() {
        try { idleScheduler.shutdownNow() } catch (_: Throwable) {}
        super.stop()
    }

    private fun resolveLanIp(): String? {
        return try {
            val interfaces = NetworkInterface.getNetworkInterfaces()
            var fallback: String? = null
            for (nif in interfaces) {
                if (!nif.isUp || nif.isLoopback) continue
                val name = nif.name.lowercase()
                if (name.startsWith("tun") || name.startsWith("rmnet") || name.startsWith("ppp") || name.startsWith("clat")) continue
                for (addr in nif.inetAddresses) {
                    if (!addr.isLoopbackAddress && addr is Inet4Address && addr.isSiteLocalAddress) {
                        if (name.startsWith("wlan") || name.startsWith("ap") || name.startsWith("eth")) {
                            return addr.hostAddress
                        }
                        if (fallback == null) fallback = addr.hostAddress
                    }
                }
            }
            fallback
        } catch (_: Throwable) {
            null
        }
    }

    fun buildStreamUrl(): String? {
        val ip = resolveLanIp() ?: return null
        return "http://$ip:$listeningPort/stream?token=$sessionToken"
    }

    private fun isPrivateClient(remoteIp: String?): Boolean {
        if (remoteIp.isNullOrBlank()) return false
        return try {
            val addr = InetAddress.getByName(remoteIp)
            addr.isLoopbackAddress || addr.isSiteLocalAddress || addr.isLinkLocalAddress
        } catch (_: Throwable) {
            false
        }
    }

    private fun openRangeStream(start: Long, length: Long): InputStream? {
        val uri = Uri.parse(sourceUriStr)
        return when (uri.scheme?.lowercase()) {
            "file" -> {
                val f = SafeUriResolver.resolveAllowedLocalFile(context, sourceUriStr) ?: return null
                val raf = RandomAccessFile(f, "r")
                try {
                    raf.seek(start)
                    object : InputStream() {
                        private var remaining = length
                        override fun read(): Int {
                            if (remaining <= 0L) return -1
                            val b = raf.read()
                            if (b >= 0) remaining -= 1L
                            return b
                        }
                        override fun read(b: ByteArray, off: Int, len: Int): Int {
                            if (remaining <= 0L) return -1
                            val toRead = minOf(len.toLong(), remaining).toInt()
                            val n = raf.read(b, off, toRead)
                            if (n > 0) remaining -= n.toLong()
                            return n
                        }
                        override fun close() { raf.close() }
                    }
                } catch (e: Throwable) {
                    runCatching { raf.close() }
                    null
                }
            }
            "content" -> {
                val pfd = context.contentResolver.openFileDescriptor(uri, "r") ?: return null
                val fis = FileInputStream(pfd.fileDescriptor)
                try {
                    fis.channel.position(start)
                    object : InputStream() {
                        private var remaining = length
                        override fun read(): Int {
                            if (remaining <= 0L) return -1
                            val b = fis.read()
                            if (b >= 0) remaining -= 1L
                            return b
                        }
                        override fun read(b: ByteArray, off: Int, len: Int): Int {
                            if (remaining <= 0L) return -1
                            val toRead = minOf(len.toLong(), remaining).toInt()
                            val n = fis.read(b, off, toRead)
                            if (n > 0) remaining -= n.toLong()
                            return n
                        }
                        override fun close() {
                            runCatching { fis.close() }
                            runCatching { pfd.close() }
                        }
                    }
                } catch (_: Throwable) {
                    runCatching { fis.close() }
                    runCatching { pfd.close() }
                    null
                }
            }
            else -> null
        }
    }

    private fun resolveSourceLength(): Long? {
        val uri = Uri.parse(sourceUriStr)
        return when (uri.scheme?.lowercase()) {
            "file" -> SafeUriResolver.resolveAllowedLocalFile(context, sourceUriStr)?.length()
            "content" -> runCatching {
                context.contentResolver.openAssetFileDescriptor(uri, "r")?.use { it.length }
            }.getOrNull()?.takeIf { it > 0L }
            else -> null
        }
    }

    private fun secHeaders(res: Response): Response {
        res.addHeader("X-Content-Type-Options", "nosniff")
        res.addHeader("Cache-Control", "no-store")
        return res
    }

    private fun parseSingleRange(header: String, totalLen: Long): Pair<Long, Long>? {
        val trimmed = header.trim()
        if (!trimmed.startsWith("bytes=") || trimmed.contains(',')) return null
        val range = trimmed.removePrefix("bytes=").trim()
        val dash = range.indexOf('-')
        if (dash < 0) return null
        val startStr = range.substring(0, dash).trim()
        val endStr = range.substring(dash + 1).trim()
        return if (startStr.isEmpty()) {
            // Suffix range: bytes=-500 -> last 500 bytes
            val suffix = endStr.toLongOrNull() ?: return null
            if (suffix <= 0L) return null
            val start = (totalLen - suffix).coerceAtLeast(0L)
            start to (totalLen - 1L)
        } else {
            val start = startStr.toLongOrNull() ?: return null
            if (start < 0L || start >= totalLen) return null
            val end = if (endStr.isEmpty()) {
                totalLen - 1L
            } else {
                val parsedEnd = endStr.toLongOrNull() ?: return null
                if (parsedEnd < start) return null
                parsedEnd.coerceAtMost(totalLen - 1L)
            }
            start to end
        }
    }

    override fun serve(session: IHTTPSession): Response {
        if (!connPermits.tryAcquire()) {
            return secHeaders(newFixedLengthResponse(Response.Status.TOO_MANY_REQUESTS, "text/plain", "Busy"))
        }
        try {
            if (!isPrivateClient(session.remoteIpAddress)) {
                return secHeaders(newFixedLengthResponse(Response.Status.FORBIDDEN, "text/plain", "LAN only"))
            }
            val reqToken = session.parameters["token"]?.firstOrNull() ?: ""
            val tokenOk = MessageDigest.isEqual(reqToken.toByteArray(Charsets.UTF_8), sessionTokenBytes)
            if (session.uri != "/stream" || !tokenOk) {
                return secHeaders(newFixedLengthResponse(Response.Status.FORBIDDEN, "text/plain", "Forbidden"))
            }

            val totalLen = resolveSourceLength()
                ?: return secHeaders(newFixedLengthResponse(Response.Status.NOT_FOUND, "text/plain", "Source unavailable"))
            lastRequestAtMs = System.currentTimeMillis()

            val rangeHeader = session.headers["range"]
            if (rangeHeader != null) {
                val bounds = parseSingleRange(rangeHeader, totalLen)
                    ?: return secHeaders(newFixedLengthResponse(Response.Status.RANGE_NOT_SATISFIABLE, "text/plain", "Invalid range")).apply {
                        addHeader("Content-Range", "bytes */$totalLen")
                    }
                val (start, end) = bounds
                val contentLen = end - start + 1L
                val stream = openRangeStream(start, contentLen)
                    ?: return secHeaders(newFixedLengthResponse(Response.Status.INTERNAL_ERROR, "text/plain", "Seek failed"))
                return secHeaders(newFixedLengthResponse(Response.Status.PARTIAL_CONTENT, mimeType, stream, contentLen)).apply {
                    addHeader("Accept-Ranges", "bytes")
                    addHeader("Content-Range", "bytes $start-$end/$totalLen")
                }
            }

            val fullStream = openRangeStream(0L, totalLen)
                ?: return secHeaders(newFixedLengthResponse(Response.Status.NOT_FOUND, "text/plain", "Source unavailable"))
            return secHeaders(newFixedLengthResponse(Response.Status.OK, mimeType, fullStream, totalLen)).apply {
                addHeader("Accept-Ranges", "bytes")
            }
        } finally {
            connPermits.release()
        }
    }

    companion object {
        private val ALLOWED_MIMES = setOf(
            "audio/mpeg", "audio/mp4", "audio/aac", "audio/ogg",
            "audio/opus", "audio/flac", "audio/wav", "audio/webm", "application/octet-stream"
        )
    }
}
