import { useMemo, useRef, useState } from 'react';
import { FolderTree, FolderPlus, LayoutGrid, List, MoreVertical, Search, X } from 'lucide-react';
import { BookCard } from '../components/BookCard.tsx';
import { buildFallbackCoverSvg } from '../domain/cover-palette.ts';
import { isAndroidNative } from '../adapters/capacitor-native-adapter.ts';
import { useVibeStore } from '../stores/useVibeStore.ts';
import type { AudiobookItem } from '@vibeaudio/core';

type SourceTab = 'local' | 'cloud' | 'all';
type StatusFilter = 'all' | 'new' | 'started' | 'finished';
type LayoutMode = 'grid' | 'list' | 'folder';
type SortMode = 'recent' | 'title' | 'author' | 'chapters';

const STATUS_TABS: Array<{ id: StatusFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'new', label: 'New' },
  { id: 'started', label: 'Started' },
  { id: 'finished', label: 'Finished' }
];

export function LibraryView() {
  const catalog = useVibeStore((s) => s.catalog);
  const catalogLoading = useVibeStore((s) => s.catalogLoading);
  const localBooks = useVibeStore((s) => s.localBooks);
  const progressMap = useVibeStore((s) => s.progressMap);
  const offlineMap = useVibeStore((s) => s.offlineMap);
  const openBook = useVibeStore((s) => s.openBook);
  const openBookDetails = useVibeStore((s) => s.openBookDetails);
  const addToQueue = useVibeStore((s) => s.addToQueue);
  const setManualBookStatus = useVibeStore((s) => s.setManualBookStatus);
  const importLocalFiles = useVibeStore((s) => s.importLocalFiles);
  const pickAndScanSafFolder = useVibeStore((s) => s.pickAndScanSafFolder);

  // Local-first default per user decision
  const [sourceTab, setSourceTab] = useState<SourceTab>('local');
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [layout, setLayout] = useState<LayoutMode>('grid');
  const [sortBy, setSortBy] = useState<SortMode>('recent');
  const [menuBook, setMenuBook] = useState<AudiobookItem | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const books = useMemo(() => {
    if (sourceTab === 'local') return localBooks;
    if (sourceTab === 'cloud') return catalog;
    return [...localBooks, ...catalog];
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
      const ta = Date.parse(progressMap[a.bookId]?.updatedAt || a.addedAt || '') || 0;
      const tb = Date.parse(progressMap[b.bookId]?.updatedAt || b.addedAt || '') || 0;
      return tb - ta;
    });
  }, [books, query, statusFilter, sortBy, progressMap]);

  const groupedFolders = useMemo(() => {
    const map = new Map<string, AudiobookItem[]>();
    for (const b of filtered) {
      const key = b.series?.trim() || b.genre?.trim() || (b.sourceKind === 'local' ? 'Local Folders' : 'Cloud');
      const cur = map.get(key) || [];
      cur.push(b);
      map.set(key, cur);
    }
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [filtered]);

  return (
    <div
      className="mx-auto flex w-full max-w-[520px] flex-col gap-4 px-4 pt-3"
      style={{ paddingBottom: 'calc(196px + var(--safe-bottom))' }}
    >
      <header className="flex flex-col gap-3 pt-[var(--safe-top)]">
        <div className="flex items-center justify-between gap-2">
          <h1 className="font-display text-[32px] leading-none font-semibold text-[var(--ink-primary)]">Library</h1>
          <div className="flex items-center gap-1.5">
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortMode)}
              aria-label="Sort books"
              className="h-9 rounded-full bg-[var(--surface-sunken)] px-3 py-0 text-[11.5px] leading-none font-semibold text-[var(--ink-primary)] focus:outline-none"
            >
              <option value="recent">Recent</option>
              <option value="title">Title</option>
              <option value="author">Author</option>
              <option value="chapters">Length</option>
            </select>
            <button
              type="button"
              onClick={() => setLayout(layout === 'grid' ? 'list' : layout === 'list' ? 'folder' : 'grid')}
              className="paper-card flex h-10 w-10 items-center justify-center rounded-full text-[var(--ink-secondary)]"
              aria-label="Cycle grid, list, or folder view"
              title={`View: ${layout}`}
            >
              {layout === 'grid' ? (
                <LayoutGrid className="h-4 w-4" />
              ) : layout === 'list' ? (
                <List className="h-4 w-4" />
              ) : (
                <FolderTree className="h-4 w-4" />
              )}
            </button>
          </div>
        </div>

        {/* Local-First Source Switch */}
        <div className="flex rounded-full bg-[var(--surface-sunken)] p-1">
          {(
            [
              { id: 'local', label: `On Phone (${localBooks.length})` },
              { id: 'all', label: `All (${localBooks.length + catalog.length})` },
              { id: 'cloud', label: `Cloud (${catalog.length})` }
            ] as Array<{ id: SourceTab; label: string }>
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSourceTab(tab.id)}
              className={`h-9 flex-1 rounded-full text-[12px] font-semibold transition ${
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
        <div className="flex h-11 items-center gap-2 rounded-full bg-[var(--surface-sunken)] px-3.5">
          <Search className="h-4 w-4 text-[var(--ink-tertiary)]" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Title, author, narrator, series..."
            className="min-w-0 flex-1 bg-transparent text-[14px] text-[var(--ink-primary)] placeholder:text-[var(--ink-tertiary)] focus:outline-none"
          />
          {query && (
            <button type="button" onClick={() => setQuery('')} aria-label="Clear search">
              <X className="h-4 w-4 text-[var(--ink-tertiary)]" />
            </button>
          )}
        </div>

        {/* 3-State Lifecycle Tabs */}
        <div className="flex gap-2">
          {STATUS_TABS.map((f) => {
            const active = statusFilter === f.id;
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => setStatusFilter(f.id)}
                className={`h-9 flex-1 rounded-full text-[12px] font-semibold transition ${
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
          if (list.length) importLocalFiles(list).catch(() => {});
          e.target.value = '';
        }}
      />
      {sourceTab !== 'cloud' && (
        <button
          type="button"
          onClick={() => (isAndroidNative() ? pickAndScanSafFolder().catch(() => {}) : fileInputRef.current?.click())}
          className="paper-card flex items-center gap-3 rounded-[18px] p-3.5 text-left transition active:scale-[0.98]"
        >
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px] bg-[var(--accent-soft)] text-[var(--accent)]">
            <FolderPlus className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-[13.5px] font-semibold text-[var(--ink-primary)]">
              Add Local Folder (.m4b / .mp3 / .opus / .srt)
            </p>
            <p className="text-[11.5px] text-[var(--ink-secondary)]">
              {isAndroidNative() ? 'Persistent SAF scan — zero duplicate space.' : 'Import audio files directly in browser.'}
            </p>
          </div>
        </button>
      )}

      {catalogLoading && sourceTab === 'cloud' && !catalog.length ? (
        <div className="py-16 text-center text-[14px] text-[var(--ink-secondary)]">Loading shelf...</div>
      ) : filtered.length === 0 ? (
        <div className="paper-card flex flex-col items-center gap-3 rounded-[22px] px-5 py-12 text-center">
          <p className="font-display text-[19px] font-medium text-[var(--ink-primary)]">
            {sourceTab === 'local' ? 'No local books mounted yet' : 'No matching audiobooks'}
          </p>
          <p className="max-w-[280px] text-[12.5px] text-[var(--ink-secondary)]">
            {sourceTab === 'local'
              ? 'Add a folder from your phone or switch to Cloud to explore curated books.'
              : 'Try clearing your search or status filter.'}
          </p>
          {sourceTab === 'local' && catalog.length > 0 && (
            <button
              type="button"
              onClick={() => setSourceTab('cloud')}
              className="rounded-full bg-[var(--surface-sunken)] px-4 py-2 text-[12px] font-semibold text-[var(--ink-primary)]"
            >
              Browse Cloud ({catalog.length})
            </button>
          )}
        </div>
      ) : layout === 'grid' ? (
        <div className="grid grid-cols-3 gap-x-3.5 gap-y-6">
          {filtered.map((b) => (
            <div key={b.bookId} className="relative">
              <BookCard
                book={b}
                progress={progressMap[b.bookId]}
                isDownloaded={Object.keys(offlineMap).some(
                  (k) => k.startsWith(`${b.bookId}:`) && offlineMap[k].status === 'downloaded'
                )}
                onClick={() => openBook(b)}
              />
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setMenuBook(b);
                }}
                aria-label={`Options for ${b.title}`}
                className="absolute top-1.5 right-1.5 z-10 flex h-7 w-7 items-center justify-center rounded-full bg-[#1C1814]/65 text-[#F5EFE6] shadow-sm"
              >
                <MoreVertical className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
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
                      className="flex h-10 w-10 items-center justify-center rounded-full text-[var(--ink-secondary)]"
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
          {filtered.map((b) => {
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
                    <p className="truncate text-[12px] text-[var(--ink-secondary)]">
                      {b.author} · {b.totalChapters || b.chapters.length} ch
                    </p>
                  </div>
                  {prog && (
                    <span className="font-mono-num shrink-0 rounded-full bg-[var(--surface-sunken)] px-2 py-0.5 text-[10px] font-semibold text-[var(--ink-secondary)] uppercase">
                      {prog.status === 'finished' ? 'Done' : `Ch ${prog.chapterIndex + 1}`}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setMenuBook(b)}
                  className="flex h-10 w-10 items-center justify-center rounded-full text-[var(--ink-secondary)]"
                  aria-label={`Options for ${b.title}`}
                >
                  <MoreVertical className="h-4 w-4" />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* Book Quick Context Menu */}
      {menuBook && (
        <div className="fixed inset-0 z-[70] flex items-end justify-center p-4" onClick={() => setMenuBook(null)}>
          <div className="absolute inset-0 bg-[var(--scrim)]" />
          <div
            className="liquid-glass-sheet relative z-10 w-full max-w-[440px] rounded-[26px] p-4"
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
                className="min-h-[46px] px-2 text-left text-[14px] font-medium text-[var(--ink-primary)]"
              >
                Book Details & Metadata Enrichment
              </button>
              <button
                type="button"
                onClick={() => {
                  addToQueue(menuBook.bookId);
                  setMenuBook(null);
                }}
                className="min-h-[46px] px-2 text-left text-[14px] font-medium text-[var(--ink-primary)]"
              >
                Add to Up Next Queue
              </button>
              {(['new', 'started', 'finished'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => {
                    setManualBookStatus(menuBook.bookId, st);
                    setMenuBook(null);
                  }}
                  className="min-h-[44px] px-2 text-left text-[13.5px] font-medium capitalize text-[var(--ink-secondary)]"
                >
                  Mark as {st}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
