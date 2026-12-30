import { useEffect, useRef } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { findActiveCueIndex, type SubtitleCue } from '@vibeaudio/core';
import { Check, SlidersHorizontal } from 'lucide-react';
import { pushBackInterceptor } from '../../domain/back-interceptor.ts';
import { useSyncClock } from '../../hooks/useSyncClock.ts';
import { CUE_CROSSFADE, pickMotion } from './playerMotion.ts';

interface LiveCaptionBandProps {
  cues: SubtitleCue[];
  syncNudgeMs: number;
  nudgeOpen: boolean;
  onToggleNudge: () => void;
  onCloseNudge: () => void;
  onNudge: (nextMs: number) => void;
  onOpenTranscript: () => void;
  onWakeHud: () => void;
}

const MAX_NUDGE_MS = 1500;

/**
 * Isolated 6 Hz `useSyncClock` consumer so active live captions never re-render the rest of NowPlayingView.
 * - Uses O(log n) `findActiveCueIndex()` directly
 * - Non-button scrollable wrapper (TalkBack-friendly + distinguishes drag-scroll from tap-to-open-transcript)
 * - Inline sync-offset control swap (zero `-top-14` clipping, zero active-cue overlap, zero gap click-leaks)
 */
export function LiveCaptionBand({
  cues,
  syncNudgeMs,
  nudgeOpen,
  onToggleNudge,
  onCloseNudge,
  onNudge,
  onOpenTranscript,
  onWakeHud
}: LiveCaptionBandProps) {
  const reducedMotion = useReducedMotion();
  const syncPosMs = useSyncClock(true);
  const tapStartRef = useRef<{ x: number; y: number; scrollTop: number } | null>(null);

  const activeIdx = cues.length > 0 ? findActiveCueIndex(cues, syncPosMs) : -1;
  const activeCue = activeIdx >= 0 ? cues[activeIdx] : null;
  const prevCue = activeIdx > 0 ? cues[activeIdx - 1] : null;
  const nextCue = activeIdx >= 0 && activeIdx + 1 < cues.length ? cues[activeIdx + 1] : null;
  const formattedOffset =
    syncNudgeMs === 0
      ? 'Sync'
      : `${syncNudgeMs > 0 ? '+' : ''}${(syncNudgeMs / 1000).toFixed(2).replace(/\.?0+$/, '')}s`;

  // Close inline nudge controls cleanly on Escape or Android hardware Back before minimizing NowPlayingView
  useEffect(() => {
    if (!nudgeOpen) return;
    const removeBack = pushBackInterceptor(() => {
      onCloseNudge();
      return true;
    });
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopImmediatePropagation();
        onCloseNudge();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      removeBack();
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [nudgeOpen, onCloseNudge]);

  return (
    <div
      className="relative flex h-full w-full flex-col items-center justify-center px-1"
      aria-live="off"
    >
      {cues.length === 0 ? (
        <button
          type="button"
          onClick={onOpenTranscript}
          className="liquid-glass flex max-h-full min-h-[76px] w-full flex-col items-center justify-center gap-1 rounded-[24px] px-5 py-4 text-center transition active:scale-[0.99]"
        >
          <p className="font-display text-[18px] leading-snug font-semibold text-[var(--ink-primary)]">
            No captions loaded yet
          </p>
          <p className="text-[12px] font-medium text-[var(--ink-secondary)]">
            Tap to import .srt or generate on-device
          </p>
        </button>
      ) : (
        <div className="liquid-glass flex h-full w-full flex-col items-center justify-between gap-1.5 rounded-[26px] px-4 py-3 text-center">
          <div
            role="button"
            tabIndex={0}
            aria-label="Live caption — tap for full transcript"
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onWakeHud();
                onOpenTranscript();
              }
            }}
            onPointerDown={(e) => {
              onWakeHud();
              tapStartRef.current = { x: e.clientX, y: e.clientY, scrollTop: e.currentTarget.scrollTop };
            }}
            onPointerUp={(e) => {
              const start = tapStartRef.current;
              tapStartRef.current = null;
              if (!start) return;
              const moved = Math.hypot(e.clientX - start.x, e.clientY - start.y);
              const scrolled = Math.abs(e.currentTarget.scrollTop - start.scrollTop);
              if (moved < 8 && scrolled < 4) {
                onOpenTranscript();
              }
            }}
            onPointerCancel={() => {
              tapStartRef.current = null;
            }}
            className="no-scrollbar flex min-h-0 w-full flex-1 cursor-pointer flex-col items-center overflow-y-auto px-1 py-1 text-center"
          >
            <div className="my-auto flex w-full flex-col items-center gap-2">
              <p
                aria-hidden={!prevCue || undefined}
                className="font-display w-full shrink-0 truncate py-0.5 text-[13.5px] leading-[1.5] text-[var(--ink-tertiary)]/65"
              >
                {prevCue ? prevCue.text : '\u00A0'}
              </p>
              <AnimatePresence mode="wait" initial={false}>
                <motion.p
                  key={activeCue ? `${activeCue.index}-${activeCue.startMs}` : 'between'}
                  initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -6 }}
                  transition={pickMotion(CUE_CROSSFADE, reducedMotion)}
                  className="font-display w-full shrink-0 pb-0.5 text-[clamp(16px,4.6vw,19.5px)] leading-[1.42] font-semibold break-words text-[var(--ink-primary)]"
                >
                  {activeCue ? activeCue.text : 'Listening between cues…'}
                </motion.p>
              </AnimatePresence>
              <p
                aria-hidden={!nextCue || undefined}
                className="font-display w-full shrink-0 truncate py-0.5 text-[13.5px] leading-[1.5] text-[var(--ink-tertiary)]/65"
              >
                {nextCue ? nextCue.text : '\u00A0'}
              </p>
            </div>
          </div>

          {/* Inline sync-offset row (zero -top-14 clipping, zero overlap over active cue) */}
          <div
            className="flex min-h-[44px] w-full shrink-0 items-center justify-center"
            onClick={(e) => e.stopPropagation()}
          >
            {nudgeOpen ? (
              <div className="flex items-center gap-1.5 rounded-full bg-[var(--surface-sunken)] p-1">
                <button
                  type="button"
                  disabled={syncNudgeMs <= -MAX_NUDGE_MS}
                  onClick={() => onNudge(syncNudgeMs - 250)}
                  aria-label="Captions 0.25 seconds earlier"
                  className="font-mono-num min-h-[44px] min-w-[60px] rounded-full bg-[var(--surface-elevated)] px-2.5 text-[11.5px] font-semibold text-[var(--ink-primary)] transition active:scale-95 disabled:opacity-35"
                >
                  −0.25s
                </button>
                <button
                  type="button"
                  onClick={() => onNudge(0)}
                  aria-label={`Reset caption sync offset, currently ${formattedOffset}`}
                  className="font-mono-num min-h-[44px] min-w-[48px] rounded-full px-2 text-[11.5px] font-semibold text-[var(--accent)] transition active:scale-95"
                >
                  0s
                </button>
                <button
                  type="button"
                  disabled={syncNudgeMs >= MAX_NUDGE_MS}
                  onClick={() => onNudge(syncNudgeMs + 250)}
                  aria-label="Captions 0.25 seconds later"
                  className="font-mono-num min-h-[44px] min-w-[60px] rounded-full bg-[var(--surface-elevated)] px-2.5 text-[11.5px] font-semibold text-[var(--ink-primary)] transition active:scale-95 disabled:opacity-35"
                >
                  +0.25s
                </button>
                <button
                  type="button"
                  onClick={onCloseNudge}
                  aria-label="Done adjusting caption sync"
                  className="flex h-11 w-11 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--accent-ink)] transition active:scale-95"
                >
                  <Check className="h-4 w-4 shrink-0" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={onToggleNudge}
                aria-expanded="false"
                aria-label={`Adjust caption sync offset, currently ${formattedOffset}`}
                className={`font-mono-num inline-flex min-h-[44px] items-center gap-1.5 rounded-full px-4 text-[11.5px] font-semibold transition active:scale-95 ${
                  syncNudgeMs !== 0
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'bg-[var(--surface-sunken)] text-[var(--ink-secondary)]'
                }`}
              >
                <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" />
                {formattedOffset}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
