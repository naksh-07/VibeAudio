import type { AudiobookItem, BookProgress } from '@vibeaudio/core';
import { HardcoverJacket } from './HardcoverJacket.tsx';

interface BookCardProps {
  book: AudiobookItem;
  progress?: BookProgress;
  isDownloaded?: boolean;
  onClick: () => void;
  compact?: boolean;
}

/**
 * Unboxed editorial book presentation:
 * Realistic 3D hardcover jacket floats directly on the archival canvas — NO wrapper card box!
 */
export function BookCard({ book, progress, isDownloaded, onClick, compact = false }: BookCardProps) {
  const ratio =
    progress && progress.durationMs > 0
      ? Math.min(1, Math.max(0.03, progress.positionMs / progress.durationMs))
      : progress?.status === 'finished'
        ? 1
        : 0;

  return (
    <button
      type="button"
      onClick={onClick}
      className={`group flex flex-col gap-2.5 text-left transition-transform duration-200 active:scale-[0.96] ${
        compact ? 'w-[126px] shrink-0' : 'w-full'
      }`}
    >
      <HardcoverJacket
        src={book.cover}
        title={book.title}
        author={book.author}
        size="shelf"
        progressRatio={ratio}
        isLocal={book.sourceKind === 'local'}
        isDownloaded={isDownloaded}
        isFinished={progress?.status === 'finished'}
        className="transition-transform duration-300 group-hover:-translate-y-1"
      />
      <div className="flex flex-col gap-0.5 px-0.5 pt-0.5">
        <h3 className="font-display line-clamp-2 text-[14.5px] leading-[1.16] font-semibold text-[var(--ink-primary)]">
          {book.title}
        </h3>
        <p className="line-clamp-1 text-[11px] font-medium text-[var(--ink-secondary)]">
          {book.author}
        </p>
      </div>
    </button>
  );
}
