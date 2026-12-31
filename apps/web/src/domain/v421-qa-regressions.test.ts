import { describe, expect, it } from 'vitest';
import { pushHistoryJump } from '@vibeaudio/core';
import { cleanOpenLibraryDescription } from '../adapters/metadata-enrichment.ts';
import { resolveActiveAudioLang, resolveSubtitleBookId, resolveSubtitleKey } from '../stores/useVibeStore.ts';

describe('v4.2.1 QA Audit Regressions', () => {
  it('cleans OpenLibrary trailing dashes and outer quotes (VA-Q09)', () => {
    expect(
      cleanOpenLibraryDescription('"A new annotated critical edition of B.R. Ambedkar\'s speech "Annihilation of Caste.""--')
    ).toBe('A new annotated critical edition of B.R. Ambedkar\'s speech "Annihilation of Caste."');

    expect(cleanOpenLibraryDescription('  Clean synopsis  --  ')).toBe('Clean synopsis');
    expect(cleanOpenLibraryDescription('   ')).toBeUndefined();
    expect(cleanOpenLibraryDescription(undefined)).toBeUndefined();
  });

  it('coalesces consecutive auto_rewind + play at identical timestamp within 3s (VA-Q19)', () => {
    const base = pushHistoryJump([], {
      bookId: 'b1',
      bookTitle: 'Test Book',
      chapterIndex: 2,
      chapterName: 'Ch 3',
      positionMs: 319_000,
      reason: 'auto_rewind'
    });
    const afterPlay = pushHistoryJump(base, {
      bookId: 'b1',
      bookTitle: 'Test Book',
      chapterIndex: 2,
      chapterName: 'Ch 3',
      positionMs: 319_000,
      reason: 'play'
    });
    expect(afterPlay).toHaveLength(1);

    const afterFarJump = pushHistoryJump(afterPlay, {
      bookId: 'b1',
      bookTitle: 'Test Book',
      chapterIndex: 2,
      chapterName: 'Ch 3',
      positionMs: 420_000,
      reason: 'play'
    });
    expect(afterFarJump).toHaveLength(2);
  });

  it('namespaces subtitle keys by active audio language for dual-audio books only (R5-09)', () => {
    const singleBook = {
      bookId: 'solo-book',
      title: 'Solo',
      author: 'A',
      genre: 'G',
      sourceKind: 'cloud' as const,
      totalChapters: 1,
      chapters: [{ index: 0, name: 'Ch 1', url: 'https://example.invalid/hi1.mp3' }]
    };
    expect(resolveSubtitleKey(singleBook, 0, 'hi')).toBe('solo-book:0');
    expect(resolveSubtitleBookId(singleBook, 'en')).toBe('solo-book');

    const dualBook = {
      ...singleBook,
      bookId: 'dual-book',
      chaptersHi: [{ index: 0, name: 'अध्याय 1', url: 'https://example.invalid/hi1.mp3' }],
      chaptersEn: [{ index: 0, name: 'Chapter 1', url: 'https://example.invalid/en1.mp3' }]
    };
    expect(resolveActiveAudioLang(dualBook)).toBe('hi');
    expect(resolveSubtitleKey(dualBook, 0, 'hi')).toBe('dual-book:hi:0');
    expect(resolveSubtitleKey(dualBook, 0, 'en')).toBe('dual-book:en:0');
    expect(resolveSubtitleBookId(dualBook, 'en')).toBe('dual-book:en');
  });
});
