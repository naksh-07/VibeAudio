import type { AudiobookItem, ChapterItem } from './types.js';

export const DEFAULT_CATALOG_BASE_URL = 'https://vibeaudio-db.pages.dev';
export const DEFAULT_CATALOG_URL = `${DEFAULT_CATALOG_BASE_URL}/catalog.json`;

/** Matches YouTube links to completely exclude them per VibeAudio v2.0 policy (zero YouTube playback). */
export function isYouTubeUrl(rawUrl: string | undefined | null): boolean {
  if (!rawUrl) return false;
  const trimmed = String(rawUrl).trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase().replace(/\.+$/, '').replace(/^www\./, '');
    return (
      host === 'youtube.com' ||
      host === 'm.youtube.com' ||
      host === 'youtu.be' ||
      host === 'youtube-nocookie.com' ||
      host === 'music.youtube.com'
    );
  } catch {
    return /(?:youtube\.com|youtu\.be)/i.test(trimmed);
  }
}

/**
 * Safely encodes remote URLs containing literal spaces or Unicode characters
 * (fixes 130 / 176 live catalog dataPath URLs such as `/books/ Religion/...`).
 */
export function encodeSafeUrl(rawUrl: string | undefined | null): string {
  if (!rawUrl) return '';
  const trimmed = String(rawUrl).trim();
  if (!trimmed) return '';
  try {
    // Parse & reconstruct only for http/https so already-encoded segments aren't double-encoded
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      const encodedPath = parsed.pathname
        .split('/')
        .map((seg) => {
          try {
            return encodeURIComponent(decodeURIComponent(seg));
          } catch {
            return encodeURIComponent(seg);
          }
        })
        .join('/');
      return `${parsed.origin}${encodedPath}${parsed.search}${parsed.hash}`;
    }
    if (parsed.protocol === 'file:' || parsed.protocol === 'content:' || parsed.protocol === 'blob:') {
      return trimmed;
    }
    return '';
  } catch {
    return trimmed.startsWith('/') ? trimmed.replace(/ /g, '%20') : '';
  }
}

export interface RawCatalogEntry {
  bookId?: string | number;
  title?: string;
  author?: string;
  genre?: string;
  moods?: string[];
  cover?: string;
  coverImage?: string;
  description?: string;
  totalChapters?: number;
  dataPath?: string;
  chapters?: Array<{ name?: string; url?: string; section?: string; durationMs?: number }>;
  chapters_en?: Array<{ name?: string; url?: string; section?: string; durationMs?: number }>;
}

/** Normalizes a catalog entry and returns null if it has no valid direct audio chapters or path. */
export function normalizeCatalogEntry(raw: RawCatalogEntry): AudiobookItem | null {
  const bookId = String(raw.bookId ?? '').trim();
  const title = String(raw.title ?? '').trim();
  if (!bookId || !title) return null;

  const dataPath = encodeSafeUrl(raw.dataPath);
  const directChapters = normalizeChapterList(raw.chapters);
  const directChaptersEn = normalizeChapterList(raw.chapters_en);

  // If the catalog entry embeds chapters directly and ALL are YouTube, exclude it.
  if (
    (raw.chapters?.length || raw.chapters_en?.length) &&
    directChapters.length === 0 &&
    directChaptersEn.length === 0
  ) {
    return null;
  }

  const rawTotal = Number(raw.totalChapters);
  const fallbackTotal = directChapters.length || directChaptersEn.length || 0;
  return {
    bookId,
    title,
    author: String(raw.author ?? 'Unknown author').trim() || 'Unknown author',
    cover: encodeSafeUrl(raw.cover ?? raw.coverImage),
    genre: String(raw.genre ?? 'Audiobook').trim() || 'Audiobook',
    moods: Array.isArray(raw.moods) ? raw.moods.map((m) => String(m).trim()).filter(Boolean) : [],
    description: raw.description ? String(raw.description).trim() : undefined,
    sourceKind: 'cloud',
    totalChapters: Number.isFinite(rawTotal) && rawTotal >= 0 ? Math.floor(rawTotal) : fallbackTotal,
    dataPath: dataPath || undefined,
    chapters: directChapters,
    chaptersEn: directChaptersEn.length ? directChaptersEn : undefined
  };
}

/** Returns true only for absolute playable audio URIs (prevents ExoPlayer Source error on relative catalog paths). */
export function isPlayableAudioUrl(rawUrl: string | undefined | null): boolean {
  if (!rawUrl) return false;
  const trimmed = String(rawUrl).trim();
  return /^(https?:\/\/|content:\/\/|file:\/\/|blob:)/i.test(trimmed);
}

/** Normalizes chapter arrays while stripping empty, relative/unhosted, or YouTube URLs. */
export function normalizeChapterList(
  rawChapters: RawCatalogEntry['chapters']
): ChapterItem[] {
  if (!Array.isArray(rawChapters)) return [];
  const filtered: ChapterItem[] = [];
  for (const ch of rawChapters) {
    const rawUrl = String(ch?.url ?? '').trim();
    if (!rawUrl || isYouTubeUrl(rawUrl) || !isPlayableAudioUrl(rawUrl)) continue;
    const rawDur = ch?.durationMs;
    const parsedDur = rawDur === null || rawDur === undefined || String(rawDur).trim() === '' ? NaN : Number(rawDur);
    filtered.push({
      index: filtered.length,
      name: String(ch?.name ?? `Chapter ${filtered.length + 1}`).trim(),
      url: encodeSafeUrl(rawUrl),
      section: ch?.section ? String(ch.section).trim() : undefined,
      durationMs: Number.isFinite(parsedDur) && parsedDur > 0 ? Math.round(parsedDur) : undefined
    });
  }
  return filtered;
}

/** Returns true if a fetched book detail JSON contains at least one playable direct chapter. */
export function hasPlayableDirectChapters(book: AudiobookItem): boolean {
  return book.chapters.length > 0 || Boolean(book.chaptersEn && book.chaptersEn.length > 0);
}

/** Natural alphanumeric sorting for multi-file local folders (01, 02, ..., 10). */
export function naturalCompare(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

export function formatTimecode(ms: number): string {
  const totalSec = Math.max(0, Math.floor((Number.isFinite(ms) ? ms : 0) / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function formatDurationCompact(ms: number): string {
  const totalMin = Math.max(0, Math.round((Number.isFinite(ms) ? ms : 0) / 60000));
  const hrs = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  if (hrs === 0) return `${mins}m`;
  if (mins === 0) return `${hrs}h`;
  return `${hrs}h ${mins}m`;
}
