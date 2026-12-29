package com.vibeaudio.app.tools

import android.content.Context
import android.net.Uri
import fi.iki.elonen.NanoHTTPD
import java.io.File
import java.io.FileInputStream
import java.io.InputStream
import java.net.Inet4Address
import java.net.NetworkInterface
import java.security.SecureRandom

/**
 * Lightweight tokenized LAN HTTP 206 Range streaming server (`org.nanohttpd:nanohttpd:2.3.1`).
 * Streams local audiobooks to VLC / smart TV / browsers on home Wi-Fi with per-session
 * 128-bit token protection (403 on unauthorized) and 30-min idle auto-shutdown.
 */
class LocalCastHttpServer(
    private val context: Context,
    private val sourceUriStr: String,
    private val mimeType: String
) : NanoHTTPD(0) {
    @Volatile var lastRequestAtMs: Long = System.currentTimeMillis()
        private set
    private val idleScheduler = java.util.concurrent.Executors.newSingleThreadScheduledExecutor()

    override fun start() {
        super.start()
        idleScheduler.scheduleAtFixedRate({
            if (System.currentTimeMillis() - lastRequestAtMs > 30L * 60_000L) {
                try { stop() } catch (_: Throwable) {}
            }
        }, 5, 5, java.util.concurrent.TimeUnit.MINUTES)
    }

    override fun stop() {
        try { idleScheduler.shutdownNow() } catch (_: Throwable) {}
        super.stop()
    }
    val sessionToken: String = ByteArray(16).let { bytes ->
        SecureRandom().nextBytes(bytes)
        bytes.joinToString("") { "%02x".format(it) }
    }

    private fun resolveLanIp(): String? {
        return try {
            val interfaces = NetworkInterface.getNetworkInterfaces()
            for (nif in interfaces) {
                if (!nif.isUp || nif.isLoopback) continue
                for (addr in nif.inetAddresses) {
                    if (!addr.isLoopbackAddress && addr is Inet4Address) {
                        return addr.hostAddress
                    }
                }
            }
            null
        } catch (_: Throwable) {
            null
        }
    }

    fun buildStreamUrl(): String {
        val ip = resolveLanIp() ?: "127.0.0.1"
        return "http://$ip:$listeningPort/stream?token=$sessionToken"
    }

    private fun openSourceStream(): Pair<InputStream, Long>? {
        val uri = Uri.parse(sourceUriStr)
        return when (uri.scheme?.lowercase()) {
            "file" -> {
                val f = File(uri.path ?: return null)
                if (!f.exists()) null else FileInputStream(f) to f.length()
            }
            "content" -> {
                val len = context.contentResolver.openAssetFileDescriptor(uri, "r")?.use { it.length } ?: -1L
                val stream = context.contentResolver.openInputStream(uri) ?: return null
                stream to len.coerceAtLeast(0L)
            }
            else -> null
        }
    }

    override fun serve(session: IHTTPSession): Response {
        val reqToken = session.parameters["token"]?.firstOrNull()
        if (session.uri != "/stream" || reqToken != sessionToken) {
            return newFixedLengthResponse(Response.Status.FORBIDDEN, "text/plain", "Forbidden")
        }

        val (stream, totalLen) = openSourceStream()
            ?: return newFixedLengthResponse(Response.Status.NOT_FOUND, "text/plain", "Source unavailable")
        lastRequestAtMs = System.currentTimeMillis()

        val rangeHeader = session.headers["range"]
        if (rangeHeader != null && rangeHeader.startsWith("bytes=") && totalLen > 0L) {
            val spec = rangeHeader.removePrefix("bytes=").split("-")
            val start = spec.getOrNull(0)?.toLongOrNull()?.coerceIn(0L, totalLen - 1) ?: 0L
            val end = spec.getOrNull(1)?.toLongOrNull()?.coerceIn(start, totalLen - 1) ?: (totalLen - 1)
            val contentLen = end - start + 1
            var skipped = 0L
            while (skipped < start) {
                val s = stream.skip(start - skipped)
                if (s <= 0L) break
                skipped += s
            }
            return newFixedLengthResponse(Response.Status.PARTIAL_CONTENT, mimeType, stream, contentLen).apply {
                addHeader("Accept-Ranges", "bytes")
                addHeader("Content-Range", "bytes $start-$end/$totalLen")
            }
        }

        return if (totalLen > 0L) {
            newFixedLengthResponse(Response.Status.OK, mimeType, stream, totalLen).apply {
                addHeader("Accept-Ranges", "bytes")
            }
        } else {
            newChunkedResponse(Response.Status.OK, mimeType, stream)
        }
    }
}
