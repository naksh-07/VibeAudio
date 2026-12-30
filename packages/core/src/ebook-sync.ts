/**
 * Pure 4-tier hybrid ebook-to-audiobook live sync engine:
 *  - Tier 1: Exact EPUB3 SMIL / Media Overlay timestamps
 *  - Tier 2: Pre-aligned `.sync.json` / ForcedAligner timestamps
 *  - Tier 3: Live ASR / `.srt` fuzzy window matcher (Jaccard over Unicode tokens)
 *  - Tier 4: Chapter-relative proportional fallback
 */

export type EbookLang = 'en' | 'hi';
export type EbookFormat = 'epub' | 'pdf' | 'json';
export type SyncTier = 'exact_smil' | 'exact_aligned' | 'live_fuzzy' | 'estimated';

export interface EbookSentence {
  id: string;
  chapterNum: number;
  text: string;
  pageNum?: number;
  startMs?: number;
  endMs?: number;
}

export interface EbookChapter {
  chapterNum: number;
  title: string;
  sentences: EbookSentence[];
}

export interface EbookDocument {
  id: string; // `${bookId}:${lang}`
  bookId: string;
  lang: EbookLang;
  format: EbookFormat;
  title: string;
  author: string;
  coverUrl?: string;
  sourceName?: string;
  chapters: EbookChapter[];
  updatedAt: string;
}

export interface EbookAlignmentEntry {
  sentenceId: string;
  startMs: number;
  endMs: number;
}

export interface EbookSyncMap {
  schemaVersion: 1;
  key: string; // `${bookId}:${lang}`
  bookId: string;
  lang: EbookLang;
  source: 'smil' | 'forced_align' | 'imported';
  chapterAlignments: Record<number, EbookAlignmentEntry[]>;
  updatedAt: string;
}

const WORD_NUMS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
  eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50,
  एक: 1, दो: 2, तीन: 3, चार: 4, पांच: 5, पाँच: 5, छह: 6, छः: 6, सात: 7, आठ: 8, नौ: 9, दस: 10,
  ग्यारह: 11, बारह: 12, तेरह: 13, चौदह: 14, पंद्रह: 15, पन्द्रह: 15, सोलह: 16, सत्रह: 17, अठारह: 18, उन्नीस: 19, बीस: 20
};

const DEVANAGARI_DIGITS: Record<string, string> = {
  '०': '0', '१': '1', '२': '2', '३': '3', '४': '4',
  '५': '5', '६': '6', '७': '7', '८': '8', '९': '9'
};

function normalizeDigits(raw: string): string {
  return raw.replace(/[०-९]/g, (ch) => DEVANAGARI_DIGITS[ch] ?? ch);
}

/**
 * Extracts canonical chapter number across English & Hindi naming schemes (including Devanagari digits `०-९`).
 * Anchored to start of heading so prose like `"March 5"` is never misidentified as Chapter 5.
 */
export function matchChapterNumber(rawName: string): number | null {
  if (!rawName) return null;
  const trimmed = normalizeDigits(rawName).trim();
  const lower = trimmed.toLowerCase();
  if (lower.includes('opening credit') || lower.includes('end credit') || lower.includes('copyright')) {
    return null;
  }
  const digitMatch = /^[—–\-*\s]*(?:\d+[.\s_-]+)?(?:chapter|ch|अध्याय|भाग)\.?\s*[-–—:]*\s*(\d{1,3})\b/i.exec(trimmed);
  if (digitMatch) return Number(digitMatch[1]);

  const wordMatch = /^[—–\-*\s]*(?:chapter|अध्याय)\s*[-–—:]*\s*([a-z\u0900-\u097F]+)(?:[-\s]+([a-z\u0900-\u097F]+))?/i.exec(trimmed);
  if (wordMatch) {
    const key = wordMatch[1].toLowerCase();
    const base = WORD_NUMS[key];
    if (base !== undefined) {
      const unitKey = wordMatch[2]?.toLowerCase();
      const unit = unitKey && base >= 20 && base % 10 === 0 ? WORD_NUMS[unitKey] : undefined;
      return unit && unit < 10 ? base + unit : base;
    }
  }
  return null;
}

/**
 * Consistent short chapter label across MiniPlayerDock, DriveModeView, HomeView, and bookmarks.
 * Avoids showing `Ch 2` when index 0 is Opening Credits and index 1 is `"Chapter 1: ..."`.
 */
export function formatShortChapterLabel(chapterName: string | undefined | null, chapterIndex: number): string {
  const safeIdx = Number.isFinite(chapterIndex) ? Math.max(0, Math.floor(chapterIndex)) : 0;
  const raw = String(chapterName ?? '').trim();
  if (raw) {
    const lower = raw.toLowerCase();
    if (lower.includes('opening credit')) return 'Opening Credits';
    if (lower.includes('end credit')) return 'End Credits';
    if (/\bprologue\b/i.test(raw) || raw.includes('प्रस्तावना')) return 'Prologue';
    if (/\bepilogue\b/i.test(raw) || raw.includes('उपसंहार')) return 'Epilogue';
    const num = matchChapterNumber(raw);
    if (num !== null) return `Ch ${num}`;
  }
  return `Ch ${safeIdx + 1}`;
}

const ABBREV_PROTECT_RE = /\b(Mr|Mrs|Ms|Dr|Prof|St|Jr|Sr|vs|etc|e\.g|i\.e)\./gi;

