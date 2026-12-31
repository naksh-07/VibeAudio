package com.vibeaudio.app

import android.app.Activity
import android.content.Intent
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.Environment
import android.os.StatFs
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
        // Prefer persisted tree grants first so nested subfolders never resolve to the wrong root!
        if (DocumentsContract.isDocumentUri(context, uri)) {
            val docId = runCatching { DocumentsContract.getDocumentId(uri) }.getOrNull()
            if (docId != null) {
                for (perm in context.contentResolver.persistedUriPermissions) {
                    if (!perm.isReadPermission || perm.uri.authority != uri.authority) continue
                    val treeId = runCatching { DocumentsContract.getTreeDocumentId(perm.uri) }.getOrNull() ?: continue
                    val prefix = if (treeId.endsWith(":")) treeId else "$treeId/"
                    if (docId == treeId || docId.startsWith(prefix)) {
                        val nestedUri = DocumentsContract.buildDocumentUriUsingTree(perm.uri, docId)
                        DocumentFile.fromTreeUri(context, nestedUri)?.let { doc ->
                            if (doc.isDirectory) return doc
                        }
                    }
                }
                runCatching {
                    val treeDocUri = DocumentsContract.buildTreeDocumentUri(uri.authority, docId)
                    DocumentFile.fromTreeUri(context, treeDocUri)?.let {
                        if (it.isDirectory) return it
                    }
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
            try {
                val treeUri = Uri.parse(uriStr)
                val root = DocumentFile.fromTreeUri(context, treeUri)
                if (root == null) {
                    call.resolve(JSObject().put("books", JSArray()))
                    return@launch
                }

                val booksArray = JSArray()
                val children = try { root.listFiles() } catch (_: SecurityException) {
                    call.reject("Folder permission revoked — please re-add folder.")
                    return@launch
                }

                fun scanBookDir(dir: DocumentFile, depth: Int) {
                    if (depth > 3) return
                    val entries = try { dir.listFiles().filterNotNull() } catch (_: Throwable) { return }
                    val directAudio = entries.filter { it.isFile && audioExtRegex.containsMatchIn(it.name ?: "") }
                    val subDirs = entries.filter { it.isDirectory }.sortedBy { naturalSortKey(it.name ?: "") }

                    // Multi-disc merge: if subdirectories are CD1/CD2/Disc 1, merge all tracks into one book!
                    val allDiscs = subDirs.isNotEmpty() && subDirs.all { discDirRegex.matches((it.name ?: "").trim()) }
                    if (allDiscs) {
                        val mergedAudio = mutableListOf<DocumentFile>()
                        val mergedSiblings = entries.toMutableList()
                        for (disc in subDirs) {
                            val dChildren = try { disc.listFiles().filterNotNull() } catch (_: Throwable) { emptyList() }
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
            } catch (se: SecurityException) {
                call.reject("Folder permission revoked: ${se.message}")
            } catch (e: Exception) {
                call.reject("Folder scan failed: ${e.message}")
            }
        }
    }

    @PluginMethod
    fun fingerprintFile(call: PluginCall) {
        val uriStr = call.getString("uri") ?: return call.reject("Missing uri")
        val rawSizeBytes = call.optLongSafe("sizeBytes", 0L)
        val rawDurationMs = call.optLongSafe("durationMs", 0L)
        ioScope.launch {
            val uri = Uri.parse(uriStr)
            var sizeBytes = rawSizeBytes
            var durationMs = rawDurationMs
            if (sizeBytes <= 0L) {
                sizeBytes = runCatching { DocumentFile.fromSingleUri(context, uri)?.length() ?: 0L }.getOrDefault(0L)
            }
            if (durationMs <= 0L) {
                val retriever = MediaMetadataRetriever()
                try {
                    retriever.setDataSource(context, uri)
                    durationMs = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull() ?: 0L
                } catch (_: Throwable) {
                } finally {
                    runCatching { retriever.release() }
                }
            }
            val fp = computeFileFingerprint(uri, sizeBytes, durationMs)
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
                    val bytes = content.toByteArray(Charsets.UTF_8)
                    val tmpName = "$filename.va_tmp"
                    val oldName = "$filename.va_old"
                    dir.findFile(tmpName)?.delete()
                    val existing = dir.findFile(filename)
                    val tmpDoc = dir.createFile("application/octet-stream", tmpName)
                    if (tmpDoc == null) {
                        false
                    } else {
                        var success = false
                        try {
                            val tmpStream = context.contentResolver.openOutputStream(tmpDoc.uri)
                                ?: throw IllegalStateException("Cannot open temp sidecar stream")
                            tmpStream.use { out ->
                                out.write(bytes)
                                out.flush()
                            }
                            if (existing == null) {
                                if (runCatching { tmpDoc.renameTo(filename) }.getOrDefault(false)) {
                                    success = true
                                } else {
                                    val target = dir.createFile(mimeForSidecar(filename), filename)
                                        ?: throw IllegalStateException("Cannot create sidecar file")
                                    val outStream = context.contentResolver.openOutputStream(target.uri)
                                        ?: throw IllegalStateException("Cannot open sidecar stream")
                                    outStream.use { out ->
                                        out.write(bytes)
                                        out.flush()
                                    }
                                    runCatching { tmpDoc.delete() }
                                    success = true
                                }
                            } else {
                                dir.findFile(oldName)?.delete()
                                val backedUp = runCatching { existing.renameTo(oldName) }.getOrDefault(false)
                                if (backedUp) {
                                    if (runCatching { tmpDoc.renameTo(filename) }.getOrDefault(false)) {
                                        runCatching { existing.delete() }
                                        success = true
                                    } else {
                                        runCatching { existing.renameTo(filename) }
                                        success = false
                                    }
                                } else {
                                    val outStream = context.contentResolver.openOutputStream(existing.uri, "rwt")
                                        ?: throw IllegalStateException("Cannot overwrite sidecar stream")
                                    outStream.use { out ->
                                        out.write(bytes)
                                        out.flush()
                                    }
                                    runCatching { tmpDoc.delete() }
                                    success = true
                                }
                            }
                        } finally {
                            if (!success) {
                                runCatching { tmpDoc.delete() }
                            }
                        }
                        success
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
                if (target == null || target.length() > MAX_SIDECAR_BYTES) null
                else {
                    context.contentResolver.openInputStream(target.uri)?.use { stream ->
                        val buf = ByteArray(16 * 1024)
                        val out = java.io.ByteArrayOutputStream()
                        var total = 0L
                        while (true) {
                            val n = stream.read(buf)
                            if (n <= 0) break
                            total += n
                            if (total > MAX_SIDECAR_BYTES) return@use null
                            out.write(buf, 0, n)
                        }
                        out.toString(Charsets.UTF_8.name())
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
            var deleted = 0
            val deletedUris = JSArray()
            for (i in 0 until urisJson.length()) {
                val u = urisJson.optString(i, "")
                if (u.isBlank()) continue
                try {
                    val parsed = Uri.parse(u)
                    if (parsed.scheme != "content") continue
                    if (!SafeUriResolver.isUnderPersistedSafTree(context, parsed, requireWrite = true)) continue
                    val doc = DocumentFile.fromSingleUri(context, parsed) ?: continue
                    val name = doc.name ?: continue
                    if (!audioExtRegex.containsMatchIn(name)) continue
                    if (doc.delete()) {
                        deleted += 1
                        deletedUris.put(u)
                    }
                } catch (_: Throwable) {}
            }
            call.resolve(JSObject().put("deletedCount", deleted).put("deletedUris", deletedUris))
        }
    }

    @PluginMethod
    fun importSingleFileCopy(call: PluginCall) {
        val uriStr = call.getString("uri") ?: return call.reject("Missing uri")
        val bookId = SafeUriResolver.sanitizeSegment(call.getString("bookId") ?: "local", "local")
        val parsed = Uri.parse(uriStr)
        if (parsed.scheme != "content") {
            return call.reject("Only content:// URIs may be imported")
        }
        ioScope.launch {
            val outDir = File(context.filesDir, "imported_books/$bookId").apply { mkdirs() }
            val tmpFile = File(outDir, "${System.currentTimeMillis()}.tmp")
            try {
                val doc = DocumentFile.fromSingleUri(context, parsed)
                val sizeHint = doc?.length() ?: 0L
                if (sizeHint > MAX_IMPORT_BYTES) {
                    throw IllegalStateException("File exceeds 2 GB import limit")
                }
                val st = StatFs(outDir.absolutePath)
                if (sizeHint > 0L && st.availableBytes <= sizeHint + 32L * 1024L * 1024L) {
                    throw IllegalStateException("Insufficient storage space to import file")
                }
                val rawExt = (doc?.name ?: "").substringAfterLast('.', "").lowercase(Locale.ROOT)
                val safeExt = if (rawExt in setOf("m4b", "m4a", "mp3", "ogg", "oga", "opus", "flac", "wav", "mka", "aac")) rawExt else "m4b"
                val outFile = File(outDir, "${System.currentTimeMillis()}.$safeExt")
                val input = context.contentResolver.openInputStream(parsed)
                    ?: throw IllegalStateException("Unable to open selected audio stream")
                var written = 0L
                input.use { stream ->
                    FileOutputStream(tmpFile).use { output ->
                        val buf = ByteArray(32 * 1024)
                        while (true) {
                            val n = stream.read(buf)
                            if (n <= 0) break
                            written += n
                            if (written > MAX_IMPORT_BYTES) throw IllegalStateException("File exceeded 2 GB import limit")
                            output.write(buf, 0, n)
                        }
                    }
                }
                if (written <= 0L) throw IllegalStateException("Selected audio file is empty")
                if (!tmpFile.renameTo(outFile)) {
                    tmpFile.copyTo(outFile, overwrite = true)
                    tmpFile.delete()
                }
                call.resolve(JSObject().put("localUri", Uri.fromFile(outFile).toString()))
            } catch (e: Exception) {
                tmpFile.delete()
                call.reject("Import copy failed: ${e.message}")
            }
        }
    }

    private fun appEbookDirs(): List<File> = listOfNotNull(
        context.getExternalFilesDir("Ebooks"),
        File(context.filesDir, "ebooks"),
        runCatching {
            File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOCUMENTS), "VibeAudio/Ebooks")
        }.getOrNull()
    )

    @PluginMethod
    fun listAppEbooks(call: PluginCall) {
        ioScope.launch {
            val dirs = appEbookDirs()
            val seen = mutableSetOf<String>()
            val arr = JSArray()
            for (dir in dirs) {
                try {
                    if (!dir.exists() || !dir.isDirectory || !dir.canRead()) continue
                    val dirCanon = dir.canonicalFile.path
                    dir.listFiles()?.sortedBy { it.name.lowercase(Locale.ROOT) }?.forEach { f ->
                        val canon = runCatching { f.canonicalFile }.getOrNull() ?: return@forEach
                        if (!canon.path.startsWith(dirCanon + File.separator)) return@forEach
                        if (!canon.isFile || !canon.canRead() || canon.length() > MAX_EBOOK_BYTES) return@forEach
                        val lower = canon.name.lowercase(Locale.ROOT)
                        if (!lower.endsWith(".ebook.json") && !lower.endsWith(".json")) return@forEach
                        if (!seen.add(canon.name)) return@forEach
                        try {
                            val head = canon.inputStream().use { inp ->
                                val buf = ByteArray(16 * 1024)
                                var total = 0
                                while (total < buf.size) {
                                    val n = inp.read(buf, total, buf.size - total)
                                    if (n <= 0) break
                                    total += n
                                }
                                if (total > 0) String(buf, 0, total, Charsets.UTF_8) else ""
                            }
                            fun pick(key: String): String {
                                val m = Regex("\"$key\"\\s*:\\s*\"([^\"]{0,160})\"").find(head)
                                return m?.groupValues?.get(1) ?: ""
                            }
                            val bookId = pick("bookId")
                            val lang = pick("lang").ifBlank { if (lower.contains("-hi")) "hi" else "en" }
                            val title = pick("title").ifBlank { canon.name }
                            val author = pick("author")
                            arr.put(JSObject().apply {
                                put("fileName", canon.name)
                                put("bookId", bookId)
                                put("lang", lang)
                                put("title", title)
                                put("author", author)
                                put("sizeBytes", canon.length())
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
        val lowerName = rawName.lowercase(Locale.ROOT)
        if (rawName.isBlank() || rawName.contains('/') || rawName.contains('\\') || rawName.contains("..") ||
            (!lowerName.endsWith(".json") && !lowerName.endsWith(".ebook.json"))
        ) {
            return call.reject("Invalid ebook filename")
        }
        ioScope.launch {
            val target = appEbookDirs().mapNotNull { dir ->
                runCatching {
                    val dirCanon = dir.canonicalFile.path
                    val cand = File(dir, rawName).canonicalFile
                    if (cand.path.startsWith(dirCanon + File.separator) && cand.isFile && cand.canRead()) cand else null
                }.getOrNull()
            }.firstOrNull()
            if (target == null) {
                call.resolve(JSObject().put("found", false))
                return@launch
            }
            if (target.length() > MAX_EBOOK_BYTES) {
                call.reject("Ebook file exceeds 15 MB safety limit")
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
        val slug = folderTitle.lowercase(Locale.ROOT).replace(Regex("[^a-z0-9]+"), "-").trim('-').take(32).ifEmpty { "book" }
        val titleHash = MessageDigest.getInstance("SHA-256")
            .digest("$folderUri|$folderTitle".toByteArray(Charsets.UTF_8))
            .take(4)
            .joinToString("") { "%02x".format(it) }
        val bookId = "local_${slug}_${titleHash}"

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
                if (idx == 0 && firstDurationMs > 0L) put("durationMs", firstDurationMs)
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

    @PluginMethod
    fun probeChapterDurations(call: PluginCall) {
        val urisArr = call.getArray("uris") ?: return call.resolve(JSObject().put("durationsMs", JSArray()))
        ioScope.launch {
            val out = JSArray()
            val cap = minOf(urisArr.length(), 400)
            for (i in 0 until cap) {
                val raw = urisArr.optString(i, "")
                var dur = 0L
                val retriever = MediaMetadataRetriever()
                try {
                    if (raw.startsWith("content://") && SafeUriResolver.isUnderPersistedSafTree(context, Uri.parse(raw), requireWrite = false)) {
                        runCatching {
                            retriever.setDataSource(context, Uri.parse(raw))
                            dur = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull() ?: 0L
                        }
                    } else if (raw.startsWith("file://")) {
                        val safe = SafeUriResolver.resolveAllowedLocalFile(context, raw)
                        if (safe != null) {
                            runCatching {
                                retriever.setDataSource(safe.absolutePath)
                                dur = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull() ?: 0L
                            }
                        }
                    }
                } finally {
                    runCatching { retriever.release() }
                }
                out.put(dur.coerceAtLeast(0L))
            }
            call.resolve(JSObject().put("durationsMs", out))
        }
    }

    companion object {
        private const val MAX_SIDECAR_BYTES = 10L * 1024L * 1024L
        private const val MAX_EBOOK_BYTES = 15L * 1024L * 1024L
        private const val MAX_IMPORT_BYTES = 2L * 1024L * 1024L * 1024L
    }
}
