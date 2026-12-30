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
  const q = query.trim().toLowerCase();
  if (!q || q.includes('recap')) {
    return eligible.slice(-Math.max(1, limit));
  }
  const terms = q
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2);
  if (!terms.length) return eligible.slice(-Math.max(1, limit));
  return eligible
    .filter((c) => {
      const hay = c.text.toLowerCase();
      return terms.some((t) => hay.includes(t));
    })
    .slice(0, Math.max(1, limit));
}
