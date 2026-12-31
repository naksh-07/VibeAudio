import { useEffect, useRef } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { findActiveCueIndex, type SubtitleCue } from '@vibeaudio/core';
import { Check, Download, Loader2, SlidersHorizontal, Sparkles, X } from 'lucide-react';
import { pushBackInterceptor } from '../../domain/back-interceptor.ts';
import { useSyncClock } from '../../hooks/useSyncClock.ts';
import { CUE_CROSSFADE, pickMotion } from './playerMotion.ts';

type AutoCcPhase = 'idle' | 'checking' | 'downloading_audio' | 'needs_model' | 'downloading_model' | 'generating' | 'error';

interface LiveCaptionBandProps {
  cues: SubtitleCue[];
  isPlaying: boolean;
  syncNudgeMs: number;
  nudgeOpen: boolean;
  autoCcPhase?: AutoCcPhase;
  autoCcMessage?: string;
  autoCcDownloadPct?: number;
  autoCcRecommendedPackId?: string | null;
  onQuickDownloadModel?: (packId: string) => void;
  onCancelAutoCc?: () => void;
  onRetryAutoCc?: () => void;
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
  isPlaying,
  syncNudgeMs,
  nudgeOpen,
  autoCcPhase = 'idle',
  autoCcMessage = '',
  autoCcDownloadPct = 0,
  autoCcRecommendedPackId = null,
  onQuickDownloadModel,
  onCancelAutoCc,
  onRetryAutoCc,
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
  const beforeFirstCue = cues.length > 0 && syncPosMs < cues[0].startMs;
  const pastLastCue = cues.length > 0 && syncPosMs > cues[cues.length - 1].endMs;
  const isAutoExtending =
    autoCcPhase === 'checking' ||
    autoCcPhase === 'downloading_audio' ||
    autoCcPhase === 'downloading_model' ||
    autoCcPhase === 'generating';
  const formattedOffset =
    syncNudgeMs === 0
      ? 'Sync'
      : `${syncNudgeMs > 0 ? '+' : ''}${(syncNudgeMs / 1000).toFixed(2).replace(/\.?0+$/, '')}s`;

  // Close inline nudge controls cleanly on Escape or Android hardware Back before minimizing NowPlayingView
  // (App.tsx owns the centralized Escape / Back z-order and delegates to runBackInterceptor('player').)
  useEffect(() => {
    if (!nudgeOpen) return;
    return pushBackInterceptor(() => {
      onCloseNudge();
      return true;
    }, 'player');
  }, [nudgeOpen, onCloseNudge]);

