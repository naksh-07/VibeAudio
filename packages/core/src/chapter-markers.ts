import type { BookmarkItem, CharacterEntry } from './types.js';

export interface ParsedChapterMarker {
  title: string;
  startMs: number;
  durationMs?: number;
  fileName?: string;
  sourceBadge: 'CUE' | 'OverDrive' | 'Libby';
}

function parseFlexibleTimeMs(raw: string): number {
  const cleaned = raw.trim().replace(',', '.');
  const parts = cleaned.split(':').map((p) => Number(p));
  if (parts.some((n) => !Number.isFinite(n))) return 0;
  let ms = 0;
  if (parts.length === 4) {
    // HH:MM:SS:FF (assume 30fps or 75fps fallback — clamp frame fraction cleanly)
    ms = Math.round((parts[0] * 3600 + parts[1] * 60 + parts[2]) * 1000 + Math.min(999, parts[3] * 13));
  } else if (parts.length === 3) {
    ms = Math.round((parts[0] * 3600 + parts[1] * 60 + parts[2]) * 1000);
  } else if (parts.length === 2) {
    ms = Math.round((parts[0] * 60 + parts[1]) * 1000);
  } else {
    ms = Math.round((parts[0] || 0) * 1000);
  }
  return Math.max(0, ms);
}

/** Parses `.cue` sheet chapter tracks (MM:SS:FF at 75 frames/sec), preserving multi-file `FILE` directives. */
export function parseCueSheet(raw: string): ParsedChapterMarker[] {
  if (!raw) return [];
  const lines = raw.replace(/^\uFEFF/, '').split(/\r?\n/);
  const out: ParsedChapterMarker[] = [];
  let currentFile = '';
  let pendingTitle = '';
  let inTrack = false;

  for (const line of lines) {
    const trimmed = line.trim();
    const fileMatch = /^FILE\s+"?(.+?)"?(?:\s+(?:MP3|WAVE|WAV|AIFF|FLAC|OGG|M4B|MP4|BINARY|MOTOROLA))?$/i.exec(trimmed);
    if (fileMatch) {
      currentFile = fileMatch[1].trim();
      continue;
    }
    if (/^TRACK\s+\d+\s+AUDIO/i.test(trimmed)) {
      inTrack = true;
      pendingTitle = '';
      continue;
    }
    if (!inTrack) continue;
    const titleMatch = /^TITLE\s+"?(.+?)"?$/i.exec(trimmed);
    if (titleMatch) {
      pendingTitle = titleMatch[1].trim();
      continue;
    }
    const idxMatch = /^INDEX\s+01\s+(\d+):(\d+):(\d+)$/i.exec(trimmed);
    if (idxMatch) {
      const mins = Number(idxMatch[1]);
      const secs = Number(idxMatch[2]);
      const frames = Number(idxMatch[3]);
      const startMs = Math.round((mins * 60 + secs + frames / 75) * 1000);
      out.push({
        title: pendingTitle || `Track ${out.length + 1}`,
        startMs,
        fileName: currentFile || undefined,
        sourceBadge: 'CUE'
      });
      inTrack = false;
    }
  }
  for (let i = 0; i < out.length - 1; i += 1) {
    if ((out[i].fileName || '').toLowerCase() === (out[i + 1].fileName || '').toLowerCase()) {
      out[i].durationMs = Math.max(0, out[i + 1].startMs - out[i].startMs);
    }
  }
  return out;
}

function safeCodePoint(code: number): string {
  return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
}

