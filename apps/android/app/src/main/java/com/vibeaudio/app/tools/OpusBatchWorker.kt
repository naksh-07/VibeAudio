package com.vibeaudio.app.tools

import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.BatteryManager
import android.os.StatFs
import android.provider.DocumentsContract
import androidx.documentfile.provider.DocumentFile
import com.arthenica.ffmpegkit.FFmpegKit
import com.arthenica.ffmpegkit.FFmpegSession
import com.arthenica.ffmpegkit.ReturnCode
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.util.UUID
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong
import kotlin.math.abs

data class OpusBatchResult(
    val converted: Int,
    val skipped: Int,
    val failed: Int,
    val savedBytes: Long,
    val stoppedReason: String? = null
)

/**
 * Battery-safe batch MP3 -> Opus storage saver powered by `ffmpeg-kit-audio:8.1.7`.
 * - Uses `FFmpegKit.executeWithArguments()` (zero shell/quote injection)
 * - Drops broken `-map 0:v?` cover muxing in Ogg Opus (saves clean audio stream `-vn`)
 * - Strictly requires `inDur > 0 && outDur > 0 && delta <= 3%`, exact byte count, AND re-probes
 *   `createdDoc.uri` before deleting original MP3s when `keepOriginals == false`.
 */
class OpusBatchWorker(private val context: Context) {
    private val cancelled = AtomicBoolean(false)
    private val activeSessionId = AtomicLong(-1L)

    fun cancel() {
        cancelled.set(true)
        val sid = activeSessionId.getAndSet(-1L)
        if (sid > 0L) {
            runCatching { FFmpegKit.cancel(sid) }
        }
    }

    private fun batteryLevelAndCharging(): Pair<Int, Boolean> {
        val intent = context.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
            ?: return 100 to true
        val level = intent.getIntExtra(BatteryManager.EXTRA_LEVEL, -1)
        val scale = intent.getIntExtra(BatteryManager.EXTRA_SCALE, 100).coerceAtLeast(1)
        val status = intent.getIntExtra(BatteryManager.EXTRA_STATUS, -1)
        val charging = status == BatteryManager.BATTERY_STATUS_CHARGING || status == BatteryManager.BATTERY_STATUS_FULL
        val pct = if (level >= 0) (level * 100) / scale else 100
        return pct to charging
    }

    private fun probeDurationMs(path: String): Long {
        val mmr = MediaMetadataRetriever()
        return try {
            mmr.setDataSource(path)
            mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull() ?: 0L
        } catch (_: Throwable) {
            0L
        } finally {
            runCatching { mmr.release() }
        }
    }

    private fun probeUriDurationMs(uri: Uri): Long {
        val mmr = MediaMetadataRetriever()
        return try {
            mmr.setDataSource(context, uri)
            mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull() ?: 0L
        } catch (_: Throwable) {
            0L
        } finally {
            runCatching { mmr.release() }
        }
    }

    private fun collectMp3Files(
        dir: DocumentFile,
        out: MutableList<Pair<DocumentFile, DocumentFile>>,
        depth: Int = 0,
        visited: MutableSet<String> = mutableSetOf()
    ): Int {
        if (depth > 6 || !visited.add(dir.uri.toString())) return 0
        var skippedCount = 0
        val children = try {
            dir.listFiles()
        } catch (_: Throwable) {
            return 0
        }
        val existingOpus = children
            .filter {
                it.isFile &&
                    it.length() > 1024L &&
                    (it.name?.endsWith(".opus", ignoreCase = true) == true ||
                        it.name?.endsWith(".opus.ogg", ignoreCase = true) == true)
            }
            .mapNotNull {
                it.name?.removeSuffix(".ogg")?.removeSuffix(".OGG")?.substringBeforeLast('.')?.lowercase()
            }
            .toSet()

        for (child in children) {
            if (child.isDirectory) {
                skippedCount += collectMp3Files(child, out, depth + 1, visited)
            } else if (child.isFile) {
                val name = child.name ?: continue
                if (!name.endsWith(".mp3", ignoreCase = true)) continue
                val base = name.substringBeforeLast('.').lowercase()
                if (base in existingOpus) {
                    skippedCount += 1
                    continue
                }
                out.add(dir to child)
            }
        }
        return skippedCount
    }

