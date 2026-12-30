import { describe, expect, it } from 'vitest';
import {
  buildChapterSyncIndex,
  computeConsecutiveStreak,
  createSyncAnchorState,
  estimateIndexWeighted,
  findActiveSentence,
  findActiveWordIndex,
  normalizeTextForMatch,
  type EbookSentence
} from '@vibeaudio/core';
import { importEbookBundle } from '../adapters/ebook-loader.ts';
import { isValidHttpsOriginUrl } from '../adapters/sync-client.ts';

describe('Sync v2 & Polish regressions', () => {
  it('computes real consecutive listening streak instead of total unique days', () => {
    const sessions = [
      { dayIso: '2026-12-30', listenedMs: 120_000 },
      { dayIso: '2026-12-29', listenedMs: 90_000 },
      { dayIso: '2026-12-27', listenedMs: 180_000 }, // gap on Dec 28!
      { dayIso: '2026-12-26', listenedMs: 180_000 }
    ];
    expect(computeConsecutiveStreak(sessions, '2026-12-30')).toBe(2);
    expect(computeConsecutiveStreak([{ dayIso: '2026-12-29', listenedMs: 120_000 }], '2026-12-30')).toBe(1);
    expect(computeConsecutiveStreak([{ dayIso: '2026-12-20', listenedMs: 120_000 }], '2026-12-30')).toBe(0);
  });

  it('weights Tier 4 sentence index by character & punctuation duration', () => {
    const sents: EbookSentence[] = [
      { id: '1', chapterNum: 1, text: 'No.' },
      {
        id: '2',
        chapterNum: 1,
        text: 'It was a long, dark, stormy evening in Privet Drive, and Mr. Dursley watched the shadows gather slowly across the quiet street.'
      },
      { id: '3', chapterNum: 1, text: 'Yes.' }
    ];
    const idx = buildChapterSyncIndex(sents);
    // Midpoint (0.5) must land inside the huge middle sentence, never index 0/2
    expect(estimateIndexWeighted(idx, 0.5)).toBe(1);
  });

  it('normalizes Devanagari nukta and chandrabindu for Hindi fuzzy match', () => {
    expect(normalizeTextForMatch('ज़िन्दगी पाँच')).toBe(normalizeTextForMatch('जिन्दगी पांच'));
  });

  it('keeps monotonic anchor hysteresis against single noisy backward cue', () => {
    const sents: EbookSentence[] = [
      { id: 's1', chapterNum: 1, text: 'Yes said Harry looking closely at the door.' },
      { id: 's2', chapterNum: 1, text: 'The owl soared silently over the misty rooftops of London.' },
      { id: 's3', chapterNum: 1, text: 'Dumbledore smiled warmly and pulled a golden watch from his pocket.' },
      { id: 's4', chapterNum: 1, text: 'Professor McGonagall adjusted her square spectacles in silence.' }
    ];
    const idx = buildChapterSyncIndex(sents);
    const anchor = createSyncAnchorState();
    const first = findActiveSentence(sents, 20_000, 40_000, 'Dumbledore smiled warmly golden watch pocket', undefined, idx, anchor);
    expect(first.index).toBe(2);
    expect(first.tier).toBe('live_fuzzy');

    // A single weak backward cue shortly after must NOT snap backwards
    const noisy = findActiveSentence(sents, 21_000, 40_000, 'Yes said Harry looking closely', undefined, idx, anchor);
    expect(noisy.index).toBe(2);

    // Silence gap shortly after interpolates from anchor instead of jumping wildly
    const silent = findActiveSentence(sents, 22_000, 40_000, undefined, undefined, idx, anchor);
    expect(silent.index).toBe(2);
  });

  it('resolves exact word-level index for karaoke sweep', () => {
    const s: EbookSentence = {
      id: 'w1',
      chapterNum: 1,
      text: 'Hello brave world',
      startMs: 1000,
      endMs: 2500,
      words: [
        { text: 'Hello', startMs: 1000, endMs: 1400 },
        { text: 'brave', startMs: 1450, endMs: 1900 },
        { text: 'world', startMs: 1950, endMs: 2500 }
      ]
    };
    expect(findActiveWordIndex(s, 1200)).toBe(0);
    expect(findActiveWordIndex(s, 1600)).toBe(1);
    expect(findActiveWordIndex(s, 2100)).toBe(2);
  });

  it('imports plain .txt ebook split by chapter headings', async () => {
    const txt = 'Chapter 1: Opening\n\nIt was the best of times. It was the worst of times.\n\nChapter 2: Next\n\nA new morning dawned.';
    const file = new File([txt], 'tale.txt', { type: 'text/plain' });
    const { doc, syncMap } = await importEbookBundle(file, 'b1', 'Tale', 'Dickens');
    expect(syncMap).toBeNull();
    expect(doc.chapters.length).toBe(2);
    expect(doc.chapters[0].chapterNum).toBe(1);
    expect(doc.chapters[1].chapterNum).toBe(2);
  });

  it('rejects CGNAT and multicast IPv4 in classifyHost via isValidHttpsOriginUrl', () => {
    expect(isValidHttpsOriginUrl('https://100.64.1.1')).toBe(false);
    expect(isValidHttpsOriginUrl('https://224.0.0.1')).toBe(false);
    expect(isValidHttpsOriginUrl('https://example.com')).toBe(true);
  });
});
