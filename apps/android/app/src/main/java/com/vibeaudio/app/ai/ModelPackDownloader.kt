package com.vibeaudio.app.ai

import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.BatteryManager
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.io.FileOutputStream
import java.net.URI
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

/**
 * Hardened resumable HuggingFace / GitHub Releases downloader for on-demand AI model packs.
 * - Allowlists HTTPS hosts strictly (`huggingface.co`, `*.hf.co`, `github.com`, `*.githubusercontent.com`)
 * - Blocks path traversal and verifies canonical file stays inside `filesDir/models/<packId>/`
 * - Checks battery (<20% unplugged guard) for large packs
 * - Supports `.part` resume via HTTP Range + atomic rename
 */
class ModelPackDownloader(private val context: Context) {
    private val client = OkHttpClient.Builder()
        .connectTimeout(20, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        .callTimeout(45, TimeUnit.MINUTES)
        .followRedirects(false)
        .build()

    private val activeCancelled = ConcurrentHashMap.newKeySet<String>()
    private val maxPackFileBytes = 1200L * 1024L * 1024L // 1.2 GB cap per artifact

    private val allowedHostSuffixes = listOf(
        "huggingface.co",
        ".hf.co",
        ".huggingface.co",
        "github.com",
        ".githubusercontent.com",
        ".github.com"
    )

    fun modelsRoot(): File = File(context.filesDir, "models").apply { mkdirs() }

    fun packDir(packId: String): File {
        val safe = packId.replace(Regex("[^a-zA-Z0-9._-]"), "_")
        val root = modelsRoot().canonicalFile
        val dir = File(root, safe).canonicalFile
        require(dir.path.startsWith(root.path + File.separator)) { "Invalid pack path" }
        return dir
    }

    fun isPackReady(packId: String): Boolean {
        val spec = ModelPackCatalog.find(packId) ?: return false
        val dir = packDir(packId)
        return spec.files.all { f ->
            val target = File(dir, f.fileName)
            target.exists() && target.length() > 1024L
        }
    }

    fun getDownloadedBytes(packId: String): Long {
        val dir = packDir(packId)
        if (!dir.exists()) return 0L
        return dir.listFiles()?.filter { it.isFile && !it.name.endsWith(".part") && !it.name.endsWith(".etag") }?.sumOf { it.length() } ?: 0L
    }

    fun deletePack(packId: String): Boolean {
        activeCancelled.add(packId)
        val dir = packDir(packId)
        return if (dir.exists()) dir.deleteRecursively() else false
    }

    fun cancelDownload(packId: String) {
        activeCancelled.add(packId)
    }

    fun isBatteryLowAndUnplugged(): Boolean {
        val intent = context.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED)) ?: return false
        val level = intent.getIntExtra(BatteryManager.EXTRA_LEVEL, -1)
        val scale = intent.getIntExtra(BatteryManager.EXTRA_SCALE, 100).coerceAtLeast(1)
        val status = intent.getIntExtra(BatteryManager.EXTRA_STATUS, -1)
        val charging = status == BatteryManager.BATTERY_STATUS_CHARGING || status == BatteryManager.BATTERY_STATUS_FULL
        val pct = (level * 100) / scale
        return !charging && level >= 0 && pct < 20
    }

    private fun validateUrl(raw: String): String {
        val uri = URI(raw.trim())
        if (!uri.scheme.equals("https", ignoreCase = true)) {
            throw SecurityException("Only HTTPS model downloads are permitted")
        }
        val host = uri.host?.lowercase() ?: throw SecurityException("Missing host")
        val ok = allowedHostSuffixes.any { suffix ->
            if (suffix.startsWith(".")) host.endsWith(suffix) else host == suffix
        }
        if (!ok) {
            throw SecurityException("Host not allowlisted for model download: $host")
        }
        return raw.trim()
    }

    private fun executeFollowRedirects(initialUrl: String, existingBytes: Long, validator: String?): okhttp3.Response {
        var current = validateUrl(initialUrl)
        repeat(8) {
            val req = Request.Builder().url(current)
            if (existingBytes > 0L) {
                req.header("Range", "bytes=$existingBytes-")
                if (!validator.isNullOrBlank()) req.header("If-Range", validator)
            }
            val resp = client.newCall(req.build()).execute()
            if (resp.code in listOf(301, 302, 303, 307, 308)) {
                val loc = resp.header("Location")
                resp.close()
                if (loc.isNullOrBlank()) throw IllegalStateException("Redirect missing Location")
                current = validateUrl(URI(current).resolve(loc).toString())
            } else {
                return resp
            }
        }
        throw IllegalStateException("Too many redirects")
    }

    private fun verifySha256(file: File, expectedHex: String?): Boolean {
        if (expectedHex.isNullOrBlank()) return true
        val md = MessageDigest.getInstance("SHA-256")
        file.inputStream().use { input ->
            val buf = ByteArray(64 * 1024)
            while (true) {
                val n = input.read(buf)
                if (n <= 0) break
                md.update(buf, 0, n)
            }
        }
        val actual = md.digest().joinToString("") { "%02x".format(it) }
        return actual.equals(expectedHex.trim(), ignoreCase = true)
    }

    suspend fun downloadPack(
        packId: String,
        onProgress: (percent: Int, downloadedBytes: Long, totalBytes: Long, fileName: String) -> Unit
    ): Result<File> = withContext(Dispatchers.IO) {
        val spec = ModelPackCatalog.find(packId)
            ?: return@withContext Result.failure(IllegalArgumentException("Unknown model pack: $packId"))
        if (spec.sizeMb >= 100.0 && isBatteryLowAndUnplugged()) {
            return@withContext Result.failure(IllegalStateException("Battery below 20% — plug in charger to download ${spec.name}"))
        }
        activeCancelled.remove(packId)
        val dir = packDir(packId).apply { mkdirs() }
        val approxTotalBytes = (spec.sizeMb * 1024.0 * 1024.0).toLong().coerceAtLeast(1L)
        var completedBytes = 0L

        try {
            for (fileSpec in spec.files) {
                if (activeCancelled.contains(packId)) throw CancellationException("Download cancelled")
                val target = File(dir, fileSpec.fileName).canonicalFile
                require(target.path.startsWith(dir.canonicalPath + File.separator)) { "Unsafe target file" }
                if (target.exists() && target.length() > 1024L) {
                    completedBytes += target.length()
                    continue
                }
                val part = File(dir, "${fileSpec.fileName}.part")
                val etagFile = File(dir, "${fileSpec.fileName}.etag")
                val existing = if (part.exists()) part.length() else 0L
                val savedTag = if (etagFile.exists()) etagFile.readText().trim().ifEmpty { null } else null

                executeFollowRedirects(fileSpec.url, existing, savedTag).use { resp ->
                    if (!resp.isSuccessful && resp.code != 206) {
                        throw IllegalStateException("HTTP ${resp.code} downloading ${fileSpec.fileName}")
                    }
                    val body = resp.body ?: throw IllegalStateException("Empty body")
                    val append = resp.code == 206 && existing > 0L
                    val tag = resp.header("ETag") ?: resp.header("Last-Modified")
                    if (!tag.isNullOrBlank()) etagFile.writeText(tag)

                    var written = if (append) existing else 0L
                    val fileTotal = (if (append) existing else 0L) + body.contentLength().coerceAtLeast(0L)
                    if (fileTotal > maxPackFileBytes) {
                        throw IllegalStateException("Artifact exceeds cap")
                    }

                    var lastPct = -1
                    body.byteStream().use { input ->
                        FileOutputStream(part, append).use { output ->
                            val buf = ByteArray(32 * 1024)
                            while (true) {
                                if (activeCancelled.contains(packId)) throw CancellationException("Download cancelled")
                                val n = input.read(buf)
                                if (n == -1) break
                                written += n
                                if (written > maxPackFileBytes) throw IllegalStateException("Artifact exceeded cap")
                                output.write(buf, 0, n)
                                val agg = completedBytes + written
                                val pct = ((agg * 100L) / maxOf(approxTotalBytes, agg)).toInt().coerceIn(0, 99)
                                if (pct != lastPct && (pct % 2 == 0 || pct == 99)) {
                                    lastPct = pct
                                    onProgress(pct, agg, maxOf(approxTotalBytes, agg), fileSpec.fileName)
                                }
                            }
                        }
                    }

                    if (!verifySha256(part, fileSpec.sha256)) {
                        part.delete()
                        etagFile.delete()
                        throw SecurityException("SHA-256 mismatch for ${fileSpec.fileName}")
                    }
                    if (target.exists()) target.delete()
                    if (!part.renameTo(target)) {
                        part.copyTo(target, overwrite = true)
                        part.delete()
                    }
                    etagFile.delete()
                    completedBytes += target.length()
                }
            }
            onProgress(100, completedBytes, completedBytes, "")
            Result.success(dir)
        } catch (ce: CancellationException) {
            Result.failure(ce)
        } catch (e: Exception) {
            Result.failure(e)
        }
    }
}
