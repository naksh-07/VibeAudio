import { useMemo } from 'react';
import { motion } from 'framer-motion';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { formatProgressReadout, formatShortChapterLabel } from '@vibeaudio/core';
import { Pause, Play, RotateCcw } from 'lucide-react';
import { HardcoverJacket } from './HardcoverJacket.tsx';
import { WaveformBars } from './StudioControls.tsx';
import { useVibeStore } from '../stores/useVibeStore.ts';

export function MiniPlayerDock() {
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

  const { bookTotalMs, priorChaptersMs } = useMemo(() => {
    if (!currentBook || currentBook.chapters.length === 0) {
      return { bookTotalMs: undefined as number | undefined, priorChaptersMs: undefined as number | undefined };
    }
    const allHaveDur = currentBook.chapters.every((c) => (c.durationMs ?? 0) > 0);
    if (!allHaveDur) {
      return { bookTotalMs: undefined as number | undefined, priorChaptersMs: undefined as number | undefined };
    }
    let total = 0;
    let prior = 0;
    for (let i = 0; i < currentBook.chapters.length; i += 1) {
      const d = currentBook.chapters[i].durationMs ?? 0;
      total += d;
      if (i < currentChapterIndex) prior += d;
    }
    return { bookTotalMs: total, priorChaptersMs: prior };
  }, [currentBook, currentChapterIndex]);

  if (!currentBook) return null;

  const ch = currentBook.chapters[currentChapterIndex];
  const totalCh = Math.max(currentBook.chapters.length, currentBook.totalChapters || 1);
  const bookElapsedMs = priorChaptersMs !== undefined ? priorChaptersMs + positionMs : undefined;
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
    <div
      className="fixed right-3 left-3 z-40 mx-auto max-w-[460px]"
      style={{ bottom: 'calc(84px + var(--safe-bottom))' }}
    >
      <motion.div
        layoutId="va-player-surface"
        transition={{ type: 'spring', stiffness: 320, damping: 32 }}
        className="liquid-glass relative flex h-[66px] items-center gap-2 overflow-hidden rounded-[22px] px-2.5"
      >
        <div className="pointer-events-none absolute top-0 right-5 left-5 h-[2px] overflow-hidden rounded-full bg-[var(--hairline)]">
          <div className="h-full bg-[var(--accent)] transition-[width] duration-300" style={{ width: `${progressPct}%` }} />
        </div>

        <button
          type="button"
          onClick={() => {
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
              <WaveformBars active={isPlaying} />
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
            <span className="font-mono-num -mt-0.5 text-[10px] leading-none font-bold">{skipBackSec}</span>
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
    </div>
  );
}
