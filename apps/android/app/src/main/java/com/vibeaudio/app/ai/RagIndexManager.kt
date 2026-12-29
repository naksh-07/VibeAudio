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
        // Standalone FTS5 virtual table with unicode61 tokenizer (handles Devanagari & Latin)
        db.execSQL(
            """
            CREATE VIRTUAL TABLE IF NOT EXISTS transcript_fts USING fts5(
                book_id UNINDEXED,
                chapter_index UNINDEXED,
                start_ms UNINDEXED,
                end_ms UNINDEXED,
                text,
                tokenize = 'unicode61 remove_diacritics 0'
            )
            """.trimIndent()
        )
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        db.execSQL("DROP TABLE IF EXISTS transcript_fts")
        onCreate(db)
    }

    /** Replace indexed cues for a specific book chapter atomically. */
    fun indexChapterCues(bookId: String, chapterIndex: Int, cues: List<RagCueRow>) {
        if (bookId.isBlank()) return
        val db = writableDatabase
        db.beginTransaction()
        try {
            db.delete(
                "transcript_fts",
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
                }
                db.insert("transcript_fts", null, cv)
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    fun countIndexedCues(bookId: String): Int {
        val db = readableDatabase
        db.rawQuery(
            "SELECT COUNT(*) FROM transcript_fts WHERE book_id = ?",
            arrayOf(bookId)
        ).use { cur ->
            return if (cur.moveToFirst()) cur.getInt(0) else 0
        }
    }

    fun deleteBookIndex(bookId: String) {
        writableDatabase.delete("transcript_fts", "book_id = ?", arrayOf(bookId))
    }

    /**
     * Build a safe FTS5 query string from free-form user prompt (strips operators, matches meaningful tokens with OR).
     */
    private fun sanitizeFtsQuery(raw: String): String {
        val stopWords = setOf(
            "the", "and", "for", "with", "that", "this", "what", "who", "was", "were",
            "are", "is", "in", "on", "of", "to", "a", "an", "did", "does", "about", "find", "me", "last", "recap"
        )
        val tokens = raw.lowercase()
            .replace(Regex("[^\\p{L}\\p{M}\\p{N}\\s]"), " ")
            .split(Regex("\\s+"))
            .filter { it.length >= 2 && it !in stopWords }
            .distinct()
            .take(8)
        if (tokens.isEmpty()) return ""
        return tokens.joinToString(" OR ") { "\"${it.replace("\"", "")}\"*" }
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
        val ftsQuery = sanitizeFtsQuery(query)
        val cappedLimit = limit.coerceIn(1, 20)

        // Special case: recap / blank query -> return the most recent spoken cues up to maxPositionMs
        if (ftsQuery.isEmpty() || query.lowercase().contains("recap")) {
            val out = mutableListOf<RagHit>()
            db.rawQuery(
                """
                SELECT CAST(chapter_index AS INTEGER), CAST(start_ms AS INTEGER), CAST(end_ms AS INTEGER), text
                FROM transcript_fts
                WHERE book_id = ?
                  AND (CAST(chapter_index AS INTEGER) < ? OR (CAST(chapter_index AS INTEGER) = ? AND CAST(end_ms AS INTEGER) <= ?))
                ORDER BY CAST(chapter_index AS INTEGER) DESC, CAST(start_ms AS INTEGER) DESC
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

        val hits = mutableListOf<RagHit>()
        db.rawQuery(
            """
            SELECT CAST(chapter_index AS INTEGER), CAST(start_ms AS INTEGER), CAST(end_ms AS INTEGER), text, bm25(transcript_fts)
            FROM transcript_fts
            WHERE transcript_fts MATCH ?
              AND book_id = ?
              AND (CAST(chapter_index AS INTEGER) < ? OR (CAST(chapter_index AS INTEGER) = ? AND CAST(end_ms AS INTEGER) <= ?))
            ORDER BY bm25(transcript_fts) ASC
            LIMIT ?
            """.trimIndent(),
            arrayOf(ftsQuery, bookId, maxChapterIndex.toString(), maxChapterIndex.toString(), safeCap.toString(), cappedLimit.toString())
        ).use { cur ->
            while (cur.moveToNext()) {
                hits.add(RagHit(cur.getInt(0), cur.getLong(1), cur.getLong(2), cur.getString(3), cur.getDouble(4)))
            }
        }
        return hits
    }

    companion object {
        private const val DB_NAME = "vibe_rag.db"
        private const val DB_VERSION = 1
    }
}
