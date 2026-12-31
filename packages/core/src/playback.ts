import type {
  AudioEffectsConfig,
  BookProgress,
  BookStatus,
  EqPreset,
  HistoryJumpEntry,
  PerBookRules,
  ProgressReadoutMode,
  SkipSilenceLevel
} from './types.js';
import { formatTimecode } from './catalog.js';

/** Speech-proven 5-band frequencies aligned with SABP's EqualizerLevels: 60 / 230 / 910 / 4000 / 14000 Hz */
export const EQ_BAND_FREQUENCIES_HZ = [60, 230, 910, 4000, 14000] as const;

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
  voiceBoost: true,
  pitchSemitones: 0,
  denoiseMode: 'off',
  mono: false,
  balance: 0,
  antiBtClip: false,
  skipSilence: 'off',
  autoRewindEnabled: true,
  autoRewindMaxSec: 30,
  savedAltSpeed: 1.0,
  customEqPresets: [],
  shakeToResetSleep: true,
  shakeSensitivityG: 2.25,
  shakeWindow: 'always',
  flipToPause: false,
  tiltLeftAction: 'none',
  tiltRightAction: 'none',
  sleepSchedule: { enabled: false, startHHMM: '22:30', endHHMM: '06:30', offInAuto: true },
  fadeoutChime: true,
  headsetMap: { doubleTap: 'seek_back', tripleTap: 'seek_fwd', quadTap: 'bookmark', btSwap: false },
  skipBackSec: 15,
  skipForwardSec: 30,
  skipBigBackSec: 60,
  skipBigForwardSec: 120
};

export function createDefaultBookRules(bookId: string): PerBookRules {
  return {
    bookId,
    skipIntroSec: 0,
    skipOutroSec: 0,
    repeatMode: 'off',
    repeatCount: 2,
    endOfBookAction: 'autoplay_preserve_dsp',
    showId3Titles: true
  };
}

/**
 * Smart AudioBook Player-style auto-rewind ladder scaled by pause duration and configurable maxSec.
 * - < 15s pause: 0s rewind
 * - 15s – 2m pause: 3s rewind
 * - 2m – 30m pause: 10s rewind
 * - > 30m pause: maxSec (default 30s)
 */
export function computeAutoRewindMs(pauseGapMs: number, enabled = true, maxSec = 30): number {
  if (!enabled || !Number.isFinite(pauseGapMs) || pauseGapMs < 15_000) return 0;
  const safeMax = Number.isFinite(maxSec) ? maxSec : 30;
  const capMs = Math.max(2, Math.min(60, Math.round(safeMax))) * 1000;
  if (pauseGapMs < 120_000) return Math.min(capMs, 3_000);
  if (pauseGapMs < 1_800_000) return Math.min(capMs, 10_000);
  return capMs;
}

/** Converts semitones (-6..+6) to ExoPlayer/Media3 PlaybackParameters pitch ratio. */
export function semitonesToPitchRatio(semitones: number): number {
  const safe = Number.isFinite(semitones) ? semitones : 0;
  const clamped = Math.max(-6, Math.min(6, safe));
  return Number(Math.pow(2, clamped / 12).toFixed(4));
}

/** Calculates real consecutive listening streak ending today (or yesterday if today isn't logged yet). */
export function computeConsecutiveStreak(
  sessions: Array<{ dayIso: string; listenedMs: number }>,
  todayIso?: string
): number {
  const activeDays = new Set<string>();
  const byDay = new Map<string, number>();
  for (const s of sessions) {
    if (!s?.dayIso || !/^\d{4}-\d{2}-\d{2}$/.test(s.dayIso)) continue;
    byDay.set(s.dayIso, (byDay.get(s.dayIso) ?? 0) + (Number.isFinite(s.listenedMs) ? Math.max(0, s.listenedMs) : 0));
  }
  for (const [day, ms] of byDay.entries()) {
    if (ms > 60_000) activeDays.add(day);
  }
  if (activeDays.size === 0) return 0;

  const toUtcDayMs = (iso: string) => {
    const [y, m, d] = iso.split('-').map(Number);
    return Date.UTC(y, m - 1, d);
  };
  const fromUtcDayMs = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  const nowIso = todayIso && /^\d{4}-\d{2}-\d{2}$/.test(todayIso) ? todayIso : new Date().toISOString().slice(0, 10);
  let cursor = toUtcDayMs(nowIso);
  if (!activeDays.has(fromUtcDayMs(cursor))) {
    cursor -= 86_400_000;
    if (!activeDays.has(fromUtcDayMs(cursor))) return 0;
  }
  let streak = 0;
  while (activeDays.has(fromUtcDayMs(cursor))) {
    streak += 1;
    cursor -= 86_400_000;
  }
  return streak;
}

