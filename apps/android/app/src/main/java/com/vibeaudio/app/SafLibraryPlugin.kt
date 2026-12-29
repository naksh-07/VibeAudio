package com.vibeaudio.app

import android.app.Activity
import android.content.Intent
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.provider.DocumentsContract
import androidx.activity.result.ActivityResult
import androidx.documentfile.provider.DocumentFile
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import java.io.File
import java.io.FileOutputStream
import java.security.MessageDigest
import java.util.Locale

/**
 * Persistent Android SAF in-place audiobook folder scanner (all blocking I/O runs on Dispatchers.IO):
 * - Zero duplicate GBs copied on phone
 * - SHA-256 rename-proof fingerprinting (first 64 KB + size + duration)
 * - Discovers companion `.srt`, `.pdf`, `.epub`, `info.txt`, `.cue`, `openbook.json`
 * - Safe validated `.nomedia` & SABP XML sidecar read/write (supports nested subfolders!)
 * - Guarded `deleteFinishedFiles` verifying persisted SAF grant + audio extension
 */
@CapacitorPlugin(name = "SafLibrary")
class SafLibraryPlugin : Plugin() {
    private val ioScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val audioExtRegex = Regex("\\.(m4b|m4a|mp3|ogg|oga|opus|flac|wav|mka|aac|wma|wv|3gp|amr|awb|aiff|mp2|m4v|mkv|webm)$", RegexOption.IGNORE_CASE)
    private val coverNameRegex = Regex("^(cover|folder|front)\\.(jpe?g|png|webp)$", RegexOption.IGNORE_CASE)
    private val docExtRegex = Regex("\\.(srt|pdf|epub|txt|cue|json|xml)$", RegexOption.IGNORE_CASE)
    private val discDirRegex = Regex("^(cd|disc|disk|part)\\s*0*\\d+$", RegexOption.IGNORE_CASE)
    private val sidecarNameRegex = Regex("^[a-zA-Z0-9._-]+\\.(xml|srt|vtt|txt|json)$", RegexOption.IGNORE_CASE)

    private fun resolveFolderDocument(folderUriStr: String): DocumentFile? {
        val uri = Uri.parse(folderUriStr)
        // If it's already a document URI inside a tree, fromTreeUri would wrongly jump to the tree root!
        if (DocumentsContract.isDocumentUri(context, uri)) {
            try {
                val docId = DocumentsContract.getDocumentId(uri)
                val treeDocUri = DocumentsContract.buildTreeDocumentUri(uri.authority, docId)
                DocumentFile.fromTreeUri(context, treeDocUri)?.let {
                    if (it.isDirectory) return it
                }
            } catch (_: Throwable) {}
            // Try matching against persisted tree roots
            for (perm in context.contentResolver.persistedUriPermissions) {
                if (perm.isReadPermission && perm.uri.authority == uri.authority) {
                    try {
                        val docId = DocumentsContract.getDocumentId(uri)
                        val nestedUri = DocumentsContract.buildDocumentUriUsingTree(perm.uri, docId)
                        DocumentFile.fromSingleUri(context, nestedUri)?.let { doc ->
                            if (doc.isDirectory) return doc
                        }
                    } catch (_: Throwable) {}
                }
            }
        }
        return DocumentFile.fromTreeUri(context, uri)
    }

    private fun mimeForSidecar(filename: String): String = when (filename.substringAfterLast('.', "").lowercase(Locale.ROOT)) {
        "xml" -> "application/xml"
        "json" -> "application/json"
        "srt" -> "application/x-subrip"
        "vtt" -> "text/vtt"
        else -> "text/plain"
    }

