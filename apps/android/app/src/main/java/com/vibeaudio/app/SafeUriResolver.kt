package com.vibeaudio.app

import android.content.Context
import android.net.Uri
import android.provider.DocumentsContract
import java.io.File

/**
 * Shared canonical URI & filename security guard across VibeTools, LocalCast, AudioTagEditor, and AI decoders.
 * Confines `file://` access strictly to app-owned media directories (offline/, imported_books/, cache/clips/).
 */
object SafeUriResolver {
    fun sanitizeSegment(raw: String, fallback: String = "item"): String {
        val cleaned = raw.trim().replace(Regex("[^a-zA-Z0-9._-]"), "_")
        if (cleaned.isEmpty() || cleaned == "." || cleaned == ".." || cleaned.contains("..")) {
            return fallback
        }
        return cleaned.take(96)
    }

    fun allowedMediaRoots(context: Context): List<File> = listOf(
        File(context.filesDir, "offline"),
        File(context.filesDir, "imported_books"),
        File(context.cacheDir, "clips"),
        File(context.cacheDir, "opus_work")
    )

    /** Resolves a `file://` URI only if its canonical path lives strictly inside an allowed app media root. */
    fun resolveAllowedLocalFile(context: Context, uriStr: String): File? {
        val uri = try {
            Uri.parse(uriStr)
        } catch (_: Throwable) {
            return null
        }
        if (!uri.scheme.equals("file", ignoreCase = true)) return null
        val rawPath = uri.path ?: return null
        val candidate = try {
            File(rawPath).canonicalFile
        } catch (_: Throwable) {
            return null
        }
        if (!candidate.exists() || !candidate.isFile) return null
        val allowed = allowedMediaRoots(context).any { root ->
            val rootCanon = try {
                root.canonicalFile.path
            } catch (_: Throwable) {
                return@any false
            }
            candidate.path.startsWith(rootCanon + File.separator)
        }
        return if (allowed) candidate else null
    }

    /** Resolves a `file://` cover image strictly inside `cacheDir/covers/`. */
    fun resolveAllowedCoverFile(context: Context, uriStr: String): File? {
        val uri = try {
            Uri.parse(uriStr)
        } catch (_: Throwable) {
            return null
        }
        if (!uri.scheme.equals("file", ignoreCase = true)) return null
        val rawPath = uri.path ?: return null
        val candidate = try {
            File(rawPath).canonicalFile
        } catch (_: Throwable) {
            return null
        }
        val coversRoot = try {
            File(context.cacheDir, "covers").canonicalFile.path
        } catch (_: Throwable) {
            return null
        }
        return if (candidate.exists() && candidate.isFile && candidate.path.startsWith(coversRoot + File.separator)) {
            candidate
        } else {
            null
        }
    }

    private fun isNormalizedDocId(id: String): Boolean {
        if (id.isEmpty() || id.contains('\u0000') || id.contains('\\')) return false
        val colonParts = id.split(':')
        for (part in colonParts) {
            for (seg in part.split('/')) {
                if (seg == "." || seg == "..") return false
            }
        }
        return true
    }

    /** Returns true iff `docUri` belongs to one of the app's persisted SAF tree URI grants. */
    fun isUnderPersistedSafTree(context: Context, docUri: Uri, requireWrite: Boolean = false): Boolean {
        val docId = try {
            DocumentsContract.getDocumentId(docUri)
        } catch (_: Throwable) {
            return false
        }
        if (!isNormalizedDocId(docId)) return false
        val authority = docUri.authority ?: return false
        return context.contentResolver.persistedUriPermissions.any { perm ->
            if (requireWrite && !perm.isWritePermission) return@any false
            if (!requireWrite && !perm.isReadPermission) return@any false
            if (perm.uri.authority != authority) return@any false
            val treeId = try {
                DocumentsContract.getTreeDocumentId(perm.uri)
            } catch (_: Throwable) {
                return@any false
            }
            if (!isNormalizedDocId(treeId)) return@any false
            val prefix = if (treeId.endsWith(":")) treeId else "$treeId/"
            docId == treeId || docId.startsWith(prefix)
        }
    }

    /** Checks if `dstTreeUri` equals or is nested inside `srcTreeUri` using decoded SAF document IDs. */
    fun isTreeInsideOrEqual(srcTreeUri: Uri, dstTreeUri: Uri): Boolean {
        if (srcTreeUri.authority != dstTreeUri.authority) return false
        val srcId = try {
            DocumentsContract.getTreeDocumentId(srcTreeUri)
        } catch (_: Throwable) {
            return srcTreeUri == dstTreeUri
        }
        val dstId = try {
            DocumentsContract.getTreeDocumentId(dstTreeUri)
        } catch (_: Throwable) {
            return srcTreeUri == dstTreeUri
        }
        if (!isNormalizedDocId(srcId) || !isNormalizedDocId(dstId)) return true
        val prefix = if (srcId.endsWith(":")) srcId else "$srcId/"
        return dstId == srcId || dstId.startsWith(prefix)
    }
}
