import { useEffect, useMemo, useRef } from 'react';
import { motion, useMotionValue, useTransform } from 'framer-motion';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { computeBookElapsedTotal, formatProgressReadout, formatShortChapterLabel } from '@vibeaudio/core';
import { Pause, Play, RotateCcw } from 'lucide-react';
import { HardcoverJacket } from './HardcoverJacket.tsx';
import { WaveformBars } from './StudioControls.tsx';
import { useVibeStore } from '../stores/useVibeStore.ts';

interface MiniPlayerDockProps {
  visible?: boolean;
  onDismiss?: () => void;
}

export function MiniPlayerDock({ visible = true, onDismiss }: MiniPlayerDockProps) {
  const currentBook = useVibeStore((s) => s.currentBook);
  const currentChapterIndex = useVibeStore((s) => s.currentChapterIndex);
  const isPlaying = useVibeStore((s) => s.isPlaying);
  const positionMs = useVibeStore((s) => s.positionMs);
  const durationMs = useVibeStore((s) => s.durationMs);
  const playbackSpeed = useVibeStore((s) => s.playbackSpeed);
  const readoutMode = useVibeStore((s) => s.readoutMode);
  const skipBackSec = useVibeStore((s) => s.effects.skipBackSec);
  const setPlayerOpen = useVibeStore((s) => s.setPlayerOpen);
  const togglePlayPause = useVibeStore((s) => s.togglePlayPause);
  const skipBy = useVibeStore((s) => s.skipBy);
  const dragX = useMotionValue(0);
  const dragOpacity = useTransform(dragX, [-180, 0, 180], [0.25, 1, 0.25]);
  const draggingRef = useRef(false);
  const dragResetTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const clearDrag = () => {
      if (dragResetTimerRef.current !== null) {
        window.clearTimeout(dragResetTimerRef.current);
        dragResetTimerRef.current = null;
      }
      draggingRef.current = false;
    };
    window.addEventListener('pointercancel', clearDrag);
    window.addEventListener('blur', clearDrag);
    document.addEventListener('visibilitychange', clearDrag);
    return () => {
      clearDrag();
      window.removeEventListener('pointercancel', clearDrag);
      window.removeEventListener('blur', clearDrag);
      document.removeEventListener('visibilitychange', clearDrag);
    };
  }, []);

  useEffect(() => {
    if (visible) {
      dragX.set(0);
    }
    if (dragResetTimerRef.current !== null) {
      window.clearTimeout(dragResetTimerRef.current);
      dragResetTimerRef.current = null;
    }
    draggingRef.current = false;
  }, [visible, dragX]);

  const { bookTotalMs, bookElapsedMs } = useMemo(() => {
    if (!currentBook) return { bookTotalMs: undefined as number | undefined, bookElapsedMs: undefined as number | undefined };
    const totalCh = Math.max(currentBook.chapters.length, currentBook.totalChapters || 1);
    const res = computeBookElapsedTotal(currentBook.chapters, currentChapterIndex, positionMs, durationMs, totalCh);
    return {
      bookTotalMs: res.bookTotalMs > 0 ? res.bookTotalMs : undefined,
      bookElapsedMs: res.bookTotalMs > 0 ? res.bookElapsedMs : undefined
    };
  }, [currentBook, currentChapterIndex, positionMs, durationMs]);

  if (!currentBook) return null;

  const ch = currentBook.chapters[currentChapterIndex];
  const totalCh = Math.max(currentBook.chapters.length, currentBook.totalChapters || 1);
  const progressPct = durationMs > 0 ? Math.min(100, (positionMs / durationMs) * 100) : 0;
  const readout = formatProgressReadout({
    mode: readoutMode,
    positionMs,
    durationMs,
    chapterIndex: currentChapterIndex,
    totalChapters: totalCh,
    playbackSpeed,
    bookElapsedMs,
    bookTotalMs
  });
  const chLabel = formatShortChapterLabel(ch?.name, currentChapterIndex);
  const subtitleText = readout ? `${chLabel} · ${readout}` : chLabel;

  return (
    <motion.div
      initial={false}
      animate={{
        opacity: visible ? 1 : 0,
        y: visible ? 0 : 78,
        scale: visible ? 1 : 0.96
      }}
      transition={{ type: 'spring', stiffness: 360, damping: 34 }}
      className="fixed right-3 left-3 z-40 mx-auto max-w-[460px]"
      style={{
        bottom: 'calc(84px + var(--safe-bottom))',
        pointerEvents: visible ? 'auto' : 'none'
      }}
      aria-hidden={!visible || undefined}
      inert={!visible}
    >
      <motion.div
        drag={visible && onDismiss ? 'x' : false}
        dragDirectionLock
        dragMomentum={false}
        dragConstraints={{ left: 0, right: 0 }}
        dragElastic={0.45}
        style={{ x: dragX, opacity: dragOpacity }}
        onDragStart={() => {
          if (dragResetTimerRef.current !== null) window.clearTimeout(dragResetTimerRef.current);
          draggingRef.current = true;
        }}
        onDragEnd={(_, info) => {
          dragResetTimerRef.current = window.setTimeout(() => {
            draggingRef.current = false;
            dragResetTimerRef.current = null;
          }, 120);
          if (!onDismiss) return;
          if (Math.abs(info.offset.x) > 100 || Math.abs(info.velocity.x) > 450) {
            Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
            onDismiss();
          }
        }}
        className="liquid-glass relative flex h-[66px] touch-pan-y items-center gap-2 overflow-hidden rounded-[22px] px-2.5"
      >
        <div className="pointer-events-none absolute top-0 right-5 left-5 h-[2px] overflow-hidden rounded-full bg-[var(--hairline)]">
          <div className="h-full bg-[var(--accent)] transition-[width] duration-300" style={{ width: `${progressPct}%` }} />
        </div>

        <button
          type="button"
          data-va-open-player="true"
          onClick={() => {
            if (draggingRef.current) return;
            Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
            setPlayerOpen(true);
          }}
          className="relative z-10 flex h-full min-w-0 flex-1 items-center gap-2.5 py-2.5 text-left"
          aria-label={`Open full player for ${currentBook.title}`}
        >
          <HardcoverJacket
            layoutId="va-player-cover"
            src={currentBook.cover}
            title={currentBook.title}
            author={currentBook.author}
            size="thumb"
          />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <motion.p
                layoutId="va-player-title"
                className="font-display truncate text-[15px] leading-[1.3] font-semibold text-[var(--ink-primary)]"
              >
                {currentBook.title}
              </motion.p>
              {isPlaying && <WaveformBars active />}
            </div>
            <p className="font-mono-num truncate text-[11px] font-medium text-[var(--ink-secondary)]">
              {subtitleText}
            </p>
          </div>
        </button>

        <div className="relative z-10 flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => {
              Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
              skipBy(-skipBackSec);
            }}
            className="flex h-12 w-12 flex-col items-center justify-center rounded-full text-[var(--ink-secondary)] transition active:scale-90"
            aria-label={`Rewind ${skipBackSec} seconds`}
          >
            <RotateCcw className="h-[18px] w-[18px] shrink-0" />
            <span className="font-mono-num -mt-0.5 text-[11px] leading-none font-bold">{skipBackSec}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
              togglePlayPause();
            }}
            className="flex h-12 w-12 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--accent-ink)] shadow-[0_6px_18px_var(--accent-glow)] transition active:scale-90"
            aria-label={isPlaying ? 'Pause' : 'Play'}
          >
            {isPlaying ? <Pause className="h-5 w-5 shrink-0 fill-current" /> : <Play className="ml-0.5 h-5 w-5 shrink-0 fill-current" />}
          </button>
        </div>
      </motion.div>
    </motion.div>
  );
}
