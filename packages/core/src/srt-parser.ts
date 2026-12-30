import type { SubtitleCue } from './types.js';

function parseTimestampMs(raw: string): number {
  const cleaned = raw.trim().replace(',', '.');
  const m = /^(?:(\d+):)?(\d{1,2}):(\d{1,2})(?:\.(\d{1,3}))?$/.exec(cleaned);
  if (!m) return 0;
  const hours = m[1] ? Number(m[1]) : 0;
  const mins = Number(m[2]);
  const secs = Number(m[3]);
  const frac = m[4] ? Number(m[4].padEnd(3, '0')) : 0;
  return hours * 3_600_000 + mins * 60_000 + secs * 1_000 + frac;
}

function formatSrtTimestamp(ms: number): string {
  const safe = Math.max(0, Math.round(ms));
  const hrs = Math.floor(safe / 3_600_000);
  const mins = Math.floor((safe % 3_600_000) / 60_000);
  const secs = Math.floor((safe % 60_000) / 1_000);
  const millis = safe % 1_000;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')},${String(millis).padStart(3, '0')}`;
}

const SRT_TIME_LINE_RE = /^(?:\d+:)?\d{1,2}:\d{1,2}(?:[.,]\d{1,3})?\s*-->\s*(?:\d+:)?\d{1,2}:\d{1,2}(?:[.,]\d{1,3})?/;
const ALLOWED_HTML_TAG_RE = /<\/?(?:i|b|u|em|strong|font|s|ruby|rt|v|c)(?:\s+[^>]*)?>/gi;

/**
 * Parses UTF-8 `.srt` or `.vtt` subtitle text into sorted `SubtitleCue[]`.
 * Handles BOM (`\ufeff`), CRLF/LF, whitespace-only blank lines, `NOTE`/`STYLE`/`REGION` VTT blocks,
 * ASS `{\an8}` tags, safe HTML tag stripping, and overlapping cues.
 */
export function parseSrt(raw: string, lang?: string): SubtitleCue[] {
  if (!raw) return [];
  const normalized = raw.replace(/^\uFEFF/, '').replace(/^WEBVTT[^\n]*\n+/i, '').replace(/\r\n?/g, '\n');
  const blocks = normalized.split(/\n[ \t]*\n+/);
  const cues: SubtitleCue[] = [];

  for (const block of blocks) {
    const trimmedBlock = block.trim();
    if (!trimmedBlock || /^(?:NOTE|STYLE|REGION)\b/i.test(trimmedBlock)) continue;
    const lines = trimmedBlock.split('\n');
    if (lines.length < 2) continue;

    let timeLineIdx = -1;
    for (let i = 0; i < Math.min(2, lines.length); i += 1) {
      if (SRT_TIME_LINE_RE.test(lines[i].trim())) {
        timeLineIdx = i;
        break;
      }
    }
    if (timeLineIdx === -1) continue;

    const [rawStart, rawEndPart] = lines[timeLineIdx].split('-->');
    if (!rawStart || !rawEndPart) continue;
    const rawEnd = rawEndPart.trim().split(/\s+/)[0];
    const startMs = parseTimestampMs(rawStart);
    const endMs = Math.max(startMs, parseTimestampMs(rawEnd));
    const text = lines
      .slice(timeLineIdx + 1)
      .join('\n')
      .replace(/\{\\[^}]*\}/g, '')
      .replace(ALLOWED_HTML_TAG_RE, '')
      .trim();
    if (!text) continue;

    cues.push({
      index: cues.length + 1,
      startMs,
      endMs,
      text,
      lang
    });
  }

  cues.sort((a, b) => a.startMs - b.startMs);
  return cues.map((c, idx) => ({ ...c, index: idx + 1 }));
}

