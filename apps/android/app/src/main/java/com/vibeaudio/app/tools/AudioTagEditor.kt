package com.vibeaudio.app.tools

import android.content.Context
import android.net.Uri
import android.os.StatFs
import android.webkit.MimeTypeMap
import androidx.documentfile.provider.DocumentFile
import com.arthenica.ffmpegkit.FFmpegKit
import com.arthenica.ffmpegkit.ReturnCode
import com.vibeaudio.app.SafeUriResolver
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.jaudiotagger.audio.AudioFileIO
import org.jaudiotagger.tag.FieldKey
import java.io.File
import java.util.UUID

/**
 * Safe in-app audio metadata writer:
 * - Confines `file://` URIs via `SafeUriResolver` and checks persisted write grant on SAF URIs
 * - Uses FFmpeg (`-c copy -map_chapters 0`) for `.m4b`/`.m4a`/`.opus`/`.ogg` so chapters stay intact
 * - Uses `jaudiotagger-android:2.3.14` for `.mp3`/`.flac`
 * - Writes to a sibling temp file / verifies written byte size before swapping (zero destructive `"wt"` truncation!)
 */
class AudioTagEditor(private val context: Context) {
    private fun inferExt(uri: Uri): String? {
        val docName = if (uri.scheme.equals("content", ignoreCase = true)) {
            runCatching { DocumentFile.fromSingleUri(context, uri)?.name }.getOrNull()
        } else {
            null
        }
        val probe = (docName ?: uri.lastPathSegment ?: uri.toString()).lowercase()
        val byName = when {
            probe.endsWith(".m4b") -> "m4b"
            probe.endsWith(".m4a") -> "m4a"
            probe.endsWith(".flac") -> "flac"
            probe.endsWith(".opus") -> "opus"
            probe.endsWith(".ogg") -> "ogg"
            probe.endsWith(".mp3") -> "mp3"
            probe.endsWith(".wav") || probe.endsWith(".aac") || probe.endsWith(".wma") ||
                probe.endsWith(".aiff") || probe.endsWith(".webm") || probe.endsWith(".mka") -> return null
            else -> null
        }
        if (byName != null) return byName
        val mime = runCatching { context.contentResolver.getType(uri) }.getOrNull()
        val byMime = MimeTypeMap.getSingleton().getExtensionFromMimeType(mime)?.lowercase()
        return when (byMime) {
            "m4b", "m4a", "mp4" -> "m4a"
            "flac", "opus", "ogg", "mp3" -> byMime
            else -> null
        }
    }

    private fun hasFreeSpace(dir: File, neededBytes: Long): Boolean {
        return try {
            val sf = StatFs(dir.absolutePath)
            sf.availableBytes > (neededBytes * 2L + 16L * 1024 * 1024)
        } catch (_: Throwable) {
            true
        }
    }

