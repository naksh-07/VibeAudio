import type { AudioEffectsConfig, BookProgress, BookStatus, EqPreset, HistoryJumpEntry } from './types.js';

export const EQ_PRESETS: EqPreset[] = [
  { id: 'flat', label: 'Flat', bands: [0, 0, 0, 0, 0] },
  { id: 'voice_clarity', label: 'Voice Clarity', bands: [-2, 1.5, 4, 2.5, -1] },
  { id: 'crisp_narrator', label: 'Crisp Narrator', bands: [-3, 0, 3.5, 4.5, 1.5] },
  { id: 'night_soft', label: 'Night Soft', bands: [-4, 1, 2, -1.5, -4] },
  { id: 'warm_bass', label: 'Warm Bass', bands: [3.5, 2.5, 1.5, 0, -1] }
];

export const DEFAULT_AUDIO_EFFECTS: AudioEffectsConfig = {
  presetId: 'voice_clarity',
  bands: [-2, 1.5, 4, 2.5, -1],
  volumeBoostDb: 0,
  skipSilence: 'off',
  autoRewindEnabled: true,
  shakeToResetSleep: true,
  skipBackSec: 15,
  skipForwardSec: 30
};

/**
 * Smart AudioBook Player-style auto-rewind ladder based on pause duration.
 * - < 15s pause: 0s rewind
 * - 15s – 2m pause: 3s rewind
 * - 2m – 30m pause: 10s rewind
 * - > 30m pause: 30s rewind
 */
export function computeAutoRewindMs(pauseGapMs: number, enabled = true): number {
  if (!enabled || !Number.isFinite(pauseGapMs) || pauseGapMs < 15_000) return 0;
  if (pauseGapMs < 120_000) return 3_000;
  if (pauseGapMs < 1_800_000) return 10_000;
  return 30_000;
}

export const FINISHED_THRESHOLD_RATIO = 0.98;

export function deriveBookStatus(params: {
  chapterIndex: number;
  positionMs: number;
  durationMs: number;
  totalChapters: number;
  manualStatus?: BookStatus | null;
}): BookStatus {
  if (params.manualStatus) return params.manualStatus;
  const isLastChapter =
    params.totalChapters > 0 ? params.chapterIndex >= params.totalChapters - 1 : true;
  const isChapterDone =
    params.durationMs > 0 && params.positionMs >= params.durationMs * FINISHED_THRESHOLD_RATIO;
  if (isLastChapter && isChapterDone) return 'finished';
  if (params.chapterIndex > 0 || params.positionMs >= 3_000) return 'started';
  return 'new';
}

/**
 * Last-Write-Wins (LWW) freshness comparator for offline/online progress merge.
 * Returns > 0 if `a` is newer/preferred, < 0 if `b` is newer/preferred.
 */
export function compareProgressFreshness(a: BookProgress, b: BookProgress): number {
  const ta = Date.parse(a.updatedAt || '') || 0;
  const tb = Date.parse(b.updatedAt || '') || 0;
  if (ta !== tb) return ta - tb;
  if (a.chapterIndex !== b.chapterIndex) return a.chapterIndex - b.chapterIndex;
  return a.positionMs - b.positionMs;
}

export function mergeProgress(local: BookProgress, remote: BookProgress): BookProgress {
  return compareProgressFreshness(local, remote) >= 0 ? local : remote;
}

const MAX_HISTORY_ENTRIES = 30;

export function pushHistoryJump(
  stack: HistoryJumpEntry[],
  entry: Omit<HistoryJumpEntry, 'id' | 'timestamp'>
): HistoryJumpEntry[] {
  const top = stack[0];
  // Deduplicate near-identical consecutive snapshots on same chapter (< 2s apart)
  if (
    top &&
    top.bookId === entry.bookId &&
    top.chapterIndex === entry.chapterIndex &&
    Math.abs(top.positionMs - entry.positionMs) < 2_000
  ) {
    return stack;
  }
  const next: HistoryJumpEntry = {
    ...entry,
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp: new Date().toISOString()
  };
  return [next, ...stack].slice(0, MAX_HISTORY_ENTRIES);
}
