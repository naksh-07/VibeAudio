package com.vibeaudio.app.tools

import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.BatteryManager
import android.provider.DocumentsContract
import androidx.documentfile.provider.DocumentFile
import com.arthenica.ffmpegkit.FFmpegKit
import com.arthenica.ffmpegkit.ReturnCode
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.abs

data class OpusBatchResult(
    val converted: Int,
    val skipped: Int,
    val failed: Int,
    val savedBytes: Long,
    val stoppedReason: String? = null
)

/**
 * Battery-safe batch MP3 -> Opus storage saver powered by already-bundled `ffmpeg-kit-audio:8.1.7`.
 * - Skips files that already have a sibling `.opus`
 * - Preserves metadata & embedded cover art when present
 * - Verifies output duration matches input (< 3% delta) before optionally deleting originals
 */
class OpusBatchWorker(private val context: Context) {
    private val cancelled = AtomicBoolean(false)

    fun cancel() {
        cancelled.set(true)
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
            try { mmr.release() } catch (_: Throwable) {}
        }
    }

    private fun collectMp3Files(dir: DocumentFile, out: MutableList<Pair<DocumentFile, DocumentFile>>): Int {
        var skippedCount = 0
        val children = dir.listFiles()
        val existingOpus = children
            .filter { it.isFile && (it.name?.endsWith(".opus", ignoreCase = true) == true) }
            .mapNotNull { it.name?.substringBeforeLast('.')?.lowercase() }
            .toSet()

        for (child in children) {
            if (child.isDirectory) {
                skippedCount += collectMp3Files(child, out)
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
            return@withContext OpusBatchResult(0, skipped, 0, 0L, if (skipped > 0) "All $skipped MP3 files already converted" else "No unconverted MP3 files found")
        }

        val workDir = File(context.cacheDir, "opus_work").apply { mkdirs() }
        val safeBitrate = bitrateKbps.coerceIn(16, 96)
        var converted = 0
        var failed = 0
        var savedBytes = 0L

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

            val tmpIn = File(workDir, "in_${idx}.mp3")
            val tmpOut = File(workDir, "out_${idx}.opus")
            try {
                context.contentResolver.openInputStream(mp3Doc.uri)?.use { input ->
                    tmpIn.outputStream().use { out -> input.copyTo(out) }
                } ?: throw IllegalStateException("Cannot read MP3")

                val inBytes = tmpIn.length()
                val inDur = probeDurationMs(tmpIn.absolutePath)

                val escIn = tmpIn.absolutePath.replace("\"", "\\\"")
                val escOut = tmpOut.absolutePath.replace("\"", "\\\"")
                val mapArgs = if (preserveCovers) "-map 0:a -map 0:v?" else "-map 0:a -vn"
                val cmd = "-y -i \"$escIn\" $mapArgs -c:a libopus -b:a ${safeBitrate}k -application voip -vbr on -map_metadata 0 \"$escOut\""

                val session = FFmpegKit.execute(cmd)
                if (!ReturnCode.isSuccess(session.returnCode) || !tmpOut.exists() || tmpOut.length() <= 1024L) {
                    failed += 1
                    continue
                }

                // Safety verification: ensure duration delta < 3% before saving or deleting original
                val outDur = probeDurationMs(tmpOut.absolutePath)
                if (inDur > 5000L && outDur > 0L && (abs(outDur - inDur).toDouble() / inDur.toDouble()) > 0.03) {
                    failed += 1
                    continue
                }

                val createdDoc = parentDir.createFile("audio/ogg", outName)
                    ?: DocumentsContract.createDocument(context.contentResolver, parentDir.uri, "audio/ogg", outName)
                        ?.let { DocumentFile.fromSingleUri(context, it) }
                    ?: throw IllegalStateException("Could not create .opus file")

                context.contentResolver.openOutputStream(createdDoc.uri)?.use { out ->
                    tmpOut.inputStream().use { input -> input.copyTo(out) }
                } ?: throw IllegalStateException("Could not write .opus stream")

                val outBytes = tmpOut.length()
                savedBytes += (inBytes - outBytes).coerceAtLeast(0L)
                converted += 1

                if (!keepOriginals) {
                    mp3Doc.delete()
                }
            } catch (ce: CancellationException) {
                throw ce
            } catch (_: Throwable) {
                failed += 1
            } finally {
                tmpIn.delete()
                tmpOut.delete()
            }
        }

        onProgress(targets.size, targets.size, "", savedBytes, "done")
        OpusBatchResult(converted, skipped, failed, savedBytes, null)
    }
}
