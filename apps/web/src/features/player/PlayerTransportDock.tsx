import { motion, useReducedMotion } from 'framer-motion';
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
  playableChapterCount: number;
  chapterIndex: number;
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
  onWakeHud: () => void;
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
 * - Precision RulerScrubber (speed suffix suppressed to eliminate duplicates)
 * - Transport row with signature gold Play/Pause button + radial glow halo (zero CSS blur filter)
 * - Calm 4-pill ceramic `.liquid-glass` dock (`Sleep · CC · Ask · Mark`)
 * - Quiet swipe/tap `ToolsTray` handle (`1× · Tools ▲` — no duplicate chapter label)
 */
export function PlayerTransportDock({
  positionMs,
  durationMs,
  playbackSpeed,
  chapterCount,
  playableChapterCount,
  chapterIndex,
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
  onWakeHud,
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
    onTap: () => {
      onWakeHud();
      onSkipBy(-effects.skipBackSec);
    },
    onHold: () => {
      onWakeHud();
      onSkipBy(-effects.skipBigBackSec);
    }
  });
  const fwdHandlers = useLongPress({
    disabled: controlsLocked,
    onTap: () => {
      onWakeHud();
      onSkipBy(effects.skipForwardSec);
    },
    onHold: () => {
      onWakeHud();
      onSkipBy(effects.skipBigForwardSec);
    }
  });
  const ccHandlers = useLongPress({
    onTap: () => {
      onWakeHud();
      onToggleCc();
    },
    onHold: () => {
      onWakeHud();
      onOpenTranscript();
    }
  });
  const markHandlers = useLongPress({
    disabled: controlsLocked,
    onTap: () => {
      onWakeHud();
      onQuickBookmark();
    },
    onHold: () => {
      onWakeHud();
      onEditBookmark();
    }
  });

  const speedLabel = `${playbackSpeed.toFixed(2).replace(/\.?0+$/, '')}×`;
  const canNext = chapterIndex < playableChapterCount - 1;

  return (
    <div className="va-player-dock relative z-10 mx-auto flex w-full max-w-[440px] shrink-0 flex-col gap-2">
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
        onSeek={(ms) => {
          onWakeHud();
          onSeek(ms);
        }}
        onCycleReadout={() => {
          onWakeHud();
          onCycleReadout();
        }}
        onScrubbingChange={onScrubbingChange}
      />

      {/* Core Transport Deck */}
      <div className="flex items-center justify-between px-1">
        <motion.button
          type="button"
          onClick={() => {
            onWakeHud();
            onPrevChapter();
          }}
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
          className="flex h-14 w-14 select-none flex-col items-center justify-center rounded-full text-[var(--ink-primary)] transition active:scale-88 disabled:opacity-25"
          aria-label={`Rewind ${effects.skipBackSec}s (hold for ${effects.skipBigBackSec}s)`}
        >
          <RotateCcw className="h-6 w-6" />
          <span className="font-mono-num text-[11px] font-bold">{effects.skipBackSec}</span>
        </button>

        <div className="relative flex items-center justify-center">
          {isPlaying && (
            <span
              aria-hidden="true"
              className="play-halo-active pointer-events-none absolute h-[108px] w-[108px] rounded-full"
              style={{
                background: 'radial-gradient(circle, var(--accent-glow) 0%, transparent 70%)'
              }}
            />
          )}
          <button
            type="button"
            onClick={() => {
              Haptics.impact({ style: ImpactStyle.Medium }).catch(() => {});
              onTogglePlayPause();
            }}
            className="va-player-play-btn relative flex h-[76px] w-[76px] items-center justify-center rounded-full text-[var(--accent-ink)] shadow-[0_16px_38px_var(--accent-glow)] transition active:scale-92"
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
          className="flex h-14 w-14 select-none flex-col items-center justify-center rounded-full text-[var(--ink-primary)] transition active:scale-88 disabled:opacity-25"
          aria-label={`Forward ${effects.skipForwardSec}s (hold for ${effects.skipBigForwardSec}s)`}
        >
          <RotateCw className="h-6 w-6" />
          <span className="font-mono-num text-[11px] font-bold">{effects.skipForwardSec}</span>
        </button>

        <motion.button
          type="button"
          onClick={() => {
            onWakeHud();
            onNextChapter();
          }}
          disabled={controlsLocked || !canNext}
          animate={{ opacity: controlsLocked || !canNext ? 0.25 : secondaryOpacity }}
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
          onClick={() => {
            onWakeHud();
            onOpenSleep();
          }}
          className={`flex min-h-[48px] flex-col items-center justify-center gap-0.5 rounded-full px-1 text-[11.5px] font-semibold transition active:bg-[var(--accent-soft)] ${
            sleepActive ? 'text-[var(--accent)]' : 'text-[var(--ink-primary)]'
          }`}
          aria-label={sleepActive ? `Sleep timer, ${sleepLabel}` : 'Sleep timer'}
        >
          <Moon className="h-4 w-4 shrink-0" />
          <span className="font-mono-num max-w-full truncate leading-none">{sleepLabel}</span>
        </button>

        <button
          type="button"
          {...ccHandlers}
          aria-pressed={subtitleOverlayOpen}
          aria-label="Toggle live captions (hold for full transcript)"
          className={`flex min-h-[48px] select-none flex-col items-center justify-center gap-0.5 rounded-full px-1 text-[11.5px] font-semibold transition active:bg-[var(--accent-soft)] ${
            subtitleOverlayOpen
              ? 'bg-[var(--accent-soft)] text-[var(--accent)] ring-1 ring-[var(--accent)]/40'
              : 'text-[var(--ink-primary)]'
          }`}
        >
          <Captions aria-hidden="true" className="h-4 w-4 shrink-0" />
          <span aria-hidden="true" className="max-w-full truncate leading-none">{subLangLabel}</span>
        </button>

        <button
          type="button"
          onClick={() => {
            onWakeHud();
            onOpenAsk();
          }}
          className="flex min-h-[48px] flex-col items-center justify-center gap-0.5 rounded-full px-1 text-[11.5px] font-semibold text-[var(--accent)] transition active:bg-[var(--accent-soft)]"
          aria-label="Ask Book spoiler-free AI search"
        >
          <Sparkles className="h-4 w-4 shrink-0" />
          <span className="max-w-full truncate leading-none">Ask</span>
        </button>

        <button
          type="button"
          disabled={controlsLocked}
          {...markHandlers}
          aria-label="Quick bookmark (hold to edit or make quote card)"
          className="flex min-h-[48px] select-none flex-col items-center justify-center gap-0.5 rounded-full px-1 text-[11.5px] font-semibold text-[var(--ink-primary)] transition active:bg-[var(--accent-soft)] disabled:opacity-35"
        >
          <Bookmark className="h-4 w-4 shrink-0" />
          <span className="max-w-full truncate leading-none">Mark</span>
        </button>
      </motion.div>

      {/* Quiet Swipe/Tap Tools Handle (single speed readout + secondary tools — zero chapter duplicate) */}
      <motion.button
        type="button"
        onClick={onOpenTray}
        animate={{ opacity: secondaryOpacity }}
        transition={dimTransition}
        aria-expanded={trayOpen}
        aria-controls="va-player-tools-tray"
        className="mx-auto flex min-h-[44px] items-center justify-center gap-2 rounded-full px-5 text-[12px] font-medium text-[var(--ink-secondary)] transition active:text-[var(--accent)]"
      >
        <span className="inline-flex items-center gap-1.5">
          {effects.voiceBoost && <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-[var(--accent)]" />}
          <span className="font-mono-num font-semibold text-[var(--ink-primary)]">{speedLabel}</span>
        </span>
        <span aria-hidden="true" className="text-[var(--ink-tertiary)]">·</span>
        <span className="inline-flex items-center gap-0.5 font-semibold">
          Tools <ChevronUp className="h-3.5 w-3.5 shrink-0" />
        </span>
      </motion.button>
    </div>
  );
}
