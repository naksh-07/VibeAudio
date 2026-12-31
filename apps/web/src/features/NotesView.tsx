import { useMemo, useState } from 'react';
import { formatShortChapterLabel, formatTimecode } from '@vibeaudio/core';
import { BookOpen, Bookmark, Clock, Plus, Quote, Search, Sparkles, Users, X } from 'lucide-react';
import { useVibeStore } from '../stores/useVibeStore.ts';

export function NotesView() {
  const catalog = useVibeStore((s) => s.catalog);
  const localBooks = useVibeStore((s) => s.localBooks);
  const bookmarksMap = useVibeStore((s) => s.bookmarksMap);
  const charactersMap = useVibeStore((s) => s.charactersMap);
  const historyStack = useVibeStore((s) => s.historyStack);
  const currentBook = useVibeStore((s) => s.currentBook);
  const openBook = useVibeStore((s) => s.openBook);
  const openSheet = useVibeStore((s) => s.openSheet);
  const openBookmarkEditor = useVibeStore((s) => s.openBookmarkEditor);
  const openQuoteCard = useVibeStore((s) => s.openQuoteCard);
  const showToast = useVibeStore((s) => s.showToast);

  const [showAllBookmarks, setShowAllBookmarks] = useState(false);
  const [showAllCharacters, setShowAllCharacters] = useState(false);
  const [noteQuery, setNoteQuery] = useState('');

  const bookMap = useMemo(
    () => new Map([...localBooks, ...catalog].map((b) => [b.bookId, b])),
    [localBooks, catalog]
  );
  const nq = noteQuery.trim().toLowerCase();

  const allBookmarks = useMemo(
    () =>
      Object.values(bookmarksMap)
        .flat()
        .filter((bm) => !nq || bm.label.toLowerCase().includes(nq) || (bm.note || '').toLowerCase().includes(nq) || (bm.quoteText || '').toLowerCase().includes(nq) || (bookMap.get(bm.bookId)?.title || '').toLowerCase().includes(nq))
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)),
    [bookmarksMap, bookMap, nq]
  );

  const allCharacters = useMemo(
    () =>
      Object.values(charactersMap)
        .flat()
        .filter((ch) => !nq || ch.name.toLowerCase().includes(nq) || (ch.roleNote || '').toLowerCase().includes(nq) || (bookMap.get(ch.bookId)?.title || '').toLowerCase().includes(nq))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [charactersMap, bookMap, nq]
  );

  const visibleBookmarks = showAllBookmarks ? allBookmarks : allBookmarks.slice(0, 20);
  const visibleCharacters = showAllCharacters ? allCharacters : allCharacters.slice(0, 12);

  const requireBookOrToast = (fn: () => void) => {
    if (!currentBook) {
      showToast('Open an audiobook first');
      return;
    }
    fn();
  };

  return (
    <div
      className="mx-auto flex w-full max-w-[520px] flex-col gap-6 px-5 pt-3"
      style={{ paddingBottom: 'calc(196px + var(--safe-bottom))' }}
    >
      <header className="pt-[var(--safe-top)]">
        <p className="text-[11px] font-bold tracking-[0.16em] text-[var(--ink-tertiary)] uppercase">
          Margin Vault
        </p>
        <h1 className="font-display mt-0.5 text-[32px] leading-none font-semibold text-[var(--ink-primary)]">
          Notes<span className="text-[var(--accent)]">.</span>
        </h1>
        <div className="va-search-pill mt-3 flex h-11 items-center gap-2 rounded-full bg-[var(--surface-sunken)] pl-3.5 pr-1">
          <Search className="h-4 w-4 shrink-0 text-[var(--ink-tertiary)]" />
          <input
            type="search"
            aria-label="Search bookmarks and characters"
            value={noteQuery}
            onChange={(e) => setNoteQuery(e.target.value)}
            placeholder="Search bookmarks, quotes, characters..."
            className="h-full min-w-0 flex-1 bg-transparent text-[13px] text-[var(--ink-primary)] placeholder:text-[var(--ink-tertiary)] focus:outline-none"
          />
          {noteQuery && (
            <button
              type="button"
              onClick={() => setNoteQuery('')}
              aria-label="Clear note search"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[var(--ink-tertiary)]"
            >
              <X className="h-4 w-4 shrink-0" />
            </button>
          )}
        </div>
      </header>

      {/* Quick Utility Actions */}
      <section className="grid grid-cols-2 gap-2.5">
        <button
          type="button"
          onClick={() => requireBookOrToast(() => openSheet('mark', 'quote'))}
          className={`paper-card flex items-center gap-3 rounded-[20px] p-3.5 text-left transition active:scale-[0.98] ${
            !currentBook ? 'opacity-60' : ''
          }`}
        >
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px] bg-[var(--accent-soft)] text-[var(--accent)]">
            <Quote className="h-4.5 w-4.5 shrink-0" />
          </span>
          <div className="min-w-0">
            <p className="text-[13px] font-semibold text-[var(--ink-primary)]">Quote Card</p>
            <p className="text-[11px] text-[var(--ink-secondary)]">PNG studio</p>
          </div>
        </button>
        <button
          type="button"
          onClick={() => requireBookOrToast(() => openSheet('chapters', 'match'))}
          className={`paper-card flex items-center gap-3 rounded-[20px] p-3.5 text-left transition active:scale-[0.98] ${
            !currentBook ? 'opacity-60' : ''
          }`}
        >
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px] bg-[var(--surface-sunken)] text-[var(--ink-primary)]">
            <BookOpen className="h-4.5 w-4.5 shrink-0" />
          </span>
          <div className="min-w-0">
            <p className="text-[13px] font-semibold text-[var(--ink-primary)]">Page Match</p>
            <p className="text-[11px] text-[var(--ink-secondary)]">Print → audio</p>
          </div>
        </button>
        <button
          type="button"
          onClick={() => openSheet('history')}
          className="paper-card flex items-center gap-3 rounded-[20px] p-3.5 text-left transition active:scale-[0.98]"
        >
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px] bg-[var(--surface-sunken)] text-[var(--ink-primary)]">
            <Clock className="h-4.5 w-4.5 shrink-0" />
          </span>
          <div className="min-w-0">
            <p className="text-[13px] font-semibold text-[var(--ink-primary)]">History</p>
            <p className="font-mono-num text-[11px] text-[var(--ink-secondary)]">
              {historyStack.length} {historyStack.length === 1 ? 'event' : 'events'}
            </p>
          </div>
        </button>
        <button
          type="button"
          onClick={() => openSheet('subai', 'ai')}
          className="paper-card flex items-center gap-3 rounded-[20px] p-3.5 text-left transition active:scale-[0.98]"
        >
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px] bg-[var(--accent-soft)] text-[var(--accent)]">
            <Sparkles className="h-4.5 w-4.5 shrink-0" />
          </span>
          <div className="min-w-0">
            <p className="text-[13px] font-semibold text-[var(--ink-primary)]">Subtitles</p>
            <p className="text-[11px] text-[var(--ink-secondary)]">.srt / AI</p>
          </div>
        </button>
      </section>

      {/* Bookmarks */}
      <section className="flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <h2 className="font-display flex items-center gap-2 text-[22px] font-medium text-[var(--ink-primary)]">
            <Bookmark className="h-4.5 w-4.5 shrink-0 text-[var(--accent)]" /> Bookmarks
          </h2>
          {currentBook && (
            <button
              type="button"
              onClick={() => openBookmarkEditor(null)}
              className="inline-flex min-h-[42px] items-center gap-1 rounded-full bg-[var(--accent-soft)] px-3.5 text-[11.5px] font-semibold text-[var(--accent)]"
            >
              <Plus className="h-3.5 w-3.5 shrink-0" /> New
            </button>
          )}
        </div>

        {allBookmarks.length === 0 ? (
          <div className="paper-card rounded-[20px] p-5 text-center text-[13px] text-[var(--ink-secondary)]">
            {nq ? `No bookmarks matching “${noteQuery}”.` : 'Save bookmarks while listening to jump back with exact inline -5s / +5s trimming.'}
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {visibleBookmarks.map((bm) => {
              const book = bookMap.get(bm.bookId);
              return (
                <div key={bm.id} className="paper-card flex flex-col gap-1.5 rounded-[16px] p-3.5">
                  <div className="flex items-baseline justify-between gap-2">
                    <button
                      type="button"
                      disabled={!book}
                      onClick={() => {
                        if (book) openBook(book, bm.chapterIndex, true, bm.positionMs);
                      }}
                      className="font-display min-w-0 flex-1 truncate text-left text-[16px] leading-[1.3] font-semibold text-[var(--ink-primary)] disabled:opacity-50"
                    >
                      {bm.label}
                    </button>
                    <span className="font-mono-num shrink-0 rounded-full bg-[var(--warning-soft)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--warning)]">
                      {formatTimecode(bm.positionMs)}
                    </span>
                  </div>
                  <p className="truncate text-[11.5px] text-[var(--ink-tertiary)]">
                    {book?.title ?? 'Book unavailable'} · {formatShortChapterLabel(book?.chapters[bm.chapterIndex]?.name, bm.chapterIndex)}
                  </p>
                  {(bm.note || bm.quoteText) && (
                    <p className="font-display text-[13.5px] leading-[1.35] italic text-[var(--ink-secondary)]">
                      “{bm.quoteText || bm.note}”
                    </p>
                  )}
                  <div className="flex gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => openBookmarkEditor(bm.id, bm.bookId)}
                      className="min-h-[42px] rounded-full bg-[var(--surface-sunken)] px-3.5 text-[11.5px] font-semibold text-[var(--ink-primary)]"
                    >
                      Edit Inline
                    </button>
                    <button
                      type="button"
                      onClick={() => openQuoteCard(bm.id, bm.bookId)}
                      className="min-h-[42px] rounded-full bg-[var(--accent-soft)] px-3.5 text-[11.5px] font-semibold text-[var(--accent)]"
                    >
                      Quote Card
                    </button>
                  </div>
                </div>
              );
            })}
            {allBookmarks.length > 20 && (
              <button
                type="button"
                onClick={() => setShowAllBookmarks((v) => !v)}
                className="min-h-[44px] rounded-full bg-[var(--surface-sunken)] text-[12px] font-semibold text-[var(--ink-primary)]"
              >
                {showAllBookmarks ? 'Show less' : `Show all ${allBookmarks.length} bookmarks`}
              </button>
            )}
          </div>
        )}
      </section>

      {/* Characters Glossary */}
      <section className="flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <h2 className="font-display flex items-center gap-2 text-[22px] font-medium text-[var(--ink-primary)]">
            <Users className="h-4.5 w-4.5 shrink-0 text-[var(--accent)]" /> Characters
          </h2>
          <button
            type="button"
            onClick={() => requireBookOrToast(() => openSheet('characters'))}
            className="min-h-[44px] text-[12px] font-semibold text-[var(--accent)]"
          >
            Manage
          </button>
        </div>

        {allCharacters.length === 0 ? (
          <div className="paper-card rounded-[20px] p-5 text-center text-[13px] text-[var(--ink-secondary)]">
            {nq ? `No characters matching “${noteQuery}”.` : 'Track characters & import glossaries across multi-book series (SABP XML compatible).'}
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {visibleCharacters.map((ch) => (
              <div key={ch.id} className="paper-card rounded-[16px] p-3.5">
                <div className="flex items-baseline justify-between gap-2">
                  <p className="font-display min-w-0 flex-1 truncate text-[16px] leading-[1.3] font-semibold text-[var(--ink-primary)]">
                    {ch.name}
                  </p>
                  <span className="max-w-[45%] shrink-0 truncate text-[11px] font-semibold text-[var(--ink-tertiary)]">
                    {bookMap.get(ch.bookId)?.title ?? ''}
                  </span>
                </div>
                {ch.roleNote && <p className="mt-0.5 text-[12.5px] text-[var(--ink-secondary)]">{ch.roleNote}</p>}
              </div>
            ))}
            {allCharacters.length > 12 && (
              <button
                type="button"
                onClick={() => setShowAllCharacters((v) => !v)}
                className="min-h-[44px] rounded-full bg-[var(--surface-sunken)] text-[12px] font-semibold text-[var(--ink-primary)]"
              >
                {showAllCharacters ? 'Show less' : `Show all ${allCharacters.length} characters`}
              </button>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
