import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildChapterSyncIndex,
  createSyncAnchorState,
  findActiveSentence,
  findActiveWordIndex,
  krutiDevToUnicode,
  searchSpoilerFreeCues,
  stripRunningHeaderNoise,
  type EbookSentence,
  type SubtitleCue
} from '@vibeaudio/core';
import { isValidBackupShape } from '../components/BackupPreviewCard.tsx';
import { askByokSpoilerFreeAi } from '../adapters/byok-ai.ts';

describe('Sprint 2 audit regressions (VA-04..VA-23)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('VA-04: isValidBackupShape accepts only schemaVersion 2 or 3', () => {
    expect(isValidBackupShape({ schemaVersion: 1, progress: [] })).toBe(false);
    expect(isValidBackupShape({ schemaVersion: 4, progress: [] })).toBe(false);
    expect(isValidBackupShape({ schemaVersion: 2, progress: [] })).toBe(true);
    expect(isValidBackupShape({ schemaVersion: 3, bookmarks: [] })).toBe(true);
  });

  it('VA-11: sends Gemini BYOK key in x-goog-api-key header (never URL) and blocks private OpenAI baseUrl', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Safe reply' }] } }] }), { status: 200 })
    );
    const res = await askByokSpoilerFreeAi({
      config: { provider: 'gemini', apiKey: 'test-key-xyz', model: 'gemini-2.5-flash' },
      bookTitle: 'Test Book',
      chapterLabel: 'Ch 1',
      positionMs: 10_000,
      question: 'What happened?',
      hits: [{ chapterIndex: 0, startMs: 1000, endMs: 3000, text: 'Harry arrived.' }]
    });
    expect(res.ok).toBe(true);
    const [calledUrl, init] = fetchMock.mock.calls[0];
    expect(String(calledUrl)).not.toContain('key=');
    expect((init?.headers as Record<string, string>)['x-goog-api-key']).toBe('test-key-xyz');

    const blocked = await askByokSpoilerFreeAi({
      config: { provider: 'openai', apiKey: 'sk-test', model: 'gpt-4o-mini', baseUrl: 'https://127.0.0.1/v1' },
      bookTitle: 'Test Book',
      chapterLabel: 'Ch 1',
      positionMs: 10_000,
      question: 'What happened?',
      hits: [{ chapterIndex: 0, startMs: 1000, endMs: 3000, text: 'Harry arrived.' }]
    });
    expect(blocked.ok).toBe(false);
  });

  it('VA-13: stripRunningHeaderNoise strips page headers without mangling numeric prose', () => {
    expect(stripRunningHeaderNoise('72 Harry Potter ‘What?’ said Harry.')).toBe('‘What?’ said Harry.');
    expect(stripRunningHeaderNoise('10 minutes later Harry said, ‘Wait!’')).toBe('10 minutes later Harry said, ‘Wait!’');
    expect(stripRunningHeaderNoise('2 boys shouted, ‘Stop!’')).toBe('2 boys shouted, ‘Stop!’');
  });

  it('VA-14: findActiveSentence ignores identical repeated backward cue inside 1s', () => {
    const sents: EbookSentence[] = [
      { id: 's1', chapterNum: 1, text: 'Yes said Harry looking closely at the old door.' },
      { id: 's2', chapterNum: 1, text: 'The owl soared silently over the misty rooftops.' },
      { id: 's3', chapterNum: 1, text: 'Dumbledore smiled warmly and pulled a golden watch.' },
      { id: 's4', chapterNum: 1, text: 'Professor McGonagall adjusted her square spectacles.' }
    ];
    const idx = buildChapterSyncIndex(sents);
    const anchor = createSyncAnchorState();
    const hit1 = findActiveSentence(sents, 20_000, 40_000, 'Dumbledore smiled warmly golden watch', undefined, idx, anchor);
    expect(hit1.index).toBe(2);

    // Identical noisy backward cue repeated 160ms later must NOT defeat 2-hit hysteresis
    const back1 = findActiveSentence(sents, 20_160, 40_000, 'Yes said Harry looking closely', undefined, idx, anchor);
    const back2 = findActiveSentence(sents, 20_320, 40_000, 'Yes said Harry looking closely', undefined, idx, anchor);
    expect(back1.index).toBe(2);
    expect(back2.index).toBe(2);
  });

  it('VA-16: searchSpoilerFreeCues uses Unicode word boundaries and ranks term-count then recency', () => {
    const cues: SubtitleCue[] = [
      { index: 1, startMs: 1000, endMs: 2000, text: 'This program has great drama.' },
      { index: 2, startMs: 3000, endMs: 4000, text: 'Ram walked through the forest.' },
      { index: 3, startMs: 5000, endMs: 6000, text: 'Ram met Sita by the river.' }
    ];
    const hits = searchSpoilerFreeCues(cues, 10_000, 'Ram Sita', 5);
    expect(hits.map((h) => h.index)).toEqual([3, 2]);
  });

  it('VA-17: krutiDevToUnicode preserves English "Plan A" spacing and decodes standalone vkSj', () => {
    expect(krutiDevToUnicode('Plan A')).toContain(' ');
    expect(krutiDevToUnicode('vkSj')).toBe('और');
    expect(krutiDevToUnicode('ugha')).toBe('नहीं');
  });

  it('VA-23: findActiveWordIndex returns -1 after sentence ends past grace window', () => {
    const s: EbookSentence = {
      id: 'w1',
      chapterNum: 1,
      text: 'Hello world',
      startMs: 1000,
      endMs: 2000,
      words: [
        { text: 'Hello', startMs: 1000, endMs: 1400 },
        { text: 'world', startMs: 1450, endMs: 2000 }
      ]
    };
    expect(findActiveWordIndex(s, 1800)).toBe(1);
    expect(findActiveWordIndex(s, 2500)).toBe(-1);
  });
});
