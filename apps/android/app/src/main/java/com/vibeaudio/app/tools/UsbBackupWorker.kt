package com.vibeaudio.app.tools

import android.content.Context
import android.net.Uri
import androidx.documentfile.provider.DocumentFile
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.util.concurrent.atomic.AtomicBoolean

data class UsbBackupResult(
    val copied: Int,
    val skipped: Int,
    val failed: Int,
    val copiedBytes: Long,
    val stoppedReason: String? = null
)

/**
 * Incremental SAF-to-SAF backup worker mirroring audiobook library folders + optional backup JSON/XML
 * onto a USB/OTG drive or secondary folder. Skips unchanged files using name + exact size match.
 */
class UsbBackupWorker(private val context: Context) {
    private val cancelled = AtomicBoolean(false)

    fun cancel() {
        cancelled.set(true)
    }

    suspend fun run(
        sourceUriStr: String,
        targetUriStr: String,
        backupJson: String?,
        onProgress: (copied: Int, skipped: Int, currentFile: String, copiedBytes: Long) -> Unit
    ): UsbBackupResult = withContext(Dispatchers.IO) {
        cancelled.set(false)
        val srcRoot = DocumentFile.fromTreeUri(context, Uri.parse(sourceUriStr))
            ?: return@withContext UsbBackupResult(0, 0, 0, 0L, "Invalid source folder")
        val dstRoot = DocumentFile.fromTreeUri(context, Uri.parse(targetUriStr))
            ?: return@withContext UsbBackupResult(0, 0, 0, 0L, "Invalid USB/backup destination")
        // Root-collision safety guard: refuse mirroring a folder onto itself or inside its own subtree
        if (srcRoot.uri == dstRoot.uri || dstRoot.uri.toString().startsWith(srcRoot.uri.toString() + "%2F")) {
            return@withContext UsbBackupResult(0, 0, 0, 0L, "Destination cannot be inside source folder")
        }

        val mirrorRoot = dstRoot.findFile("VibeAudioBackup") ?: dstRoot.createDirectory("VibeAudioBackup")
            ?: return@withContext UsbBackupResult(0, 0, 0, 0L, "Cannot create VibeAudioBackup folder")

        var copied = 0
        var skipped = 0
        var failed = 0
        var copiedBytes = 0L

        fun mirrorDir(src: DocumentFile, dst: DocumentFile) {
            for (child in src.listFiles()) {
                if (cancelled.get()) return
                val name = child.name ?: continue
                if (name == "VibeAudioBackup") continue
                if (child.isDirectory) {
                    val sub = dst.findFile(name) ?: dst.createDirectory(name)
                    if (sub == null) {
                        failed += 1
                        continue
                    }
                    mirrorDir(child, sub)
                } else if (child.isFile) {
                    val existing = dst.findFile(name)
                    val sameSize = existing != null && existing.isFile && existing.length() == child.length()
                    val upToDate = sameSize && (existing!!.lastModified() <= 0L || child.lastModified() <= 0L || existing.lastModified() >= child.lastModified())
                    if (upToDate) {
                        skipped += 1
                        onProgress(copied, skipped, name, copiedBytes)
                        continue
                    }
                    try {
                        val mime = child.type ?: "application/octet-stream"
                        if (existing != null) existing.delete()
                        val targetDoc = dst.createFile(mime, name)
                        if (targetDoc == null) {
                            failed += 1
                            continue
                        }
                        var fileBytes = 0L
                        context.contentResolver.openInputStream(child.uri)?.use { input ->
                            context.contentResolver.openOutputStream(targetDoc.uri)?.use { out ->
                                val buf = ByteArray(64 * 1024)
                                while (true) {
                                    if (cancelled.get()) return
                                    val n = input.read(buf)
                                    if (n == -1) break
                                    out.write(buf, 0, n)
                                    fileBytes += n
                                }
                            } ?: throw IllegalStateException("Cannot open destination output stream")
                        } ?: throw IllegalStateException("Cannot open source input stream")
                        copied += 1
                        copiedBytes += fileBytes
                        onProgress(copied, skipped, name, copiedBytes)
                    } catch (_: Throwable) {
                        failed += 1
                    }
                }
            }
        }

        mirrorDir(srcRoot, mirrorRoot)

        // Write latest scrubbed portable backup JSON snapshot alongside mirrored folders
        if (!cancelled.get() && !backupJson.isNullOrBlank()) {
            try {
                mirrorRoot.findFile("vibeaudio-backup.json")?.delete()
                val jsonDoc = mirrorRoot.createFile("application/json", "vibeaudio-backup.json")
                if (jsonDoc != null) {
                    context.contentResolver.openOutputStream(jsonDoc.uri)?.use { out ->
                        out.write(backupJson.toByteArray(Charsets.UTF_8))
                    }
                }
            } catch (_: Throwable) {
                failed += 1
            }
        }

        val reason = if (cancelled.get()) "Cancelled" else null
        UsbBackupResult(copied, skipped, failed, copiedBytes, reason)
    }
}
