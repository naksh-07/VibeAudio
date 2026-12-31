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

        val visitedDirs = mutableSetOf<String>()
        val maxDepth = 12

        fun mirrorDir(src: DocumentFile, dst: DocumentFile, depth: Int = 0) {
            if (depth > maxDepth || !visitedDirs.add(src.uri.toString())) return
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
                if (name == "VibeAudioBackup" || name.endsWith(".va_part") || name.endsWith(".va_old") || name.endsWith(".va_bak")) continue

                if (child.isDirectory) {
                    val existingSub = dstIndex[name]?.takeIf { it.isDirectory }
                    val sub = existingSub ?: dst.createDirectory(name)
                    if (sub == null) {
                        failed += 1
                        continue
                    }
                    mirrorDir(child, sub, depth + 1)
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
                        var wasCancelled = false
                        context.contentResolver.openInputStream(child.uri)?.use { input ->
                            context.contentResolver.openOutputStream(doc.uri)?.use { out ->
                                val buf = ByteArray(64 * 1024)
                                while (true) {
                                    if (cancelled.get()) {
                                        wasCancelled = true
                                        break
                                    }
                                    val n = input.read(buf)
                                    if (n == -1) break
                                    out.write(buf, 0, n)
                                    fileBytes += n
                                }
                                if (!wasCancelled) out.flush()
                            } ?: throw IllegalStateException("Cannot open destination output stream")
                        } ?: throw IllegalStateException("Cannot open source input stream")
                        // Delete .va_part only after both input and output streams have closed cleanly
                        if (wasCancelled) {
                            runCatching { doc.delete() }
                            return
                        }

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
                                // Keep intact .va_part on failure; only delete after a verified write
                                var fallbackCopyOk = false
                                var restoreOk = false
                                dst.findFile("$name.va_bak")?.delete()
                                val origBackup = dst.createFile("application/octet-stream", "$name.va_bak")
                                    ?: throw IllegalStateException("Cannot create rollback backup for $name")
                                try {
                                    var bakBytes = 0L
                                    context.contentResolver.openInputStream(existing.uri)?.use { input ->
                                        context.contentResolver.openOutputStream(origBackup.uri)?.use { out ->
                                            bakBytes = input.copyTo(out); out.flush()
                                        } ?: throw IllegalStateException("Cannot write rollback backup for $name")
                                    } ?: throw IllegalStateException("Cannot read existing backup for $name")
                                    if (existing.length() > 0L && bakBytes != existing.length()) {
                                        throw IllegalStateException("Incomplete rollback backup for $name")
                                    }
                                    try {
                                        context.contentResolver.openInputStream(doc.uri)?.use { input ->
                                            context.contentResolver.openOutputStream(existing.uri, "rwt")?.use { out ->
                                                verified = input.copyTo(out)
                                                out.flush()
                                            } ?: throw IllegalStateException("Cannot overwrite existing backup for $name")
                                        } ?: throw IllegalStateException("Cannot reopen temp backup stream")
                                        if (verified != fileBytes) {
                                            throw IllegalStateException("Overwrite backup size mismatch for $name")
                                        }
                                        fallbackCopyOk = true
                                    } catch (copyErr: Throwable) {
                                        restoreOk = runCatching {
                                            var restoredBytes = 0L
                                            context.contentResolver.openInputStream(origBackup.uri)?.use { input ->
                                                context.contentResolver.openOutputStream(existing.uri, "rwt")?.use { out ->
                                                    restoredBytes = input.copyTo(out)
                                                    out.flush()
                                                } ?: throw IllegalStateException("Cannot open restore stream")
                                            } ?: throw IllegalStateException("Cannot open rollback backup")
                                            bakBytes == 0L || restoredBytes == bakBytes
                                        }.getOrDefault(false)
                                        throw copyErr
                                    }
                                } finally {
                                    if (fallbackCopyOk) {
                                        runCatching { doc.delete() }
                                    }
                                    if (fallbackCopyOk || restoreOk) {
                                        runCatching { origBackup.delete() }
                                    }
                                }
                            }
                        }
                        partDoc = null
                        copied += 1
                        copiedBytes += fileBytes
                        onProgress(copied, skipped, name, copiedBytes)
                    } catch (e: Throwable) {
                        // Always clean up failed .va_part files (including 0-byte failures)
                        if (partDoc != null) {
                            runCatching { partDoc.delete() }
                        }
                        failed += 1
                        if (firstError == null) firstError = "$name: ${e.message ?: "error"}"
                    }
                }
            }
        }

        mirrorDir(srcRoot, mirrorRoot, 0)

        // Write latest scrubbed portable backup JSON snapshot safely via .va_part + .va_old swap
        if (!cancelled.get() && !backupJson.isNullOrBlank()) {
            var jsonPart: DocumentFile? = null
            var jsonWriteSucceeded = false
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
                        val oldJsonName = "vibeaudio-backup.json.va_old"
                        mirrorRoot.findFile(oldJsonName)?.delete()
                        val backedUpOld = runCatching { existingJson.renameTo(oldJsonName) }.getOrDefault(false)
                        if (backedUpOld) {
                            val renamed = runCatching { jDoc.renameTo("vibeaudio-backup.json") }.getOrDefault(false)
                            if (renamed) {
                                runCatching { existingJson.delete() }
                            } else {
                                runCatching { existingJson.renameTo("vibeaudio-backup.json") }
                                throw IllegalStateException("Cannot swap replacement for backup.json")
                            }
                        } else {
                            // Do not truncate existingJson directly; require a verified rollback copy first
                            val oldCopy = mirrorRoot.createFile("application/octet-stream", oldJsonName)
                                ?: throw IllegalStateException("Cannot create rollback copy for backup.json")
                            try {
                                var bakBytes = 0L
                                context.contentResolver.openInputStream(existingJson.uri)?.use { input ->
                                    context.contentResolver.openOutputStream(oldCopy.uri)?.use { out ->
                                        bakBytes = input.copyTo(out); out.flush()
                                    } ?: throw IllegalStateException("Cannot write rollback copy for backup.json")
                                } ?: throw IllegalStateException("Cannot read existing backup.json")
                                if (existingJson.length() > 0L && bakBytes != existingJson.length()) {
                                    throw IllegalStateException("Incomplete rollback copy for backup.json")
                                }
                                context.contentResolver.openOutputStream(existingJson.uri, "rwt")?.use {
                                    it.write(bytes); it.flush()
                                } ?: throw IllegalStateException("Cannot overwrite backup.json")
                                runCatching { jDoc.delete() }
                            } catch (err: Throwable) {
                                runCatching {
                                    context.contentResolver.openInputStream(oldCopy.uri)?.use { input ->
                                        context.contentResolver.openOutputStream(existingJson.uri, "rwt")?.use { out ->
                                            input.copyTo(out); out.flush()
                                        }
                                    }
                                }
                                throw err
                            } finally {
                                runCatching { oldCopy.delete() }
                            }
                        }
                    }
                    jsonWriteSucceeded = true
                    jsonPart = null
                }
            } catch (e: Throwable) {
                if (!jsonWriteSucceeded && jsonPart != null) {
                    runCatching { jsonPart.delete() }
                }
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
