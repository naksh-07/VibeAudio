import type { AudiobookItem, BookProgress } from '@vibeaudio/core';
import { MoreVertical } from 'lucide-react';
import { HardcoverJacket } from './HardcoverJacket.tsx';

interface BookCardProps {
  book: AudiobookItem;
  progress?: BookProgress;
  isDownloaded?: boolean;
  onClick: () => void;
  onMenu?: () => void;
  compact?: boolean;
}

function deriveLocalBadge(book: AudiobookItem): string {
  if (book.sourceKind !== 'local') return '';
  const badge = book.chapters[0]?.sourceBadge?.trim().toUpperCase();
  if (badge && badge.length <= 4) return badge;
  const src = book.chapters[0]?.sourceUri || '';
  const ext = src.split('.').pop()?.toUpperCase();
  if (ext && ['M4B', 'M4A', 'MP3', 'OPUS', 'OGG', 'FLAC', 'WAV', 'AAC'].includes(ext)) return ext;
  return 'LOCAL';
}

export function BookCard({ book, progress, isDownloaded, onClick, onMenu, compact = false }: BookCardProps) {
  const ratio =
    progress && progress.durationMs > 0
      ? Math.min(1, Math.max(0.03, progress.positionMs / progress.durationMs))
      : progress?.status === 'finished'
        ? 1
        : 0;

  return (
    <div className={`group flex flex-col gap-2.5 text-left ${compact ? 'w-[126px] shrink-0' : 'w-full min-w-0'}`}>
      <div className="relative w-full">
        <button
          type="button"
          onClick={onClick}
          className="block w-full text-left transition-transform duration-200 active:scale-[0.96]"
          aria-label={book.title}
        >
          <HardcoverJacket
            src={book.cover}
            title={book.title}
            author={book.author}
            size="shelf"
            progressRatio={ratio}
            isLocal={book.sourceKind === 'local'}
            localBadgeLabel={deriveLocalBadge(book)}
            isDownloaded={isDownloaded}
            isFinished={progress?.status === 'finished'}
            className="transition-transform duration-300 group-hover:-translate-y-1"
          />
        </button>
        {onMenu && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onMenu();
            }}
            aria-label={`Options for ${book.title}`}
            className="absolute top-1.5 right-1.5 z-10 flex h-8 w-8 items-center justify-center rounded-full bg-[#1C1814]/65 text-[#F5EFE6]/90 ring-1 ring-white/15 backdrop-blur-sm transition active:scale-90 active:bg-[#1C1814]/85"
          >
            <MoreVertical className="h-3.5 w-3.5 shrink-0" />
          </button>
        )}
      </div>
      <button type="button" onClick={onClick} className="min-w-0 w-full px-0.5 text-left">
        <h3 className="font-display line-clamp-2 py-0.5 text-[13px] leading-[1.32] font-semibold break-words text-[var(--ink-primary)]">
          {book.title}
        </h3>
        <p className="mt-0.5 line-clamp-1 py-0.5 text-[11px] leading-[1.32] font-medium text-[var(--ink-secondary)]">
          {book.author}
        </p>
      </button>
    </div>
  );
}
