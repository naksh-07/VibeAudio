import { useEffect, useRef } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import {
  BookOpen,
  Car,
  Gauge,
  History,
  Info,
  Languages,
  List,
  Lock,
  Unlock,
  X
} from 'lucide-react';
import { TRAY_SHEET_SPRING, pickMotion } from './playerMotion.ts';

interface PlayerToolsTrayProps {
  open: boolean;
  playbackSpeed: number;
  voiceBoost: boolean;
  controlsLocked: boolean;
  hasBilingualAudio: boolean;
  isAudioEn: boolean;
  onClose: () => void;
  onOpenStudio: () => void;
  onOpenChapters: () => void;
  onOpenReader: () => void;
  onOpenDriveMode: () => void;
  onOpenHistory: () => void;
  onSwitchLanguage: () => void;
  onToggleLock: () => void;
  onOpenDetails: () => void;
}

/**
 * Swipe-up / tap clubbed tools overlay (`translate3d` GPU animation, zero layout shift).
 * Houses every secondary action moved off the calm main player surface:
 * Studio/Speed, Chapters·Files·Match, Read Ebook, Drive Mode, History, EN/हिंदी, Lock, Details.
 */
export function PlayerToolsTray({
  open,
  playbackSpeed,
  voiceBoost,
  controlsLocked,
  hasBilingualAudio,
  isAudioEn,
  onClose,
  onOpenStudio,
  onOpenChapters,
  onOpenReader,
  onOpenDriveMode,
  onOpenHistory,
  onSwitchLanguage,
  onToggleLock,
  onOpenDetails
}: PlayerToolsTrayProps) {
  const reducedMotion = useReducedMotion();
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const speedLabel = `${playbackSpeed.toFixed(2).replace(/\.?0+$/, '')}×`;

  useEffect(() => {
    if (open) {
      window.setTimeout(() => closeBtnRef.current?.focus(), 40);
    }
  }, [open]);

  const runAndClose = (fn: () => void) => {
    onClose();
    fn();
  };

  return (
    <AnimatePresence>
      {open && (
        <div
          className="fixed inset-0 z-[60] flex items-end justify-center"
          onClick={(e) => e.stopPropagation()}
        >
          <motion.button
            type="button"
            aria-label="Close tools drawer"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reducedMotion ? 0.01 : 0.18 }}
            onClick={onClose}
            className="absolute inset-0 bg-black/50"
          />

          <motion.div
            id="va-player-tools-tray"
            role="dialog"
            aria-modal="true"
            aria-label="Player tools"
            initial={reducedMotion ? { opacity: 0 } : { y: '100%' }}
            animate={reducedMotion ? { opacity: 1 } : { y: 0 }}
            exit={reducedMotion ? { opacity: 0 } : { y: '100%' }}
            transition={pickMotion(TRAY_SHEET_SPRING, reducedMotion)}
            drag="y"
            dragConstraints={{ top: 0, bottom: 0 }}
            dragElastic={{ top: 0.05, bottom: 0.5 }}
            onDragEnd={(_, info) => {
              if (info.offset.y > 70 || info.velocity.y > 500) onClose();
            }}
            className="relative z-10 flex w-full max-w-[460px] flex-col gap-3 rounded-t-[28px] border-t border-[var(--hairline)] bg-[var(--surface-elevated)] px-5 pt-3 shadow-[0_-18px_50px_rgba(0,0,0,0.45)]"
            style={{ paddingBottom: 'calc(22px + var(--safe-bottom))' }}
          >
            <div className="mx-auto h-1 w-10 rounded-full bg-[var(--ink-tertiary)]/35" />
            <div className="flex items-center justify-between">
              <h2 className="font-display text-[20px] font-semibold text-[var(--ink-primary)]">
                Player Tools
              </h2>
              <button
                ref={closeBtnRef}
                type="button"
                onClick={onClose}
                aria-label="Close tools"
                className="flex h-11 w-11 items-center justify-center rounded-full bg-[var(--surface-sunken)] text-[var(--ink-secondary)] active:scale-90"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => runAndClose(onOpenStudio)}
                className="paper-card flex min-h-[72px] flex-col items-start justify-center gap-1 rounded-[18px] px-4 py-3 text-left transition active:scale-[0.98]"
              >
                <span className="inline-flex items-center gap-1.5 text-[13.5px] font-semibold text-[var(--ink-primary)]">
                  <Gauge className="h-4 w-4 text-[var(--accent)]" /> {speedLabel} Studio
                </span>
                <span className="text-[11.5px] text-[var(--ink-secondary)]">
                  {voiceBoost ? 'EQ · Voice Boost On' : 'EQ · Speed · Rules'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => runAndClose(onOpenChapters)}
                className="paper-card flex min-h-[72px] flex-col items-start justify-center gap-1 rounded-[18px] px-4 py-3 text-left transition active:scale-[0.98]"
              >
                <span className="inline-flex items-center gap-1.5 text-[13.5px] font-semibold text-[var(--ink-primary)]">
                  <List className="h-4 w-4 text-[var(--accent)]" /> Chapters
                </span>
                <span className="text-[11.5px] text-[var(--ink-secondary)]">
                  Files · Offline · Match
                </span>
              </button>

              <button
                type="button"
                onClick={() => runAndClose(onOpenReader)}
                className="paper-card flex min-h-[72px] flex-col items-start justify-center gap-1 rounded-[18px] px-4 py-3 text-left transition active:scale-[0.98]"
              >
                <span className="inline-flex items-center gap-1.5 text-[13.5px] font-semibold text-[var(--ink-primary)]">
                  <BookOpen className="h-4 w-4 text-[var(--accent)]" /> Read Ebook
                </span>
                <span className="text-[11.5px] text-[var(--ink-secondary)]">
                  Immersion live sync
                </span>
              </button>

              <button
                type="button"
                onClick={() => runAndClose(onOpenDriveMode)}
                className="paper-card flex min-h-[72px] flex-col items-start justify-center gap-1 rounded-[18px] px-4 py-3 text-left transition active:scale-[0.98]"
              >
                <span className="inline-flex items-center gap-1.5 text-[13.5px] font-semibold text-[var(--ink-primary)]">
                  <Car className="h-4 w-4 text-[var(--accent)]" /> Drive Mode
                </span>
                <span className="text-[11.5px] text-[var(--ink-secondary)]">
                  Big controls · Awake
                </span>
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => runAndClose(onOpenHistory)}
                className="flex min-h-[48px] items-center justify-center gap-2 rounded-full bg-[var(--surface-sunken)] px-3.5 text-[12.5px] font-semibold text-[var(--ink-primary)] transition active:scale-95"
              >
                <History className="h-4 w-4 text-[var(--ink-secondary)]" /> History
              </button>
              <button
                type="button"
                onClick={() => runAndClose(onToggleLock)}
                className={`flex min-h-[48px] items-center justify-center gap-2 rounded-full px-3.5 text-[12.5px] font-semibold transition active:scale-95 ${
                  controlsLocked
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'bg-[var(--surface-sunken)] text-[var(--ink-primary)]'
                }`}
              >
                {controlsLocked ? <Unlock className="h-4 w-4" /> : <Lock className="h-4 w-4 text-[var(--ink-secondary)]" />}
                {controlsLocked ? 'Unlock Seek' : 'Lock Seek'}
              </button>
              {hasBilingualAudio && (
                <button
                  type="button"
                  onClick={() => runAndClose(onSwitchLanguage)}
                  className="flex min-h-[48px] items-center justify-center gap-2 rounded-full bg-[var(--surface-sunken)] px-3.5 text-[12.5px] font-semibold text-[var(--ink-primary)] transition active:scale-95"
                >
                  <Languages className="h-4 w-4 text-[var(--accent)]" />
                  Audio: {isAudioEn ? 'Switch हिंदी' : 'Switch EN'}
                </button>
              )}
              <button
                type="button"
                onClick={() => runAndClose(onOpenDetails)}
                className={`flex min-h-[48px] items-center justify-center gap-2 rounded-full bg-[var(--surface-sunken)] px-3.5 text-[12.5px] font-semibold text-[var(--ink-primary)] transition active:scale-95 ${
                  hasBilingualAudio ? '' : 'col-span-2'
                }`}
              >
                <Info className="h-4 w-4 text-[var(--ink-secondary)]" /> Book Details
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
