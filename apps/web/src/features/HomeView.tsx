import { formatDurationCompact } from '@vibeaudio/core';
import { FolderPlus, Moon, Play, Search, Sun } from 'lucide-react';
import { AuroraBackdrop } from '../components/AuroraBackdrop.tsx';
import { BookCard } from '../components/BookCard.tsx';
import { HardcoverJacket } from '../components/HardcoverJacket.tsx';
import { useVibeStore } from '../stores/useVibeStore.ts';

function dateStamp(): string {
  return new Date()
    .toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })
    .toUpperCase();
}

export function HomeView() {
  const {
    catalog,
    localBooks,
    progressMap,
    offlineMap,
    currentBook,
    resolvedTheme,
    setTheme,
    setTab,
    openBook,
    pickAndScanSafFolder
  } = useVibeStore();

  const allBooks = [...localBooks, ...catalog];
  const startedBooks = allBooks
    .filter((b) => progressMap[b.bookId]?.status === 'started')
    .sort((a, b) => Date.parse(progressMap[a.bookId]?.updatedAt || '') - Date.parse(progressMap[b.bookId]?.updatedAt || ''))
    .reverse();

  const heroBook = currentBook || startedBooks[0] || localBooks[0] || catalog[0] || null;
  const heroProg = heroBook ? progressMap[heroBook.bookId] : undefined;
  const heroRatio =
    heroProg && heroProg.durationMs > 0
      ? Math.min(1, heroProg.positionMs / heroProg.durationMs)
      : 0;
  const heroSpeed = heroProg?.playbackSpeed ?? 1;
  const heroRemainingMs =
    heroProg && heroProg.durationMs > 0
      ? Math.max(0, (heroProg.durationMs - heroProg.positionMs) / heroSpeed)
      : 0;

  return (
    <div className="relative z-10 mx-auto flex w-full max-w-[520px] flex-col gap-7 pb-44">
      {/* Editorial Hero Spread — Edge-to-edge subtle aurora backdrop */}
      <section className="relative overflow-hidden px-5 pt-4 pb-6" style={{ paddingTop: 'calc(14px + var(--safe-top))' }}>
        <AuroraBackdrop coverUrl={heroBook?.cover} theme={resolvedTheme} className="opacity-75" />

        {/* Masthead */}
        <header className="relative z-10 flex items-end justify-between">
          <div>
            <p className="text-[10px] font-bold tracking-[0.18em] text-[var(--ink-tertiary)] uppercase">
              {dateStamp()}
            </p>
            <h1 className="font-display mt-0.5 text-[36px] leading-[1.0] font-medium text-[var(--ink-primary)]">
              Sanctuary<span className="text-[var(--accent)]">.</span>
            </h1>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setTab('library')}
              className="liquid-glass flex h-9 w-9 items-center justify-center rounded-full text-[var(--ink-primary)] transition active:scale-90"
              aria-label="Search library"
            >
              <Search className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}
              className="liquid-glass flex h-9 w-9 items-center justify-center rounded-full text-[var(--ink-primary)] transition active:scale-90"
              aria-label="Toggle theme"
            >
              {resolvedTheme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </header>

        {/* Asymmetric 3D Hardcover Hero Spread */}
        {heroBook && (
          <div className="relative z-10 mt-6 flex items-end gap-5">
            <button
              type="button"
              onClick={() => openBook(heroBook, undefined, true)}
              className="shrink-0 transition-transform duration-200 active:scale-[0.97]"
              aria-label={`Play ${heroBook.title}`}
            >
              <HardcoverJacket
                src={heroBook.cover}
                title={heroBook.title}
                author={heroBook.author}
                size="hero"
                progressRatio={heroRatio}
                isLocal={heroBook.sourceKind === 'local'}
              />
            </button>

            <div className="flex min-w-0 flex-1 flex-col gap-2.5 pb-1">
              <p className="text-[10px] font-bold tracking-[0.16em] text-[var(--accent)] uppercase">
                {heroProg ? `Chapter ${heroProg.chapterIndex + 1} · Picked Up` : 'Featured Edition'}
              </p>
              <h2 className="font-display line-clamp-3 text-[26px] leading-[1.06] font-semibold text-[var(--ink-primary)]">
                {heroBook.title}
              </h2>
              <p className="font-display truncate text-[14px] italic text-[var(--ink-secondary)]">
                {heroBook.author}
              </p>

              {heroProg && (
                <div className="flex flex-col gap-1.5 pt-0.5">
                  <div className="h-[2.5px] w-full overflow-hidden rounded-full bg-[var(--rule-strong)]">
                    <div className="h-full rounded-full bg-[var(--accent)]" style={{ width: `${Math.max(4, Math.round(heroRatio * 100))}%` }} />
                  </div>
                  <p className="font-mono-num text-[10.5px] font-medium text-[var(--ink-tertiary)]">
                    {heroRemainingMs > 0
                      ? `${formatDurationCompact(heroRemainingMs)} left${Math.abs(heroSpeed - 1) > 0.04 ? ` at ${heroSpeed}×` : ''}`
                      : `${Math.round(heroRatio * 100)}% complete`}
                  </p>
                </div>
              )}

              <button
                type="button"
                onClick={() => openBook(heroBook, undefined, true)}
                className="mt-1 inline-flex h-10 w-fit items-center gap-2 rounded-full bg-[var(--accent)] px-5 text-[13px] font-semibold text-[var(--accent-ink)] shadow-[0_10px_24px_var(--accent-glow)] transition active:scale-95"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                {heroProg ? 'Continue' : 'Begin'}
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Editorial 1px divider */}
      <div className="mx-5 h-px bg-[var(--hairline)]" />

      {/* Horizontal Unboxed 3D Hardcover Shelf — Picked Up */}
      {startedBooks.length > 0 && (
        <section className="flex flex-col gap-4">
          <div className="flex items-baseline justify-between px-5">
            <div>
              <p className="text-[9.5px] font-bold tracking-[0.16em] text-[var(--ink-tertiary)] uppercase">In Progress</p>
              <h2 className="font-display text-[23px] leading-tight font-medium text-[var(--ink-primary)]">Picked Up</h2>
            </div>
            <button type="button" onClick={() => setTab('library')} className="text-[12px] font-semibold text-[var(--accent)]">
              All {catalog.length}
            </button>
          </div>
          <div className="no-scrollbar flex gap-4 overflow-x-auto px-5 pb-3">
            {startedBooks.slice(0, 12).map((b) => (
              <BookCard
                key={b.bookId}
                book={b}
                compact
                progress={progressMap[b.bookId]}
                isDownloaded={Object.keys(offlineMap).some(
                  (k) => k.startsWith(`${b.bookId}:`) && offlineMap[k].status === 'downloaded'
                )}
                onClick={() => openBook(b)}
              />
            ))}
          </div>
        </section>
      )}

      {/* Local M4B/M4A Folder Stack */}
      <section className="flex flex-col gap-3.5 px-5">
        <div className="flex items-baseline justify-between">
          <div>
            <p className="text-[9.5px] font-bold tracking-[0.16em] text-[var(--ink-tertiary)] uppercase">In-Place Storage</p>
            <h2 className="font-display text-[23px] leading-tight font-medium text-[var(--ink-primary)]">On This Phone</h2>
          </div>
          <button type="button" onClick={() => setTab('device')} className="text-[12px] font-semibold text-[var(--accent)]">
            Manage
          </button>
        </div>

        {localBooks.length > 0 ? (
          <div className="no-scrollbar -mx-5 flex gap-4 overflow-x-auto px-5 pb-3">
            {localBooks.map((b) => (
              <BookCard
                key={b.bookId}
                book={b}
                compact
                progress={progressMap[b.bookId]}
                isDownloaded
                onClick={() => openBook(b)}
              />
            ))}
          </div>
        ) : (
          <button
            type="button"
            onClick={() => {
              pickAndScanSafFolder().catch(() => {});
              setTab('device');
            }}
            className="paper-card flex items-center gap-4 rounded-[22px] p-4 text-left transition active:scale-[0.98]"
          >
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[16px] bg-[var(--accent-soft)] text-[var(--accent)]">
              <FolderPlus className="h-5 w-5" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="font-display text-[17px] font-semibold text-[var(--ink-primary)]">Mount a local audiobook folder</p>
              <p className="text-[12px] text-[var(--ink-secondary)]">
                Play .m4b, .m4a & .mp3 directly — zero duplicate storage.
              </p>
            </div>
          </button>
        )}
      </section>

      <div className="mx-5 h-px bg-[var(--hairline)]" />

      {/* Curated Editorial 3-Column Unboxed Bookshelf */}
      <section className="flex flex-col gap-4 px-5">
        <div>
          <p className="text-[9.5px] font-bold tracking-[0.16em] text-[var(--ink-tertiary)] uppercase">Curated Library</p>
          <h2 className="font-display text-[23px] leading-tight font-medium text-[var(--ink-primary)]">From the Shelf</h2>
        </div>
        <div className="grid grid-cols-3 gap-x-3.5 gap-y-6">
          {catalog.slice(0, 9).map((b) => (
            <BookCard
              key={b.bookId}
              book={b}
              progress={progressMap[b.bookId]}
              isDownloaded={Object.keys(offlineMap).some(
                (k) => k.startsWith(`${b.bookId}:`) && offlineMap[k].status === 'downloaded'
              )}
              onClick={() => openBook(b)}
            />
          ))}
        </div>
      </section>
    </div>
  );
}
