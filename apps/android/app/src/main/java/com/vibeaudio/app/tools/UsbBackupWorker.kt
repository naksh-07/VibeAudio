package com.vibeaudio.app.tools

import android.content.Context
import android.net.Uri
import androidx.documentfile.provider.DocumentFile
import com.vibeaudio.app.SafeUriResolver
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
 * Hardened incremental SAF-to-SAF backup worker:
 * - Decoded `DocumentsContract.getTreeDocumentId()` root-collision guard
 * - `O(N)` destination directory indexing instead of `findFile()` inside loops
 * - FAT32/exFAT `±2s` timestamp skew tolerance
 * - Temp `.part` write + exact byte verification before removing/replacing existing backup file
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
        val srcUri = Uri.parse(sourceUriStr)
        val dstUri = Uri.parse(targetUriStr)
        val srcRoot = DocumentFile.fromTreeUri(context, srcUri)
            ?: return@withContext UsbBackupResult(0, 0, 0, 0L, "Invalid source folder")
        val dstRoot = DocumentFile.fromTreeUri(context, dstUri)
            ?: return@withContext UsbBackupResult(0, 0, 0, 0L, "Invalid USB/backup destination")

        if (SafeUriResolver.isTreeInsideOrEqual(srcUri, dstUri)) {
            return@withContext UsbBackupResult(0, 0, 0, 0L, "Destination cannot be inside source folder")
        }

        val mirrorRoot = dstRoot.findFile("VibeAudioBackup") ?: dstRoot.createDirectory("VibeAudioBackup")
            ?: return@withContext UsbBackupResult(0, 0, 0, 0L, "Cannot create VibeAudioBackup folder")

        var copied = 0
        var skipped = 0
        var failed = 0
        var copiedBytes = 0L
        var firstError: String? = null

        fun mirrorDir(src: DocumentFile, dst: DocumentFile) {
            val srcChildren = try { src.listFiles() } catch (_: Throwable) {
                failed += 1
                return
            }
            val dstIndex = try {
                dst.listFiles().associateBy { it.name ?: "" }
            } catch (_: Throwable) {
                emptyMap()
            }

            for (child in srcChildren) {
                if (cancelled.get()) return
                val name = child.name ?: continue
                if (name == "VibeAudioBackup" || name.endsWith(".va_part")) continue

                if (child.isDirectory) {
                    val existingSub = dstIndex[name]?.takeIf { it.isDirectory }
                    val sub = existingSub ?: dst.createDirectory(name)
                    if (sub == null) {
                        failed += 1
                        continue
                    }
                    mirrorDir(child, sub)
                } else if (child.isFile) {
                    val existing = dstIndex[name]
                    val srcLen = child.length()
                    val srcMod = child.lastModified()
                    val existingMod = existing?.lastModified() ?: 0L
                    val sameSize = existing != null && existing.isFile && existing.length() == srcLen
                    val upToDate = sameSize && (existingMod <= 0L || srcMod <= 0L || existingMod + 2000L >= srcMod)
                    if (upToDate) {
                        skipped += 1
                        onProgress(copied, skipped, name, copiedBytes)
                        continue
                    }

                    val partName = "$name.va_part"
                    var partDoc: DocumentFile? = null
                    try {
                        val mime = child.type ?: "application/octet-stream"
                        dstIndex[partName]?.delete()
                        // Use octet-stream for temp .va_part so SAF providers never append an audio extension
                        val doc = dst.createFile("application/octet-stream", partName)
                            ?: throw IllegalStateException("Cannot create temp backup file")
                        partDoc = doc

                        var fileBytes = 0L
                        context.contentResolver.openInputStream(child.uri)?.use { input ->
                            context.contentResolver.openOutputStream(doc.uri)?.use { out ->
                                val buf = ByteArray(64 * 1024)
                                while (true) {
                                    if (cancelled.get()) {
                                        runCatching { doc.delete() }
                                        return
                                    }
                                    val n = input.read(buf)
                                    if (n == -1) break
                                    out.write(buf, 0, n)
                                    fileBytes += n
                                }
                                out.flush()
                            } ?: throw IllegalStateException("Cannot open destination output stream")
                        } ?: throw IllegalStateException("Cannot open source input stream")

                        if (srcLen > 0L && fileBytes != srcLen) {
                            throw IllegalStateException("Incomplete copy for $name")
                        }

                        // Keep existing valid backup untouched until the replacement is safely finalized!
                        if (existing == null) {
                            val renamed = runCatching { doc.renameTo(name) }.getOrDefault(false)
                            if (!renamed) {
                                val finalDoc = dst.createFile(mime, name)
                                    ?: throw IllegalStateException("Cannot finalize $name")
                                var verified = 0L
                                context.contentResolver.openInputStream(doc.uri)?.use { input ->
                                    context.contentResolver.openOutputStream(finalDoc.uri)?.use { out ->
                                        verified = input.copyTo(out)
                                        out.flush()
                                    } ?: throw IllegalStateException("Cannot open final output stream")
                                } ?: throw IllegalStateException("Cannot reopen temp backup stream")
                                if (verified != fileBytes) {
                                    runCatching { finalDoc.delete() }
                                    throw IllegalStateException("Finalized backup size mismatch for $name")
                                }
                                runCatching { doc.delete() }
                            }
                        } else {
                            var verified = 0L
                            val tempOrigName = "$name.va_old"
                            dstIndex[tempOrigName]?.delete()
                            val backedUpOld = runCatching { existing.renameTo(tempOrigName) }.getOrDefault(false)
                            if (backedUpOld) {
                                val renamed = runCatching { doc.renameTo(name) }.getOrDefault(false)
                                if (renamed) {
                                    runCatching { existing.delete() }
                                } else {
                                    runCatching { existing.renameTo(name) }
                                    throw IllegalStateException("Cannot swap replacement for $name")
                                }
                            } else {
                                context.contentResolver.openInputStream(doc.uri)?.use { input ->
                                    context.contentResolver.openOutputStream(existing.uri, "rwt")?.use { out ->
                                        verified = input.copyTo(out)
                                        out.flush()
                                    } ?: throw IllegalStateException("Cannot overwrite existing backup for $name")
                                } ?: throw IllegalStateException("Cannot reopen temp backup stream")
                                if (verified != fileBytes) {
                                    throw IllegalStateException("Overwrite backup size mismatch for $name")
                                }
                                runCatching { doc.delete() }
                            }
                        }
                        partDoc = null
                        copied += 1
                        copiedBytes += fileBytes
                        onProgress(copied, skipped, name, copiedBytes)
                    } catch (e: Throwable) {
                        runCatching { partDoc?.delete() }
                        failed += 1
                        if (firstError == null) firstError = "$name: ${e.message ?: "error"}"
                    }
                }
            }
        }

        mirrorDir(srcRoot, mirrorRoot)

        // Write latest scrubbed portable backup JSON snapshot safely via .va_part
        if (!cancelled.get() && !backupJson.isNullOrBlank()) {
            var jsonPart: DocumentFile? = null
            try {
                mirrorRoot.findFile("vibeaudio-backup.json.va_part")?.delete()
                val jDoc = mirrorRoot.createFile("application/octet-stream", "vibeaudio-backup.json.va_part")
                jsonPart = jDoc
                if (jDoc != null) {
                    val bytes = backupJson.toByteArray(Charsets.UTF_8)
                    context.contentResolver.openOutputStream(jDoc.uri)?.use { out ->
                        out.write(bytes)
                        out.flush()
                    } ?: throw IllegalStateException("Cannot write temp backup.json")
                    val existingJson = mirrorRoot.findFile("vibeaudio-backup.json")
                    if (existingJson == null) {
                        val renamed = runCatching { jDoc.renameTo("vibeaudio-backup.json") }.getOrDefault(false)
                        if (!renamed) {
                            val finalJson = mirrorRoot.createFile("application/json", "vibeaudio-backup.json")
                                ?: throw IllegalStateException("Cannot finalize backup.json")
                            context.contentResolver.openOutputStream(finalJson.uri)?.use {
                                it.write(bytes); it.flush()
                            } ?: throw IllegalStateException("Cannot write backup.json")
                            runCatching { jDoc.delete() }
                        }
                    } else {
                        context.contentResolver.openOutputStream(existingJson.uri, "rwt")?.use {
                            it.write(bytes); it.flush()
                        } ?: throw IllegalStateException("Cannot overwrite backup.json")
                        runCatching { jDoc.delete() }
                    }
                    jsonPart = null
                }
            } catch (e: Throwable) {
                runCatching { jsonPart?.delete() }
                failed += 1
                if (firstError == null) firstError = "backup.json: ${e.message ?: "error"}"
            }
        }

        val reason = when {
            cancelled.get() -> "Cancelled"
            copied == 0 && failed > 0 -> firstError
            else -> null
        }
        UsbBackupResult(copied, skipped, failed, copiedBytes, reason)
    }
}