export function formatSrt(cues: SubtitleCue[]): string {
  return cues
    .map(
      (c, i) =>
        `${i + 1}\r\n${formatSrtTimestamp(c.startMs)} --> ${formatSrtTimestamp(c.endMs)}\r\n${c.text.replace(/\r?\n/g, '\r\n')}`
    )
    .join('\r\n\r\n')
    .concat(cues.length ? '\r\n' : '');
}

/** O(log n) search returning active cue index (scans back slightly for overlapping cues). */
export function findActiveCueIndex(cues: SubtitleCue[], positionMs: number): number {
  let lo = 0;
  let hi = cues.length - 1;
  let candidate = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const cue = cues[mid];
    if (cue.startMs <= positionMs) {
      candidate = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  for (let i = candidate; i >= 0 && i >= candidate - 4; i -= 1) {
    if (positionMs <= cues[i].endMs + 400) return i;
  }
  return -1;
}

export function findActiveCue(cues: SubtitleCue[], positionMs: number): SubtitleCue | null {
  const idx = findActiveCueIndex(cues, positionMs);
  return idx >= 0 ? cues[idx] : null;
}

const LEADING_QUESTION_RE =
  /^(?:who\s+(?:is|was|are|were)|what\s+(?:is|was|are|were|happened\s+to|happened\s+in)|where\s+(?:is|was|are|were)|when\s+(?:is|was|did)|why\s+(?:is|was|did)|tell\s+me\s+about|explain|describe|who's|what's|कौन\s+है|कौन\s+था|क्या\s+है|क्या\s+था)\s+/i;

const OFFLINE_STOPWORDS = new Set([
  'the', 'and', 'for', 'that', 'this', 'with', 'from', 'about', 'into', 'are', 'was', 'were',
  'who', 'what', 'where', 'when', 'why', 'how', 'tell', 'me', 'is', 'in', 'on', 'at', 'of', 'to',
  'क्या', 'कौन', 'है', 'था', 'थे', 'की', 'का', 'के', 'में', 'से', 'को', 'और'
]);

/** Strips conversational question prefixes so offline keyword search hits entity names cleanly. */
export function stripQuestionWords(rawQuery: string): string {
  let cleaned = rawQuery.trim().replace(/[?!।]+$/g, '').trim();
  // Strip up to 2 leading question prefixes (e.g., "Tell me about who is Hagrid")
  for (let i = 0; i < 2; i += 1) {
    const next = cleaned.replace(LEADING_QUESTION_RE, '').trim();
    if (next === cleaned) break;
    cleaned = next;
  }
  return cleaned;
}

/**
 * Pure spoiler-free cue search matching native SQLite FTS5 guard:
 * NEVER returns any cue with `endMs > maxPositionMs`.
 */
export function searchSpoilerFreeCues(
  cues: SubtitleCue[],
  maxPositionMs: number,
  query: string,
  limit = 6
): SubtitleCue[] {
  const safeCap = Math.max(0, maxPositionMs);
  const eligible = cues.filter((c) => c.endMs <= safeCap);
  const raw = query.trim().toLowerCase();
  if (!raw || /\brecap\b/i.test(raw)) {
    return eligible.slice(-Math.max(1, limit));
  }
  const stripped = stripQuestionWords(raw);
  const allTerms = stripped
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2);
  const focused = allTerms.filter((w) => !OFFLINE_STOPWORDS.has(w));
  const terms = focused.length > 0 ? focused : allTerms;
  if (!terms.length) return eligible.slice(-Math.max(1, limit));
  const termRegexes = terms.map((t) => {
    const esc = t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])${esc}(?![\\p{L}\\p{M}\\p{N}])`, 'iu');
  });
  return eligible
    .map((cue) => {
      let score = 0;
      for (const re of termRegexes) {
        if (re.test(cue.text)) score += 1;
      }
      return { cue, score };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => (b.score !== a.score ? b.score - a.score : b.cue.endMs - a.cue.endMs))
    .slice(0, Math.max(1, limit))
    .map((entry) => entry.cue);
}
