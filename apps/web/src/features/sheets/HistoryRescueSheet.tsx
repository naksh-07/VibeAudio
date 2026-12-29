import { formatTimecode } from '@vibeaudio/core';
import { useVibeStore } from '../../stores/useVibeStore.ts';

export function HistoryRescueSheet() {
  const { historyStack, catalog, localBooks, openBook, seekTo, closeSheet } = useVibeStore();
  const allBooks = [...localBooks, ...catalog];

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
        const book = allBooks.find((b) => b.bookId === ev.bookId);
        const minsAgo = Math.max(0, Math.round((Date.now() - Date.parse(ev.timestamp)) / 60000));
        return (
          <div key={ev.id} className="paper-card flex items-center justify-between gap-3 rounded-[16px] px-3.5 py-3">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[9.5px] font-bold uppercase text-[var(--accent)]">
                  {ev.reason.replace('_', ' ')}
                </span>
                <span className="font-mono-num text-[10.5px] text-[var(--ink-tertiary)]">
                  {minsAgo === 0 ? 'just now' : `${minsAgo}m ago`}
                </span>
              </div>
              <p className="font-display mt-1 truncate text-[15px] font-semibold text-[var(--ink-primary)]">
                {book?.title ?? 'Audiobook'} · Ch {ev.chapterIndex + 1}
              </p>
              <p className="font-mono-num text-[11px] text-[var(--ink-secondary)]">{formatTimecode(ev.positionMs)}</p>
            </div>
            <button
              type="button"
              onClick={() => {
                if (book) {
                  openBook(book, ev.chapterIndex, true).then(() => seekTo(ev.positionMs, false));
                  closeSheet();
                }
              }}
              className="h-9 shrink-0 rounded-full bg-[var(--accent)] px-3.5 text-[11.5px] font-semibold text-[var(--accent-ink)]"
            >
              Jump Here
            </button>
          </div>
        );
      })}
    </div>
  );
}