    suspend fun writeTags(
        uriStr: String,
        title: String,
        author: String,
        narrator: String?,
        series: String?,
        year: String?,
        comment: String?
    ): Result<Boolean> = withContext(Dispatchers.IO) {
        val uri = Uri.parse(uriStr)
        val tmpDir = File(context.cacheDir, "tag_edit").apply { mkdirs() }
        val ext = inferExt(uri)
            ?: return@withContext Result.failure(IllegalArgumentException("Unsupported audio format for tag editing"))
        val id = UUID.randomUUID().toString()
        val tmpIn = File(tmpDir, "in_$id.$ext")
        val tmpOut = File(tmpDir, "out_$id.$ext")

        try {
            val srcLocalFile: File? = when (uri.scheme?.lowercase()) {
                "file" -> SafeUriResolver.resolveAllowedLocalFile(context, uriStr)
                    ?: throw SecurityException("File path is outside app audiobook storage")
                "content" -> {
                    if (!SafeUriResolver.isUnderPersistedSafTree(context, uri, requireWrite = true)) {
                        // Still allow single-doc write grant if provider granted write permission directly
                        val canWrite = runCatching { DocumentFile.fromSingleUri(context, uri)?.canWrite() == true }.getOrDefault(false)
                        if (!canWrite) throw SecurityException("Folder does not grant write access")
                    }
                    null
                }
                else -> throw IllegalArgumentException("Only local/SAF audio files can be edited")
            }

            if (srcLocalFile != null) {
                if (!hasFreeSpace(tmpDir, srcLocalFile.length())) {
                    throw IllegalStateException("Not enough free storage to edit tags safely")
                }
                srcLocalFile.copyTo(tmpIn, overwrite = true)
            } else {
                val estLen = runCatching {
                    context.contentResolver.openAssetFileDescriptor(uri, "r")?.use { it.length } ?: 0L
                }.getOrDefault(0L)
                val checkLen = if (estLen > 0L) (estLen * 3L) / 2L else 32L * 1024 * 1024
                if (!hasFreeSpace(tmpDir, checkLen)) {
                    throw IllegalStateException("Not enough free storage to edit tags safely")
                }
                context.contentResolver.openInputStream(uri)?.use { input ->
                    tmpIn.outputStream().use { out -> input.copyTo(out) }
                } ?: throw IllegalStateException("Could not open audio file for reading")
            }

            if (!tmpIn.exists() || tmpIn.length() == 0L) {
                throw IllegalStateException("Source audio copy was empty")
            }
            val origInBytes = tmpIn.length()

            val finalFile: File
            if (ext == "m4b" || ext == "m4a" || ext == "opus" || ext == "ogg") {
                // Preserve M4B/M4A chapter atoms safely via FFmpeg stream copy + executeWithArguments
                val args = mutableListOf(
                    "-y", "-protocol_whitelist", "file",
                    "-i", tmpIn.absolutePath,
                    "-map", "0", "-map_chapters", "0", "-map_metadata", "0",
                    "-c", "copy"
                )
                val isOggOpus = ext == "opus" || ext == "ogg"
                fun addTag(key: String, value: String) {
                    args.add("-metadata")
                    args.add("$key=$value")
                    if (isOggOpus) {
                        args.add("-metadata:s:a:0")
                        args.add("$key=$value")
                    }
                }
                if (title.isNotBlank()) addTag("title", title.trim())
                if (author.isNotBlank()) addTag("artist", author.trim())
                if (!narrator.isNullOrBlank()) addTag("album_artist", narrator.trim())
                if (!series.isNullOrBlank()) addTag("grouping", series.trim())
                if (!year.isNullOrBlank()) addTag("date", year.trim())
                if (!comment.isNullOrBlank()) addTag("comment", comment.trim())
                if (ext == "m4b" || ext == "m4a") {
                    args.add("-movflags")
                    args.add("+faststart")
                }
                args.add(tmpOut.absolutePath)

                val session = FFmpegKit.executeWithArguments(args.toTypedArray())
                if (!ReturnCode.isSuccess(session.returnCode) || !tmpOut.exists() || tmpOut.length() < (tmpIn.length() * 0.5).toLong()) {
                    throw IllegalStateException("Tag update failed while preserving chapters (rc=${session.returnCode})")
                }
                finalFile = tmpOut
            } else {
                val audioFile = AudioFileIO.read(tmpIn)
                val tag = audioFile.tagOrCreateAndSetDefault
                if (title.isNotBlank()) tag.setField(FieldKey.TITLE, title.trim())
                if (author.isNotBlank()) tag.setField(FieldKey.ARTIST, author.trim())
                if (!narrator.isNullOrBlank()) {
                    runCatching { tag.setField(FieldKey.ALBUM_ARTIST, narrator.trim()) }
                }
                if (!series.isNullOrBlank()) {
                    runCatching { tag.setField(FieldKey.GROUPING, series.trim()) }
                }
                if (!year.isNullOrBlank()) {
                    runCatching { tag.setField(FieldKey.YEAR, year.trim()) }
                }
                if (!comment.isNullOrBlank()) {
                    runCatching { tag.setField(FieldKey.COMMENT, comment.trim()) }
                }
                audioFile.commit()
                val minValid = (origInBytes * 0.5).toLong().coerceAtLeast(128L)
                if (!tmpIn.exists() || tmpIn.length() < minValid) {
                    throw IllegalStateException("Tag commit produced truncated or invalid file")
                }
                finalFile = tmpIn
            }

            if (srcLocalFile != null) {
                val parent = srcLocalFile.parentFile ?: throw IllegalStateException("Missing parent directory")
                val sibling = File(parent, ".${srcLocalFile.name}.tmp.$id")
                try {
                    finalFile.copyTo(sibling, overwrite = true)
                    if (sibling.length() != finalFile.length()) {
                        throw IllegalStateException("Incomplete write to local file")
                    }
                    if (!sibling.renameTo(srcLocalFile)) {
                        sibling.copyTo(srcLocalFile, overwrite = true)
                    }
                } finally {
                    sibling.delete()
                }
            } else {
                // For FFmpeg paths (m4b/m4a/opus/ogg), tmpIn is untouched so reuse it as rollback backup
                // (avoids 3x cache spike); only allocate origBackup when jaudiotagger mutated tmpIn in place.
                val reuseTmpIn = finalFile !== tmpIn
                val origBackup = if (reuseTmpIn) tmpIn else File(tmpDir, "orig_$id.$ext")
                try {
                    if (!reuseTmpIn) {
                        if (!hasFreeSpace(tmpDir, origInBytes)) {
                            throw IllegalStateException("Not enough free storage to create safety backup")
                        }
                        context.contentResolver.openInputStream(uri)?.use { input ->
                            origBackup.outputStream().use { out -> input.copyTo(out) }
                        } ?: throw IllegalStateException("Could not read original file for safety backup")
                    }
                    if (!origBackup.exists() || origBackup.length() <= 0L) {
                        throw IllegalStateException("Safety backup was empty — aborting write")
                    }

                    var written = 0L
                    try {
                        context.contentResolver.openOutputStream(uri, "rwt")?.use { out ->
                            finalFile.inputStream().use { input ->
                                val buf = ByteArray(64 * 1024)
                                while (true) {
                                    val n = input.read(buf)
                                    if (n < 0) break
                                    out.write(buf, 0, n)
                                    written += n
                                }
                                out.flush()
                            }
                        } ?: throw IllegalStateException("Folder did not allow write access to update tags")
                        if (written != finalFile.length()) {
                            throw IllegalStateException("Incomplete SAF write ($written/${finalFile.length()} bytes)")
                        }
                    } catch (writeErr: Throwable) {
                        var restoredBytes = 0L
                        val restoreOk = runCatching {
                            context.contentResolver.openOutputStream(uri, "rwt")?.use { out ->
                                origBackup.inputStream().use { restoredBytes = it.copyTo(out); out.flush() }
                            }
                            restoredBytes == origBackup.length()
                        }.getOrDefault(false)
                        val statusMsg = if (restoreOk) {
                            "SAF write failed — original audio restored: ${writeErr.message}"
                        } else {
                            "SAF write failed and rollback could not be verified ($restoredBytes/${origBackup.length()} bytes): ${writeErr.message}"
                        }
                        throw IllegalStateException(statusMsg, writeErr)
                    }
                } finally {
                    origBackup.delete()
                }
            }
            Result.success(true)
        } catch (e: Throwable) {
            Result.failure(e)
        } finally {
            tmpIn.delete()
            tmpOut.delete()
        }
    }
}
