import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import type { AudioEffectsConfig, PerBookRules, ProgressReadoutMode } from '@vibeaudio/core';
import {
  Bookmark,
  Captions,
  ChevronUp,
  Moon,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  SkipBack,
  SkipForward,
  Sparkles
} from 'lucide-react';
import { RulerScrubber } from '../../components/RulerScrubber.tsx';
import { EFFECT_CALM_DIM, EFFECT_WAKE, pickMotion } from './playerMotion.ts';
import { useLongPress } from './useLongPress.ts';

interface PlayerTransportDockProps {
  positionMs: number;
  durationMs: number;
  playbackSpeed: number;
  chapterCount: number;
  chapterIndex: number;
  chapterShortLabel: string;
  readoutMode: ProgressReadoutMode;
  bookElapsedMs?: number;
  bookTotalMs?: number;
  bookmarkPositionsMs: number[];
  effects: AudioEffectsConfig;
  rules?: PerBookRules;
  isPlaying: boolean;
  controlsLocked: boolean;
  subtitleOverlayOpen: boolean;
  subLangLabel: string;
  sleepActive: boolean;
  sleepLabel: string;
  isDimmed: boolean;
  dockOpacity: number;
  secondaryOpacity: number;
  trayOpen: boolean;
  autoRewindBanner: { rewindSec: number } | null;
  onUndoAutoRewind: () => void;
  onSeek: (ms: number) => void;
  onCycleReadout: () => void;
  onScrubbingChange: (active: boolean) => void;
  onPrevChapter: () => void;
  onNextChapter: () => void;
  onSkipBy: (sec: number) => void;
  onTogglePlayPause: () => void;
  onOpenSleep: () => void;
  onToggleCc: () => void;
  onOpenTranscript: () => void;
  onOpenAsk: () => void;
  onQuickBookmark: () => void;
  onEditBookmark: () => void;
  onOpenTray: () => void;
}

/**
 * Spatial-invariant bottom deck (`0px` vertical shift across PAUSED / PLAYING_CALM / CC_IMMERSION):
 * - Floating auto-rewind undo snackbar (absolute, never pushes layout)
 * - Precision RulerScrubber (speed suffix suppressed to eliminate duplicates)
 * - Transport row with signature gold Play/Pause button
 * - Calm 4-pill ceramic `.liquid-glass` dock (`Sleep · CC · Ask · Mark`)
 * - Quiet swipe/tap `ToolsTray` handle (`1× · Ch 6 · Tools ▲`)
 */