  return (
    <div
      className="relative flex h-full w-full flex-col items-center justify-center px-1"
      aria-live="off"
    >
      {cues.length === 0 ? (
        autoCcPhase === 'downloading_audio' || autoCcPhase === 'downloading_model' || autoCcPhase === 'checking' || autoCcPhase === 'generating' ? (
          <div className="liquid-glass flex max-h-full min-h-[156px] w-full flex-col items-center justify-center gap-3 rounded-[26px] px-5 py-5 text-center">
            <div className="flex h-11 w-11 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent)]">
              <Loader2 className="h-5 w-5 animate-spin" />
            </div>
            <div className="flex flex-col gap-1">
              <p className="font-display text-[17.5px] leading-snug font-semibold text-[var(--ink-primary)]">
                {autoCcPhase === 'downloading_audio'
                  ? 'Downloading chapter for captions'
                  : autoCcPhase === 'downloading_model'
                    ? 'Downloading speech pack'
                    : autoCcPhase === 'generating'
                      ? 'Generating live captions…'
                      : 'Checking captions…'}
              </p>
              {autoCcMessage && (
                <p className="text-[12px] font-medium text-[var(--ink-secondary)]">{autoCcMessage}</p>
              )}
            </div>
            {(autoCcPhase === 'downloading_audio' || autoCcPhase === 'downloading_model') && (
              <div className="h-1.5 w-full max-w-[220px] overflow-hidden rounded-full bg-[var(--surface-sunken)]">
                <div
                  className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-200"
                  style={{ width: `${Math.max(4, autoCcDownloadPct)}%` }}
                />
              </div>
            )}
            <div className="flex items-center gap-2 pt-0.5">
              {onCancelAutoCc && (
                <button
                  type="button"
                  onClick={onCancelAutoCc}
                  className="inline-flex min-h-[44px] items-center gap-1 rounded-full bg-[var(--surface-sunken)] px-4 text-[12px] font-semibold text-[var(--ink-primary)] transition active:scale-95"
                >
                  <X className="h-3.5 w-3.5 shrink-0" /> Cancel
                </button>
              )}
              <button
                type="button"
                onClick={onOpenTranscript}
                className="min-h-[44px] rounded-full px-3 text-[12px] font-semibold text-[var(--ink-secondary)] transition active:text-[var(--accent)]"
              >
                Open Transcript
              </button>
            </div>
          </div>
        ) : autoCcPhase === 'needs_model' && autoCcRecommendedPackId && onQuickDownloadModel ? (
          <div className="liquid-glass flex max-h-full min-h-[156px] w-full flex-col items-center justify-center gap-2.5 rounded-[26px] px-5 py-5 text-center">
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent)]">
              <Sparkles className="h-5 w-5" />
            </div>
            <p className="font-display text-[17.5px] leading-snug font-semibold text-[var(--ink-primary)]">
              One-time speech pack needed
            </p>
            <p className="max-w-[260px] text-[12px] leading-snug text-[var(--ink-secondary)]">
              {autoCcMessage || 'Download an offline speech pack once — then CC auto-generates with 1 tap.'}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => onQuickDownloadModel(autoCcRecommendedPackId)}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full bg-[var(--accent)] px-4 text-[12px] font-semibold text-[var(--accent-ink)] shadow-[0_6px_18px_var(--accent-glow)] transition active:scale-95"
              >
                <Download className="h-4 w-4 shrink-0" />
                {autoCcRecommendedPackId === 'indic-conformer-hi' ? 'Hindi Pack (188 MB)' : 'Whisper Base (153 MB)'}
              </button>
              <button
                type="button"
                onClick={onOpenTranscript}
                className="min-h-[44px] rounded-full bg-[var(--surface-sunken)] px-4 text-[12px] font-semibold text-[var(--ink-primary)] transition active:scale-95"
              >
                Import .srt
              </button>
            </div>
          </div>
        ) : autoCcPhase === 'error' ? (
          <div className="liquid-glass flex max-h-full min-h-[156px] w-full flex-col items-center justify-center gap-2.5 rounded-[26px] px-5 py-5 text-center">
            <p className="font-display text-[17px] leading-snug font-semibold text-[var(--ink-primary)]">
              Couldn&apos;t start live captions
            </p>
            <p className="max-w-[260px] text-[12px] text-[var(--danger)]">{autoCcMessage}</p>
            <div className="flex items-center gap-2 pt-1">
              {onRetryAutoCc && (
                <button
                  type="button"
                  onClick={onRetryAutoCc}
                  className="min-h-[44px] rounded-full bg-[var(--accent)] px-4 text-[12px] font-semibold text-[var(--accent-ink)]"
                >
                  Retry
                </button>
              )}
              <button
                type="button"
                onClick={onOpenTranscript}
                className="min-h-[44px] rounded-full bg-[var(--surface-sunken)] px-4 text-[12px] font-semibold text-[var(--ink-primary)]"
              >
                Subtitles &amp; AI
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={onOpenTranscript}
            className="liquid-glass flex max-h-full min-h-[156px] w-full flex-col items-center justify-center gap-2 rounded-[26px] px-5 py-5 text-center transition active:scale-[0.99]"
          >
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent)]">
              <Sparkles className="h-5 w-5" />
            </div>
            <p className="font-display text-[18px] leading-snug font-semibold text-[var(--ink-primary)]">
              No captions loaded yet
            </p>
            <p className="max-w-[250px] text-[12px] font-medium text-[var(--ink-secondary)]">
              Tap to import .srt or generate offline captions
            </p>
          </button>
        )
      ) : (
        <div className="flex h-full w-full flex-col items-center justify-between gap-1 px-2 py-1 text-center">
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
            style={{
              maskImage: 'linear-gradient(180deg, transparent 0%, #000 18%, #000 82%, transparent 100%)',
              WebkitMaskImage: 'linear-gradient(180deg, transparent 0%, #000 18%, #000 82%, transparent 100%)'
            }}
            className="no-scrollbar flex min-h-0 w-full flex-1 cursor-pointer flex-col items-center overflow-y-auto px-2 py-4 text-center"
          >
            <div className="my-auto flex w-full max-w-[360px] flex-col items-center gap-3">
              <p
                aria-hidden={!prevCue || undefined}
                className="font-display line-clamp-2 w-full shrink-0 text-[14px] leading-[1.45] text-[var(--ink-tertiary)]/55"
              >
                {prevCue ? prevCue.text : '\u00A0'}
              </p>
              <AnimatePresence mode="wait" initial={false}>
                <motion.p
                  key={
                    activeCue
                      ? `${activeCue.index}-${activeCue.startMs}`
                      : pastLastCue
                        ? 'past-end'
                        : beforeFirstCue
                          ? 'before-start'
                          : 'between'
                  }
                  initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -6 }}
                  transition={pickMotion(CUE_CROSSFADE, reducedMotion)}
                  className="font-display w-full shrink-0 text-[clamp(19.5px,5.2vw,23.5px)] leading-[1.35] font-semibold tracking-[-0.01em] break-words text-[var(--ink-primary)]"
                >
                  {activeCue
                    ? activeCue.text
                    : pastLastCue
                      ? isAutoExtending
                        ? autoCcPhase === 'downloading_model' && autoCcDownloadPct > 0
                          ? `Downloading speech model… ${Math.round(autoCcDownloadPct)}%`
                          : 'Extending captions…'
                        : `End of captions (${cues.length} cues)`
                      : isPlaying
                        ? beforeFirstCue
                          ? 'Captions start shortly…'
                          : 'Listening between cues…'
                        : beforeFirstCue
                          ? 'Ready — press Play for captions'
                          : 'Paused between captions'}
                </motion.p>
              </AnimatePresence>
              {pastLastCue && !isAutoExtending && onRetryAutoCc && (
                <button
                  type="button"
                  onPointerDown={(e) => e.stopPropagation()}
                  onPointerUp={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    onRetryAutoCc();
                  }}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full bg-[var(--accent-soft)] px-4 text-[12.5px] font-semibold text-[var(--accent)] transition active:scale-95"
                >
                  <Sparkles className="h-3.5 w-3.5 shrink-0" />
                  Generate more
                </button>
              )}
              {pastLastCue && isAutoExtending && (
                <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[var(--ink-secondary)]">
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--accent)]" />
                  {autoCcMessage || 'Auto-captions running ahead…'}
                </span>
              )}
              <p
                aria-hidden={!nextCue || undefined}
                className="font-display line-clamp-2 w-full shrink-0 text-[14px] leading-[1.45] text-[var(--ink-tertiary)]/55"
              >
                {nextCue ? nextCue.text : '\u00A0'}
              </p>
            </div>
          </div>

          {/* Slim micro sync-offset control (44px tap target intact, frameless editorial balance) */}
          <div
            className="flex min-h-[44px] w-full shrink-0 items-center justify-center"
            onClick={(e) => e.stopPropagation()}
          >
            {nudgeOpen ? (
              <div className="liquid-glass flex items-center gap-1 rounded-full p-1">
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
                className="-my-1 inline-flex min-h-[44px] items-center justify-center px-2 transition active:scale-95"
              >
                <span
                  className={`font-mono-num inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] leading-none font-semibold ${
                    syncNudgeMs !== 0
                      ? 'border-[var(--accent)]/35 bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'border-[var(--hairline)] bg-[var(--surface-elevated)] text-[var(--ink-secondary)]'
                  }`}
                >
                  <SlidersHorizontal className="h-3 w-3 shrink-0" />
                  {formattedOffset}
                </span>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
