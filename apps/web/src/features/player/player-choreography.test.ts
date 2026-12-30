import { describe, expect, it } from 'vitest';
import { formatProgressReadout } from '@vibeaudio/core';
import { INSTANT_TRANSITION, STAGE_MORPH_SPRING, pickMotion } from './playerMotion.ts';
import { PLAY_INITIAL_DIM_MS, WAKE_REDIM_MS, resolveStageState } from './usePlayerChoreography.ts';

describe('NowPlaying calm redesign helpers', () => {
  it('resolves PAUSED, PLAYING_CALM, and CC_IMMERSION states accurately', () => {
    expect(resolveStageState(false, false)).toBe('PAUSED');
    expect(resolveStageState(true, false)).toBe('PLAYING_CALM');
    expect(resolveStageState(true, true)).toBe('CC_IMMERSION');
    expect(resolveStageState(false, true)).toBe('CC_IMMERSION');
  });

  it('keeps sensible calm dim & wake timers', () => {
    expect(PLAY_INITIAL_DIM_MS).toBeGreaterThanOrEqual(2000);
    expect(WAKE_REDIM_MS).toBeGreaterThanOrEqual(PLAY_INITIAL_DIM_MS);
  });

  it('degrades spatial springs cleanly when reduced motion is enabled', () => {
    expect(pickMotion(STAGE_MORPH_SPRING, true)).toBe(INSTANT_TRANSITION);
    expect(pickMotion(STAGE_MORPH_SPRING, false)).toBe(STAGE_MORPH_SPRING);
    expect(pickMotion(STAGE_MORPH_SPRING, null)).toBe(STAGE_MORPH_SPRING);
  });

  it('omits duplicate speed suffix in player readout when includeSpeed=false', () => {
    const base = {
      mode: 'chapter_left' as const,
      positionMs: 60_000,
      durationMs: 360_000,
      chapterIndex: 0,
      totalChapters: 5,
      playbackSpeed: 1.5
    };
    expect(formatProgressReadout(base)).toBe('-3:20 left · 1.5×');
    expect(formatProgressReadout({ ...base, includeSpeed: false })).toBe('-3:20 left');
  });
});