/** Estimates time saved via speed multiplier (and optional measured silence skipped; falls back to 0 when real telemetry is used). */
export function computeTimeSavedMs(
  listenedRealMs: number,
  speed: number,
  skipSilence: SkipSilenceLevel,
  measuredSkippedSilenceMs?: number
): { savedBySpeedMs: number; savedBySilenceMs: number } {
  const safeMs = Number.isFinite(listenedRealMs) ? Math.max(0, listenedRealMs) : 0;
  const safeSpeed = Number.isFinite(speed) && speed > 0 ? Math.max(0.5, Math.min(3.0, speed)) : 1;
  const savedBySpeedMs = safeSpeed > 1 ? Math.round(safeMs * (safeSpeed - 1)) : 0;
  if (typeof measuredSkippedSilenceMs === 'number' && Number.isFinite(measuredSkippedSilenceMs)) {
    return { savedBySpeedMs, savedBySilenceMs: Math.max(0, Math.round(measuredSkippedSilenceMs)) };
  }
  const silenceFactor =
    skipSilence === 'aggressive' ? 0.1 : skipSilence === 'normal' ? 0.06 : skipSilence === 'gentle' ? 0.03 : 0;
  const savedBySilenceMs = Math.round(safeMs * silenceFactor);
  return { savedBySpeedMs, savedBySilenceMs };
}

/** Physical book Page Match -> target millisecond timestamp (linear proportion). */
export function computePageMatchTimestamp(page: number, totalPages: number, bookDurationMs: number): number {
  if (
    !Number.isFinite(page) ||
    !Number.isFinite(totalPages) ||
    !Number.isFinite(bookDurationMs) ||
    totalPages <= 0 ||
    bookDurationMs <= 0
  ) {
    return 0;
  }
  const ratio = Math.max(0, Math.min(1, page / totalPages));
  return Math.round(ratio * bookDurationMs);
}

/** Computes accurate book-level elapsed & total duration from chapter metadata, with safe fallback. */
export function computeBookElapsedTotal(
  chapters: ReadonlyArray<{ durationMs?: number }>,
  chapterIndex: number,
  positionMs: number,
  fallbackDurationMs = 0,
  expectedTotalChapters?: number
): { bookElapsedMs: number; bookTotalMs: number } {
  const safePos = Number.isFinite(positionMs) ? Math.max(0, positionMs) : 0;
  const safeFallback = Number.isFinite(fallbackDurationMs) ? Math.max(0, fallbackDurationMs) : 0;
  const count = chapters.length;
  const effectiveTotalCount =
    expectedTotalChapters !== undefined && Number.isFinite(expectedTotalChapters)
      ? Math.max(count, Math.floor(expectedTotalChapters))
      : count;
  if (count === 0) {
    return {
      bookElapsedMs: safePos,
      bookTotalMs: effectiveTotalCount > 0 ? Math.max(safePos, safeFallback * effectiveTotalCount) : Math.max(safePos, safeFallback)
    };
  }
  const safeIdx = Number.isFinite(chapterIndex) ? Math.max(0, Math.min(effectiveTotalCount - 1, Math.floor(chapterIndex))) : 0;
  let knownSum = 0;
  let knownCount = 0;
  for (let i = 0; i < count; i += 1) {
    const d = chapters[i]?.durationMs;
    if (typeof d === 'number' && Number.isFinite(d) && d > 0) {
      knownSum += d;
      knownCount += 1;
    }
  }
  if (knownCount === 0) {
    const estTotal = safeFallback * effectiveTotalCount;
    const estElapsed = safeFallback * safeIdx + safePos;
    return { bookElapsedMs: Math.min(estTotal, estElapsed), bookTotalMs: estTotal };
  }
  const avgDur = knownSum / knownCount;
  let total = 0;
  let elapsedBefore = 0;
  for (let i = 0; i < effectiveTotalCount; i += 1) {
    const raw = i < count ? chapters[i]?.durationMs : undefined;
    const d = typeof raw === 'number' && Number.isFinite(raw) && raw > 0
      ? raw
      : (i === safeIdx && safeFallback > 0 ? safeFallback : avgDur);
    if (i < safeIdx) elapsedBefore += d;
    total += d;
  }
  return { bookElapsedMs: Math.min(total, elapsedBefore + safePos), bookTotalMs: total };
}