/** Splits paragraph/page text into crisp readable sentences (supports Latin `.!?`, Devanagari `।`, quotes & abbreviations). */
export function splitIntoSentences(rawText: string, chapterNum: number, pageNum?: number, idPrefix = 's'): EbookSentence[] {
  const cleaned = rawText.replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ').trim();
  if (!cleaned) return [];
  const shielded = cleaned
    .replace(ABBREV_PROTECT_RE, '$1\uE020')
    .replace(/\.{3}/g, '\uE021\uE021\uE021');
  const parts = shielded
    .split(/(?<=[.!?।]["”’']?)\s+(?=[\p{L}\p{N}“"‘'—-])/u)
    .map((p) => p.replace(/\uE020/g, '.').replace(/\uE021/g, '.').replace(/\n+/g, ' ').trim())
    .filter((p) => p.length >= 2);
  return parts.map((text, idx) => ({
    id: `${idPrefix}_c${chapterNum}_${idx + 1}`,
    chapterNum,
    text,
    pageNum
  }));
}

function tokenize(text: string): Set<string> {
  const cleaned = text
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2);
  return new Set(cleaned);
}

/** Unicode-safe Jaccard similarity matcher inside a sliding sentence window around `centerIdx`. */
export function fuzzyMatchSentenceInWindow(
  sentences: EbookSentence[],
  cueText: string,
  centerIdx: number,
  radius = 12
): { index: number; score: number } | null {
  const qTokens = tokenize(cueText);
  if (qTokens.size < 2 || sentences.length === 0) return null;
  const lo = Math.max(0, centerIdx - radius);
  const hi = Math.min(sentences.length - 1, centerIdx + radius);
  let bestIdx = -1;
  let bestScore = 0;

  for (let i = lo; i <= hi; i += 1) {
    const sTokens = tokenize(sentences[i].text);
    if (sTokens.size === 0) continue;
    let overlap = 0;
    for (const tok of qTokens) {
      if (sTokens.has(tok)) overlap += 1;
    }
    const union = qTokens.size + sTokens.size - overlap;
    const score = union > 0 ? overlap / union : 0;
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }
  return bestIdx >= 0 && bestScore >= 0.3 ? { index: bestIdx, score: bestScore } : null;
}

export interface ActiveSentenceResult {
  index: number;
  tier: SyncTier;
}

/** Applies a `.sync.json` alignment map onto chapter sentences immutably. */
export function applySyncMapToChapter(
  sentences: EbookSentence[],
  alignment?: EbookAlignmentEntry[]
): EbookSentence[] {
  if (!alignment || alignment.length === 0) return sentences;
  const byId = new Map<string, EbookAlignmentEntry>();
  for (const a of alignment) {
    if (
      typeof a.startMs === 'number' &&
      typeof a.endMs === 'number' &&
      Number.isFinite(a.startMs) &&
      Number.isFinite(a.endMs) &&
      a.startMs >= 0 &&
      a.endMs >= a.startMs
    ) {
      byId.set(a.sentenceId, a);
    }
  }
  return sentences.map((s) => {
    const match = byId.get(s.id);
    return match ? { ...s, startMs: match.startMs, endMs: match.endMs } : s;
  });
}

/** Finds the active sentence index & sync tier for the current ExoPlayer `positionMs`. */
export function findActiveSentence(
  sentences: EbookSentence[],
  positionMs: number,
  durationMs: number,
  liveCueText?: string,
  syncSource?: 'smil' | 'forced_align' | 'imported'
): ActiveSentenceResult {
  if (sentences.length === 0) return { index: 0, tier: 'estimated' };
  const safePos = Number.isFinite(positionMs) ? Math.max(0, positionMs) : 0;
  const safeDur = Number.isFinite(durationMs) && durationMs > 0 ? durationMs : 0;

  // Tiers 1 & 2: binary search strictly over the sorted timed subset (handles mixed timed/untimed chapters cleanly)
  const timed: Array<{ idx: number; startMs: number; endMs: number }> = [];
  for (let i = 0; i < sentences.length; i += 1) {
    const s = sentences[i];
    if (typeof s.startMs === 'number' && Number.isFinite(s.startMs) && typeof s.endMs === 'number' && Number.isFinite(s.endMs)) {
      timed.push({ idx: i, startMs: s.startMs, endMs: s.endMs });
    }
  }
  if (timed.length > 0) {
    timed.sort((a, b) => a.startMs - b.startMs);
    let lo = 0;
    let hi = timed.length - 1;
    let candidate = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (timed[mid].startMs <= safePos) {
        candidate = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    if (candidate >= 0) {
      const hit = timed[candidate];
      const hasUntimedAfter = hit.idx < sentences.length - 1 && candidate === timed.length - 1 && safePos > hit.endMs + 2000;
      if (!hasUntimedAfter) {
        return {
          index: hit.idx,
          tier: syncSource === 'smil' ? 'exact_smil' : 'exact_aligned'
        };
      }
    } else if (safePos < timed[0].startMs) {
      return {
        index: timed[0].idx,
        tier: syncSource === 'smil' ? 'exact_smil' : 'exact_aligned'
      };
    }
  }

  // Tier 4 baseline index (proportional by chapter progress)
  const ratio = safeDur > 0 ? Math.max(0, Math.min(0.9999, safePos / safeDur)) : 0;
  const estIdx = Math.min(sentences.length - 1, Math.floor(ratio * sentences.length));

  // Tier 3: live ASR / .srt fuzzy window snap
  if (liveCueText && liveCueText.trim().length >= 6) {
    const match = fuzzyMatchSentenceInWindow(sentences, liveCueText, estIdx, 14);
    if (match) return { index: match.index, tier: 'live_fuzzy' };
  }

  return { index: estIdx, tier: 'estimated' };
}
