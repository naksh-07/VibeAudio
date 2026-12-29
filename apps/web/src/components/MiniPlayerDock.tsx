import { Pause, Play, RotateCcw, RotateCw } from 'lucide-react';
import { buildFallbackCoverSvg } from '../domain/cover-palette.ts';
import { useVibeStore } from '../stores/useVibeStore.ts';

export function MiniPlayerDock() {
  const { currentBook, currentChapterIndex, isPlaying, positionMs, durationMs, effects, setPlayerOpen, togglePlayPause, skipBy } =
    useVibeStore();

  if (!currentBook) return null;

  const ch = currentBook.chapters[currentChapterIndex];
  const progressPct = durationMs > 0 ? Math.min(100, (positionMs / durationMs) * 100) : 0;
  const coverSrc = currentBook.cover || buildFallbackCoverSvg(currentBook.title, currentBook.author);

  return (
    <div
      className="fixed right-3 left-3 z-40 mx-auto max-w-[460px]"
      style={{ bottom: 'calc(76px + var(--safe-bottom))' }}
    >
      <div className="liquid-glass relative flex h-[64px] items-center gap-3 overflow-hidden rounded-[22px] px-2.5">
        {/* Micro progress hairline on top */}
        <div className="pointer-events-none absolute top-0 right-4 left-4 h-[2px] overflow-hidden rounded-full bg-[var(--hairline)]">
          <div className="h-full bg-[var(--accent)] transition-[width] duration-300" style={{ width: `${progressPct}%` }} />
        </div>

        <button
          type="button"
          onClick={() => setPlayerOpen(true)}
          className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
          aria-label="Open full player"
        >
          <img
            src={coverSrc}
            alt={currentBook.title}
            className="h-11 w-11 shrink-0 rounded-[10px] object-cover shadow-sm"
            onError={(e) => {
              const img = e.currentTarget;
              if (!img.src.startsWith('data:')) img.src = buildFallbackCoverSvg(currentBook.title, currentBook.author);
            }}
          />
          <div className="min-w-0 flex-1">
            <p className="font-display truncate text-[15px] leading-tight font-semibold text-[var(--ink-primary)]">
              {currentBook.title}
            </p>
            <p className="truncate text-[11.5px] font-medium text-[var(--ink-secondary)]">
              {ch?.name || currentBook.author}
            </p>
          </div>
        </button>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => skipBy(-effects.skipBackSec)}
            className="flex h-9 w-9 items-center justify-center rounded-full text-[var(--ink-secondary)] transition active:scale-90 active:bg-[var(--surface-sunken)]"
            aria-label={`Rewind ${effects.skipBackSec} seconds`}
          >
            <RotateCcw className="h-4.5 w-4.5" />
          </button>
          <button
            type="button"
            onClick={() => togglePlayPause()}
            className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--accent-ink)] shadow-[0_6px_18px_var(--accent-glow)] transition active:scale-90"
            aria-label={isPlaying ? 'Pause' : 'Play'}
          >
            {isPlaying ? <Pause className="h-4.5 w-4.5 fill-current" /> : <Play className="ml-0.5 h-4.5 w-4.5 fill-current" />}
          </button>
          <button
            type="button"
            onClick={() => skipBy(effects.skipForwardSec)}
            className="flex h-9 w-9 items-center justify-center rounded-full text-[var(--ink-secondary)] transition active:scale-90 active:bg-[var(--surface-sunken)]"
            aria-label={`Forward ${effects.skipForwardSec} seconds`}
          >
            <RotateCw className="h-4.5 w-4.5" />
          </button>
        </div>
      </div>
    </div>
  );
}