/** Formats the tap-toggle progress pill across Now Playing, Mini Player, and Drive Mode. */
export function formatProgressReadout(params: {
  mode: ProgressReadoutMode;
  positionMs: number;
  durationMs: number;
  chapterIndex: number;
  totalChapters: number;
  playbackSpeed: number;
  bookElapsedMs?: number;
  bookTotalMs?: number;
  includeSpeed?: boolean;
}): string {
  const { mode, chapterIndex, totalChapters } = params;
  const includeSpeed = params.includeSpeed !== false;
  const positionMs = Number.isFinite(params.positionMs) ? Math.max(0, params.positionMs) : 0;
  const durationMs = Number.isFinite(params.durationMs) ? Math.max(0, params.durationMs) : 0;
  const safeChapter = Number.isFinite(chapterIndex) ? Math.max(0, Math.floor(chapterIndex)) : 0;
  const safeTotalCh = Number.isFinite(totalChapters) ? Math.max(1, Math.floor(totalChapters)) : 1;
  const speed = Number.isFinite(params.playbackSpeed) && params.playbackSpeed > 0 ? Math.max(0.5, Math.min(3, params.playbackSpeed)) : 1;
  const speedSuffix = includeSpeed && Math.abs(speed - 1) > 0.04 ? ` · ${speed.toFixed(2).replace(/\.?0+$/, '')}×` : '';

  if (mode === 'files' || durationMs <= 0) {
    return `File ${safeChapter + 1} of ${safeTotalCh}${speedSuffix}`;
  }

  const chLeftMs = Math.max(0, durationMs - positionMs) / speed;
  const hasBookTotal =
    params.bookTotalMs !== undefined && Number.isFinite(params.bookTotalMs) && params.bookTotalMs > 0;
  const total = hasBookTotal ? params.bookTotalMs! : durationMs * safeTotalCh;
  const rawElapsed =
    hasBookTotal && params.bookElapsedMs !== undefined && Number.isFinite(params.bookElapsedMs)
      ? Math.max(0, params.bookElapsedMs)
      : durationMs * safeChapter + positionMs;
  const elapsed = Math.min(total, rawElapsed);

  if (mode === 'book_left') {
    const bookLeft = Math.max(0, total - elapsed) / speed;
    return `${formatTimecode(bookLeft)} book left${speedSuffix}`;
  }
  if (mode === 'percent') {
    const pct = total > 0 ? Math.max(0, Math.min(100, Math.round((elapsed / total) * 100))) : 0;
    return `${pct}% done${speedSuffix}`;
  }
  if (mode === 'elapsed_total') {
    return `${formatTimecode(positionMs)} / ${formatTimecode(durationMs)}${speedSuffix}`;
  }
  return `${formatTimecode(chLeftMs)} left${speedSuffix}`;
}

export const READOUT_MODES_ORDER: ProgressReadoutMode[] = [
  'chapter_left',
  'book_left',
  'percent',
  'elapsed_total',
  'files'
];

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
  const pa = Number.isFinite(a.positionMs) ? a.positionMs : 0;
  const pb = Number.isFinite(b.positionMs) ? b.positionMs : 0;
  return pa - pb;
}

export function mergeProgress(local: BookProgress, remote: BookProgress): BookProgress {
  return compareProgressFreshness(local, remote) >= 0 ? local : remote;
}

const MAX_HISTORY_ENTRIES = 50;

export function pushHistoryJump(
  stack: HistoryJumpEntry[],
  entry: Omit<HistoryJumpEntry, 'id' | 'timestamp'>
): HistoryJumpEntry[] {
  const nowIso = new Date().toISOString();
  const top = stack[0];
  // Deduplicate near-identical consecutive snapshots on same chapter (< 2s apart & same reason)
  if (
    top &&
    top.bookId === entry.bookId &&
    top.chapterIndex === entry.chapterIndex &&
    top.reason === entry.reason &&
    Math.abs(top.positionMs - entry.positionMs) < 2_000
  ) {
    return stack;
  }
  // Coalesce consecutive auto_rewind + play at identical timestamp within 3s (VA-Q19)
  const topAgeMs = top ? Date.now() - Date.parse(top.timestamp) : Infinity;
  if (
    top &&
    top.bookId === entry.bookId &&
    top.chapterIndex === entry.chapterIndex &&
    ((top.reason === 'auto_rewind' && entry.reason === 'play') ||
      (top.reason === 'play' && entry.reason === 'auto_rewind')) &&
    Math.abs(top.positionMs - entry.positionMs) < 1_000 &&
    Number.isFinite(topAgeMs) &&
    topAgeMs >= 0 &&
    topAgeMs < 3_000
  ) {
    return stack;
  }
  // Coalesce rapid alternating play/pause bursts within 5s of audio & 15s wall-clock
  const isPlayPause = (r: HistoryJumpEntry['reason']) => r === 'play' || r === 'pause';
  if (
    top &&
    top.bookId === entry.bookId &&
    top.chapterIndex === entry.chapterIndex &&
    isPlayPause(top.reason) &&
    isPlayPause(entry.reason) &&
    Math.abs(top.positionMs - entry.positionMs) < 5_000 &&
    Number.isFinite(topAgeMs) &&
    topAgeMs >= 0 &&
    topAgeMs < 15_000
  ) {
    const merged: HistoryJumpEntry = {
      ...top,
      ...entry,
      timestamp: nowIso
    };
    return [merged, ...stack.slice(1)];
  }
  const next: HistoryJumpEntry = {
    ...entry,
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp: nowIso
  };
  return [next, ...stack].slice(0, MAX_HISTORY_ENTRIES);
}
