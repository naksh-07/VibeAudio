import { useMemo } from 'react';
import { computeBookElapsedTotal, computeConsecutiveStreak, formatDurationCompact, formatProgressReadout, formatShortChapterLabel } from '@vibeaudio/core';
import {
  ArrowDown,
  ArrowUp,
  Bookmark,
  Contrast,
  History,
  Moon,
  Pause,
  Play,
  Search,
  Sparkles,
  Sun,
  Trash2
} from 'lucide-react';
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
  const catalog = useVibeStore((s) => s.catalog);
  const catalogLoading = useVibeStore((s) => s.catalogLoading);
  const localBooks = useVibeStore((s) => s.localBooks);
  const safFolders = useVibeStore((s) => s.safFolders);
  const queueBookIds = useVibeStore((s) => s.queueBookIds);
  const progressMap = useVibeStore((s) => s.progressMap);
  const offlineMap = useVibeStore((s) => s.offlineMap);
  const sessions = useVibeStore((s) => s.sessions);
  const currentBook = useVibeStore((s) => s.currentBook);
  const currentChapterIndex = useVibeStore((s) => s.currentChapterIndex);
  const positionMs = useVibeStore((s) => s.positionMs);
  const durationMs = useVibeStore((s) => s.durationMs);
  const playbackSpeed = useVibeStore((s) => s.playbackSpeed);
  const isPlaying = useVibeStore((s) => s.isPlaying);
  const resolvedTheme = useVibeStore((s) => s.resolvedTheme);
  const catalogError = useVibeStore((s) => s.catalogError);
  const refreshCatalog = useVibeStore((s) => s.refreshCatalog);
  const readoutMode = useVibeStore((s) => s.readoutMode);
  const lastAutoRewindFeedback = useVibeStore((s) => s.lastAutoRewindFeedback);
  const cycleTheme = useVibeStore((s) => s.cycleTheme);
  const cycleReadoutMode = useVibeStore((s) => s.cycleReadoutMode);
  const setTab = useVibeStore((s) => s.setTab);
  const openLibrary = useVibeStore((s) => s.openLibrary);
  const openBook = useVibeStore((s) => s.openBook);
  const togglePlayPause = useVibeStore((s) => s.togglePlayPause);
  const openSheet = useVibeStore((s) => s.openSheet);
  const addBookmark = useVibeStore((s) => s.addBookmark);
  const moveQueueItem = useVibeStore((s) => s.moveQueueItem);
  const removeFromQueue = useVibeStore((s) => s.removeFromQueue);

  const allBooks = useMemo(() => [...localBooks, ...catalog], [localBooks, catalog]);
  const startedLocal = useMemo(
    () =>
      localBooks
        .filter((b) => progressMap[b.bookId]?.status === 'started')
        .sort((a, b) => (Date.parse(progressMap[b.bookId]?.updatedAt || '') || 0) - (Date.parse(progressMap[a.bookId]?.updatedAt || '') || 0)),
    [localBooks, progressMap]
  );
  const startedAll = useMemo(
    () =>
      allBooks
        .filter((b) => progressMap[b.bookId]?.status === 'started')
        .sort((a, b) => (Date.parse(progressMap[b.bookId]?.updatedAt || '') || 0) - (Date.parse(progressMap[a.bookId]?.updatedAt || '') || 0)),
    [allBooks, progressMap]
  );

  // Local-first priority: active book -> started local -> first local -> started cloud -> first cloud
  const heroBook = currentBook || startedLocal[0] || localBooks[0] || startedAll[0] || catalog[0] || null;
  const pickedUpBooks = startedAll.filter((b) => b.bookId !== heroBook?.bookId);
  const heroProg = heroBook ? progressMap[heroBook.bookId] : undefined;
  const isHeroCurrent = Boolean(heroBook && currentBook && heroBook.bookId === currentBook.bookId);
  const heroPosMs = isHeroCurrent ? positionMs : (heroProg?.positionMs ?? 0);
  const heroDurMs = isHeroCurrent ? (durationMs || heroProg?.durationMs || 0) : (heroProg?.durationMs ?? 0);
  const heroChIdx = isHeroCurrent ? currentChapterIndex : (heroProg?.chapterIndex ?? 0);
  const heroTotalCh = isHeroCurrent
    ? Math.max(currentBook!.chapters.length, currentBook!.totalChapters || 1)
    : Math.max(heroProg?.totalChapters ?? 1, heroBook?.chapters.length ?? 0, 1);
  const heroRatio = heroDurMs > 0 ? Math.min(1, heroPosMs / heroDurMs) : 0;
  const heroSpeed = isHeroCurrent ? playbackSpeed : (heroProg?.playbackSpeed ?? 1);
  const isHeroPlaying = isHeroCurrent && isPlaying;
  const heroBookTotals = useMemo(() => {
    if (!heroBook) return { bookElapsedMs: undefined as number | undefined, bookTotalMs: undefined as number | undefined };
    const res = computeBookElapsedTotal(heroBook.chapters, heroChIdx, heroPosMs, heroDurMs, heroTotalCh);
    return {
      bookElapsedMs: res.bookTotalMs > 0 ? res.bookElapsedMs : undefined,
      bookTotalMs: res.bookTotalMs > 0 ? res.bookTotalMs : undefined
    };
  }, [heroBook, heroChIdx, heroPosMs, heroDurMs]);

  const totalSavedMs = useMemo(
    () =>
      sessions.reduce(
        (sum, s) => sum + (s.savedBySpeedMs ?? 0) + (s.savedBySilenceMs ?? 0),
        0
      ),
    [sessions]
  );
  const streakDays = useMemo(() => computeConsecutiveStreak(sessions), [sessions]);
  const queueBooks = useMemo(
    () =>
      queueBookIds
        .map((id) => allBooks.find((b) => b.bookId === id))
        .filter((b): b is NonNullable<typeof b> => Boolean(b)),
    [queueBookIds, allBooks]
  );

  return (
    <div
      className="relative z-10 mx-auto flex w-full max-w-[520px] flex-col gap-5"
      style={{ paddingBottom: 'calc(196px + var(--safe-bottom))' }}
    >
      {/* Full-bleed feathered Aurora extending behind Hero and dissolving invisibly into canvas (zero hard seam!) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 z-0 h-[440px]"
      >
        <AuroraBackdrop
          coverUrl={heroBook?.cover}
          theme={resolvedTheme === 'light' ? 'light' : 'dark'}
          paused={!isPlaying}
          fadeBottom
          className={resolvedTheme === 'amoled' ? 'opacity-60' : resolvedTheme === 'light' ? 'opacity-85' : 'opacity-80'}
        />
      </div>

      <section className="relative z-10 px-5 pt-4 pb-4" style={{ paddingTop: 'calc(16px + var(--safe-top))' }}>

        <header className="relative z-10 flex items-end justify-between">
          <div>
            <p className="text-[11px] font-bold tracking-[0.16em] text-[var(--ink-tertiary)] uppercase">
              {dateStamp()}
            </p>
            <h1 className="font-display mt-0.5 text-[36px] leading-[1.05] font-medium text-[var(--ink-primary)]">
              Listen<span className="text-[var(--accent)]">.</span>
            </h1>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => openLibrary({ focusSearch: Date.now() })}
              className="liquid-glass flex h-11 w-11 items-center justify-center rounded-full text-[var(--ink-primary)] transition active:scale-90"
              aria-label="Search library"
            >
              <Search className="h-4.5 w-4.5" />
            </button>
            <button
              type="button"
              onClick={() => cycleTheme()}
              className="liquid-glass flex h-11 w-11 items-center justify-center rounded-full text-[var(--ink-primary)] transition active:scale-90"
              aria-label={`Theme: ${resolvedTheme}. Tap to cycle (Light, Dark, AMOLED)`}
              title={`Theme: ${resolvedTheme}`}
            >
              {resolvedTheme === 'light' ? (
                <Sun className="h-4.5 w-4.5" />
              ) : resolvedTheme === 'amoled' ? (
                <Contrast className="h-4.5 w-4.5" />
              ) : (
                <Moon className="h-4.5 w-4.5" />
              )}
            </button>
          </div>
        </header>

        {/* Streak & time-saved pills rendered independently so "0d streak" never shows */}
        {(streakDays > 0 || totalSavedMs >= 60_000) && (
          <div className="relative z-10 mt-2.5 flex flex-wrap gap-2">
            {streakDays > 0 && (
              <span className="font-mono-num inline-flex items-center gap-1.5 rounded-full bg-[var(--accent-soft)] px-3 py-1 text-[11px] font-bold text-[var(--accent)]">
                {streakDays}d streak
              </span>
            )}
            {totalSavedMs >= 60_000 && (
              <span className="font-mono-num inline-flex items-center gap-1.5 rounded-full bg-[var(--surface-sunken)] px-3 py-1 text-[11px] font-semibold text-[var(--ink-secondary)]">
                {formatDurationCompact(totalSavedMs)} saved
              </span>
            )}
          </div>
        )}

        {/* Continue Listening Hero Card */}
        {heroBook && (
          <div className="relative z-10 mt-4 flex items-end gap-3.5">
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

            <div className="flex min-w-0 flex-1 flex-col gap-1.5 pb-0.5">
              <p className="text-[11px] font-bold tracking-[0.14em] text-[var(--accent)] uppercase">
                {heroBook.sourceKind === 'local' ? 'On Phone' : 'Cloud'} ·{' '}
                {(heroProg || isHeroCurrent) ? formatShortChapterLabel(heroBook.chapters[heroChIdx]?.name, heroChIdx) : 'Ready'}
              </p>
              <h2 className="font-display line-clamp-2 py-0.5 text-[24px] leading-[1.3] font-semibold text-[var(--ink-primary)]">
                {heroBook.title}
              </h2>
              <p className="font-display truncate text-[14px] italic text-[var(--ink-secondary)]">
                {heroBook.author}
              </p>

              {(heroProg || isHeroCurrent) && (
                <div className="flex flex-col gap-1 pt-0.5">
                  <div className="h-[2.5px] w-full overflow-hidden rounded-full bg-[var(--rule-strong)]">
                    <div
                      className="h-full rounded-full bg-[var(--accent)]"
                      style={{ width: `${Math.max(4, Math.round(heroRatio * 100))}%` }}
                    />
                  </div>
                  <button
                    type="button"
                    onClick={cycleReadoutMode}
                    className="font-mono-num inline-flex min-h-[44px] w-fit items-center text-left text-[11.5px] font-medium text-[var(--ink-secondary)] transition active:text-[var(--accent)]"
                    title="Tap to toggle chapter / book time left"
                  >
                    {formatProgressReadout({
                      mode: readoutMode,
                      positionMs: heroPosMs,
                      durationMs: heroDurMs,
                      bookElapsedMs: heroBookTotals.bookElapsedMs,
                      bookTotalMs: heroBookTotals.bookTotalMs,
                      chapterIndex: heroChIdx,
                      totalChapters: heroTotalCh,
                      playbackSpeed: heroSpeed
                    })}
                  </button>
                </div>
              )}

              {lastAutoRewindFeedback && Date.now() < lastAutoRewindFeedback.expiresAtMs && (
                <span className="font-mono-num inline-flex w-fit items-center gap-1 rounded-full bg-[var(--surface-sunken)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--accent)]">
                  <History className="h-3 w-3 shrink-0" /> Auto-rewound {lastAutoRewindFeedback.rewindSec}s
                </span>
              )}

              <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => (isHeroPlaying ? togglePlayPause() : openBook(heroBook, undefined, true))}
                  className="inline-flex h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-[var(--accent)] px-4 text-[13px] font-semibold text-[var(--accent-ink)] shadow-[0_8px_20px_var(--accent-glow)] transition active:scale-95"
                >
                  {isHeroPlaying ? (
                    <>
                      <Pause className="h-3.5 w-3.5 shrink-0 fill-current" />
                      <span>Pause</span>
                    </>
                  ) : (
                    <>
                      <Play className="h-3.5 w-3.5 shrink-0 fill-current" />
                      <span>{heroProg ? 'Continue' : 'Begin'}</span>
                    </>
                  )}
                </button>
                {currentBook && (
                  <button
                    type="button"
                    onClick={() => addBookmark()}
                    className="liquid-glass flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[var(--ink-primary)]"
                    aria-label="Quick bookmark"
                  >
                    <Bookmark className="h-4 w-4 shrink-0" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => openSheet('subai', 'ai')}
                  className="liquid-glass flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[var(--accent)]"
                  aria-label="Subtitles and AI Companion"
                >
                  <Sparkles className="h-4 w-4 shrink-0" />
                </button>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Local-First Phone Folders Section (shown only once user has mounted local books) */}
      {localBooks.length > 0 && (
        <>
          <div className="mx-5 h-px bg-[var(--hairline)]" />
          <section className="flex flex-col gap-3 px-5">
            <div className="flex items-end justify-between">
              <div>
                <p className="text-[11px] font-bold tracking-[0.14em] text-[var(--ink-tertiary)] uppercase">
                  {`On This Phone · ${safFolders.length} folder${safFolders.length === 1 ? '' : 's'}`}
                </p>
                <h2 className="font-display text-[21px] leading-tight font-medium text-[var(--ink-primary)]">
                  Local Library
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setTab('library')}
                className="min-h-[44px] text-[12px] font-semibold text-[var(--accent)]"
              >
                {`All ${localBooks.length}`}
              </button>
            </div>

            <div className="no-scrollbar -mx-5 flex gap-4 overflow-x-auto px-5 pb-2">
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
          </section>
        </>
      )}

      {/* Started Books Rail (deduplicated from Hero) */}
      {pickedUpBooks.length > 0 && (
        <section className="flex flex-col gap-3">
          <div className="flex items-end justify-between px-5">
            <div>
              <p className="text-[11px] font-bold tracking-[0.14em] text-[var(--ink-tertiary)] uppercase">In Progress</p>
              <h2 className="font-display text-[22px] leading-tight font-medium text-[var(--ink-primary)]">Picked Up</h2>
            </div>
            <button type="button" onClick={() => openLibrary({ status: 'started' })} className="min-h-[44px] text-[12px] font-semibold text-[var(--accent)]">
              Manage
            </button>
          </div>
          <div className="no-scrollbar flex gap-4 overflow-x-auto px-5 pb-2">
            {pickedUpBooks.slice(0, 12).map((b) => (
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

      {/* Up Next Queue Strip */}
      {queueBooks.length > 0 && (
        <section className="flex flex-col gap-3 px-5">
          <div className="flex items-baseline justify-between">
            <h2 className="font-display text-[21px] font-medium text-[var(--ink-primary)]">Up Next Queue</h2>
            <span className="font-mono-num text-[11px] font-semibold text-[var(--ink-tertiary)]">
              {queueBooks.length} queued
            </span>
          </div>
          <div className="flex flex-col gap-2">
            {queueBooks.map((b, idx) => (
              <div key={b.bookId} className="paper-card flex items-center gap-3 rounded-[16px] px-3 py-2.5">
                <span className="font-mono-num w-5 text-[11px] font-bold text-[var(--accent)]">{idx + 1}</span>
                <button type="button" onClick={() => openBook(b)} className="min-w-0 flex-1 text-left">
                  <p className="font-display truncate text-[15px] font-semibold text-[var(--ink-primary)]">{b.title}</p>
                  <p className="truncate text-[11px] text-[var(--ink-secondary)]">{b.author}</p>
                </button>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={idx === 0}
                    onClick={() => moveQueueItem(b.bookId, -1)}
                    className="flex h-11 w-11 items-center justify-center rounded-full bg-[var(--surface-sunken)] text-[var(--ink-secondary)] disabled:opacity-30"
                    aria-label="Move up"
                  >
                    <ArrowUp className="h-4 w-4 shrink-0" />
                  </button>
                  <button
                    type="button"
                    disabled={idx === queueBooks.length - 1}
                    onClick={() => moveQueueItem(b.bookId, 1)}
                    className="flex h-11 w-11 items-center justify-center rounded-full bg-[var(--surface-sunken)] text-[var(--ink-secondary)] disabled:opacity-30"
                    aria-label="Move down"
                  >
                    <ArrowDown className="h-4 w-4 shrink-0" />
                  </button>
                  <button
                    type="button"
                    onClick={() => removeFromQueue(b.bookId)}
                    className="flex h-11 w-11 items-center justify-center rounded-full text-[var(--danger)]"
                    aria-label="Remove from queue"
                  >
                    <Trash2 className="h-4 w-4 shrink-0" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      <div className="mx-5 h-px bg-[var(--hairline)]" />

      {/* Cloud Library Shelf */}
      <section className="flex flex-col gap-3 px-5">
        <div className="flex items-end justify-between">
          <div>
            <p className="text-[11px] font-bold tracking-[0.14em] text-[var(--ink-tertiary)] uppercase">
              Cloud Library
            </p>
            <h2 className="font-display text-[22px] leading-tight font-medium text-[var(--ink-primary)]">
              Curated Shelf
            </h2>
          </div>
          <button type="button" onClick={() => openLibrary({ source: 'cloud' })} className="min-h-[44px] text-[12px] font-semibold text-[var(--accent)]">
            Browse
          </button>
        </div>
        {catalogLoading && catalog.length === 0 ? (
          <div className="grid grid-cols-3 gap-x-3.5 gap-y-6">
            {Array.from({ length: 6 }).map((_, idx) => (
              <div key={idx} className="flex flex-col gap-2">
                <div className="aspect-[2/3] w-full animate-pulse rounded-[8px] bg-[var(--surface-sunken)]" />
                <div className="h-3 w-4/5 animate-pulse rounded bg-[var(--surface-sunken)]" />
                <div className="h-2.5 w-3/5 animate-pulse rounded bg-[var(--surface-sunken)]" />
              </div>
            ))}
          </div>
        ) : catalogError && catalog.length === 0 ? (
          <div className="paper-card flex items-center justify-between gap-3 rounded-[18px] p-4">
            <p className="text-[12.5px] text-[var(--ink-secondary)]">Couldn&apos;t load cloud catalog (offline?)</p>
            <button
              type="button"
              onClick={() => refreshCatalog(true)}
              className="min-h-[44px] shrink-0 rounded-full bg-[var(--accent)] px-4 text-[12px] font-semibold text-[var(--accent-ink)]"
            >
              Retry
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-3 gap-x-3.5 gap-y-6">
            {catalog.slice(0, 6).map((b) => (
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
        )}
      </section>
    </div>
  );
}
