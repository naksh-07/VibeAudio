import { useMemo } from 'react';
import { formatShortChapterLabel, formatTimecode } from '@vibeaudio/core';
import { useVibeStore } from '../../stores/useVibeStore.ts';

function formatRelativeTime(iso: string): string {
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return 'recently';
  const mins = Math.max(0, Math.round((Date.now() - parsed) / 60000));
  if (mins === 0) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 48) return `${hrs}h ago`;
  return `${Math.round(hrs / 24)}d ago`;
}

export function HistoryRescueSheet() {
  const historyStack = useVibeStore((s) => s.historyStack);
  const catalog = useVibeStore((s) => s.catalog);
  const localBooks = useVibeStore((s) => s.localBooks);
  const openBook = useVibeStore((s) => s.openBook);
  const closeSheet = useVibeStore((s) => s.closeSheet);
  const bookMap = useMemo(
    () => new Map([...localBooks, ...catalog].map((b) => [b.bookId, b])),
    [localBooks, catalog]
  );

  if (historyStack.length === 0) {
    return (
      <div className="paper-card rounded-[20px] p-6 text-center text-[13px] text-[var(--ink-secondary)]">
        No playback history events yet. Seeks, chapter jumps, pauses, and auto-rewinds appear here (up to 50 events).
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      {historyStack.map((ev) => {
        const book = bookMap.get(ev.bookId);
        return (
          <div key={ev.id} className="paper-card flex items-center justify-between gap-3 rounded-[16px] px-3.5 py-3">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-[11px] font-bold uppercase text-[var(--accent)]">
                  {ev.reason.replaceAll('_', ' ')}
                </span>
                <span className="font-mono-num text-[11px] text-[var(--ink-tertiary)]">
                  {formatRelativeTime(ev.timestamp)}
                </span>
              </div>
              <p className="font-display mt-1 truncate text-[15px] leading-[1.3] font-semibold text-[var(--ink-primary)]">
                {book?.title ?? 'Book unavailable'}
              </p>
              <p className="font-mono-num text-[11.5px] text-[var(--ink-secondary)]">
                {formatShortChapterLabel(book?.chapters[ev.chapterIndex]?.name, ev.chapterIndex)} · {formatTimecode(ev.positionMs)}
              </p>
            </div>
            <button
              type="button"
              disabled={!book}
              onClick={() => {
                if (book) {
                  openBook(book, ev.chapterIndex, true, ev.positionMs);
                  closeSheet();
                }
              }}
              className="h-10 shrink-0 rounded-full bg-[var(--accent)] px-3.5 text-[12px] font-semibold text-[var(--accent-ink)] disabled:opacity-40"
            >
              {book ? 'Jump' : 'Removed'}
            </button>
          </div>
        );
      })}
    </div>
  );
}
