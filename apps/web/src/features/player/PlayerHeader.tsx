import { motion, useReducedMotion, type DragControls } from 'framer-motion';
import { ChevronDown, Languages, Lock, MoreHorizontal } from 'lucide-react';
import { EFFECT_CALM_DIM, EFFECT_WAKE, pickMotion } from './playerMotion.ts';

interface PlayerHeaderProps {
  controlsLocked: boolean;
  isDimmed: boolean;
  hasBilingualAudio?: boolean;
  isAudioEn?: boolean;
  trayOpen?: boolean;
  dragControls: DragControls;
  scrubbing: boolean;
  onMinimize: () => void;
  onUnlock: () => void;
  onSwitchLanguage?: () => void;
  onOpenDetails: () => void;
}

/**
 * Keeps VibeAudio's signature round ceramic `.liquid-glass` top controls (v / conditional Lock / HI|EN / ...).
 * Removes the duplicate `NOW LISTENING` pill and hides Lock until actually locked (also toggleable inside ToolsTray).
 */
export function PlayerHeader({
  controlsLocked,
  isDimmed,
  hasBilingualAudio = false,
  isAudioEn = false,
  trayOpen = false,
  dragControls,
  scrubbing,
  onMinimize,
  onUnlock,
  onSwitchLanguage,
  onOpenDetails
}: PlayerHeaderProps) {
  const reducedMotion = useReducedMotion();
  const opacityTransition = pickMotion(isDimmed ? EFFECT_CALM_DIM : EFFECT_WAKE, reducedMotion);

  return (
    <div
      className="relative z-10 mx-auto w-full max-w-[440px] shrink-0 touch-none"
      onPointerDown={(e) => {
        if (!scrubbing && !(e.target as HTMLElement).closest('button')) {
          dragControls.start(e);
        }
      }}
    >
      <div aria-hidden="true" className="mx-auto mb-2.5 h-[4px] w-10 rounded-full bg-[var(--ink-tertiary)]/35" />
      <header className="flex items-center justify-between gap-2">
        <motion.button
          type="button"
          onClick={onMinimize}
          animate={{ opacity: isDimmed ? 0.5 : 1 }}
          transition={opacityTransition}
          className="liquid-glass flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-[var(--ink-primary)] transition active:scale-90"
          aria-label="Minimize player"
        >
          <ChevronDown className="h-5 w-5" />
        </motion.button>

        <div className="flex shrink-0 items-center gap-2">
          {controlsLocked && (
            <button
              type="button"
              onClick={onUnlock}
              className="liquid-glass inline-flex min-h-[48px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-2 text-[12px] font-semibold text-[var(--accent)] ring-1 ring-[var(--accent)]/50 transition active:scale-95"
              aria-label="Unlock seek and bookmark controls"
              aria-pressed="true"
            >
              <Lock className="h-4 w-4 shrink-0" /> Locked
            </button>
          )}
          {hasBilingualAudio && onSwitchLanguage && (
            <motion.button
              type="button"
              onClick={onSwitchLanguage}
              animate={{ opacity: isDimmed ? 0.5 : 1 }}
              transition={opacityTransition}
              aria-label={isAudioEn ? 'Switch audio to Hindi' : 'Switch audio to English'}
              className="liquid-glass inline-flex h-12 shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-3.5 text-[12px] font-semibold text-[var(--ink-primary)] transition active:scale-95"
            >
              <Languages className="h-4 w-4 shrink-0 text-[var(--accent)]" />
              <span>{isAudioEn ? 'EN' : 'हि'}</span>
            </motion.button>
          )}
          <motion.button
            type="button"
            onClick={onOpenDetails}
            animate={{ opacity: isDimmed ? 0.5 : 1 }}
            transition={opacityTransition}
            aria-expanded={trayOpen}
            aria-controls="va-player-tools-tray"
            className="liquid-glass flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-[var(--ink-primary)] transition active:scale-90"
            aria-label="Player tools and book details"
          >
            <MoreHorizontal className="h-5 w-5" />
          </motion.button>
        </div>
      </header>
    </div>
  );
}
