package com.vibeaudio.app.ai

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import java.util.Locale

/**
 * 100% offline SQLite Spoiler-Free RAG index ("Ask Book").
 * Uses a process-wide WAL singleton so concurrent Ask Book queries and Overnight SRT writes
 * never hit `SQLiteDatabaseLockedException`. Every query enforces the HARD spoiler guard:
 * `(chapter_index < maxChapterIndex OR (chapter_index = maxChapterIndex AND end_ms <= maxPositionMs))`.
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

class RagIndexManager private constructor(context: Context) :
    SQLiteOpenHelper(context.applicationContext, DB_NAME, null, DB_VERSION) {

    override fun onConfigure(db: SQLiteDatabase) {
        super.onConfigure(db)
        try {
            db.enableWriteAheadLogging()
            db.rawQuery("PRAGMA busy_timeout = 5000", null).use { it.moveToFirst() }
        } catch (_: Throwable) {}
    }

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
                val safeStart = c.startMs.coerceAtLeast(0L)
                val cv = ContentValues().apply {
                    put("book_id", bookId)
                    put("chapter_index", chapterIndex)
                    put("start_ms", safeStart)
                    put("end_ms", c.endMs.coerceAtLeast(safeStart))
                    put("text", clean)
                    put("text_lower", clean.lowercase(Locale.ROOT))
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
        return raw.lowercase(Locale.ROOT)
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
        val isRecap = tokens.isEmpty() || RECAP_REGEX.containsMatchIn(query.lowercase(Locale.ROOT))

        // Special case: recap / blank query -> return the most recent spoken cues up to maxPositionMs
        if (isRecap) {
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

        // Token-scored spoiler-guarded lookup across recent/all matches (no premature LIMIT 80 truncation)
        val whereOr = tokens.joinToString(" OR ") { "text_lower LIKE ?" }
        val scoreExpr = tokens.joinToString(" + ") { "(CASE WHEN text_lower LIKE ? THEN 1 ELSE 0 END)" }
        val args = mutableListOf<String>()
        for (tok in tokens) args.add("%$tok%")
        args.add(bookId)
        args.add(maxChapterIndex.toString())
        args.add(maxChapterIndex.toString())
        args.add(safeCap.toString())
        for (tok in tokens) args.add("%$tok%")
        args.add(cappedLimit.toString())

        val candidates = mutableListOf<RagHit>()
        db.rawQuery(
            """
            SELECT chapter_index, start_ms, end_ms, text, ($scoreExpr) AS match_score
            FROM transcript_cues
            WHERE book_id = ?
              AND (chapter_index < ? OR (chapter_index = ? AND end_ms <= ?))
              AND ($whereOr)
            ORDER BY match_score DESC, chapter_index ASC, start_ms ASC
            LIMIT ?
            """.trimIndent(),
            args.toTypedArray()
        ).use { cur ->
            while (cur.moveToNext()) {
                candidates.add(RagHit(cur.getInt(0), cur.getLong(1), cur.getLong(2), cur.getString(3), cur.getDouble(4)))
            }
        }
        return candidates
    }

    companion object {
        private const val DB_NAME = "vibe_rag.db"
        private const val DB_VERSION = 2
        private val RECAP_REGEX = Regex("\\brecap\\b")

        @Volatile private var instance: RagIndexManager? = null

        fun getInstance(context: Context): RagIndexManager =
            instance ?: synchronized(this) {
                instance ?: RagIndexManager(context.applicationContext).also { instance = it }
            }
    }
}
