import * as musicMetadata from 'music-metadata';
import {
  naturalCompare,
  parseCueSheet,
  parseLibbyChapters,
  parseOverDriveMarkers,
  type AudiobookItem,
  type ChapterItem
} from '@vibeaudio/core';

const AUDIO_EXT_RE = /\.(m4b|m4a|mp3|ogg|oga|opus|flac|wav|mka|aac|wma|3gp|amr|awb|aiff|mp2|m4v|mkv|webm)$/i;

export function isAudioFilename(name: string): boolean {
  return AUDIO_EXT_RE.test(name);
}

function stripExt(filename: string): string {
  return filename.replace(AUDIO_EXT_RE, '').replace(/[_]+/g, ' ').trim();
}

function stableTitleHash(raw: string): string {
  let h = 2166136261;
  const bytes = new TextEncoder().encode(raw);
  for (let i = 0; i < bytes.length; i += 1) {
    h ^= bytes[i];
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

function buildLocalBookId(title: string, size: number): string {
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) || 'book';
  return `local_${slug}_${stableTitleHash(title)}_${size}`;
}

export interface EmbeddedChapterMarker {
  title: string;
  startMs: number;
  durationMs: number;
}

/**
 * Minimal zero-dependency MP4/M4B Nero `chpl` atom walker.
 * Walks top-level boxes across the full Blob (handles non-faststart tail `moov` atoms past 4 MB!)
 * without loading gigabyte audiobooks into RAM.
 */
async function readBoxHeader(blob: Blob, offset: number): Promise<{ type: string; headerSize: number; boxSize: number } | null> {
  if (offset + 8 > blob.size) return null;
  const head = new DataView(await blob.slice(offset, Math.min(blob.size, offset + 16)).arrayBuffer());
  const rawSize = head.getUint32(0, false);
  const type = String.fromCharCode(head.getUint8(4), head.getUint8(5), head.getUint8(6), head.getUint8(7));
  if (rawSize === 1) {
    if (offset + 16 > blob.size) return null;
    const hi = head.getUint32(8, false);
    const lo = head.getUint32(12, false);
    return { type, headerSize: 16, boxSize: hi * 0x100000000 + lo };
  }
  if (rawSize === 0) {
    return { type, headerSize: 8, boxSize: blob.size - offset };
  }
  return { type, headerSize: 8, boxSize: rawSize };
}

function findChildBox(view: DataView, start: number, end: number, targetType: string): { dataStart: number; end: number } | null {
  let pos = start;
  while (pos + 8 <= end) {
    const rawSize = view.getUint32(pos, false);
    const type = String.fromCharCode(view.getUint8(pos + 4), view.getUint8(pos + 5), view.getUint8(pos + 6), view.getUint8(pos + 7));
    let headerSize = 8;
    let size = rawSize;
    if (rawSize === 1 && pos + 16 <= end) {
      headerSize = 16;
      size = view.getUint32(pos + 8, false) * 0x100000000 + view.getUint32(pos + 12, false);
    } else if (rawSize === 0) {
      size = end - pos;
    }
    if (size < headerSize || pos + size > end) break;
    if (type === targetType) {
      return { dataStart: pos + headerSize, end: pos + size };
    }
    pos += size;
  }
  return null;
}

function parseNeroChpl(view: DataView, start: number, end: number, totalDurationMs: number): EmbeddedChapterMarker[] {
  if (start + 9 > end) return [];
  const version = view.getUint8(start);
  const countOffset = version === 1 ? start + 8 : start + 4;
  if (countOffset + 1 > end) return [];
  const count = view.getUint8(countOffset);
  let pos = countOffset + 1;
  const decoder = new TextDecoder('utf-8', { fatal: false });
  const rawEntries: Array<{ startMs: number; title: string }> = [];

  for (let i = 0; i < count && pos + 9 <= end; i += 1) {
    const hi = view.getUint32(pos, false);
    const lo = view.getUint32(pos + 4, false);
    const start100ns = hi * 0x100000000 + lo;
    const titleLen = view.getUint8(pos + 8);
    pos += 9;
    if (pos + titleLen > end) break;
    const titleBytes = new Uint8Array(view.buffer, view.byteOffset + pos, titleLen);
    pos += titleLen;
    rawEntries.push({
      startMs: Math.max(0, Math.round(start100ns / 10_000)),
      title: decoder.decode(titleBytes).replace(/\0+$/, '').trim() || `Chapter ${i + 1}`
    });
  }

  rawEntries.sort((a, b) => a.startMs - b.startMs);
  return rawEntries.map((cur, i) => {
    const next = rawEntries[i + 1];
    const endMs = next ? next.startMs : Math.round(totalDurationMs);
    return {
      title: cur.title,
      startMs: cur.startMs,
      durationMs: Math.max(0, endMs - cur.startMs)
    };
  });
}

function parseMvhdDurationMs(view: DataView, start: number, end: number): number {
  if (start + 20 > end) return 0;
  const version = view.getUint8(start);
  if (version === 1) {
    if (start + 32 > end) return 0;
    const timescale = view.getUint32(start + 20, false);
    const dur = view.getUint32(start + 24, false) * 0x100000000 + view.getUint32(start + 28, false);
    return timescale > 0 ? (dur / timescale) * 1000 : 0;
  }
  const timescale = view.getUint32(start + 12, false);
  const dur = view.getUint32(start + 16, false);
  return timescale > 0 ? (dur / timescale) * 1000 : 0;
}

/**
 * Extracts embedded M4B/M4A chapters offline via:
 *  1. `music-metadata` with `includeChapters: true` (QuickTime `chap` tracks & Vorbis/ID3 chapters)
 *  2. Zero-dependency `DataView` MP4 `moov/udta/chpl` box walker (Nero chapters, including tail `moov`)
 */
export async function extractM4bChapters(file: Blob, knownDurationMs = 0): Promise<EmbeddedChapterMarker[]> {
  try {
    const meta = await musicMetadata.parseBlob(file, {
      duration: true,
      skipPostHeaders: false,
      includeChapters: true
    } as Parameters<typeof musicMetadata.parseBlob>[1]);
    const durMs = knownDurationMs || (meta.format.duration ? Math.round(meta.format.duration * 1000) : 0);
    const fmtChapters = (meta.format as { chapters?: Array<{ title?: string; time?: number; endTime?: number }> }).chapters;
    if (Array.isArray(fmtChapters) && fmtChapters.length > 1) {
      return fmtChapters.map((c, idx) => {
        const startMs = Math.max(0, Math.round((c.time ?? 0) * 1000));
        const nextStart = fmtChapters[idx + 1]?.time;
        const endMs = c.endTime !== undefined
          ? Math.round(c.endTime * 1000)
          : nextStart !== undefined
            ? Math.round(nextStart * 1000)
            : durMs;
        return {
          title: c.title?.trim() || `Chapter ${idx + 1}`,
          startMs,
          durationMs: Math.max(0, endMs - startMs)
        };
      });
    }
  } catch {
    // Fall through cleanly to direct Nero `chpl` box walker
  }

  try {
    let offset = 0;
    const MAX_MOOV_BYTES = 16 * 1024 * 1024;
    while (offset < file.size) {
      const box = await readBoxHeader(file, offset);
      if (!box || box.boxSize < box.headerSize || offset + box.boxSize > file.size) break;
      if (box.type === 'moov') {
        if (box.boxSize > MAX_MOOV_BYTES) return [];
        const moovBuf = await file.slice(offset + box.headerSize, offset + box.boxSize).arrayBuffer();
        const view = new DataView(moovBuf);
        const mvhd = findChildBox(view, 0, view.byteLength, 'mvhd');
        const totalMs = knownDurationMs || (mvhd ? parseMvhdDurationMs(view, mvhd.dataStart, mvhd.end) : 0);
        const udta = findChildBox(view, 0, view.byteLength, 'udta');
        if (!udta) return [];
        const chpl = findChildBox(view, udta.dataStart, udta.end, 'chpl');
        if (!chpl) return [];
        return parseNeroChpl(view, chpl.dataStart, chpl.end, totalMs);
      }
      offset += box.boxSize;
    }
  } catch {
    // Ignore malformed MP4 containers
  }
  return [];
}

/**
 * Parses a batch of locally selected audio files (.m4b, .m4a, .mp3, etc.) into one AudiobookItem.
 * Also returns optional `blobs` map so callers can persist real File/Blob binaries in IndexedDB
 * instead of storing ephemeral `blob:` URLs that break across reloads!
 */
export async function parseLocalFilesToBook(
  files: File[],
  folderLabel?: string
): Promise<{ book: AudiobookItem; blobs: Record<string, Blob>; blobSlotByChapterUrl: Record<string, string> } | null> {
  const audioFiles = files.filter((f) => isAudioFilename(f.name)).sort((a, b) => naturalCompare(a.name, b.name));
  if (!audioFiles.length) return null;

  const first = audioFiles[0];
  let title = folderLabel || stripExt(first.name);
  let author = 'Local Audiobook';
  let cover = '';
  let durationMs = 0;
  const blobs: Record<string, Blob> = {};
  const blobSlotByChapterUrl: Record<string, string> = {};
  const registerBlob = (key: string, blob: Blob): string => {
    blobs[key] = blob;
    const url = URL.createObjectURL(blob);
    blobSlotByChapterUrl[url] = key;
    return url;
  };

  let embeddedOverDriveXml = '';

  try {
    const meta = await musicMetadata.parseBlob(first, { duration: true, skipPostHeaders: true });
    if (meta.common.album && audioFiles.length > 1) {
      title = meta.common.album;
    } else if (meta.common.title) {
      title = meta.common.title;
    }
    if (meta.common.artist || meta.common.albumartist) {
      author = meta.common.albumartist || meta.common.artist || author;
    }
    if (meta.format.duration) {
      durationMs = Math.round(meta.format.duration * 1000);
    }
    if (audioFiles.length === 1) {
      const rawNative = meta.native || {};
      for (const tags of Object.values(rawNative)) {
        const hit = tags.find((t) => /overdrive/i.test(t.id) && typeof t.value === 'string');
        if (hit && typeof hit.value === 'string') {
          embeddedOverDriveXml = hit.value;
          break;
        }
      }
    }
    const pic = meta.common.picture?.[0];
    if (pic) {
      const copy = new Uint8Array(pic.data.byteLength);
      copy.set(pic.data);
      const blob = new Blob([copy.buffer], { type: pic.format || 'image/jpeg' });
      cover = registerBlob('cover', blob);
    }
  } catch {
    // Fallback cleanly to filename metadata
  }

  if (!cover) {
    const coverFile = files.find((f) => /^(cover|folder|front)\.(jpe?g|png|webp)$/i.test(f.name));
    if (coverFile) {
      cover = registerBlob('cover', coverFile);
    }
  }

  const stableId = buildLocalBookId(title, first.size);
  const chapters: ChapterItem[] = [];

  if (embeddedOverDriveXml) {
    const od = parseOverDriveMarkers(embeddedOverDriveXml);
    if (od.length > 1) {
      const objectUrl = registerBlob('file:0', first);
      od.forEach((c, idx) => {
        chapters.push({
          index: idx,
          name: c.title,
          url: objectUrl,
          startMs: c.startMs,
          durationMs: c.durationMs,
          sourceUri: first.name,
          sourceBadge: c.sourceBadge,
          mimeType: first.type || 'audio/mpeg',
          sizeBytes: first.size
        });
      });
    }
  }

  // Companion `.cue` (single-file OR multi-file) or Libby `openbook.json`
  const cueFile = files.find((f) => /\.cue$/i.test(f.name));
  const libbyFile = files.find((f) => /^openbook\.json$/i.test(f.name));
  if (chapters.length === 0 && cueFile) {
    try {
      const markers = parseCueSheet(await cueFile.text());
      if (markers.length > 1) {
        const fileUrlByName = new Map<string, string>();
        const audioByLower = new Map<string, { file: File; key: string }>();
        audioFiles.forEach((f, idx) => audioByLower.set(f.name.toLowerCase(), { file: f, key: `file:${idx}` }));
        for (let idx = 0; idx < markers.length; idx += 1) {
          const c = markers[idx];
          const refName = c.fileName?.toLowerCase();
          const matched = (refName && audioByLower.get(refName)) || { file: first, key: 'file:0' };
          let objectUrl = fileUrlByName.get(matched.key);
          if (!objectUrl) {
            objectUrl = registerBlob(matched.key, matched.file);
            fileUrlByName.set(matched.key, objectUrl);
          }
          chapters.push({
            index: idx,
            name: c.title,
            url: objectUrl,
            startMs: c.startMs,
            durationMs: c.durationMs,
            sourceUri: matched.file.name,
            sourceBadge: c.sourceBadge,
            mimeType: matched.file.type || 'audio/mpeg',
            sizeBytes: matched.file.size
          });
        }
      }
    } catch {
      // Fall through cleanly
    }
  } else if (chapters.length === 0 && audioFiles.length === 1 && libbyFile) {
    try {
      const markers = parseLibbyChapters(await libbyFile.text());
      if (markers.length > 1) {
        const objectUrl = registerBlob('file:0', first);
        markers.forEach((c, idx) => {
          chapters.push({
            index: idx,
            name: c.title,
            url: objectUrl,
            startMs: c.startMs,
            durationMs: c.durationMs,
            sourceUri: first.name,
            sourceBadge: c.sourceBadge,
            mimeType: first.type || 'audio/mpeg',
            sizeBytes: first.size
          });
        });
      }
    } catch {
      // Fall through cleanly
    }
  }

  if (chapters.length === 0 && audioFiles.length === 1 && /\.(m4b|m4a|mp4)$/i.test(first.name)) {
    const objectUrl = registerBlob('file:0', first);
    const embedded = await extractM4bChapters(first, durationMs);
    if (embedded.length > 1) {
      embedded.forEach((c, idx) => {
        chapters.push({
          index: idx,
          name: c.title,
          url: objectUrl,
          startMs: c.startMs,
          durationMs: c.durationMs,
          sourceUri: first.name,
          sourceBadge: 'M4B',
          mimeType: first.type || 'audio/mp4',
          sizeBytes: first.size
        });
      });
    } else {
      chapters.push({
        index: 0,
        name: stripExt(first.name),
        url: objectUrl,
        durationMs: durationMs || undefined,
        sourceUri: first.name,
        mimeType: first.type || 'audio/mp4',
        sizeBytes: first.size
      });
    }
  } else if (chapters.length === 0) {
    audioFiles.forEach((file, idx) => {
      chapters.push({
        index: idx,
        name: stripExt(file.name),
        url: registerBlob(`file:${idx}`, file),
        sourceUri: file.name,
        mimeType: file.type || 'audio/mpeg',
        sizeBytes: file.size
      });
    });
  }

  return {
    book: {
      bookId: stableId,
      title,
      author,
      cover,
      genre: 'Local',
      moods: ['On Device'],
      sourceKind: 'local',
      totalChapters: chapters.length,
      chapters,
      addedAt: new Date().toISOString()
    },
    blobs,
    blobSlotByChapterUrl
  };
}