function unescapeXml(s: string): string {
  return s
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => safeCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => safeCodePoint(parseInt(dec, 10)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function escapeXml(s: string): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function extractTagValue(block: string, tag: string): string {
  const re = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'i');
  const m = re.exec(block);
  if (!m) return '';
  const inner = m[1].trim();
  const cdata = /^<!\[CDATA\[([\s\S]*?)\]\]>$/.exec(inner);
  return cdata ? cdata[1].trim() : unescapeXml(inner);
}

/** Parses OverDrive ID3 `TXXX:OverDrive MediaMarkers` XML blocks. */
export function parseOverDriveMarkers(xml: string): ParsedChapterMarker[] {
  if (!xml) return [];
  const markers: ParsedChapterMarker[] = [];
  const re = /<Marker>([\s\S]*?)<\/Marker>/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(xml)) !== null) {
    const body = match[1];
    const name = extractTagValue(body, 'Name') || `Chapter ${markers.length + 1}`;
    const timeStr = extractTagValue(body, 'Time');
    markers.push({
      title: name,
      startMs: parseFlexibleTimeMs(timeStr),
      sourceBadge: 'OverDrive'
    });
  }
  markers.sort((a, b) => a.startMs - b.startMs);
  for (let i = 0; i < markers.length - 1; i += 1) {
    markers[i].durationMs = Math.max(0, markers[i + 1].startMs - markers[i].startMs);
  }
  return markers;
}

/** Parses Libby `openbook.json` (`nav.toc`) chapter metadata, guarding against NaN durations & `#MM:SS` anchors. */
export function parseLibbyChapters(rawJson: string): ParsedChapterMarker[] {
  try {
    const data = JSON.parse(rawJson) as {
      nav?: { toc?: Array<{ title?: string; path?: string; duration?: number }> };
      spine?: Array<{ path?: string; duration?: number }>;
    };
    const toc = data?.nav?.toc;
    if (!Array.isArray(toc) || toc.length === 0) return [];
    const spineMap = new Map<string, number>();
    let offsetSec = 0;
    const normPath = (p: string): string => {
      const stripped = p.replace(/^\/+/, '').replace(/^\.\//, '');
      try {
        return decodeURIComponent(stripped);
      } catch {
        return stripped;
      }
    };
    if (Array.isArray(data.spine)) {
      for (const item of data.spine) {
        if (item.path) spineMap.set(normPath(item.path), offsetSec);
        const dur = Number(item.duration);
        if (Number.isFinite(dur) && dur > 0) offsetSec += dur;
      }
    }
    const out: ParsedChapterMarker[] = toc.map((entry, idx) => {
      const rawPath = String(entry.path || '');
      const [filePart, hashPart] = rawPath.split('#');
      const baseSec = spineMap.get(normPath(filePart)) ?? 0;
      let hashSec = 0;
      if (hashPart) {
        const cleanedHash = hashPart.replace(/^t=/i, '');
        if (cleanedHash.includes(':')) {
          hashSec = parseFlexibleTimeMs(cleanedHash) / 1000;
        } else {
          const parsed = Number(cleanedHash);
          hashSec = Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
        }
      }
      return {
        title: String(entry.title || `Chapter ${idx + 1}`).trim(),
        startMs: Math.max(0, Math.round((baseSec + hashSec) * 1000)),
        sourceBadge: 'Libby'
      };
    });
    out.sort((a, b) => a.startMs - b.startMs);
    for (let i = 0; i < out.length - 1; i += 1) {
      out[i].durationMs = Math.max(0, out[i + 1].startMs - out[i].startMs);
    }
    return out;
  } catch {
    return [];
  }
}

function deterministicSabpId(prefix: string, seed: string): string {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `${prefix}_${(h >>> 0).toString(16)}`;
}

function normalizedBasename(raw: string | undefined | null): string {
  if (!raw) return '';
  const noQuery = raw.split('?')[0].split('#')[0];
  let decoded = noQuery;
  try {
    decoded = decodeURIComponent(noQuery);
  } catch {
    // Keep raw string
  }
  return (decoded.split(/[\\/]/).pop() || decoded).trim().toLowerCase();
}

function resolveSabpChapterIndex(
  fileName: string,
  chapters?: Array<{ name?: string; sourceUri?: string; url?: string }>
): number {
  if (!fileName || !chapters || chapters.length === 0) return 0;
  const target = normalizedBasename(fileName);
  const targetStem = target.replace(/\.[^.]+$/, '');
  for (let i = 0; i < chapters.length; i += 1) {
    const ch = chapters[i];
    const srcBase = normalizedBasename(ch.sourceUri || ch.url);
    if (srcBase && srcBase === target) return i;
  }
  for (let i = 0; i < chapters.length; i += 1) {
    const ch = chapters[i];
    const nameBase = normalizedBasename(ch.name);
    if (nameBase && (nameBase === target || nameBase === targetStem)) return i;
    const srcStem = normalizedBasename(ch.sourceUri || ch.url).replace(/\.[^.]+$/, '');
    if (srcStem && targetStem && srcStem === targetStem) return i;
  }
  return 0;
}

/** Parses SABP-compatible `bookmarks.sabp.xml` sidecar into VibeAudio bookmarks. */
export function parseSabpBookmarksXml(
  xml: string,
  bookId: string,
  chapters?: Array<{ name?: string; sourceUri?: string; url?: string }>
): BookmarkItem[] {
  if (!xml) return [];
  const items: BookmarkItem[] = [];
  const re = /<bookmark>([\s\S]*?)<\/bookmark>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    const body = m[1];
    const title = extractTagValue(body, 'title') || 'Bookmark';
    const description = extractTagValue(body, 'description');
    const fileName = extractTagValue(body, 'fileName');
    const rawPos = Number(extractTagValue(body, 'filePosition') || '0');
    const safePos = Number.isFinite(rawPos) ? Math.max(0, Math.round(rawPos)) : 0;
    const chapterIndex = resolveSabpChapterIndex(fileName, chapters);
    items.push({
      id: deterministicSabpId('sabp_bm', `${bookId}:${fileName}:${safePos}:${title}`),
      bookId,
      chapterIndex,
      fileName: fileName || undefined,
      positionMs: safePos,
      label: title,
      note: description,
      createdAt: new Date().toISOString(),
      deletedAt: null
    });
  }
  return items;
}

