import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, FolderTree, FolderPlus, LayoutGrid, List, MoreVertical, Search, X } from 'lucide-react';
import { BookCard } from '../components/BookCard.tsx';
import { VibeSelect } from '../components/VibeSelect.tsx';
import { buildFallbackCoverSvg } from '../domain/cover-palette.ts';
import { pushBackInterceptor } from '../domain/back-interceptor.ts';
import { useDialogFocusTrap } from '../hooks/useDialogFocusTrap.ts';
import { isAndroidNative } from '../adapters/capacitor-native-adapter.ts';
import { useVibeStore } from '../stores/useVibeStore.ts';
import { formatShortChapterLabel, type AudiobookItem } from '@vibeaudio/core';

type SourceTab = 'local' | 'cloud' | 'all';
type StatusFilter = 'all' | 'new' | 'started' | 'finished';
type LayoutMode = 'grid' | 'list' | 'folder';
type SortMode = 'recent' | 'added' | 'title' | 'author' | 'chapters';

const STATUS_TABS: Array<{ id: StatusFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'new', label: 'New' },
  { id: 'started', label: 'Started' },
  { id: 'finished', label: 'Finished' }
];

export function LibraryView() {
  const catalog = useVibeStore((s) => s.catalog);
  const catalogLoading = useVibeStore((s) => s.catalogLoading);
  const catalogError = useVibeStore((s) => s.catalogError);
  const refreshCatalog = useVibeStore((s) => s.refreshCatalog);
  const localBooks = useVibeStore((s) => s.localBooks);
  const progressMap = useVibeStore((s) => s.progressMap);
  const offlineMap = useVibeStore((s) => s.offlineMap);
  const openBook = useVibeStore((s) => s.openBook);
  const openBookDetails = useVibeStore((s) => s.openBookDetails);
  const addToQueue = useVibeStore((s) => s.addToQueue);
  const setManualBookStatus = useVibeStore((s) => s.setManualBookStatus);
  const importLocalFiles = useVibeStore((s) => s.importLocalFiles);
  const pickAndScanSafFolder = useVibeStore((s) => s.pickAndScanSafFolder);
  const showToast = useVibeStore((s) => s.showToast);
  const libraryIntent = useVibeStore((s) => s.libraryIntent);
  const consumeLibraryIntent = useVibeStore((s) => s.consumeLibraryIntent);

  // Local-first default per user decision
  const [sourceTab, setSourceTab] = useState<SourceTab>('local');
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [layout, setLayout] = useState<LayoutMode>('grid');
  const [sortBy, setSortBy] = useState<SortMode>('recent');
  const [visibleLimit, setVisibleLimit] = useState(36);
  const [menuBook, setMenuBook] = useState<AudiobookItem | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const menuDialogRef = useRef<HTMLDivElement>(null);
  useDialogFocusTrap(Boolean(menuBook), menuDialogRef);

  useEffect(() => {
    if (!libraryIntent) return;
    if (libraryIntent.source) setSourceTab(libraryIntent.source);
    if (libraryIntent.status) setStatusFilter(libraryIntent.status);
    if (libraryIntent.focusSearch) {
      window.requestAnimationFrame(() => {
        searchInputRef.current?.focus();
      });
    }
    consumeLibraryIntent();
  }, [libraryIntent, consumeLibraryIntent]);

  useEffect(() => {
    if (!menuBook) return;
    const removeBack = pushBackInterceptor(() => {
      setMenuBook(null);
      return true;
    }, 'tab');
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuBook(null);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      removeBack();
      window.removeEventListener('keydown', onKey);
    };
  }, [menuBook]);

  const books = useMemo(() => {
    if (sourceTab === 'local') return localBooks;
    if (sourceTab === 'cloud') return catalog;
    const seen = new Set<string>();
    return [...localBooks, ...catalog].filter((b) => {
      if (seen.has(b.bookId)) return false;
      seen.add(b.bookId);
      return true;
    });
  }, [sourceTab, localBooks, catalog]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = books.filter((b) => {
      if (
        q &&
        !b.title.toLowerCase().includes(q) &&
        !b.author.toLowerCase().includes(q) &&
        !(b.narrator || '').toLowerCase().includes(q) &&
        !(b.series || '').toLowerCase().includes(q) &&
        !b.genre.toLowerCase().includes(q)
      ) {
        return false;
      }
      const prog = progressMap[b.bookId];
      if (statusFilter === 'new') return !prog || prog.status === 'new';
      if (statusFilter === 'started') return prog?.status === 'started';
      if (statusFilter === 'finished') return prog?.status === 'finished';
      return true;
    });

    return [...list].sort((a, b) => {
      if (sortBy === 'title') return a.title.localeCompare(b.title);
      if (sortBy === 'author') return a.author.localeCompare(b.author);
      if (sortBy === 'chapters') return (b.totalChapters || b.chapters.length) - (a.totalChapters || a.chapters.length);
      if (sortBy === 'added') return (Date.parse(b.addedAt || '') || 0) - (Date.parse(a.addedAt || '') || 0);
      const ta = Date.parse(progressMap[a.bookId]?.updatedAt || a.addedAt || '') || 0;
      const tb = Date.parse(progressMap[b.bookId]?.updatedAt || b.addedAt || '') || 0;
      return tb - ta;
    });
  }, [books, query, statusFilter, sortBy, progressMap]);

  const downloadedBookIds = useMemo(() => {
    const ids = new Set<string>();
    for (const [k, v] of Object.entries(offlineMap)) {
      if (v.status === 'downloaded') {
        const sep = k.indexOf(':');
        ids.add(sep > 0 ? k.slice(0, sep) : k);
      }
    }
    return ids;
  }, [offlineMap]);

  useEffect(() => {
    setVisibleLimit(36);
  }, [sourceTab, query, statusFilter, sortBy, layout]);

  const visibleBooks = useMemo(() => filtered.slice(0, visibleLimit), [filtered, visibleLimit]);
  const hasMoreBooks = filtered.length > visibleLimit;

  const safFolders = useVibeStore((s) => s.safFolders);
  const groupedFolders = useMemo(() => {
    const map = new Map<string, AudiobookItem[]>();
    for (const b of filtered) {
      let key = b.series?.trim() || b.genre?.trim() || 'Cloud';
      if (b.sourceKind === 'local') {
        const mounted = safFolders.find((f) => {
          const prefix = f.uri.endsWith('/') ? f.uri : `${f.uri}/`;
          return b.localFolderUri === f.uri || Boolean(b.localFolderUri?.startsWith(prefix));
        });
        key = mounted?.label || b.series?.trim() || 'Local Folders';
      }
      const cur = map.get(key) || [];
      cur.push(b);
      map.set(key, cur);
    }
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [filtered, safFolders]);

  return (
    <>
    <div
      inert={Boolean(menuBook) || undefined}
      className="mx-auto flex w-full max-w-[520px] flex-col gap-4 px-5 pt-3"
      style={{ paddingBottom: 'calc(196px + var(--safe-bottom))' }}
    >
      <header className="flex flex-col gap-3 pt-[var(--safe-top)]">
        <div className="flex items-end justify-between gap-2">
          <div>
            <p className="text-[11px] font-bold tracking-[0.16em] text-[var(--ink-tertiary)] uppercase">
              Your Collection
            </p>
            <h1 className="font-display mt-0.5 text-[32px] leading-none font-semibold text-[var(--ink-primary)]">
              Library<span className="text-[var(--accent)]">.</span>
            </h1>
          </div>
          <div className="flex items-center gap-1.5">
            <VibeSelect
              label="Sort books"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortMode)}
            >
              <option value="recent">Recent</option>
              <option value="added">Date Added</option>
              <option value="title">Title</option>
              <option value="author">Author</option>
              <option value="chapters">Length</option>
            </VibeSelect>
            <button
              type="button"
              onClick={() => setLayout(layout === 'grid' ? 'list' : layout === 'list' ? 'folder' : 'grid')}
              className="paper-card flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[var(--ink-secondary)]"
              aria-label="Cycle grid, list, or folder view"
              title={`View: ${layout}`}
            >
              {layout === 'grid' ? (
                <LayoutGrid className="h-4 w-4 shrink-0" />
              ) : layout === 'list' ? (
                <List className="h-4 w-4 shrink-0" />
              ) : (
                <FolderTree className="h-4 w-4 shrink-0" />
              )}
            </button>
          </div>
        </div>

        {/* Local-First Source Switch */}
        <div className="flex rounded-full bg-[var(--surface-sunken)] p-1" role="tablist" aria-label="Book source">
          {(
            [
              { id: 'local', label: `On Phone (${localBooks.length})` },
              { id: 'all', label: `All (${new Set([...localBooks, ...catalog].map((b) => b.bookId)).size})` },
              { id: 'cloud', label: `Cloud (${catalog.length})` }
            ] as Array<{ id: SourceTab; label: string }>
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={sourceTab === tab.id}
              onClick={() => setSourceTab(tab.id)}
              className={`min-h-[44px] flex-1 rounded-full text-[12px] font-semibold transition ${
                sourceTab === tab.id
                  ? 'bg-[var(--surface-elevated)] text-[var(--ink-primary)] shadow-sm'
                  : 'text-[var(--ink-secondary)]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Search */}
        <div className="va-search-pill flex h-11 items-center gap-2 rounded-full bg-[var(--surface-sunken)] pl-3.5 pr-1">
          <Search className="h-4 w-4 shrink-0 text-[var(--ink-tertiary)]" />
          <input
            ref={searchInputRef}
            type="search"
            aria-label="Search library"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Title, author, narrator, series..."
            className="h-full min-w-0 flex-1 bg-transparent text-[14px] text-[var(--ink-primary)] placeholder:text-[var(--ink-tertiary)] focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Clear search"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[var(--ink-tertiary)] transition active:bg-[var(--surface-elevated)]"
            >
              <X className="h-4 w-4 shrink-0" />
            </button>
          )}
        </div>

        {/* 3-State Lifecycle Tabs */}
        <div className="flex gap-2" role="tablist" aria-label="Reading status filter">
          {STATUS_TABS.map((f) => {
            const active = statusFilter === f.id;
            return (
              <button
                key={f.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setStatusFilter(f.id)}
                className={`min-h-[44px] flex-1 rounded-full text-[12px] font-semibold transition ${
                  active
                    ? 'bg-[var(--accent)] text-[var(--accent-ink)]'
                    : 'bg-[var(--surface-sunken)] text-[var(--ink-secondary)]'
                }`}
              >
                {f.label}
              </button>
            );
          })}
        </div>
      </header>

      {/* Primary SAF Mount CTA */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept=".m4b,.m4a,.mp3,.ogg,.opus,.flac,.wav,.mka,audio/*,image/*"
        className="hidden"
        onChange={(e) => {
          const list = e.target.files ? Array.from(e.target.files) : [];
          if (list.length) {
            importLocalFiles(list).catch((err) => {
              showToast(err instanceof Error ? err.message : 'Failed to import local audio files');
            });
          }
          e.target.value = '';
        }}
      />
      {sourceTab !== 'cloud' && (
        <button
          type="button"
          onClick={() => {
            if (isAndroidNative()) {
              pickAndScanSafFolder().catch((err) => {
                showToast(err instanceof Error ? err.message : 'Could not scan selected folder');
              });
            } else {
              fileInputRef.current?.click();
            }
          }}
          className="paper-card flex items-center gap-3 rounded-[18px] p-3.5 text-left transition active:scale-[0.98]"
        >
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px] bg-[var(--accent-soft)] text-[var(--accent)]">
            <FolderPlus className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-[13.5px] font-semibold text-[var(--ink-primary)]">
              {isAndroidNative() ? 'Add Local Folder' : 'Import Local Audio'}
            </p>
            <p className="text-[11.5px] text-[var(--ink-secondary)]">
              {isAndroidNative() ? '.m4b, .mp3, .opus, .flac & .srt locally' : 'Import .m4b, .mp3 & .opus in browser.'}
            </p>
          </div>
        </button>
      )}

      {catalogLoading && sourceTab === 'cloud' && !catalog.length ? (
        <div className="py-16 text-center text-[14px] text-[var(--ink-secondary)]">Loading shelf...</div>
      ) : catalogError && sourceTab === 'cloud' && !catalog.length ? (
        <div className="paper-card flex flex-col items-center gap-3 rounded-[22px] px-5 py-10 text-center">
          <p className="font-display text-[19px] font-medium text-[var(--ink-primary)]">Couldn&apos;t load cloud shelf</p>
          <p className="max-w-[260px] text-[12.5px] text-[var(--ink-secondary)]">{catalogError}</p>
          <button
            type="button"
            onClick={() => refreshCatalog(true)}
            className="min-h-[44px] rounded-full bg-[var(--accent)] px-5 text-[12.5px] font-semibold text-[var(--accent-ink)]"
          >
            Retry
          </button>
        </div>
      ) : filtered.length === 0 ? (
        <div className="paper-card flex flex-col items-center gap-3 rounded-[22px] px-5 py-12 text-center">
          <p className="font-display text-[19px] font-medium text-[var(--ink-primary)]">
            {query.trim() || statusFilter !== 'all'
              ? 'No matching audiobooks'
              : sourceTab === 'local' && localBooks.length === 0
                ? safFolders.length > 0
                  ? 'No audiobooks found in mounted folder'
                  : 'No local books mounted yet'
                : 'No matching audiobooks'}
          </p>
          <p className="max-w-[280px] text-[12.5px] text-[var(--ink-secondary)]">
            {query.trim() || statusFilter !== 'all'
              ? sourceTab === 'local' && localBooks.length === 0
                ? 'No matches on your phone — try clearing filters or browsing Cloud.'
                : 'Try clearing your search or status filter.'
              : sourceTab === 'local' && localBooks.length === 0
                ? safFolders.length > 0
                  ? 'Supported formats: .m4b, .m4a, .mp3, .opus, .flac. Try rescanning or switch to Cloud.'
                  : 'Add a folder from your phone or switch to Cloud to explore curated books.'
                : 'Try clearing your search or status filter.'}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2">
            {(query.trim() || statusFilter !== 'all') && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setStatusFilter('all');
                }}
                className="min-h-[44px] rounded-full bg-[var(--accent)] px-4 text-[12px] font-semibold text-[var(--accent-ink)]"
              >
                Clear filters
              </button>
            )}
            {sourceTab === 'local' && catalog.length > 0 && (
              <button
                type="button"
                onClick={() => setSourceTab('cloud')}
                className="min-h-[44px] rounded-full bg-[var(--surface-sunken)] px-4 text-[12px] font-semibold text-[var(--ink-primary)]"
              >
                Browse Cloud ({catalog.length})
              </button>
            )}
          </div>
        </div>
      ) : layout === 'grid' ? (
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-3 gap-x-3 gap-y-5">
            {visibleBooks.map((b) => (
              <BookCard
                key={b.bookId}
                book={b}
                progress={progressMap[b.bookId]}
                isDownloaded={downloadedBookIds.has(b.bookId)}
                onClick={() => openBook(b)}
                onMenu={() => setMenuBook(b)}
              />
            ))}
          </div>
          {hasMoreBooks && (
            <button
              type="button"
              onClick={() => setVisibleLimit((n) => n + 36)}
              className="min-h-[44px] w-full rounded-full bg-[var(--surface-sunken)] text-[12.5px] font-semibold text-[var(--ink-primary)] transition active:scale-[0.98]"
            >
              Show more ({filtered.length - visibleLimit} remaining)
            </button>
          )}
        </div>
      ) : layout === 'folder' ? (
        <div className="flex flex-col gap-5">
          {groupedFolders.map(([group, items]) => (
            <section key={group} className="flex flex-col gap-2.5">
              <div className="flex items-baseline justify-between">
                <h2 className="font-display text-[19px] font-semibold text-[var(--ink-primary)]">{group}</h2>
                <span className="font-mono-num text-[11px] text-[var(--ink-tertiary)]">{items.length}</span>
              </div>
              <div className="flex flex-col gap-2">
                {items.map((b) => (
                  <div key={b.bookId} className="paper-card flex items-center gap-3 rounded-[16px] p-2.5">
                    <button type="button" onClick={() => openBook(b)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                      <img
                        src={b.cover || buildFallbackCoverSvg(b.title, b.author)}
                        alt={b.title}
                        className="h-13 w-9 shrink-0 rounded-[6px] object-cover"
                        onError={(e) => {
                          const img = e.currentTarget;
                          if (!img.src.startsWith('data:')) img.src = buildFallbackCoverSvg(b.title, b.author);
                        }}
                      />
                      <div className="min-w-0 flex-1">
                        <p className="font-display truncate text-[15.5px] font-semibold text-[var(--ink-primary)]">{b.title}</p>
                        <p className="truncate text-[11.5px] text-[var(--ink-secondary)]">
                          {b.author} · {b.totalChapters || b.chapters.length} ch
                        </p>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => setMenuBook(b)}
                      className="flex h-11 w-11 items-center justify-center rounded-full text-[var(--ink-secondary)]"
                      aria-label={`Options for ${b.title}`}
                    >
                      <MoreVertical className="h-4 w-4" />
                    </button>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          {visibleBooks.map((b) => {
            const prog = progressMap[b.bookId];
            return (
              <div key={b.bookId} className="paper-card flex items-center gap-3 rounded-[16px] p-2.5">
                <button type="button" onClick={() => openBook(b)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                  <img
                    src={b.cover || buildFallbackCoverSvg(b.title, b.author)}
                    alt={b.title}
                    className="h-14 w-10 shrink-0 rounded-[8px] object-cover"
                    onError={(e) => {
                      const img = e.currentTarget;
                      if (!img.src.startsWith('data:')) img.src = buildFallbackCoverSvg(b.title, b.author);
                    }}
                  />
                  <div className="min-w-0 flex-1">
                    <p className="font-display truncate text-[16px] font-semibold text-[var(--ink-primary)]">{b.title}</p>
                    <p className="flex min-w-0 items-center gap-1 text-[12px] text-[var(--ink-secondary)]">
                      <span className="min-w-0 truncate">{b.author}</span>
                      <span className="shrink-0">· {b.totalChapters || b.chapters.length} ch</span>
                    </p>
                  </div>
                  {prog && (
                    <span className="font-mono-num shrink-0 rounded-full bg-[var(--surface-sunken)] px-2 py-0.5 text-[11px] font-semibold text-[var(--ink-secondary)] uppercase">
                      {prog.status === 'finished' ? 'Done' : formatShortChapterLabel(b.chapters[prog.chapterIndex]?.name, prog.chapterIndex)}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setMenuBook(b)}
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[var(--ink-secondary)]"
                  aria-label={`Options for ${b.title}`}
                >
                  <MoreVertical className="h-4 w-4" />
                </button>
              </div>
            );
          })}
          {hasMoreBooks && (
            <button
              type="button"
              onClick={() => setVisibleLimit((n) => n + 36)}
              className="mt-2 min-h-[44px] w-full rounded-full bg-[var(--surface-sunken)] text-[12.5px] font-semibold text-[var(--ink-primary)] transition active:scale-[0.98]"
            >
              Show more ({filtered.length - visibleLimit} remaining)
            </button>
          )}
        </div>
      )}
    </div>

      {/* Book Quick Context Menu */}
      {menuBook && (
        <div
          className="fixed inset-0 z-[70] flex items-end justify-center px-4 pt-4"
          style={{ paddingBottom: 'calc(16px + var(--safe-bottom))' }}
          onClick={() => setMenuBook(null)}
        >
          <div className="absolute inset-0 bg-[var(--scrim)]" aria-hidden="true" />
          <div
            ref={menuDialogRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-label={`Options for ${menuBook.title}`}
            className="liquid-glass-sheet relative z-10 w-full max-w-[440px] rounded-[28px] p-4"
            onClick={(e) => e.stopPropagation()}
          >
            <p className="font-display truncate px-2 pb-3 text-[19px] font-semibold text-[var(--ink-primary)]">
              {menuBook.title}
            </p>
            <div className="flex flex-col divide-y divide-[var(--hairline)]">
              <button
                type="button"
                onClick={() => {
                  openBookDetails(menuBook.bookId);
                  setMenuBook(null);
                }}
                className="min-h-[48px] px-2 text-left text-[14px] font-medium text-[var(--ink-primary)]"
              >
                Book Details &amp; Tags
              </button>
              <button
                type="button"
                onClick={() => {
                  addToQueue(menuBook.bookId);
                  setMenuBook(null);
                }}
                className="min-h-[48px] px-2 text-left text-[14px] font-medium text-[var(--ink-primary)]"
              >
                Add to Up Next Queue
              </button>
              {(['new', 'started', 'finished'] as const).map((st) => {
                const curStatus = progressMap[menuBook.bookId]?.status ?? 'new';
                const isActive = curStatus === st;
                return (
                  <button
                    key={st}
                    type="button"
                    onClick={() => {
                      setManualBookStatus(menuBook.bookId, st);
                      setMenuBook(null);
                    }}
                    className={`flex min-h-[46px] items-center justify-between px-2 text-left text-[13.5px] font-medium capitalize ${
                      isActive ? 'text-[var(--accent)]' : 'text-[var(--ink-secondary)]'
                    }`}
                  >
                    <span>Mark as {st}</span>
                    {isActive && <Check className="h-4 w-4 shrink-0" />}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
