package com.vibeaudio.app.ai

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper

/**
 * 100% offline SQLite FTS5 Spoiler-Free RAG index ("Ask Book").
 * Every query enforces the HARD spoiler guard: `end_ms <= maxPositionMs`
 * (or `(chapter_index < maxChapterIndex OR (chapter_index = maxChapterIndex AND end_ms <= maxPositionMs))`).
 */
data class RagCueRow(
    val chapterIndex: Int,
    val startMs: Long,
    val endMs: Long,
    val text: String
)

data class RagHit(
    val chapterIndex: Int,
    val startMs: Long,
    val endMs: Long,
    val text: String,
    val score: Double
)

class RagIndexManager(context: Context) : SQLiteOpenHelper(context, DB_NAME, null, DB_VERSION) {
    override fun onCreate(db: SQLiteDatabase) {
        // Universal Android SQLite table (stock Android SQLite omits FTS5 on many OEM/HyperOS builds!)
        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS transcript_cues (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                book_id TEXT NOT NULL,
                chapter_index INTEGER NOT NULL,
                start_ms INTEGER NOT NULL,
                end_ms INTEGER NOT NULL,
                text TEXT NOT NULL,
                text_lower TEXT NOT NULL
            )
            """.trimIndent()
        )
        db.execSQL(
            "CREATE INDEX IF NOT EXISTS idx_cues_book_pos ON transcript_cues (book_id, chapter_index, end_ms)"
        )
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        db.execSQL("DROP TABLE IF EXISTS transcript_fts")
        db.execSQL("DROP TABLE IF EXISTS transcript_cues")
        onCreate(db)
    }

    /** Replace indexed cues for a specific book chapter atomically. */
    fun indexChapterCues(bookId: String, chapterIndex: Int, cues: List<RagCueRow>) {
        if (bookId.isBlank()) return
        val db = writableDatabase
        db.beginTransaction()
        try {
            db.delete(
                "transcript_cues",
                "book_id = ? AND chapter_index = ?",
                arrayOf(bookId, chapterIndex.toString())
            )
            for (c in cues) {
                val clean = c.text.trim()
                if (clean.isEmpty()) continue
                val cv = ContentValues().apply {
                    put("book_id", bookId)
                    put("chapter_index", chapterIndex)
                    put("start_ms", c.startMs.coerceAtLeast(0L))
                    put("end_ms", c.endMs.coerceAtLeast(c.startMs))
                    put("text", clean)
                    put("text_lower", clean.lowercase())
                }
                db.insert("transcript_cues", null, cv)
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    fun countIndexedCues(bookId: String): Int {
        val db = readableDatabase
        db.rawQuery(
            "SELECT COUNT(*) FROM transcript_cues WHERE book_id = ?",
            arrayOf(bookId)
        ).use { cur ->
            return if (cur.moveToFirst()) cur.getInt(0) else 0
        }
    }

    fun deleteBookIndex(bookId: String) {
        writableDatabase.delete("transcript_cues", "book_id = ?", arrayOf(bookId))
    }

    /**
     * Extract clean search tokens (supports Latin, Devanagari & Hinglish).
     */
    private fun extractTokens(raw: String): List<String> {
        val stopWords = setOf(
            "the", "and", "for", "with", "that", "this", "what", "who", "was", "were",
            "are", "is", "in", "on", "of", "to", "a", "an", "did", "does", "about", "find", "me", "last", "recap"
        )
        return raw.lowercase()
            .replace(Regex("[^\\p{L}\\p{M}\\p{N}\\s]"), " ")
            .split(Regex("\\s+"))
            .filter { it.length >= 2 && it !in stopWords }
            .distinct()
            .take(8)
    }

    /**
     * Hard Spoiler-Free search: NEVER returns any cue from a future chapter or where `end_ms > maxPositionMs`.
     */
    fun searchSpoilerFree(
        bookId: String,
        maxChapterIndex: Int,
        maxPositionMs: Long,
        query: String,
        limit: Int = 6
    ): List<RagHit> {
        if (bookId.isBlank()) return emptyList()
        val db = readableDatabase
        val safeCap = maxPositionMs.coerceAtLeast(0L)
        val tokens = extractTokens(query)
        val cappedLimit = limit.coerceIn(1, 20)

        // Special case: recap / blank query -> return the most recent spoken cues up to maxPositionMs
        if (tokens.isEmpty() || query.lowercase().contains("recap")) {
            val out = mutableListOf<RagHit>()
            db.rawQuery(
                """
                SELECT chapter_index, start_ms, end_ms, text
                FROM transcript_cues
                WHERE book_id = ?
                  AND (chapter_index < ? OR (chapter_index = ? AND end_ms <= ?))
                ORDER BY chapter_index DESC, start_ms DESC
                LIMIT ?
                """.trimIndent(),
                arrayOf(bookId, maxChapterIndex.toString(), maxChapterIndex.toString(), safeCap.toString(), cappedLimit.toString())
            ).use { cur ->
                while (cur.moveToNext()) {
                    out.add(RagHit(cur.getInt(0), cur.getLong(1), cur.getLong(2), cur.getString(3), 1.0))
                }
            }
            return out.reversed()
        }

        // Token-scored spoiler-guarded lookup (100% immune to FTS5 absence & handles Devanagari substrings cleanly!)
        val whereOr = tokens.joinToString(" OR ") { "text_lower LIKE ?" }
        val args = mutableListOf(
            bookId,
            maxChapterIndex.toString(),
            maxChapterIndex.toString(),
            safeCap.toString()
        )
        for (tok in tokens) args.add("%$tok%")

        val candidates = mutableListOf<RagHit>()
        db.rawQuery(
            """
            SELECT chapter_index, start_ms, end_ms, text, text_lower
            FROM transcript_cues
            WHERE book_id = ?
              AND (chapter_index < ? OR (chapter_index = ? AND end_ms <= ?))
              AND ($whereOr)
            LIMIT 80
            """.trimIndent(),
            args.toTypedArray()
        ).use { cur ->
            while (cur.moveToNext()) {
                val lower = cur.getString(4)
                val score = tokens.count { lower.contains(it) }.toDouble()
                candidates.add(RagHit(cur.getInt(0), cur.getLong(1), cur.getLong(2), cur.getString(3), score))
            }
        }
        return candidates
            .sortedWith(compareByDescending<RagHit> { it.score }.thenBy { it.chapterIndex }.thenBy { it.startMs })
            .take(cappedLimit)
    }

    companion object {
        private const val DB_NAME = "vibe_rag.db"
        private const val DB_VERSION = 2
    }
}
