import type { AudiobookItem, BookProgress } from '@vibeaudio/core';
import { Check, FolderOpen } from 'lucide-react';
import { buildFallbackCoverSvg } from '../domain/cover-palette.ts';

interface BookCardProps {
  book: AudiobookItem;
  progress?: BookProgress;
  isDownloaded?: boolean;
  onClick: () => void;
  compact?: boolean;
}

export function BookCard({ book, progress, isDownloaded, onClick, compact = false }: BookCardProps) {
  const coverSrc = book.cover || buildFallbackCoverSvg(book.title, book.author);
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
      className={`group paper-card flex flex-col overflow-hidden rounded-[18px] text-left transition-transform duration-150 active:scale-[0.97] ${
        compact ? 'w-[146px] shrink-0' : 'w-full'
      }`}
    >
      <div className="relative aspect-[2/3] w-full overflow-hidden bg-[var(--surface-sunken)]">
        <img
          src={coverSrc}
          alt={book.title}
          loading="lazy"
          onError={(e) => {
            const img = e.currentTarget;
            if (!img.src.startsWith('data:')) {
              img.src = buildFallbackCoverSvg(book.title, book.author);
            }
          }}
          className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
        />
        {book.sourceKind === 'local' && (
          <span className="absolute top-2 left-2 inline-flex items-center gap-1 rounded-full bg-[#1E1B18]/75 px-2 py-0.5 text-[10px] font-semibold tracking-wider text-[#F2ECE4] uppercase backdrop-blur-md">
            <FolderOpen className="h-2.5 w-2.5" /> Local
          </span>
        )}
        {(isDownloaded || progress?.status === 'finished') && (
          <span
            className="absolute right-2 bottom-2 flex h-5 w-5 items-center justify-center rounded-full bg-[var(--success)] text-[#FAF8F4] shadow-sm"
            aria-label={progress?.status === 'finished' ? 'Finished' : 'Downloaded offline'}
          >
            <Check className="h-3 w-3 stroke-[2.8]" />
          </span>
        )}
        {ratio > 0 && ratio < 1 && (
          <div className="absolute right-0 bottom-0 left-0 h-[3px] bg-black/25">
            <div className="h-full bg-[var(--accent)]" style={{ width: `${Math.round(ratio * 100)}%` }} />
          </div>
        )}
      </div>
      <div className="flex flex-col gap-0.5 p-2.5">
        <h3 className="font-display line-clamp-2 text-[14.5px] leading-[1.2] font-semibold text-[var(--ink-primary)]">
          {book.title}
        </h3>
        <p className="line-clamp-1 text-[11.5px] font-medium text-[var(--ink-secondary)]">
          {book.author}
        </p>
      </div>
    </button>
  );
}
