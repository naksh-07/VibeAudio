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

/**
 * Parses UTF-8 `.srt` or `.vtt` subtitle text into sorted `SubtitleCue[]`.
 * Handles BOM (`\ufeff`), CRLF/LF line endings, Devanagari text, and multi-line cues.
 */
export function parseSrt(raw: string, lang?: string): SubtitleCue[] {
  if (!raw) return [];
  const normalized = raw.replace(/^\uFEFF/, '').replace(/^WEBVTT[^\n]*\n+/i, '').replace(/\r\n?/g, '\n');
  const blocks = normalized.split(/\n{2,}/);
  const cues: SubtitleCue[] = [];

  for (const block of blocks) {
    const lines = block.trim().split('\n');
    if (lines.length < 2) continue;

    let timeLineIdx = -1;
    for (let i = 0; i < Math.min(2, lines.length); i += 1) {
      if (lines[i].includes('-->')) {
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
      .replace(/<[^>]+>/g, '')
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

/** O(log n) binary search returning the active cue index or -1 if between cues. */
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
  if (candidate !== -1 && positionMs <= cues[candidate].endMs + 400) {
    return candidate;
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