export function PlayerTransportDock({
  positionMs,
  durationMs,
  playbackSpeed,
  chapterCount,
  chapterIndex,
  chapterShortLabel,
  readoutMode,
  bookElapsedMs,
  bookTotalMs,
  bookmarkPositionsMs,
  effects,
  rules,
  isPlaying,
  controlsLocked,
  subtitleOverlayOpen,
  subLangLabel,
  sleepActive,
  sleepLabel,
  isDimmed,
  dockOpacity,
  secondaryOpacity,
  trayOpen,
  autoRewindBanner,
  onUndoAutoRewind,
  onSeek,
  onCycleReadout,
  onScrubbingChange,
  onPrevChapter,
  onNextChapter,
  onSkipBy,
  onTogglePlayPause,
  onOpenSleep,
  onToggleCc,
  onOpenTranscript,
  onOpenAsk,
  onQuickBookmark,
  onEditBookmark,
  onOpenTray
}: PlayerTransportDockProps) {
  const reducedMotion = useReducedMotion();
  const dimTransition = pickMotion(isDimmed ? EFFECT_CALM_DIM : EFFECT_WAKE, reducedMotion);

  const rewHandlers = useLongPress({
    disabled: controlsLocked,
    onTap: () => onSkipBy(-effects.skipBackSec),
    onHold: () => onSkipBy(-effects.skipBigBackSec)
  });
  const fwdHandlers = useLongPress({
    disabled: controlsLocked,
    onTap: () => onSkipBy(effects.skipForwardSec),
    onHold: () => onSkipBy(effects.skipBigForwardSec)
  });
  const ccHandlers = useLongPress({
    onTap: onToggleCc,
    onHold: onOpenTranscript
  });
  const markHandlers = useLongPress({
    disabled: controlsLocked,
    onTap: onQuickBookmark,
    onHold: onEditBookmark
  });

  const speedLabel = `${playbackSpeed.toFixed(2).replace(/\.?0+$/, '')}×`;

  return (
    <div className="relative z-10 mx-auto flex w-full max-w-[440px] shrink-0 flex-col gap-2.5">
      {/* Absolute-positioned auto-rewind undo pill (zero vertical layout shift) */}
      <AnimatePresence>
        {autoRewindBanner && (
          <motion.div
            initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 6 }}
            transition={pickMotion(EFFECT_WAKE, reducedMotion)}
            className="liquid-glass absolute -top-11 left-1/2 z-20 inline-flex -translate-x-1/2 items-center gap-2 rounded-full px-3.5 py-1.5 text-[11.5px] font-semibold whitespace-nowrap text-[var(--accent)]"
          >
            <span>Rewound {autoRewindBanner.rewindSec}s</span>
            <button type="button" onClick={onUndoAutoRewind} className="font-bold underline">
              Undo
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      <RulerScrubber
        positionMs={positionMs}
        durationMs={durationMs}
        playbackSpeed={playbackSpeed}
        chapterCount={chapterCount}
        chapterIndex={chapterIndex}
        readoutMode={readoutMode}
        bookElapsedMs={bookElapsedMs}
        bookTotalMs={bookTotalMs}
        bookmarkPositionsMs={bookmarkPositionsMs}
        skipIntroSec={rules?.skipIntroSec}
        skipOutroSec={rules?.skipOutroSec}
        disabled={controlsLocked}
        includeSpeed={false}
        onSeek={onSeek}
        onCycleReadout={onCycleReadout}
        onScrubbingChange={onScrubbingChange}
      />

      {/* Core Transport Deck */}
      <div className="flex items-center justify-between px-1">
        <motion.button
          type="button"
          onClick={onPrevChapter}
          disabled={controlsLocked || chapterIndex === 0}
          animate={{ opacity: controlsLocked || chapterIndex === 0 ? 0.25 : secondaryOpacity }}
          transition={dimTransition}
          className="flex h-12 w-12 items-center justify-center rounded-full text-[var(--ink-secondary)] transition active:scale-90"
          aria-label="Previous chapter"
        >
          <SkipBack className="h-6 w-6" />
        </motion.button>

        <button
          type="button"
          disabled={controlsLocked}
          {...rewHandlers}
          className="flex h-14 w-14 flex-col items-center justify-center rounded-full text-[var(--ink-primary)] transition active:scale-88 disabled:opacity-25"
          aria-label={`Rewind ${effects.skipBackSec}s (hold for ${effects.skipBigBackSec}s)`}
        >
          <RotateCcw className="h-6 w-6" />
          <span className="font-mono-num text-[10px] font-bold">{effects.skipBackSec}</span>
        </button>

        <div className="relative flex items-center justify-center">
          {isPlaying && (
            <span
              aria-hidden="true"
              className="play-halo-active pointer-events-none absolute h-[92px] w-[92px] rounded-full bg-[var(--accent-glow)] blur-md"
            />
          )}
          <button
            type="button"
            onClick={() => {
              Haptics.impact({ style: ImpactStyle.Medium }).catch(() => {});
              onTogglePlayPause();
            }}
            className="relative flex h-[76px] w-[76px] items-center justify-center rounded-full text-[var(--accent-ink)] shadow-[0_16px_38px_var(--accent-glow)] transition active:scale-92"
            style={{
              background: 'linear-gradient(145deg, var(--accent-2) 0%, var(--accent) 68%)'
            }}
            aria-label={isPlaying ? 'Pause playback' : 'Start playback'}
          >
            {isPlaying ? <Pause className="h-8 w-8 fill-current" /> : <Play className="ml-1 h-8 w-8 fill-current" />}
          </button>
        </div>

        <button
          type="button"
          disabled={controlsLocked}
          {...fwdHandlers}
          className="flex h-14 w-14 flex-col items-center justify-center rounded-full text-[var(--ink-primary)] transition active:scale-88 disabled:opacity-25"
          aria-label={`Forward ${effects.skipForwardSec}s (hold for ${effects.skipBigForwardSec}s)`}
        >
          <RotateCw className="h-6 w-6" />
          <span className="font-mono-num text-[10px] font-bold">{effects.skipForwardSec}</span>
        </button>

        <motion.button
          type="button"
          onClick={onNextChapter}
          disabled={controlsLocked || chapterIndex >= chapterCount - 1}
          animate={{ opacity: controlsLocked || chapterIndex >= chapterCount - 1 ? 0.25 : secondaryOpacity }}
          transition={dimTransition}
          className="flex h-12 w-12 items-center justify-center rounded-full text-[var(--ink-secondary)] transition active:scale-90"
          aria-label="Next chapter"
        >
          <SkipForward className="h-6 w-6" />
        </motion.button>
      </div>

      {/* Signature Ceramic Liquid-Glass 4-Pill Utility Dock (softly dims on play, always 1-tap live) */}
      <motion.div
        animate={{ opacity: dockOpacity }}
        transition={dimTransition}
        className="liquid-glass grid grid-cols-4 rounded-full p-1"
      >
        <button
          type="button"
          onClick={onOpenSleep}
          className={`flex h-12 flex-col items-center justify-center gap-0.5 rounded-full text-[11.5px] font-semibold transition active:bg-[var(--accent-soft)] ${
            sleepActive ? 'text-[var(--accent)]' : 'text-[var(--ink-primary)]'
          }`}
          aria-label={sleepActive ? `Sleep timer, ${sleepLabel}` : 'Sleep timer'}
        >
          <Moon className="h-4 w-4 shrink-0" />
          <span className="font-mono-num leading-none">{sleepLabel}</span>
        </button>

        <button
          type="button"
          {...ccHandlers}
          aria-pressed={subtitleOverlayOpen}
          aria-label="Toggle live captions (hold for full transcript)"
          className={`flex h-12 flex-col items-center justify-center gap-0.5 rounded-full text-[11.5px] font-semibold transition active:bg-[var(--accent-soft)] ${
            subtitleOverlayOpen
              ? 'bg-[var(--accent-soft)] text-[var(--accent)] ring-1 ring-[var(--accent)]/40'
              : 'text-[var(--ink-primary)]'
          }`}
        >
          <Captions className="h-4 w-4 shrink-0" />
          <span className="leading-none">{subLangLabel}</span>
        </button>

        <button
          type="button"
          onClick={onOpenAsk}
          className="flex h-12 flex-col items-center justify-center gap-0.5 rounded-full text-[11.5px] font-semibold text-[var(--accent)] transition active:bg-[var(--accent-soft)]"
          aria-label="Ask Book spoiler-free AI search"
        >
          <Sparkles className="h-4 w-4 shrink-0" />
          <span className="leading-none">Ask</span>
        </button>

        <button
          type="button"
          disabled={controlsLocked}
          {...markHandlers}
          aria-label="Quick bookmark (hold to edit or make quote card)"
          className="flex h-12 flex-col items-center justify-center gap-0.5 rounded-full text-[11.5px] font-semibold text-[var(--ink-primary)] transition active:bg-[var(--accent-soft)] disabled:opacity-35"
        >
          <Bookmark className="h-4 w-4 shrink-0" />
          <span className="leading-none">Mark</span>
        </button>
      </motion.div>

      {/* Quiet Swipe/Tap Tools Handle (single home for speed readout + secondary tools) */}
      <motion.button
        type="button"
        onClick={onOpenTray}
        animate={{ opacity: secondaryOpacity }}
        transition={dimTransition}
        aria-expanded={trayOpen}
        aria-controls="va-player-tools-tray"
        className="mx-auto flex min-h-[44px] items-center justify-center gap-2 rounded-full px-4 text-[12px] font-medium text-[var(--ink-secondary)] transition active:text-[var(--accent)]"
      >
        <span className="inline-flex items-center gap-1.5">
          {effects.voiceBoost && <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-[var(--accent)]" />}
          <span className="font-mono-num font-semibold text-[var(--ink-primary)]">{speedLabel}</span>
        </span>
        <span aria-hidden="true" className="text-[var(--ink-tertiary)]">·</span>
        <span className="max-w-[140px] truncate">{chapterShortLabel}</span>
        <span aria-hidden="true" className="text-[var(--ink-tertiary)]">·</span>
        <span className="inline-flex items-center gap-0.5 font-semibold">
          Tools <ChevronUp className="h-3.5 w-3.5 shrink-0" />
        </span>
      </motion.button>
    </div>
  );
}
