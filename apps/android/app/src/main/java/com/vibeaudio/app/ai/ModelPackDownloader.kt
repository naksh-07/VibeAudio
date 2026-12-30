package com.vibeaudio.app.ai

import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.BatteryManager
import android.os.StatFs
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import okhttp3.Call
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
 * - Fails closed on missing/mismatched SHA-256 and gates readiness on a `.ready` sentinel
 * - Validates `Content-Range` on HTTP 206, recovers from HTTP 416, checks `StatFs`, cancels active `Call`
 */
class ModelPackDownloader(private val context: Context) {
    private val client = OkHttpClient.Builder()
        .connectTimeout(20, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        .callTimeout(45, TimeUnit.MINUTES)
        .followRedirects(false)
        .build()

    private val activeCancelled = ConcurrentHashMap.newKeySet<String>()
    private val activeCalls = ConcurrentHashMap<String, Call>()
    private val packMutexes = ConcurrentHashMap<String, Mutex>()
    private val maxPackFileBytes = 2048L * 1024L * 1024L // 2 GB cap per artifact (matches VibeDownloaderPlugin)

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

    private fun readySentinel(packId: String): File = File(packDir(packId), ".ready")

    fun isPackReady(packId: String): Boolean {
        val spec = ModelPackCatalog.find(packId) ?: return false
        val dir = packDir(packId)
        val sentinel = readySentinel(packId)
        if (!sentinel.isFile) return false
        return spec.files.all { f ->
            val target = File(dir, f.fileName)
            target.isFile && target.length() > 0L
        }
    }

    /**
     * Background migration helper: stamps `.ready` for legacy pre-sentinel packs ONLY if every file
     * exists and matches its pinned SHA-256 hash.
     */
    suspend fun verifyLegacyPacks() = withContext(Dispatchers.IO) {
        for (spec in ModelPackCatalog.ALL) {
            if (isPackReady(spec.id)) continue
            val dir = packDir(spec.id)
            if (!dir.exists()) continue
            val hasPart = dir.listFiles()?.any { it.name.endsWith(".part") } == true
            if (hasPart) continue
            val allPresent = spec.files.all { f -> File(dir, f.fileName).isFile && File(dir, f.fileName).length() > 0L }
            if (!allPresent) continue
            val allValid = spec.files.all { f -> verifySha256(File(dir, f.fileName), f.sha256) }
            if (allValid) {
                runCatching { readySentinel(spec.id).writeText("verified\n") }
            }
        }
    }

    fun getDownloadedBytes(packId: String): Long {
        val dir = packDir(packId)
        if (!dir.exists()) return 0L
        return dir.listFiles()
            ?.filter { it.isFile && !it.name.endsWith(".part") && !it.name.endsWith(".etag") && it.name != ".ready" }
            ?.sumOf { it.length() } ?: 0L
    }

    suspend fun deletePack(packId: String): Boolean = withContext(Dispatchers.IO) {
        cancelDownload(packId)
        val mutex = packMutexes.getOrPut(packId) { Mutex() }
        mutex.withLock {
            val dir = packDir(packId)
            if (dir.exists()) dir.deleteRecursively() else false
        }
    }

    fun cancelDownload(packId: String) {
        activeCancelled.add(packId)
        activeCalls.remove(packId)?.cancel()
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

    private fun executeFollowRedirects(
        packId: String,
        initialUrl: String,
        existingBytes: Long,
        validator: String?
    ): okhttp3.Response {
        var current = validateUrl(initialUrl)
        repeat(8) {
            if (activeCancelled.contains(packId)) throw CancellationException("Download cancelled")
            val req = Request.Builder().url(current)
            if (existingBytes > 0L) {
                req.header("Range", "bytes=$existingBytes-")
                if (!validator.isNullOrBlank()) req.header("If-Range", validator)
            }
            val call = client.newCall(req.build())
            activeCalls[packId] = call
            if (activeCancelled.contains(packId)) {
                activeCalls.remove(packId)?.cancel()
                throw CancellationException("Download cancelled")
            }
            val resp = call.execute()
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
        if (expectedHex.isNullOrBlank()) return false // Fail closed when SHA-256 hash is absent
        if (!file.isFile) return false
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

    private fun hasFreeSpace(dir: File, requiredBytes: Long): Boolean {
        return try {
            val st = StatFs(dir.absolutePath)
            st.availableBytes > requiredBytes + 64L * 1024L * 1024L
        } catch (_: Throwable) {
            true
        }
    }

    suspend fun downloadPack(
        packId: String,
        onProgress: (percent: Int, downloadedBytes: Long, totalBytes: Long, fileName: String) -> Unit
    ): Result<File> = withContext(Dispatchers.IO) {
        val spec = ModelPackCatalog.find(packId)
            ?: return@withContext Result.failure(IllegalArgumentException("Unknown model pack: $packId"))
        val mutex = packMutexes.getOrPut(packId) { Mutex() }
        if (!mutex.tryLock()) {
            return@withContext Result.failure(IllegalStateException("${spec.name} is already downloading"))
        }
        try {
            if (spec.sizeMb >= 100.0 && isBatteryLowAndUnplugged()) {
                return@withContext Result.failure(IllegalStateException("Battery below 20% — plug in charger to download ${spec.name}"))
            }
            activeCancelled.remove(packId)
            val dir = packDir(packId).apply { mkdirs() }
            val approxTotalBytes = (spec.sizeMb * 1024.0 * 1024.0).toLong().coerceAtLeast(1L)
            if (!hasFreeSpace(dir, approxTotalBytes - getDownloadedBytes(packId).coerceAtMost(approxTotalBytes))) {
                return@withContext Result.failure(IllegalStateException("Insufficient storage space for ${spec.name}"))
            }
            readySentinel(packId).delete()
            var completedBytes = 0L

            for (fileSpec in spec.files) {
                if (activeCancelled.contains(packId)) throw CancellationException("Download cancelled")
                val target = File(dir, fileSpec.fileName).canonicalFile
                require(target.path.startsWith(dir.canonicalPath + File.separator)) { "Unsafe target file" }
                if (target.isFile && target.length() > 0L && verifySha256(target, fileSpec.sha256)) {
                    completedBytes += target.length()
                    continue
                }
                if (target.exists()) target.delete()

                val part = File(dir, "${fileSpec.fileName}.part")
                val etagFile = File(dir, "${fileSpec.fileName}.etag")
                var retried416 = false

                while (true) {
                    val existing = if (part.exists()) part.length() else 0L
                    val savedTag = if (etagFile.exists()) etagFile.readText().trim().ifEmpty { null } else null

                    val handled = executeFollowRedirects(packId, fileSpec.url, existing, savedTag).use { resp ->
                        if (resp.code == 416 && !retried416) {
                            part.delete()
                            etagFile.delete()
                            retried416 = true
                            return@use false
                        }
                        if (!resp.isSuccessful && resp.code != 206) {
                            throw IllegalStateException("HTTP ${resp.code} downloading ${fileSpec.fileName}")
                        }
                        val body = resp.body ?: throw IllegalStateException("Empty body")
                        var append = false
                        if (resp.code == 206 && existing > 0L) {
                            val cr = resp.header("Content-Range").orEmpty()
                            if (cr.startsWith("bytes $existing-")) {
                                append = true
                            } else {
                                part.delete()
                                etagFile.delete()
                                if (!retried416) {
                                    retried416 = true
                                    return@use false
                                }
                                throw IllegalStateException("Invalid Content-Range header: $cr")
                            }
                        }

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
                            throw SecurityException("SHA-256 verification failed for ${fileSpec.fileName}")
                        }
                        if (target.exists()) target.delete()
                        if (!part.renameTo(target)) {
                            part.copyTo(target, overwrite = true)
                            part.delete()
                        }
                        etagFile.delete()
                        completedBytes += target.length()
                        true
                    }
                    if (handled) break
                }
            }
            readySentinel(packId).writeText("verified\n")
            onProgress(100, completedBytes, completedBytes, "")
            Result.success(dir)
        } catch (ce: CancellationException) {
            Result.failure(ce)
        } catch (e: Exception) {
            Result.failure(e)
        } finally {
            activeCalls.remove(packId)
            mutex.unlock()
        }
    }
}
