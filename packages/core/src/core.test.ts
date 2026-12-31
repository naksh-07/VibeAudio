import { describe, expect, it } from 'vitest';
import {
  computeAutoRewindMs,
  computeBookElapsedTotal,
  deriveBookStatus,
  encodeSafeUrl,
  formatProgressReadout,
  formatTimecode,
  isPlayableAudioUrl,
  isYouTubeUrl,
  krutiDevToUnicode,
  mergeProgress,
  naturalCompare,
  normalizeCatalogEntry,
  pushHistoryJump,
  type BookProgress
} from './index.ts';

describe('@vibeaudio/core', () => {
  it('encodes literal spaces in catalog dataPath URLs without double encoding', () => {
    const raw = 'https://vibeaudio-db.pages.dev/books/ Religion/Philosophy of Hinduism.json';
    const encoded = encodeSafeUrl(raw);
    expect(encoded).toBe('https://vibeaudio-db.pages.dev/books/%20Religion/Philosophy%20of%20Hinduism.json');
    expect(encodeSafeUrl(encoded)).toBe(encoded);
  });

  it('completely filters out YouTube URLs and YouTube-only books', () => {
    expect(isYouTubeUrl('https://www.youtube.com/watch?v=abc123')).toBe(true);
    expect(isYouTubeUrl('https://youtu.be/abc123')).toBe(true);
    expect(isYouTubeUrl('https://raw.githack.com/user/repo/main/ch1.mp3')).toBe(false);

    const ytBook = normalizeCatalogEntry({
      bookId: 'yt_1',
      title: 'YT Only',
      chapters: [{ name: 'Part 1', url: 'https://www.youtube.com/watch?v=xyz' }]
    });
    expect(ytBook).toBeNull();

    const mixed = normalizeCatalogEntry({
      bookId: 'mix_1',
      title: 'Mixed Book',
      chapters: [
        { name: 'Ch 1', url: 'https://youtu.be/xyz' },
        { name: 'Ch 2', url: 'https://archive.org/download/foo/bar.mp3' }
      ]
    });
    expect(mixed?.chapters).toHaveLength(1);
    expect(mixed?.chapters[0].name).toBe('Ch 2');
  });

  it('sorts multi-file local folders naturally', () => {
    const list = ['Ch 10.mp3', 'Ch 2.mp3', 'Ch 1.mp3'];
    expect(list.sort(naturalCompare)).toEqual(['Ch 1.mp3', 'Ch 2.mp3', 'Ch 10.mp3']);
  });

  it('applies Smart AudioBook Player auto-rewind ladder accurately', () => {
    expect(computeAutoRewindMs(5_000, true)).toBe(0);
    expect(computeAutoRewindMs(30_000, true)).toBe(3_000);
    expect(computeAutoRewindMs(300_000, true)).toBe(10_000);
    expect(computeAutoRewindMs(3_600_000, true)).toBe(30_000);
    expect(computeAutoRewindMs(3_600_000, false)).toBe(0);
  });

  it('derives book status and respects manual override', () => {
    expect(deriveBookStatus({ chapterIndex: 0, positionMs: 0, durationMs: 100_000, totalChapters: 5 })).toBe('new');
    expect(deriveBookStatus({ chapterIndex: 1, positionMs: 20_000, durationMs: 100_000, totalChapters: 5 })).toBe('started');
    expect(deriveBookStatus({ chapterIndex: 4, positionMs: 99_000, durationMs: 100_000, totalChapters: 5 })).toBe('finished');
    expect(
      deriveBookStatus({ chapterIndex: 0, positionMs: 1_000, durationMs: 100_000, totalChapters: 5, manualStatus: 'finished' })
    ).toBe('finished');
  });

  it('merges progress using LWW timestamp freshness', () => {
    const older: BookProgress = {
      bookId: 'b1', sourceKind: 'cloud', chapterIndex: 1, positionMs: 1000, durationMs: 10000,
      totalChapters: 5, status: 'started', playbackSpeed: 1, updatedAt: '2026-01-01T00:00:00.000Z'
    };
    const newer: BookProgress = { ...older, positionMs: 5000, updatedAt: '2026-01-02T00:00:00.000Z' };
    expect(mergeProgress(older, newer).positionMs).toBe(5000);
    expect(mergeProgress(newer, older).positionMs).toBe(5000);
  });

  it('deduplicates near-identical consecutive history jumps', () => {
    let stack = pushHistoryJump([], { bookId: 'b1', chapterIndex: 0, positionMs: 10_000, reason: 'seek' });
    stack = pushHistoryJump(stack, { bookId: 'b1', chapterIndex: 0, positionMs: 11_000, reason: 'seek' });
    expect(stack).toHaveLength(1);
    stack = pushHistoryJump(stack, { bookId: 'b1', chapterIndex: 0, positionMs: 40_000, reason: 'seek' });
    expect(stack).toHaveLength(2);
  });

  it('coalesces rapid alternating play/pause bursts within 5s audio delta', () => {
    let stack = pushHistoryJump([], { bookId: 'b1', chapterIndex: 5, positionMs: 25 * 60_000 + 30_000, reason: 'play' });
    stack = pushHistoryJump(stack, { bookId: 'b1', chapterIndex: 5, positionMs: 25 * 60_000 + 31_000, reason: 'pause' });
    stack = pushHistoryJump(stack, { bookId: 'b1', chapterIndex: 5, positionMs: 25 * 60_000 + 32_000, reason: 'play' });
    stack = pushHistoryJump(stack, { bookId: 'b1', chapterIndex: 5, positionMs: 25 * 60_000 + 34_000, reason: 'pause' });
    expect(stack).toHaveLength(1);
    expect(stack[0].reason).toBe('pause');
    expect(stack[0].positionMs).toBe(25 * 60_000 + 34_000);
    // Distinct play/pause >= 5s apart is preserved
    stack = pushHistoryJump(stack, { bookId: 'b1', chapterIndex: 5, positionMs: 25 * 60_000 + 45_000, reason: 'play' });
    expect(stack).toHaveLength(2);
  });

  it('formats tabular timecodes cleanly', () => {
    expect(formatTimecode(65_000)).toBe('1:05');
    expect(formatTimecode(3_665_000)).toBe('1:01:05');
  });

  it('strips unhosted relative chapter paths so ExoPlayer never hits Source error', () => {
    expect(isPlayableAudioUrl("Harry Potter and the Philosopher's Stone/01-chapter.m4a")).toBe(false);
    expect(isPlayableAudioUrl('https://rawcdn.githack.com/hanubhaiji/adbhin/main/hpfullcast1/Chapter1.m4a')).toBe(true);
    expect(isPlayableAudioUrl('content://com.android.externalstorage/book.m4b')).toBe(true);

    const hp = normalizeCatalogEntry({
      bookId: 'book_1',
      title: 'HP1',
      chapters: [{ name: 'Ch 1 HI', url: "Harry Potter and the Philosopher's Stone/01-chapter.m4a" }],
      chapters_en: [{ name: 'Chapter 1', url: 'https://rawcdn.githack.com/hanubhaiji/adbhin/main/hpfullcast1/Chapter1.m4a' }]
    });
    expect(hp?.chapters).toHaveLength(0);
    expect(hp?.chaptersEn).toHaveLength(1);
  });

  it('does not show fake -0:17 book readout when chapter duration is unknown', () => {
    expect(
      formatProgressReadout({
        mode: 'book_left',
        positionMs: 0,
        durationMs: 0,
        chapterIndex: 0,
        totalChapters: 17,
        playbackSpeed: 1
      })
    ).toBe('File 1 of 17');
  });

  it('uses fallbackDurationMs for current chapter without double-counting or freezing (DF-01)', () => {
    const chapters = [
      { index: 0, name: 'Ch 1', url: 'https://example.com/1.m4a', durationMs: undefined },
      { index: 1, name: 'Ch 2', url: 'https://example.com/2.m4a', durationMs: 3_600_000 },
      { index: 2, name: 'Ch 3', url: 'https://example.com/3.m4a', durationMs: 3_600_000 }
    ];
    const withFallback = computeBookElapsedTotal(chapters, 0, 120_000, 1_800_000);
    expect(withFallback.bookTotalMs).toBe(9_000_000);
    expect(withFallback.bookElapsedMs).toBe(120_000);
    expect(
      formatProgressReadout({
        mode: 'book_left',
        positionMs: 120_000,
        durationMs: 1_800_000,
        chapterIndex: 0,
        totalChapters: 3,
        playbackSpeed: 1,
        ...withFallback
      })
    ).toBe('2:28:00 book left');

    // Even if a caller passes bookTotalMs: 0 / bookElapsedMs: 0, elapsed must not freeze at 0
    expect(
      formatProgressReadout({
        mode: 'book_left',
        positionMs: 149_000,
        durationMs: 1_906_986,
        chapterIndex: 0,
        totalChapters: 19,
        playbackSpeed: 1,
        bookTotalMs: 0,
        bookElapsedMs: 0
      })
    ).toBe('10:01:23 book left');

    // Extrapolate missing tail chapters when expectedTotalChapters > chapters.length (NB-03)
    const partial = computeBookElapsedTotal(chapters, 0, 120_000, 1_800_000, 4);
    expect(partial.bookTotalMs).toBe(12_600_000);
  });

  it('converts Kruti Dev #, :, }, | glyphs cleanly', () => {
    expect(krutiDevToUnicode('#d')).toBe('रुक');
    expect(krutiDevToUnicode('fo|ky;')).toBe('विद्यालय');
    expect(krutiDevToUnicode('t:jh')).toBe('जरूरी');
    expect(krutiDevToUnicode('x#M+}kj')).toBe('गरुड़द्वार');
  });
});
