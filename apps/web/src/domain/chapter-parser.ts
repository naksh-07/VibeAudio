import * as musicMetadata from 'music-metadata';
import MP4Box from 'mp4box';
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

export interface EmbeddedChapterMarker {
  title: string;
  startMs: number;
  durationMs: number;
}

/**
 * Extracts embedded M4B/M4A chapters offline using mp4box (supports QuickTime chapter tracks & Nero chpl boxes).
 */
export async function extractM4bChapters(file: Blob): Promise<EmbeddedChapterMarker[]> {
  return new Promise((resolve) => {
    try {
      const mp4boxfile = MP4Box.createFile();
      let settled = false;
      const done = (chapters: EmbeddedChapterMarker[]) => {
        if (!settled) {
          settled = true;
          resolve(chapters);
        }
      };

      const timeout = setTimeout(() => done([]), 2500);

      mp4boxfile.onError = () => {
        clearTimeout(timeout);
        done([]);
      };

      mp4boxfile.onReady = (info: { timescale: number; duration: number }) => {
        clearTimeout(timeout);
        const totalMs = info.timescale ? (info.duration / info.timescale) * 1000 : 0;
        const found: EmbeddedChapterMarker[] = [];

        // Check Nero `chpl` box inside moov.udta
        try {
          const rawMoov = (mp4boxfile as unknown as { moov?: { udta?: { boxes?: Array<{ type: string; chapters?: Array<{ start: number; title: string }> }> } } }).moov;
          const chplBox = rawMoov?.udta?.boxes?.find((b) => b.type === 'chpl');
          if (chplBox?.chapters?.length) {
            for (let i = 0; i < chplBox.chapters.length; i += 1) {
              const cur = chplBox.chapters[i];
              const next = chplBox.chapters[i + 1];
              const startMs = Math.max(0, Math.round(cur.start / 10_000)); // 100ns units
              const endMs = next ? Math.round(next.start / 10_000) : Math.round(totalMs);
              found.push({
                title: cur.title || `Chapter ${i + 1}`,
                startMs,
                durationMs: Math.max(0, endMs - startMs)
              });
            }
          }
        } catch {
          // Ignore malformed chpl boxes
        }

        done(found);
      };

      // Read first 4 MB (covers moov atom for almost all fast-start M4B/M4A files without buffering 1GB+)
      const sliceSize = Math.min(file.size, 4 * 1024 * 1024);
      file.slice(0, sliceSize).arrayBuffer().then((buf) => {
        const ab = buf as ArrayBuffer & { fileStart: number };
        ab.fileStart = 0;
        mp4boxfile.appendBuffer(ab);
        mp4boxfile.flush();
      }).catch(() => {
        clearTimeout(timeout);
        done([]);
      });
    } catch {
      resolve([]);
    }
  });
}

/**
 * Parses a batch of locally selected audio files (.m4b, .m4a, .mp3, etc.) into one AudiobookItem.
 * - Single `.m4b` / `.m4a` with embedded chapters -> expands into chapter entries sharing one blob URL.
 * - Multiple files -> naturally sorted (`01`, `02`, ..., `10`) as sequential chapters of one book.
 */
export async function parseLocalFilesToBook(
  files: File[],
  folderLabel?: string
): Promise<AudiobookItem | null> {
  const audioFiles = files.filter((f) => isAudioFilename(f.name)).sort((a, b) => naturalCompare(a.name, b.name));
  if (!audioFiles.length) return null;

  const first = audioFiles[0];
  let title = folderLabel || stripExt(first.name);
  let author = 'Local Audiobook';
  let cover = '';
  let durationMs = 0;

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
    // Check OverDrive ID3 TXXX MediaMarkers if embedded
    const rawNative = meta.native || {};
    for (const tags of Object.values(rawNative)) {
      const hit = tags.find((t) => /overdrive/i.test(t.id) && typeof t.value === 'string');
      if (hit && typeof hit.value === 'string') {
        const od = parseOverDriveMarkers(hit.value);
        if (od.length > 1) {
          const objectUrl = URL.createObjectURL(first);
          return {
            bookId: `local_${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 48)}_${first.size}`,
            title,
            author,
            cover,
            genre: 'Local',
            moods: ['On Device'],
            sourceKind: 'local',
            totalChapters: od.length,
            chapters: od.map((c, idx) => ({
              index: idx,
              name: c.title,
              url: objectUrl,
              startMs: c.startMs,
              durationMs: c.durationMs,
              sourceUri: first.name,
              sourceBadge: c.sourceBadge,
              mimeType: first.type || 'audio/mpeg',
              sizeBytes: first.size
            })),
            addedAt: new Date().toISOString()
          };
        }
      }
    }
    const pic = meta.common.picture?.[0];
    if (pic) {
      const copy = new Uint8Array(pic.data.byteLength);
      copy.set(pic.data);
      const blob = new Blob([copy.buffer], { type: pic.format || 'image/jpeg' });
      cover = URL.createObjectURL(blob);
    }
  } catch {
    // Fallback cleanly to filename metadata
  }

  // Fallback: look for cover.jpg / folder.jpg / cover.png inside selected files
  if (!cover) {
    const coverFile = files.find((f) => /^(cover|folder|front)\.(jpe?g|png|webp)$/i.test(f.name));
    if (coverFile) {
      cover = URL.createObjectURL(coverFile);
    }
  }

  const stableId = `local_${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 48)}_${first.size}`;
  const chapters: ChapterItem[] = [];

  if (audioFiles.length === 1) {
    // Prefer companion `.cue` or Libby `openbook.json` chapter markers when supplied alongside audio
    const cueFile = files.find((f) => /\.cue$/i.test(f.name));
    const libbyFile = files.find((f) => /^openbook\.json$/i.test(f.name));
    if (cueFile || libbyFile) {
      try {
        const markers = cueFile
          ? parseCueSheet(await cueFile.text())
          : parseLibbyChapters(await libbyFile!.text());
        if (markers.length > 1) {
          const objectUrl = URL.createObjectURL(first);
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
        // Fall through cleanly to embedded M4B / single-track logic
      }
    }
  }

  if (chapters.length === 0 && audioFiles.length === 1 && /\.(m4b|m4a|mp4)$/i.test(first.name)) {
    const objectUrl = URL.createObjectURL(first);
    const embedded = await extractM4bChapters(first);
    if (embedded.length > 1) {
      embedded.forEach((c, idx) => {
        chapters.push({
          index: idx,
          name: c.title,
          url: objectUrl,
          startMs: c.startMs,
          durationMs: c.durationMs,
          sourceUri: first.name,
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
        url: URL.createObjectURL(file),
        sourceUri: file.name,
        mimeType: file.type || 'audio/mpeg',
        sizeBytes: file.size
      });
    });
  }

  return {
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
  };
}