/** Serializes VibeAudio bookmarks into exact SABP `bookmarks.sabp.xml` format (4-space indent, CRLF). */
export function serializeSabpBookmarksXml(bookmarks: BookmarkItem[]): string {
  const rows = bookmarks
    .filter((b) => !b.deletedAt)
    .map(
      (b) =>
        `    <bookmark>\r\n` +
        `        <title>${escapeXml(b.label)}</title>\r\n` +
        `        <description>${escapeXml(b.note || b.quoteText || '')}</description>\r\n` +
        `        <fileName>${escapeXml(b.fileName || `chapter_${b.chapterIndex + 1}`)}</fileName>\r\n` +
        `        <filePosition>${Number.isFinite(b.positionMs) ? Math.max(0, Math.round(b.positionMs)) : 0}</filePosition>\r\n` +
        `    </bookmark>`
    )
    .join('\r\n');
  return rows ? `<root>\r\n${rows}\r\n</root>\r\n` : `<root/>\r\n`;
}

/** Parses SABP-compatible `characters.sabp.xml` sidecar. */
export function parseSabpCharactersXml(xml: string, bookId: string): CharacterEntry[] {
  if (!xml) return [];
  const items: CharacterEntry[] = [];
  const re = /<character>([\s\S]*?)<\/character>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    const body = m[1];
    const name = extractTagValue(body, 'name');
    if (!name) continue;
    items.push({
      id: deterministicSabpId('sabp_ch', `${bookId}:${name}`),
      bookId,
      name,
      roleNote: extractTagValue(body, 'description'),
      updatedAt: new Date().toISOString()
    });
  }
  return items;
}

/** Serializes VibeAudio characters into exact SABP `characters.sabp.xml` format (4-space indent, CRLF). */
export function serializeSabpCharactersXml(characters: CharacterEntry[]): string {
  const rows = characters
    .filter((c) => !c.deletedAt)
    .map(
      (c) =>
        `    <character>\r\n` +
        `        <name>${escapeXml(c.name)}</name>\r\n` +
        `        <description>${escapeXml(c.roleNote)}</description>\r\n` +
        `    </character>`
    )
    .join('\r\n');
  return rows ? `<root>\r\n${rows}\r\n</root>\r\n` : `<root/>\r\n`;
}
