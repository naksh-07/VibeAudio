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

export interface EbookWord {
  text: string;
  startMs: number;
  endMs: number;
}

export interface EbookSentence {
  id: string;
  chapterNum: number;
  text: string;
  pageNum?: number;
  startMs?: number;
  endMs?: number;
  words?: EbookWord[];
}

export interface SyncAnchor {
  posMs: number;
  index: number;
  score: number;
}

export interface SyncAnchorState {
  anchors: SyncAnchor[];
  lastIndex: number;
  lastScore: number;
  lastAnchorPosMs: number;
  pendingBackIdx: number;
  pendingBackHits: number;
  lastCueText: string;
  lastCueAtMs: number;
}

export interface ChapterSyncIndex {
  timedSorted: Array<{ idx: number; startMs: number; endMs: number }>;
  cumWeights: number[];
  totalWeight: number;
}

export function createSyncAnchorState(): SyncAnchorState {
  return {
    anchors: [],
    lastIndex: 0,
    lastScore: 0,
    lastAnchorPosMs: -1,
    pendingBackIdx: -1,
    pendingBackHits: 0,
    lastCueText: '',
    lastCueAtMs: -1
  };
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

/** Normalizes Devanagari nukta, chandrabindu/anusvara, and combining quirks for robust fuzzy matching. */
export function normalizeTextForMatch(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFC')
    .replace(/\u093C/g, '') // drop nukta so क़/क, ज़/ज, फ़/फ match
    .replace(/\u0901/g, '\u0902') // chandrabindu -> anusvara
    .replace(/\u0945|\u0949/g, '\u0947') // candra e/o smoothing
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenize(text: string): Set<string> {
  const cleaned = normalizeTextForMatch(text)
    .split(/\s+/)
    .filter((t) => t.length >= 2);
  return new Set(cleaned);
}

function charTrigrams(text: string): Set<string> {
  const compact = normalizeTextForMatch(text).replace(/\s+/g, ' ');
  const out = new Set<string>();
  if (compact.length < 3) {
    if (compact.length > 0) out.add(compact);
    return out;
  }
  for (let i = 0; i <= compact.length - 3; i += 1) {
    out.add(compact.slice(i, i + 3));
  }
  return out;
}

function computeBlendedSimilarity(qTokens: Set<string>, qGrams: Set<string>, candText: string): number {
  const sTokens = tokenize(candText);
  if (sTokens.size === 0) return 0;
  let tokOverlap = 0;
  for (const tok of qTokens) {
    if (sTokens.has(tok)) tokOverlap += 1;
  }
  const tokUnion = qTokens.size + sTokens.size - tokOverlap;
  const tokJaccard = tokUnion > 0 ? tokOverlap / tokUnion : 0;

  if (qGrams.size === 0) return tokJaccard;
  const sGrams = charTrigrams(candText);
  let gramOverlap = 0;
  for (const g of qGrams) {
    if (sGrams.has(g)) gramOverlap += 1;
  }
  const gramDice = (2 * gramOverlap) / Math.max(1, qGrams.size + sGrams.size);
  return 0.65 * tokJaccard + 0.35 * gramDice;
}

/** Precomputes sorted timed subset & character/punctuation-weighted cumulative durations once per chapter. */
export function buildChapterSyncIndex(sentences: EbookSentence[]): ChapterSyncIndex {
  const timedSorted: Array<{ idx: number; startMs: number; endMs: number }> = [];
  const cumWeights: number[] = new Array(sentences.length);
  let running = 0;

  for (let i = 0; i < sentences.length; i += 1) {
    const s = sentences[i];
    if (typeof s.startMs === 'number' && Number.isFinite(s.startMs) && typeof s.endMs === 'number' && Number.isFinite(s.endMs)) {
      timedSorted.push({ idx: i, startMs: s.startMs, endMs: s.endMs });
    }
    const text = s.text || '';
    const commas = (text.match(/[,;:]/g) || []).length;
    const dashes = (text.match(/[—–-]{1,2}/g) || []).length;
    const stops = (text.match(/[.!?।]/g) || []).length;
    const weight = Math.max(8, text.length) + commas * 6 + dashes * 8 + stops * 14;
    running += weight;
    cumWeights[i] = running;
  }
  timedSorted.sort((a, b) => a.startMs - b.startMs);
  return { timedSorted, cumWeights, totalWeight: running };
}

/** Finds the sentence index matching a `[0..1)` ratio weighted by sentence length & punctuation pauses. */
export function estimateIndexWeighted(index: ChapterSyncIndex, ratio: number): number {
  const n = index.cumWeights.length;
  if (n === 0) return 0;
  const target = Math.max(0, Math.min(0.99999, ratio)) * index.totalWeight;
  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (index.cumWeights[mid] < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Finds the active word index within a sentence when word-level timestamps exist. */
export function findActiveWordIndex(sentence: EbookSentence | undefined, positionMs: number): number {
  const words = sentence?.words;
  if (!words || words.length === 0) return -1;
  const safePos = Number.isFinite(positionMs) ? Math.max(0, positionMs) : 0;
  let lo = 0;
  let hi = words.length - 1;
  let hit = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (words[mid].startMs <= safePos) {
      hit = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  if (hit >= 0 && safePos <= words[hit].endMs + 250) return hit;
  return -1;
}

/** Unicode-safe blended token Jaccard + char 3-gram similarity matcher inside a sliding sentence window. */
export function fuzzyMatchSentenceInWindow(
  sentences: EbookSentence[],
  cueText: string,
  centerIdx: number,
  radius = 12,
  minScore = 0.28
): { index: number; score: number } | null {
  const qTokens = tokenize(cueText);
  if (qTokens.size < 2 || sentences.length === 0) return null;
  const qGrams = charTrigrams(cueText);
  const lo = Math.max(0, centerIdx - radius);
  const hi = Math.min(sentences.length - 1, centerIdx + radius);
  let bestIdx = -1;
  let bestScore = 0;

  for (let i = lo; i <= hi; i += 1) {
    const score = computeBlendedSimilarity(qTokens, qGrams, sentences[i].text);
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }
  return bestIdx >= 0 && bestScore >= minScore ? { index: bestIdx, score: bestScore } : null;
}

const RUNNING_HEADER_PREFIX_RE = /^\d{1,4}\s+(?![a-z])(?:[A-Z][A-Za-z'’.-]*\s+){1,5}(?=[‘“"'])/;
const PROSE_LEAD_WORD_RE = /^\d{1,4}\s+(?:minutes?|hours?|days?|weeks?|months?|years?|seconds?|pages?|chapters?|miles?|feet|yards?|percent|times|people|boys?|girls?|men|women|wizards?|muggles?|owls?)\b/i;

/**
 * Strips stray leading PDF page-number running headers (e.g. `"72 Harry Potter ‘What?’"`)
 * while preserving narrative prose like `"10 minutes later Harry said, ‘Wait!’"`.
 */
export function stripRunningHeaderNoise(text: string): string {
  const trimmed = (text || '').trim();
  if (PROSE_LEAD_WORD_RE.test(trimmed)) return trimmed;
  const stripped = trimmed.replace(RUNNING_HEADER_PREFIX_RE, '').trim();
  return stripped.length >= 2 ? stripped : trimmed;
}

/**
 * Precomputes cumulative character lengths for a chapter's sentences so parallel
 * editions (e.g., EN + HI with different sentence segmentation) can be paired by
 * cumulative text-length proportion instead of raw sentence index.
 */
export function buildCumulativeCharWeights(sentences: EbookSentence[]): { weights: number[]; total: number } {
  const weights: number[] = new Array(sentences.length);
  let total = 0;
  for (let i = 0; i < sentences.length; i += 1) {
    const len = Math.max(1, stripRunningHeaderNoise(sentences[i]?.text || '').length);
    total += len;
    weights[i] = total;
  }
  return { weights, total };
}

/**
 * Binary-searches the secondary edition for the sentence whose cumulative
 * character proportion best matches `primaryIdx`, then applies an optional
 * manual sentence `offset` (e.g., `-1 / 0 / +1`) clamped safely to bounds.
 */
export function findParallelSentenceIndex(
  primaryIdx: number,
  primaryCum: { weights: number[]; total: number },
  secondaryCum: { weights: number[]; total: number },
  offset = 0
): number {
  const pLen = primaryCum.weights.length;
  const sLen = secondaryCum.weights.length;
  if (sLen === 0) return -1;
  if (pLen === 0 || primaryCum.total <= 0 || secondaryCum.total <= 0) {
    return Math.max(0, Math.min(sLen - 1, Math.round(offset)));
  }
  const safeP = Math.max(0, Math.min(pLen - 1, primaryIdx));
  const prevCum = safeP > 0 ? primaryCum.weights[safeP - 1] : 0;
  const midCum = (prevCum + primaryCum.weights[safeP]) / 2;
  const target = (midCum / primaryCum.total) * secondaryCum.total;

  let lo = 0;
  let hi = sLen - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (secondaryCum.weights[mid] < target) lo = mid + 1;
    else hi = mid;
  }
  const safeOffset = Number.isFinite(offset) ? Math.trunc(offset) : 0;
  return Math.max(0, Math.min(sLen - 1, lo + safeOffset));
}

export interface ActiveSentenceResult {
  index: number;
  tier: SyncTier;
}

/** Applies a `.sync.json` alignment map onto chapter sentences immutably (supports optional word timestamps). */
export function applySyncMapToChapter(
  sentences: EbookSentence[],
  alignment?: Array<{ sentenceId: string; startMs: number; endMs: number; words?: EbookWord[] }>
): EbookSentence[] {
  if (!alignment || alignment.length === 0) return sentences;
  const byId = new Map<string, { sentenceId: string; startMs: number; endMs: number; words?: EbookWord[] }>();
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
    if (!match) return s;
    const cleanWords = Array.isArray(match.words)
      ? match.words.filter((w) => w && typeof w.text === 'string' && Number.isFinite(w.startMs) && Number.isFinite(w.endMs) && w.endMs >= w.startMs)
      : undefined;
    return {
      ...s,
      startMs: match.startMs,
      endMs: match.endMs,
      ...(cleanWords && cleanWords.length > 0 ? { words: cleanWords } : {})
    };
  });
}

function interpolateFromAnchors(
  anchors: SyncAnchor[],
  safePos: number,
  sentencesLen: number
): number | null {
  if (anchors.length === 0) return null;
  if (anchors.length === 1) {
    const a = anchors[0];
    // Trust single anchor only within ±12s so seeking far away still re-estimates
    return Math.abs(safePos - a.posMs) <= 12_000 ? a.index : null;
  }
  // Find bracketing anchors or extrapolate lightly up to 15s from latest
  let before: SyncAnchor | null = null;
  let after: SyncAnchor | null = null;
  for (const a of anchors) {
    if (a.posMs <= safePos) before = a;
    else if (!after) after = a;
  }
  if (before && after && after.posMs > before.posMs) {
    const t = (safePos - before.posMs) / (after.posMs - before.posMs);
    return Math.max(0, Math.min(sentencesLen - 1, Math.round(before.index + t * (after.index - before.index))));
  }
  if (before && safePos - before.posMs <= 15_000) {
    const prev = anchors.filter((a) => a.posMs < before!.posMs).slice(-1)[0];
    if (prev && before.posMs > prev.posMs && before.index >= prev.index) {
      const rate = (before.index - prev.index) / (before.posMs - prev.posMs);
      const est = before.index + Math.round(rate * (safePos - before.posMs));
      return Math.max(0, Math.min(sentencesLen - 1, Math.min(before.index + 3, est)));
    }
    return before.index;
  }
  return null;
}

/** Finds the active sentence index & sync tier for the current `positionMs` with optional memoized index & anchor hysteresis. */
export function findActiveSentence(
  sentences: EbookSentence[],
  positionMs: number,
  durationMs: number,
  liveCueText?: string,
  syncSource?: 'smil' | 'forced_align' | 'imported',
  cachedIndex?: ChapterSyncIndex,
  anchorState?: SyncAnchorState
): ActiveSentenceResult {
  if (sentences.length === 0) return { index: 0, tier: 'estimated' };
  const safePos = Number.isFinite(positionMs) ? Math.max(0, positionMs) : 0;
  const safeDur = Number.isFinite(durationMs) && durationMs > 0 ? durationMs : 0;
  const idxData = cachedIndex ?? buildChapterSyncIndex(sentences);
  const timed = idxData.timedSorted;

  // Tiers 1 & 2: binary search strictly over the pre-sorted timed subset
  if (timed.length > 0) {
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

  // Tier 4 baseline index (character & punctuation weighted!)
  const ratio = safeDur > 0 ? Math.max(0, Math.min(0.9999, safePos / safeDur)) : 0;
  const weightedEst = estimateIndexWeighted(idxData, ratio);
  const anchoredEst = anchorState ? interpolateFromAnchors(anchorState.anchors, safePos, sentences.length) : null;
  const baseIdx = anchoredEst ?? weightedEst;

  // Tier 3: live ASR / .srt fuzzy matcher with monotonic hysteresis & global fallback scan
  if (liveCueText && liveCueText.trim().length >= 6) {
    const staleAnchor = !anchorState || anchorState.lastAnchorPosMs < 0 || Math.abs(safePos - anchorState.lastAnchorPosMs) > 20_000;
    let match = fuzzyMatchSentenceInWindow(sentences, liveCueText, baseIdx, 18, 0.28);
    // If unanchored or drifted far (e.g., long intro/credits), scan full chapter with stricter bar
    if (!match && staleAnchor && sentences.length > 36) {
      match = fuzzyMatchSentenceInWindow(sentences, liveCueText, Math.floor(sentences.length / 2), sentences.length, 0.44);
    }
    if (match) {
      let chosenIdx = match.index;
      if (anchorState && anchorState.lastAnchorPosMs >= 0 && Math.abs(safePos - anchorState.lastAnchorPosMs) < 15_000) {
        // Hysteresis: refuse sudden backward jump unless 2 DISTINCT cues (or >=1s apart) or clear score margin (+0.15)
        if (match.index < anchorState.lastIndex) {
          const marginOk = match.score >= anchorState.lastScore + 0.15;
          const normCue = liveCueText.trim().toLowerCase();
          const isNewConfirmation =
            normCue !== anchorState.lastCueText ||
            anchorState.lastCueAtMs < 0 ||
            Math.abs(safePos - anchorState.lastCueAtMs) >= 1000;
          if (isNewConfirmation) {
            if (anchorState.pendingBackIdx === match.index) {
              anchorState.pendingBackHits += 1;
            } else {
              anchorState.pendingBackIdx = match.index;
              anchorState.pendingBackHits = 1;
            }
            anchorState.lastCueText = normCue;
            anchorState.lastCueAtMs = safePos;
          }
          if (!marginOk && anchorState.pendingBackHits < 2) {
            chosenIdx = anchorState.lastIndex;
          } else {
            anchorState.pendingBackIdx = -1;
            anchorState.pendingBackHits = 0;
          }
        } else {
          anchorState.pendingBackIdx = -1;
          anchorState.pendingBackHits = 0;
          anchorState.lastCueText = liveCueText.trim().toLowerCase();
          anchorState.lastCueAtMs = safePos;
        }
      }
      if (anchorState && chosenIdx === match.index) {
        anchorState.lastIndex = chosenIdx;
        anchorState.lastScore = match.score;
        anchorState.lastAnchorPosMs = safePos;
        const last = anchorState.anchors[anchorState.anchors.length - 1];
        if (!last || Math.abs(last.posMs - safePos) >= 1500) {
          anchorState.anchors.push({ posMs: safePos, index: chosenIdx, score: match.score });
          if (anchorState.anchors.length > 24) anchorState.anchors.shift();
        } else if (match.score >= last.score) {
          anchorState.anchors[anchorState.anchors.length - 1] = { posMs: safePos, index: chosenIdx, score: match.score };
        }
      }
      return { index: chosenIdx, tier: 'live_fuzzy' };
    }
  }

  if (anchoredEst !== null) {
    return { index: anchoredEst, tier: 'live_fuzzy' };
  }
  return { index: weightedEst, tier: 'estimated' };
}