    suspend fun run(
        folderUriStr: String,
        bitrateKbps: Int,
        keepOriginals: Boolean,
        minBatteryPct: Int,
        preserveCovers: Boolean,
        onProgress: (index: Int, total: Int, fileName: String, savedBytes: Long, status: String) -> Unit
    ): OpusBatchResult = withContext(Dispatchers.IO) {
        cancelled.set(false)
        val root = DocumentFile.fromTreeUri(context, Uri.parse(folderUriStr))
            ?: return@withContext OpusBatchResult(0, 0, 0, 0L, "Invalid folder URI")

        val targets = mutableListOf<Pair<DocumentFile, DocumentFile>>()
        val skipped = collectMp3Files(root, targets)
        if (targets.isEmpty()) {
            return@withContext OpusBatchResult(
                0,
                skipped,
                0,
                0L,
                if (skipped > 0) "All $skipped MP3 files already converted" else "No unconverted MP3 files found"
            )
        }

        val workDir = File(context.cacheDir, "opus_work").apply { mkdirs() }
        val safeBitrate = bitrateKbps.coerceIn(16, 96)
        var converted = 0
        var failed = 0
        var savedBytes = 0L
        var firstError: String? = null
        val folderCoverCache = HashMap<String, Boolean>()

        for ((idx, pair) in targets.withIndex()) {
            if (cancelled.get()) {
                return@withContext OpusBatchResult(converted, skipped, failed, savedBytes, "Cancelled")
            }
            val (pct, charging) = batteryLevelAndCharging()
            if (!charging && pct < minBatteryPct.coerceIn(15, 60)) {
                return@withContext OpusBatchResult(
                    converted,
                    skipped,
                    failed,
                    savedBytes,
                    "Paused: battery $pct% below $minBatteryPct% guard"
                )
            }

            val (parentDir, mp3Doc) = pair
            val name = mp3Doc.name ?: continue
            val outName = "${name.substringBeforeLast('.')}.opus"
            onProgress(idx + 1, targets.size, name, savedBytes, "converting")

            val runId = UUID.randomUUID().toString()
            val tmpIn = File(workDir, "in_$runId.mp3")
            val tmpOut = File(workDir, "out_$runId.opus")
            var createdDoc: DocumentFile? = null

            try {
                val estLen = mp3Doc.length().coerceAtLeast(0L)
                val avail = runCatching { StatFs(workDir.absolutePath).availableBytes }.getOrDefault(Long.MAX_VALUE)
                if (avail < (estLen * 2L + 16L * 1024 * 1024)) {
                    throw IllegalStateException("Not enough free cache space to convert $name")
                }

                context.contentResolver.openInputStream(mp3Doc.uri)?.use { input ->
                    tmpIn.outputStream().use { out -> input.copyTo(out) }
                } ?: throw IllegalStateException("Cannot read MP3")

                val inBytes = tmpIn.length()
                val inDur = probeDurationMs(tmpIn.absolutePath)

                // Preserve embedded MP3 cover art as sibling cover.jpg if none exists in folder yet (cached per directory)
                if (preserveCovers) {
                    runCatching {
                        val dirKey = parentDir.uri.toString()
                        val hasCover = folderCoverCache.getOrPut(dirKey) {
                            parentDir.listFiles().any {
                                it.isFile && (it.name ?: "").lowercase().let { n ->
                                    n == "cover.jpg" || n == "cover.jpeg" || n == "cover.png" || n == "folder.jpg"
                                }
                            }
                        }
                        if (!hasCover) {
                            val mmr = MediaMetadataRetriever()
                            try {
                                mmr.setDataSource(tmpIn.absolutePath)
                                val art = mmr.embeddedPicture
                                if (art != null && art.isNotEmpty()) {
                                    val coverDoc = parentDir.createFile("image/jpeg", "cover.jpg")
                                    if (coverDoc != null) {
                                        context.contentResolver.openOutputStream(coverDoc.uri, "w")?.use { it.write(art) }
                                        folderCoverCache[dirKey] = true
                                    }
                                }
                            } finally {
                                runCatching { mmr.release() }
                            }
                        }
                    }
                }

                // Always use executeWithArgumentsAsync + -vn so cancel() interrupts running FFmpeg sessions
                val args = arrayOf(
                    "-y", "-protocol_whitelist", "file",
                    "-i", tmpIn.absolutePath,
                    "-map", "0:a", "-vn",
                    "-c:a", "libopus", "-b:a", "${safeBitrate}k",
                    "-application", "voip", "-vbr", "on",
                    "-map_metadata", "0",
                    tmpOut.absolutePath
                )

                val done = CompletableDeferred<FFmpegSession>()
                val asyncSession = FFmpegKit.executeWithArgumentsAsync(args) { completed ->
                    done.complete(completed)
                }
                activeSessionId.set(asyncSession.sessionId)
                if (cancelled.get()) {
                    runCatching { FFmpegKit.cancel(asyncSession.sessionId) }
                }
                val session = done.await()
                activeSessionId.set(-1L)
                if (cancelled.get()) {
                    return@withContext OpusBatchResult(converted, skipped, failed, savedBytes, "Cancelled")
                }
                if (!ReturnCode.isSuccess(session.returnCode) || !tmpOut.exists() || tmpOut.length() <= 1024L) {
                    failed += 1
                    if (firstError == null) firstError = "FFmpeg rc=${session.returnCode} on $name"
                    continue
                }

                // Strict duration verification before writing (fail closed when output duration is invalid)
                val outDur = probeDurationMs(tmpOut.absolutePath)
                if (outDur <= 0L) {
                    failed += 1
                    if (firstError == null) firstError = "Produced unreadable Opus output for $name"
                    continue
                }
                if (inDur > 0L) {
                    if ((abs(outDur - inDur).toDouble() / inDur.toDouble()) > 0.03) {
                        failed += 1
                        if (firstError == null) firstError = "Duration mismatch on $name"
                        continue
                    }
                } else if (!keepOriginals) {
                    // Never delete original MP3 if source duration could not be verified
                    failed += 1
                    if (firstError == null) firstError = "Cannot verify duration safely for $name"
                    continue
                }

                // Clean up any tiny/corrupt <= 1 KB duplicate sibling before creating the new .opus file
                val targetBase = name.substringBeforeLast('.').lowercase()
                runCatching {
                    parentDir.listFiles().forEach { sibling ->
                        if (sibling.isFile && sibling.length() <= 1024L) {
                            val sName = sibling.name ?: return@forEach
                            if (sName.endsWith(".opus", ignoreCase = true) || sName.endsWith(".opus.ogg", ignoreCase = true)) {
                                val sBase = sName.removeSuffix(".ogg").removeSuffix(".OGG").substringBeforeLast('.').lowercase()
                                if (sBase == targetBase) sibling.delete()
                            }
                        }
                    }
                }

                val doc = parentDir.createFile("audio/opus", outName)
                    ?: parentDir.createFile("audio/ogg", outName)
                    ?: DocumentsContract.createDocument(context.contentResolver, parentDir.uri, "audio/ogg", outName)
                        ?.let { DocumentFile.fromSingleUri(context, it) }
                    ?: throw IllegalStateException("Could not create .opus file")
                createdDoc = doc

                var writtenBytes = 0L
                context.contentResolver.openOutputStream(doc.uri)?.use { out ->
                    tmpOut.inputStream().use { input ->
                        val buf = ByteArray(64 * 1024)
                        while (true) {
                            val n = input.read(buf)
                            if (n < 0) break
                            out.write(buf, 0, n)
                            writtenBytes += n
                        }
                        out.flush()
                    }
                } ?: throw IllegalStateException("Could not write .opus stream")

                val outBytes = tmpOut.length()
                if (writtenBytes != outBytes) {
                    runCatching { doc.delete() }
                    createdDoc = null
                    failed += 1
                    if (firstError == null) firstError = "Incomplete write on $outName"
                    continue
                }

                savedBytes += (inBytes - outBytes).coerceAtLeast(0L)
                converted += 1

                if (!keepOriginals) {
                    // Re-probe final written SAF document before removing original MP3
                    val finalDur = probeUriDurationMs(doc.uri)
                    if (inDur > 0L && finalDur > 0L && (abs(finalDur - inDur).toDouble() / inDur.toDouble()) <= 0.03) {
                        mp3Doc.delete()
                    }
                }
            } catch (ce: CancellationException) {
                val sid = activeSessionId.getAndSet(-1L)
                if (sid > 0L) {
                    runCatching { FFmpegKit.cancel(sid) }
                }
                runCatching { createdDoc?.delete() }
                throw ce
            } catch (e: Throwable) {
                runCatching { createdDoc?.delete() }
                failed += 1
                if (firstError == null) firstError = "${name}: ${e.message ?: "error"}"
            } finally {
                tmpIn.delete()
                tmpOut.delete()
            }
        }

        onProgress(targets.size, targets.size, "", savedBytes, "done")
        val reason = if (converted == 0 && failed > 0) firstError else null
        OpusBatchResult(converted, skipped, failed, savedBytes, reason)
    }
}
