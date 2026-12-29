package com.vibeaudio.app.tools

import android.content.Context
import android.net.Uri
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.jaudiotagger.audio.AudioFileIO
import org.jaudiotagger.tag.FieldKey
import java.io.File

/**
 * In-app audio metadata writer powered by `jaudiotagger-android:2.3.14` (MP3, M4B/M4A, FLAC, OGG/Opus).
 * Copies SAF stream -> temp file -> commits tags -> writes back safely to SAF URI.
 */
class AudioTagEditor(private val context: Context) {
    private fun inferExt(uriStr: String): String {
        val lower = uriStr.lowercase()
        return when {
            lower.endsWith(".m4b") -> "m4b"
            lower.endsWith(".m4a") -> "m4a"
            lower.endsWith(".flac") -> "flac"
            lower.endsWith(".opus") -> "opus"
            lower.endsWith(".ogg") -> "ogg"
            else -> "mp3"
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
        val ext = inferExt(uriStr)
        val tmpFile = File(tmpDir, "edit_${System.currentTimeMillis()}.$ext")
        try {
            when (uri.scheme?.lowercase()) {
                "file" -> {
                    val src = File(uri.path ?: throw IllegalArgumentException("Missing file path"))
                    src.copyTo(tmpFile, overwrite = true)
                }
                "content" -> {
                    context.contentResolver.openInputStream(uri)?.use { input ->
                        tmpFile.outputStream().use { out -> input.copyTo(out) }
                    } ?: throw IllegalStateException("Could not open audio file for reading")
                }
                else -> throw IllegalArgumentException("Only local/SAF audio files can be edited")
            }

            val audioFile = AudioFileIO.read(tmpFile)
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

            if (!tmpFile.exists() || tmpFile.length() == 0L) {
                throw IllegalStateException("Tag commit produced empty file")
            }

            when (uri.scheme?.lowercase()) {
                "file" -> {
                    val dst = File(uri.path!!)
                    tmpFile.copyTo(dst, overwrite = true)
                }
                "content" -> {
                    context.contentResolver.openOutputStream(uri, "wt")?.use { out ->
                        tmpFile.inputStream().use { input -> input.copyTo(out) }
                    } ?: throw IllegalStateException("Folder did not allow write access to update tags")
                }
            }
            Result.success(true)
        } catch (e: Throwable) {
            Result.failure(e)
        } finally {
            tmpFile.delete()
        }
    }
}
