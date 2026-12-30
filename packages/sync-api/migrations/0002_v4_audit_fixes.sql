-- VibeAudio v4 audit fixes: align D1 schema with client BookProgress, BookmarkEntry, CharacterEntry, and ListeningSession fields.
-- Existing PRIMARY KEYs remain intact; cross-tenant/cross-book isolation is enforced via guarded ON CONFLICT WHERE clauses.

ALTER TABLE book_progress ADD COLUMN file_fingerprint TEXT;
ALTER TABLE book_progress ADD COLUMN manual_status TEXT;
ALTER TABLE book_progress ADD COLUMN active_audio_lang TEXT;

ALTER TABLE bookmarks ADD COLUMN file_name TEXT;
ALTER TABLE bookmarks ADD COLUMN quote_text TEXT;
ALTER TABLE bookmarks ADD COLUMN updated_at TEXT;

ALTER TABLE characters ADD COLUMN first_heard_chapter_index INTEGER;
ALTER TABLE characters ADD COLUMN first_heard_ms INTEGER;
ALTER TABLE characters ADD COLUMN series_tag TEXT;
ALTER TABLE characters ADD COLUMN deleted_at TEXT;

ALTER TABLE listening_sessions ADD COLUMN saved_by_speed_ms INTEGER NOT NULL DEFAULT 0;
ALTER TABLE listening_sessions ADD COLUMN saved_by_silence_ms INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_progress_user_fp ON book_progress(user_id, file_fingerprint);
