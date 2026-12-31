import { describe, expect, it } from 'vitest';
import { pushHistoryJump } from '@vibeaudio/core';
import { cleanOpenLibraryDescription } from '../adapters/metadata-enrichment.ts';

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
});
