package com.vibeaudio.app

import android.app.Activity
import android.content.Intent
import android.media.MediaMetadataRetriever
import android.net.Uri
import androidx.activity.result.ActivityResult
import androidx.documentfile.provider.DocumentFile
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.File
import java.io.FileOutputStream
import java.util.Locale

/**
 * Persistent Android Storage Access Framework (SAF) in-place audiobook folder scanner.
 * - Zero duplicate GBs copied on phone: plays `content://` URIs directly via persistent permission.
 * - Smart AudioBook Player convention: each subfolder = one book, root audio files grouped cleanly.
 * - Extracts embedded cover art into app cache dir + natural alphanumeric chapter sorting.
 */
@CapacitorPlugin(name = "SafLibrary")
class SafLibraryPlugin : Plugin() {
    private val audioExtRegex = Regex("\\.(m4b|m4a|mp3|ogg|oga|opus|flac|wav|mka|aac|wma)$", RegexOption.IGNORE_CASE)
    private val coverNameRegex = Regex("^(cover|folder|front)\\.(jpe?g|png|webp)$", RegexOption.IGNORE_CASE)

    @PluginMethod
    fun pickFolder(call: PluginCall) {
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).apply {
            addFlags(
                Intent.FLAG_GRANT_READ_URI_PERMISSION or
                Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION or
                Intent.FLAG_GRANT_PREFIX_URI_PERMISSION
            )
        }
        startActivityForResult(call, intent, "onFolderPicked")
    }

    @ActivityCallback
    private fun onFolderPicked(call: PluginCall, result: ActivityResult) {
        if (result.resultCode != Activity.RESULT_OK) {
            call.resolve(JSObject())
            return
        }
        val treeUri: Uri? = result.data?.data
        if (treeUri == null) {
            call.resolve(JSObject())
            return
        }
        try {
            val flags = Intent.FLAG_GRANT_READ_URI_PERMISSION
            context.contentResolver.takePersistableUriPermission(treeUri, flags)
        } catch (_: SecurityException) {}

        val doc = DocumentFile.fromTreeUri(context, treeUri)
        call.resolve(JSObject().apply {
            put("uri", treeUri.toString())
            put("label", doc?.name ?: "Audiobooks")
        })
    }

    @PluginMethod
    fun scanFolder(call: PluginCall) {
        val uriStr = call.getString("uri") ?: return call.reject("Missing uri")
        val treeUri = Uri.parse(uriStr)
        val root = DocumentFile.fromTreeUri(context, treeUri) ?: return call.resolve(JSObject().put("books", JSArray()))

        val booksArray = JSArray()
        val children = root.listFiles()
        val rootAudioFiles = children.filter { it.isFile && audioExtRegex.containsMatchIn(it.name ?: "") }
        if (rootAudioFiles.isNotEmpty()) {
            buildBookObject(uriStr, root.name ?: "Local Audiobook", rootAudioFiles, children.filterNotNull())?.let {
                booksArray.put(it)
            }
        }

        for (dir in children.filter { it.isDirectory }) {
            val subChildren = dir.listFiles()
            val audioFiles = subChildren.filter { it.isFile && audioExtRegex.containsMatchIn(it.name ?: "") }
            if (audioFiles.isNotEmpty()) {
                buildBookObject(uriStr, dir.name ?: "Audiobook", audioFiles, subChildren.filterNotNull())?.let {
                    booksArray.put(it)
                }
            }
        }

        call.resolve(JSObject().put("books", booksArray))
    }

    @PluginMethod
    fun importSingleFileCopy(call: PluginCall) {
        val uriStr = call.getString("uri") ?: return call.reject("Missing uri")
        val bookId = (call.getString("bookId") ?: "local").replace(Regex("[^a-zA-Z0-9_-]"), "_")
        try {
            val outDir = File(context.filesDir, "imported_books/$bookId").apply { mkdirs() }
            val outFile = File(outDir, "${System.currentTimeMillis()}.m4b")
            context.contentResolver.openInputStream(Uri.parse(uriStr))?.use { input ->
                FileOutputStream(outFile).use { output -> input.copyTo(output) }
            }
            call.resolve(JSObject().put("localUri", Uri.fromFile(outFile).toString()))
        } catch (e: Exception) {
            call.reject("Import copy failed: ${e.message}")
        }
    }

    private fun naturalSortKey(name: String): String {
        val lower = name.lowercase(Locale.ROOT)
        return Regex("\\d+").replace(lower) { it.value.padStart(10, '0') }
    }

    private fun buildBookObject(
        folderUri: String,
        folderTitle: String,
        audioFiles: List<DocumentFile>,
        allSiblings: List<DocumentFile>
    ): JSObject? {
        val sorted = audioFiles.sortedBy { naturalSortKey(it.name ?: "") }
        val first = sorted.firstOrNull() ?: return null
        var author = "Local Audiobook"
        var coverUri = ""
        val bookId = "local_${folderTitle.lowercase(Locale.ROOT).replace(Regex("[^a-z0-9]+"), "-").take(42)}_${sorted.size}"

        // Check folder cover.jpg / folder.jpg first
        val folderCover = allSiblings.firstOrNull { it.isFile && coverNameRegex.containsMatchIn(it.name ?: "") }
        if (folderCover != null) {
            coverUri = folderCover.uri.toString()
        }

        // Extract author + embedded cover art via MediaMetadataRetriever
        val retriever = MediaMetadataRetriever()
        try {
            retriever.setDataSource(context, first.uri)
            val metaAuthor = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ALBUMARTIST)
                ?: retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ARTIST)
            if (!metaAuthor.isNullOrBlank()) author = metaAuthor.trim()

            if (coverUri.isEmpty()) {
                val artBytes = retriever.embeddedPicture
                if (artBytes != null && artBytes.isNotEmpty()) {
                    val coverFile = File(context.cacheDir, "covers/$bookId.jpg").apply { parentFile?.mkdirs() }
                    coverFile.writeBytes(artBytes)
                    coverUri = Uri.fromFile(coverFile).toString()
                }
            }
        } catch (_: Throwable) {
            // Safe ignore
        } finally {
            try { retriever.release() } catch (_: Throwable) {}
        }

        val chapters = JSArray()
        sorted.forEachIndexed { idx, file ->
            val cleanName = (file.name ?: "Chapter ${idx + 1}").replace(audioExtRegex, "").replace('_', ' ').trim()
            chapters.put(JSObject().apply {
                put("index", idx)
                put("name", cleanName)
                put("url", file.uri.toString())
                put("sourceUri", file.uri.toString())
                put("sizeBytes", file.length())
                put("mimeType", file.type ?: "audio/mpeg")
            })
        }

        return JSObject().apply {
            put("bookId", bookId)
            put("title", folderTitle)
            put("author", author)
            put("cover", coverUri)
            put("genre", "Local")
            put("moods", JSArray().put("On Device"))
            put("sourceKind", "local")
            put("localFolderUri", folderUri)
            put("totalChapters", sorted.size)
            put("chapters", chapters)
        }
    }
}
