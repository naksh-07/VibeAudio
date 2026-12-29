import { motion } from 'framer-motion';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { Pause, Play, RotateCw } from 'lucide-react';
import { HardcoverJacket } from './HardcoverJacket.tsx';
import { WaveformBars } from './StudioControls.tsx';
import { useVibeStore } from '../stores/useVibeStore.ts';

export function MiniPlayerDock() {
  const { currentBook, currentChapterIndex, isPlaying, positionMs, durationMs, effects, setPlayerOpen, togglePlayPause, skipBy } =
    useVibeStore();

  if (!currentBook) return null;

  const ch = currentBook.chapters[currentChapterIndex];
  const progressPct = durationMs > 0 ? Math.min(100, (positionMs / durationMs) * 100) : 0;

  return (
    <div
      className="fixed right-3 left-3 z-40 mx-auto max-w-[460px]"
      style={{ bottom: 'calc(78px + var(--safe-bottom))' }}
    >
      <motion.div
        layoutId="va-player-surface"
        transition={{ type: 'spring', stiffness: 320, damping: 32 }}
        className="liquid-glass relative flex h-[64px] items-center gap-3 overflow-hidden rounded-[22px] px-2.5"
      >
        {/* Micro progress hairline on top */}
        <div className="pointer-events-none absolute top-0 right-5 left-5 h-[2px] overflow-hidden rounded-full bg-[var(--hairline)]">
          <div className="h-full bg-[var(--accent)] transition-[width] duration-300" style={{ width: `${progressPct}%` }} />
        </div>

        <button
          type="button"
          onClick={() => {
            Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
            setPlayerOpen(true);
          }}
          className="relative z-10 flex min-w-0 flex-1 items-center gap-3 text-left"
          aria-label="Open full player"
        >
          <HardcoverJacket
            layoutId="va-player-cover"
            src={currentBook.cover}
            title={currentBook.title}
            author={currentBook.author}
            size="thumb"
          />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <motion.p
                layoutId="va-player-title"
                className="font-display truncate text-[15px] leading-tight font-semibold text-[var(--ink-primary)]"
              >
                {currentBook.title}
              </motion.p>
              <WaveformBars active={isPlaying} />
            </div>
            <p className="truncate text-[11px] font-medium text-[var(--ink-secondary)]">
              {ch?.name || currentBook.author}
            </p>
          </div>
        </button>

        <div className="relative z-10 flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => {
              Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
              togglePlayPause();
            }}
            className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--accent-ink)] shadow-[0_6px_18px_var(--accent-glow)] transition active:scale-90"
            aria-label={isPlaying ? 'Pause' : 'Play'}
          >
            {isPlaying ? <Pause className="h-4.5 w-4.5 fill-current" /> : <Play className="ml-0.5 h-4.5 w-4.5 fill-current" />}
          </button>
          <button
            type="button"
            onClick={() => {
              Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
              skipBy(effects.skipForwardSec);
            }}
            className="flex h-9 w-9 items-center justify-center rounded-full text-[var(--ink-secondary)] transition active:scale-90"
            aria-label={`Forward ${effects.skipForwardSec} seconds`}
          >
            <RotateCw className="h-4.5 w-4.5" />
          </button>
        </div>
      </motion.div>
    </div>
  );
}
