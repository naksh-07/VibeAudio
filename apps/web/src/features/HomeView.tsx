import { formatDurationCompact } from '@vibeaudio/core';
import { FolderPlus, Moon, Play, Search, Sun } from 'lucide-react';
import { BookCard } from '../components/BookCard.tsx';
import { buildFallbackCoverSvg } from '../domain/cover-palette.ts';
import { useVibeStore } from '../stores/useVibeStore.ts';

function greetingText(): string {
  const hr = new Date().getHours();
  if (hr < 12) return 'Good morning';
  if (hr < 17) return 'Good afternoon';
  return 'Good evening';
}

export function HomeView() {
  const {
    catalog,
    localBooks,
    progressMap,
    offlineMap,
    currentBook,
    ambientGlow,
    resolvedTheme,
    setTheme,
    setTab,
    openBook,
    pickAndScanSafFolder
  } = useVibeStore();

  const allBooks = [...localBooks, ...catalog];
  const startedBooks = allBooks
    .filter((b) => progressMap[b.bookId]?.status === 'started')
    .sort((a, b) => Date.parse(progressMap[b.bookId]?.updatedAt || '') - Date.parse(progressMap[a.bookId]?.updatedAt || ''))
    .reverse();

  const heroBook = currentBook || startedBooks[0] || localBooks[0] || catalog[0] || null;
  const heroProg = heroBook ? progressMap[heroBook.bookId] : undefined;
  const heroRatio =
    heroProg && heroProg.durationMs > 0
      ? Math.min(100, Math.round((heroProg.positionMs / heroProg.durationMs) * 100))
      : 0;
  const heroRemainingMs =
    heroProg && heroProg.durationMs > 0 ? Math.max(0, heroProg.durationMs - heroProg.positionMs) : 0;

  return (
    <div className="mx-auto flex w-full max-w-[520px] flex-col gap-6 px-4 pt-3 pb-44">
      {/* Floating translucent greeting header */}
      <header className="flex items-center justify-between pt-[var(--safe-top)]">
        <div>
          <p className="text-[11px] font-semibold tracking-[0.14em] text-[var(--ink-tertiary)] uppercase">
            VibeAudio Sanctuary
          </p>
          <h1 className="font-display text-[30px] leading-[1.08] font-semibold text-[var(--ink-primary)]">
            {greetingText()}
          </h1>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setTab('library')}
            className="paper-card flex h-10 w-10 items-center justify-center rounded-full text-[var(--ink-secondary)] transition active:scale-95"
            aria-label="Search library"
          >
            <Search className="h-4.5 w-4.5" />
          </button>
          <button
            type="button"
            onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}
            className="paper-card flex h-10 w-10 items-center justify-center rounded-full text-[var(--ink-secondary)] transition active:scale-95"
            aria-label="Toggle theme"
          >
            {resolvedTheme === 'dark' ? <Sun className="h-4.5 w-4.5" /> : <Moon className="h-4.5 w-4.5" />}
          </button>
        </div>
      </header>

      {/* Resume Hero Card with soft cover-tinted ambient wash */}
      {heroBook && (
        <section
          className="paper-card relative overflow-hidden rounded-[26px] p-4"
          style={{
            backgroundImage: `radial-gradient(circle at 18% 25%, ${
              resolvedTheme === 'dark' ? ambientGlow.dark : ambientGlow.light
            }, transparent 68%)`
          }}
        >
          <div className="flex gap-4">
            <img
              src={heroBook.cover || buildFallbackCoverSvg(heroBook.title, heroBook.author)}
              alt={heroBook.title}
              className="cover-jacket aspect-[2/3] w-[108px] shrink-0 rounded-[14px] object-cover"
              onError={(e) => {
                const img = e.currentTarget;
                if (!img.src.startsWith('data:')) img.src = buildFallbackCoverSvg(heroBook.title, heroBook.author);
              }}
            />
            <div className="flex min-w-0 flex-1 flex-col justify-between py-0.5">
              <div>
                <p className="text-[10.5px] font-bold tracking-[0.12em] text-[var(--accent)] uppercase">
                  {heroProg ? 'Continue Listening' : 'Featured Pick'}
                </p>
                <h2 className="font-display mt-1 line-clamp-2 text-[22px] leading-[1.12] font-semibold text-[var(--ink-primary)]">
                  {heroBook.title}
                </h2>
                <p className="mt-0.5 truncate text-[13px] font-medium text-[var(--ink-secondary)]">
                  {heroBook.author}
                </p>
              </div>

              <div className="flex flex-col gap-2">
                {heroProg && (
                  <>
                    <div className="flex items-center justify-between text-[11px] font-medium text-[var(--ink-tertiary)]">
                      <span className="font-mono-num">Ch {heroProg.chapterIndex + 1}</span>
                      <span className="font-mono-num">
                        {heroRemainingMs > 0 ? `${formatDurationCompact(heroRemainingMs)} left` : `${heroRatio}%`}
                      </span>
                    </div>
                    <div className="h-[4px] w-full overflow-hidden rounded-full bg-[var(--hairline)]">
                      <div className="h-full rounded-full bg-[var(--accent)]" style={{ width: `${Math.max(4, heroRatio)}%` }} />
                    </div>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => openBook(heroBook, undefined, true)}
                  className="inline-flex h-10 w-fit items-center gap-2 rounded-full bg-[var(--accent)] px-5 text-[13.5px] font-semibold text-[var(--accent-ink)] shadow-[0_6px_18px_var(--accent-glow)] transition active:scale-95"
                >
                  <Play className="h-3.5 w-3.5 fill-current" />
                  {heroProg ? 'Resume' : 'Listen Now'}
                </button>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Continue Listening Rail */}
      {startedBooks.length > 0 && (
        <section className="flex flex-col gap-3">
          <div className="flex items-baseline justify-between">
            <h2 className="font-display text-[21px] font-semibold text-[var(--ink-primary)]">Continue Listening</h2>
            <button type="button" onClick={() => setTab('library')} className="text-[12.5px] font-semibold text-[var(--accent)]">
              See all
            </button>
          </div>
          <div className="no-scrollbar -mx-4 flex gap-3 overflow-x-auto px-4 pb-1">
            {startedBooks.slice(0, 10).map((b) => (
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

      {/* On This Phone (Local M4B/M4A/MP3) */}
      <section className="flex flex-col gap-3">
        <div className="flex items-baseline justify-between">
          <h2 className="font-display text-[21px] font-semibold text-[var(--ink-primary)]">On This Phone</h2>
          <button
            type="button"
            onClick={() => setTab('device')}
            className="text-[12.5px] font-semibold text-[var(--accent)]"
          >
            Manage
          </button>
        </div>
        {localBooks.length > 0 ? (
          <div className="grid grid-cols-2 gap-3">
            {localBooks.slice(0, 4).map((b) => (
              <BookCard
                key={b.bookId}
                book={b}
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
            className="paper-card flex items-center gap-3.5 rounded-[20px] p-4 text-left transition active:scale-[0.98]"
          >
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[14px] bg-[var(--accent-soft)] text-[var(--accent)]">
              <FolderPlus className="h-5 w-5" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-[14px] font-semibold text-[var(--ink-primary)]">Add local .m4b / .m4a folder</p>
              <p className="text-[12px] text-[var(--ink-secondary)]">
                Play audiobooks straight from phone storage — zero duplicate copy.
              </p>
            </div>
          </button>
        )}
      </section>

      {/* Recently Added Cloud Shelf */}
      <section className="flex flex-col gap-3">
        <h2 className="font-display text-[21px] font-semibold text-[var(--ink-primary)]">From Your Shelf</h2>
        <div className="grid grid-cols-2 gap-3">
          {catalog.slice(0, 8).map((b) => (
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
