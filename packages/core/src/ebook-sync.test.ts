import { describe, expect, it } from 'vitest';
import {
  applySyncMapToChapter,
  findActiveSentence,
  fuzzyMatchSentenceInWindow,
  krutiDevToUnicode,
  looksLikeKrutiDev,
  matchChapterNumber,
  splitIntoSentences
} from './index.ts';

describe('Final Phase Kruti Dev & 4-tier Ebook Sync', () => {
  it('detects and converts real Harry Potter 1 Hindi Kruti Dev excerpts to Unicode Devanagari', () => {
    const sample = 'gSjh ikWVj vkSj ikjl iRFkj v/;k; & ,d og yM+dk tks ftank cp x;k feLVj vkSj felst+ MLyhZ';
    expect(looksLikeKrutiDev(sample)).toBe(true);
    expect(looksLikeKrutiDev('Mr and Mrs Dursley, of number four, Privet Drive, were perfectly normal.')).toBe(false);
    expect(looksLikeKrutiDev('हैरी पॉटर और पारस पत्थर — अध्याय एक: वह लड़का जो ज़िंदा बच गया')).toBe(false);

    const out = krutiDevToUnicode('gSjh ikWVj vkSj ikjl iRFkj');
    expect(out).toContain('हैरी');
    expect(out).toContain('और');
    expect(out).toContain('पारस');
    expect(out).toContain('पत्थर');

    const ch1 = krutiDevToUnicode('v/;k; & ,d og yM+dk tks ftank cp x;k');
    expect(ch1).toContain('अध्याय');
    expect(ch1).toContain('वह');
    expect(ch1).toContain('लड़का');
    expect(ch1).toContain('बच');
    expect(ch1).toContain('गया');
  });

  it('matches chapter numbers across Hindi & English HP1 lists (skips Opening Credits offset)', () => {
    expect(matchChapterNumber('Opening Credits')).toBeNull();
    expect(matchChapterNumber('End Credits')).toBeNull();
    expect(matchChapterNumber('Chapter 1: The Boy Who Lived')).toBe(1);
    expect(matchChapterNumber('Chapter 1: वह लड़का जो ज़िंदा बच गया')).toBe(1);
    expect(matchChapterNumber('— CHAPTER ONE —')).toBe(1);
    expect(matchChapterNumber('अध्याय - एक')).toBe(1);
    expect(matchChapterNumber('Chapter 17: The Man with Two Faces')).toBe(17);
  });

  it('splits English & Devanagari sentences and runs 4-tier sync accurately', () => {
    const sents = splitIntoSentences(
      'Mr Dursley was the director of Grunnings. Mrs Dursley was thin and blonde. They had a small son called Dudley.',
      1,
      9,
      'hp1'
    );
    expect(sents).toHaveLength(3);

    // Tier 4 estimated fallback
    const est = findActiveSentence(sents, 50_000, 100_000);
    expect(est.tier).toBe('estimated');
    expect(est.index).toBe(1);

    // Tier 3 fuzzy live cue snap
    const fuz = fuzzyMatchSentenceInWindow(sents, 'small son called Dudley', 0, 5);
    expect(fuz?.index).toBe(2);
    const live = findActiveSentence(sents, 10_000, 100_000, 'director of Grunnings');
    expect(live.tier).toBe('live_fuzzy');
    expect(live.index).toBe(0);

    // Tier 1/2 exact timestamp alignment
    const aligned = applySyncMapToChapter(sents, [
      { sentenceId: sents[0].id, startMs: 0, endMs: 4_000 },
      { sentenceId: sents[1].id, startMs: 4_000, endMs: 9_000 },
      { sentenceId: sents[2].id, startMs: 9_000, endMs: 14_000 }
    ]);
    const exact = findActiveSentence(aligned, 10_500, 14_000, undefined, 'forced_align');
    expect(exact.tier).toBe('exact_aligned');
    expect(exact.index).toBe(2);
  });
});
