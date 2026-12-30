import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { findActiveCue, type SubtitleCue } from '@vibeaudio/core';
import { SlidersHorizontal } from 'lucide-react';
import { useSyncClock } from '../../hooks/useSyncClock.ts';
import { CUE_CROSSFADE, EFFECT_WAKE, pickMotion } from './playerMotion.ts';

interface LiveCaptionBandProps {
  cues: SubtitleCue[];
  syncNudgeMs: number;
  nudgeOpen: boolean;
  onToggleNudge: () => void;
  onNudge: (nextMs: number) => void;
  onOpenTranscript: () => void;
}

/**
 * Isolated 6 Hz `useSyncClock` consumer so active live captions never re-render the rest of NowPlayingView.
 * Renders a calm, non-scrolling 3-line editorial serif stage (`aria-live="off"` so TalkBack never talks over narration),
 * with calibration nudge controls tucked cleanly inside a tap popover.
 */
export function LiveCaptionBand({
  cues,
  syncNudgeMs,
  nudgeOpen,
  onToggleNudge,
  onNudge,
  onOpenTranscript
}: LiveCaptionBandProps) {
  const reducedMotion = useReducedMotion();
  const syncPosMs = useSyncClock(true);
  const activeCue = cues.length > 0 ? findActiveCue(cues, syncPosMs) : null;

  let activeIdx = -1;
  if (activeCue) {
    activeIdx = cues.findIndex((c) => c.index === activeCue.index);
  }
  const prevCue = activeIdx > 0 ? cues[activeIdx - 1] : null;
  const nextCue = activeIdx >= 0 && activeIdx + 1 < cues.length ? cues[activeIdx + 1] : null;
  const formattedOffset =
    syncNudgeMs === 0
      ? 'Sync'
      : `${syncNudgeMs > 0 ? '+' : ''}${(syncNudgeMs / 1000).toFixed(2).replace(/0$/, '')}s`;

  return (
    <div
      className="relative flex h-full w-full flex-col items-center justify-center px-2"
      aria-live="off"
    >
      {cues.length === 0 ? (
        <button
          type="button"
          onClick={onOpenTranscript}
          className="liquid-glass flex min-h-[120px] w-full flex-col items-center justify-center gap-1.5 rounded-[24px] px-5 py-6 text-center transition active:scale-[0.99]"
        >
          <p className="font-display text-[20px] leading-snug font-semibold text-[var(--ink-primary)]">
            No captions loaded yet
          </p>
          <p className="text-[12.5px] font-medium text-[var(--ink-secondary)]">
            Tap to import .srt or generate on-device
          </p>
        </button>
      ) : (
        <div className="liquid-glass flex h-full max-h-[280px] w-full flex-col items-center justify-center gap-3 overflow-hidden rounded-[26px] px-5 py-4 text-center">
          <button
            type="button"
            onClick={onOpenTranscript}
            className="flex w-full flex-1 flex-col items-center justify-center gap-3 overflow-hidden text-center"
            aria-label="Open full live transcript"
          >
            <p className="font-display line-clamp-2 w-full text-[15px] leading-snug text-[var(--ink-tertiary)]/65">
              {prevCue ? prevCue.text : '\u00A0'}
            </p>
            <AnimatePresence mode="wait" initial={false}>
              <motion.p
                key={activeCue ? `${activeCue.index}-${activeCue.startMs}` : 'between'}
                initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -6 }}
                transition={pickMotion(CUE_CROSSFADE, reducedMotion)}
                className="font-display line-clamp-4 w-full text-[21px] leading-[1.34] font-semibold text-[var(--ink-primary)]"
              >
                {activeCue ? activeCue.text : 'Listening between cues…'}
              </motion.p>
            </AnimatePresence>
            <p className="font-display line-clamp-2 w-full text-[15px] leading-snug text-[var(--ink-tertiary)]/65">
              {nextCue ? nextCue.text : '\u00A0'}
            </p>
          </button>

          {/* Compact sync-offset chip revealing the 48dp nudge popover on tap */}
          <div className="relative flex w-full items-center justify-center">
            <button
              type="button"
              onClick={onToggleNudge}
              aria-expanded={nudgeOpen}
              aria-label="Adjust caption sync offset"
              className={`font-mono-num inline-flex min-h-[36px] items-center gap-1.5 rounded-full px-3 text-[11.5px] font-semibold transition active:scale-95 ${
                syncNudgeMs !== 0 || nudgeOpen
                  ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'bg-[var(--surface-sunken)] text-[var(--ink-secondary)]'
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" />
              {formattedOffset}
            </button>

            <AnimatePresence>
              {nudgeOpen && (
                <motion.div
                  initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 6, scale: 0.96 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 6, scale: 0.96 }}
                  transition={pickMotion(EFFECT_WAKE, reducedMotion)}
                  className="liquid-glass absolute -top-14 z-30 flex items-center gap-1.5 rounded-full p-1"
                >
                  <button
                    type="button"
                    onClick={() => onNudge(syncNudgeMs - 250)}
                    aria-label="Captions 0.25s earlier"
                    className="font-mono-num min-h-[44px] min-w-[60px] rounded-full bg-[var(--surface-sunken)] px-2.5 text-[12px] font-semibold text-[var(--ink-primary)] active:scale-95"
                  >
                    −0.25s
                  </button>
                  <button
                    type="button"
                    onClick={() => onNudge(0)}
                    className="font-mono-num min-h-[44px] min-w-[52px] rounded-full px-2 text-[12px] font-semibold text-[var(--accent)] active:scale-95"
                    title="Reset sync offset"
                  >
                    0.0s
                  </button>
                  <button
                    type="button"
                    onClick={() => onNudge(syncNudgeMs + 250)}
                    aria-label="Captions 0.25s later"
                    className="font-mono-num min-h-[44px] min-w-[60px] rounded-full bg-[var(--surface-sunken)] px-2.5 text-[12px] font-semibold text-[var(--ink-primary)] active:scale-95"
                  >
                    +0.25s
                  </button>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      )}
    </div>
  );
}