    @PluginMethod
    fun pickFolder(call: PluginCall) {
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).apply {
            addFlags(
                Intent.FLAG_GRANT_READ_URI_PERMISSION or
                    Intent.FLAG_GRANT_WRITE_URI_PERMISSION or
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
            val flags = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
            context.contentResolver.takePersistableUriPermission(treeUri, flags)
        } catch (_: SecurityException) {
            try {
                context.contentResolver.takePersistableUriPermission(treeUri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
            } catch (_: SecurityException) {}
        }

        val doc = DocumentFile.fromTreeUri(context, treeUri)
        call.resolve(JSObject().apply {
            put("uri", treeUri.toString())
            put("label", doc?.name ?: "Audiobooks")
        })
    }

    @PluginMethod
    fun scanFolder(call: PluginCall) {
        val uriStr = call.getString("uri") ?: return call.reject("Missing uri")
        ioScope.launch {
            val treeUri = Uri.parse(uriStr)
            val root = DocumentFile.fromTreeUri(context, treeUri)
            if (root == null) {
                call.resolve(JSObject().put("books", JSArray()))
                return@launch
            }

            val booksArray = JSArray()
            val children = root.listFiles()

            fun scanBookDir(dir: DocumentFile, depth: Int) {
                if (depth > 3) return
                val entries = dir.listFiles().filterNotNull()
                val directAudio = entries.filter { it.isFile && audioExtRegex.containsMatchIn(it.name ?: "") }
                val subDirs = entries.filter { it.isDirectory }.sortedBy { naturalSortKey(it.name ?: "") }

                // Multi-disc merge: if subdirectories are CD1/CD2/Disc 1, merge all tracks into one book!
                val allDiscs = subDirs.isNotEmpty() && subDirs.all { discDirRegex.matches((it.name ?: "").trim()) }
                if (allDiscs) {
                    val mergedAudio = mutableListOf<DocumentFile>()
                    val mergedSiblings = entries.toMutableList()
                    for (disc in subDirs) {
                        val dChildren = disc.listFiles().filterNotNull()
                        mergedSiblings.addAll(dChildren)
                        mergedAudio.addAll(
                            dChildren
                                .filter { it.isFile && audioExtRegex.containsMatchIn(it.name ?: "") }
                                .sortedBy { naturalSortKey(it.name ?: "") }
                        )
                    }
                    if (mergedAudio.isNotEmpty()) {
                        buildBookObject(dir.uri.toString(), dir.name ?: "Audiobook", mergedAudio, mergedSiblings, keepOrder = true)?.let {
                            booksArray.put(it)
                        }
                    }
                    return
                }

                if (directAudio.isNotEmpty()) {
                    buildBookObject(dir.uri.toString(), dir.name ?: "Audiobook", directAudio, entries)?.let {
                        booksArray.put(it)
                    }
                }
                for (sub in subDirs) {
                    scanBookDir(sub, depth + 1)
                }
            }

            // Support direct books in root OR nested Author/Book/ & multi-disc CD1/CD2 folders (up to 3 levels deep)
            val rootAudioFiles = children.filter { it.isFile && audioExtRegex.containsMatchIn(it.name ?: "") }
            if (rootAudioFiles.isNotEmpty()) {
                buildBookObject(uriStr, root.name ?: "Local Audiobook", rootAudioFiles, children.filterNotNull())?.let {
                    booksArray.put(it)
                }
            }
            for (dir in children.filter { it.isDirectory }) {
                scanBookDir(dir, 1)
            }

            call.resolve(JSObject().put("books", booksArray))
        }
    }

    @PluginMethod
    fun fingerprintFile(call: PluginCall) {
        val uriStr = call.getString("uri") ?: return call.reject("Missing uri")
        val sizeBytes = call.getLong("sizeBytes", 0L) ?: 0L
        val durationMs = call.getLong("durationMs", 0L) ?: 0L
        ioScope.launch {
            val fp = computeFileFingerprint(Uri.parse(uriStr), sizeBytes, durationMs)
            call.resolve(JSObject().put("fingerprint", fp))
        }
    }

    @PluginMethod
    fun createNoMedia(call: PluginCall) {
        val rootUriStr = call.getString("rootUri") ?: return call.reject("Missing rootUri")
        ioScope.launch {
            val root = resolveFolderDocument(rootUriStr)
            val ok = try {
                if (root == null || !root.isDirectory) false
                else if (root.findFile(".nomedia") != null) true
                else root.createFile("application/octet-stream", ".nomedia") != null
            } catch (_: Throwable) {
                false
            }
            call.resolve(JSObject().put("ok", ok))
        }
    }

    @PluginMethod
    fun writeTextSidecar(call: PluginCall) {
        val folderUriStr = call.getString("folderUri") ?: return call.reject("Missing folderUri")
        val filename = (call.getString("filename") ?: "").trim()
        if (!sidecarNameRegex.matches(filename) || filename.contains("..")) {
            return call.reject("Invalid sidecar filename")
        }
        val content = call.getString("content", "") ?: ""
        ioScope.launch {
            val ok = try {
                val dir = resolveFolderDocument(folderUriStr)
                if (dir == null || !dir.isDirectory) false
                else {
                    val target = dir.findFile(filename) ?: dir.createFile(mimeForSidecar(filename), filename)
                    if (target == null) false
                    else {
                        val stream = context.contentResolver.openOutputStream(target.uri, "wt")
                        if (stream == null) false
                        else {
                            stream.use { out -> out.write(content.toByteArray(Charsets.UTF_8)) }
                            true
                        }
                    }
                }
            } catch (_: Throwable) {
                false
            }
            call.resolve(JSObject().put("ok", ok))
        }
    }

    @PluginMethod
    fun readTextSidecar(call: PluginCall) {
        val folderUriStr = call.getString("folderUri") ?: return call.reject("Missing folderUri")
        val filename = (call.getString("filename") ?: "").trim()
        if (!sidecarNameRegex.matches(filename) || filename.contains("..")) {
            return call.reject("Invalid sidecar filename")
        }
        ioScope.launch {
            val content = try {
                val dir = resolveFolderDocument(folderUriStr)
                val target = dir?.findFile(filename)
                if (target == null) null
                else {
                    context.contentResolver.openInputStream(target.uri)?.use { stream ->
                        stream.bufferedReader(Charsets.UTF_8).readText()
                    }
                }
            } catch (_: Throwable) {
                null
            }
            call.resolve(JSObject().put("content", content))
        }
    }

    @PluginMethod
    fun deleteFinishedFiles(call: PluginCall) {
        val urisJson = call.getArray("uris") ?: JSArray()
        ioScope.launch {
            val allowedAuthorities = context.contentResolver.persistedUriPermissions
                .filter { it.isWritePermission }
                .mapNotNull { it.uri.authority }
                .toSet()

            var deleted = 0
            for (i in 0 until urisJson.length()) {
                val u = urisJson.optString(i, "")
                if (u.isBlank()) continue
                try {
                    val parsed = Uri.parse(u)
                    if (parsed.scheme != "content") continue
                    if (parsed.authority !in allowedAuthorities) continue
                    val doc = DocumentFile.fromSingleUri(context, parsed) ?: continue
                    val name = doc.name ?: continue
                    if (!audioExtRegex.containsMatchIn(name)) continue
                    if (doc.delete()) deleted += 1
                } catch (_: Throwable) {}
            }
            call.resolve(JSObject().put("deletedCount", deleted))
        }
    }

    @PluginMethod
    fun importSingleFileCopy(call: PluginCall) {
        val uriStr = call.getString("uri") ?: return call.reject("Missing uri")
        val bookId = (call.getString("bookId") ?: "local").replace(Regex("[^a-zA-Z0-9_-]"), "_")
        val parsed = Uri.parse(uriStr)
        if (parsed.scheme != "content") {
            return call.reject("Only content:// URIs may be imported")
        }
        ioScope.launch {
            try {
                val doc = DocumentFile.fromSingleUri(context, parsed)
                val rawExt = (doc?.name ?: "").substringAfterLast('.', "").lowercase(Locale.ROOT)
                val safeExt = if (rawExt in setOf("m4b", "m4a", "mp3", "ogg", "oga", "opus", "flac", "wav", "mka", "aac")) rawExt else "m4b"
                val outDir = File(context.filesDir, "imported_books/$bookId").apply { mkdirs() }
                val outFile = File(outDir, "${System.currentTimeMillis()}.$safeExt")
                val input = context.contentResolver.openInputStream(parsed)
                    ?: throw IllegalStateException("Unable to open selected audio stream")
                input.use { stream ->
                    FileOutputStream(outFile).use { output -> stream.copyTo(output) }
                }
                call.resolve(JSObject().put("localUri", Uri.fromFile(outFile).toString()))
            } catch (e: Exception) {
                call.reject("Import copy failed: ${e.message}")
            }
        }
    }

    @PluginMethod
    fun listAppEbooks(call: PluginCall) {
        ioScope.launch {
            val dirs = listOfNotNull(
                context.getExternalFilesDir("Ebooks"),
                File(context.filesDir, "ebooks"),
                File("/sdcard/Documents/VibeAudio/Ebooks")
            )
            val seen = mutableSetOf<String>()
            val arr = JSArray()
            for (dir in dirs) {
                try {
                    if (!dir.exists() || !dir.isDirectory || !dir.canRead()) continue
                    dir.listFiles()?.sortedBy { it.name.lowercase(Locale.ROOT) }?.forEach { f ->
                        if (!f.isFile || !f.canRead()) return@forEach
                        val lower = f.name.lowercase(Locale.ROOT)
                        if (!lower.endsWith(".ebook.json") && !lower.endsWith(".json")) return@forEach
                        if (!seen.add(f.name)) return@forEach
                        try {
                            // Read head only to extract bookId/lang/title/author fast without loading whole book
                            val head = f.inputStream().use { inp ->
                                val buf = ByteArray(1024)
                                val n = inp.read(buf)
                                if (n > 0) String(buf, 0, n, Charsets.UTF_8) else ""
                            }
                            fun pick(key: String): String {
                                val m = Regex("\"$key\"\\s*:\\s*\"([^\"]{0,160})\"").find(head)
                                return m?.groupValues?.get(1) ?: ""
                            }
                            val bookId = pick("bookId")
                            val lang = pick("lang").ifBlank { if (lower.contains("-hi")) "hi" else "en" }
                            val title = pick("title").ifBlank { f.name }
                            val author = pick("author")
                            arr.put(JSObject().apply {
                                put("fileName", f.name)
                                put("bookId", bookId)
                                put("lang", lang)
                                put("title", title)
                                put("author", author)
                                put("sizeBytes", f.length())
                            })
                        } catch (_: Throwable) {}
                    }
                } catch (_: Throwable) {}
            }
            call.resolve(JSObject().put("files", arr))
        }
    }

    @PluginMethod
    fun readAppEbook(call: PluginCall) {
        val rawName = (call.getString("fileName") ?: "").trim()
        if (rawName.isBlank() || rawName.contains('/') || rawName.contains('\\') || rawName.contains("..")) {
            return call.reject("Invalid ebook filename")
        }
        ioScope.launch {
            val dirs = listOfNotNull(
                context.getExternalFilesDir("Ebooks"),
                File(context.filesDir, "ebooks"),
                File("/sdcard/Documents/VibeAudio/Ebooks")
            )
            val target = dirs.map { File(it, rawName) }.firstOrNull { it.isFile && it.canRead() }
            if (target == null) {
                call.resolve(JSObject().put("found", false))
                return@launch
            }
            try {
                val text = target.readText(Charsets.UTF_8)
                call.resolve(JSObject().put("found", true).put("fileName", rawName).put("content", text))
            } catch (e: Exception) {
                call.reject("Unable to read ebook: ${e.message}")
            }
        }
    }

    override fun handleOnDestroy() {
        ioScope.cancel()
        super.handleOnDestroy()
    }

    private fun computeFileFingerprint(uri: Uri, sizeBytes: Long, durationMs: Long): String {
        return try {
            val md = MessageDigest.getInstance("SHA-256")
            context.contentResolver.openInputStream(uri)?.use { input ->
                val buf = ByteArray(65536)
                var totalRead = 0
                while (totalRead < 65536) {
                    val n = input.read(buf, 0, buf.size - totalRead)
                    if (n <= 0) break
                    md.update(buf, 0, n)
                    totalRead += n
                }
            }
            md.update("$sizeBytes:$durationMs".toByteArray(Charsets.UTF_8))
            md.digest().joinToString("") { "%02x".format(it) }
        } catch (_: Throwable) {
            "size_${sizeBytes}_${durationMs}"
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
        allSiblings: List<DocumentFile>,
        keepOrder: Boolean = false
    ): JSObject? {
        val sorted = if (keepOrder) audioFiles else audioFiles.sortedBy { naturalSortKey(it.name ?: "") }
        val first = sorted.firstOrNull() ?: return null
        var author = "Local Audiobook"
        var coverUri = ""
        var firstDurationMs = 0L
        val bookId = "local_${folderTitle.lowercase(Locale.ROOT).replace(Regex("[^a-z0-9]+"), "-").take(42)}_${sorted.size}"

        val folderCover = allSiblings.firstOrNull { it.isFile && coverNameRegex.containsMatchIn(it.name ?: "") }
        if (folderCover != null) coverUri = folderCover.uri.toString()

        val retriever = MediaMetadataRetriever()
        try {
            retriever.setDataSource(context, first.uri)
            val metaAuthor = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ALBUMARTIST)
                ?: retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ARTIST)
            if (!metaAuthor.isNullOrBlank()) author = metaAuthor.trim()
            firstDurationMs = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull() ?: 0L

            if (coverUri.isEmpty()) {
                val artBytes = retriever.embeddedPicture
                if (artBytes != null && artBytes.isNotEmpty()) {
                    val coverFile = File(context.cacheDir, "covers/$bookId.jpg").apply { parentFile?.mkdirs() }
                    coverFile.writeBytes(artBytes)
                    coverUri = Uri.fromFile(coverFile).toString()
                }
            }
        } catch (_: Throwable) {
        } finally {
            try { retriever.release() } catch (_: Throwable) {}
        }

        val fingerprint = computeFileFingerprint(first.uri, first.length(), firstDurationMs)

        val companionDocs = JSArray()
        var infoDescription = ""
        for (doc in allSiblings) {
            val name = doc.name ?: continue
            if (!doc.isFile || !docExtRegex.containsMatchIn(name)) continue
            val ext = name.substringAfterLast('.', "").lowercase(Locale.ROOT)
            companionDocs.put(JSObject().apply {
                put("name", name)
                put("uri", doc.uri.toString())
                put("type", ext)
            })
            if (name.equals("info.txt", ignoreCase = true) && doc.length() in 1..65536L) {
                try {
                    infoDescription = context.contentResolver.openInputStream(doc.uri)?.use {
                        it.bufferedReader(Charsets.UTF_8).readText().trim()
                    } ?: ""
                } catch (_: Throwable) {}
            }
        }

        val chapters = JSArray()
        sorted.forEachIndexed { idx, file ->
            val cleanName = (file.name ?: "Chapter ${idx + 1}").replace(audioExtRegex, "").replace('_', ' ').trim()
            chapters.put(JSObject().apply {
                put("index", idx)
                put("name", cleanName)
                put("url", file.uri.toString())
                put("sourceUri", file.name ?: cleanName)
                put("sizeBytes", file.length())
                put("mimeType", file.type ?: "audio/mpeg")
                put("sourceBadge", (file.name ?: "").substringAfterLast('.', "").uppercase(Locale.ROOT))
            })
        }

        return JSObject().apply {
            put("bookId", bookId)
            put("title", folderTitle)
            put("author", author)
            put("cover", coverUri)
            put("genre", "Local")
            if (infoDescription.isNotBlank()) put("description", infoDescription)
            put("moods", JSArray().put("On Device"))
            put("sourceKind", "local")
            put("localFolderUri", folderUri)
            put("fileFingerprint", fingerprint)
            put("companionDocs", companionDocs)
            put("totalChapters", sorted.size)
            put("chapters", chapters)
        }
    }
}
