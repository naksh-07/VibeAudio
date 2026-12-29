import { useMemo, useRef, useState } from 'react';
import { FolderPlus, LayoutGrid, List, Search, X } from 'lucide-react';
import { BookCard } from '../components/BookCard.tsx';
import { buildFallbackCoverSvg } from '../domain/cover-palette.ts';
import { isAndroidNative } from '../adapters/capacitor-native-adapter.ts';
import { useVibeStore } from '../stores/useVibeStore.ts';

type StatusFilter = 'all' | 'new' | 'started' | 'finished' | 'downloaded' | 'local';

const FILTER_LABELS: Array<{ id: StatusFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'started', label: 'Started' },
  { id: 'new', label: 'New' },
  { id: 'finished', label: 'Finished' },
  { id: 'downloaded', label: 'Downloaded' },
  { id: 'local', label: 'Local' }
];

export function LibraryView() {
  const {
    catalog,
    catalogLoading,
    localBooks,
    progressMap,
    offlineMap,
    openBook,
    importLocalFiles,
    pickAndScanSafFolder
  } = useVibeStore();

  const [sourceTab, setSourceTab] = useState<'cloud' | 'local'>('cloud');
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [layout, setLayout] = useState<'grid' | 'list'>('grid');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const books = sourceTab === 'cloud' ? catalog : localBooks;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return books.filter((b) => {
      if (q && !b.title.toLowerCase().includes(q) && !b.author.toLowerCase().includes(q) && !b.genre.toLowerCase().includes(q)) {
        return false;
      }
      const prog = progressMap[b.bookId];
      const isDl = Object.keys(offlineMap).some((k) => k.startsWith(`${b.bookId}:`) && offlineMap[k].status === 'downloaded');
      if (statusFilter === 'new') return !prog || prog.status === 'new';
      if (statusFilter === 'started') return prog?.status === 'started';
      if (statusFilter === 'finished') return prog?.status === 'finished';
      if (statusFilter === 'downloaded') return isDl;
      if (statusFilter === 'local') return b.sourceKind === 'local';
      return true;
    });
  }, [books, query, statusFilter, progressMap, offlineMap]);

  return (
    <div className="mx-auto flex w-full max-w-[520px] flex-col gap-4 px-4 pt-3 pb-44">
      <header className="flex flex-col gap-3 pt-[var(--safe-top)]">
        <div className="flex items-center justify-between">
          <h1 className="font-display text-[30px] leading-none font-semibold text-[var(--ink-primary)]">Library</h1>
          <button
            type="button"
            onClick={() => setLayout(layout === 'grid' ? 'list' : 'grid')}
            className="paper-card flex h-9 w-9 items-center justify-center rounded-full text-[var(--ink-secondary)]"
            aria-label="Toggle grid or list view"
          >
            {layout === 'grid' ? <List className="h-4.5 w-4.5" /> : <LayoutGrid className="h-4.5 w-4.5" />}
          </button>
        </div>

        {/* Cloud vs Local segmented switch */}
        <div className="flex rounded-full bg-[var(--surface-sunken)] p-1">
          <button
            type="button"
            onClick={() => setSourceTab('cloud')}
            className={`h-9 flex-1 rounded-full text-[13px] font-semibold transition ${
              sourceTab === 'cloud'
                ? 'bg-[var(--surface-card)] text-[var(--ink-primary)] shadow-sm'
                : 'text-[var(--ink-secondary)]'
            }`}
          >
            Cloud ({catalog.length})
          </button>
          <button
            type="button"
            onClick={() => setSourceTab('local')}
            className={`h-9 flex-1 rounded-full text-[13px] font-semibold transition ${
              sourceTab === 'local'
                ? 'bg-[var(--surface-card)] text-[var(--ink-primary)] shadow-sm'
                : 'text-[var(--ink-secondary)]'
            }`}
          >
            On Phone ({localBooks.length})
          </button>
        </div>

        {/* Search input */}
        <div className="flex h-11 items-center gap-2 rounded-full bg-[var(--surface-sunken)] px-3.5">
          <Search className="h-4 w-4 text-[var(--ink-tertiary)]" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search title, author, genre..."
            className="min-w-0 flex-1 bg-transparent text-[14px] text-[var(--ink-primary)] placeholder:text-[var(--ink-tertiary)] focus:outline-none"
          />
          {query && (
            <button type="button" onClick={() => setQuery('')} aria-label="Clear search">
              <X className="h-4 w-4 text-[var(--ink-tertiary)]" />
            </button>
          )}
        </div>

        {/* Filter chips */}
        <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4">
          {FILTER_LABELS.map((f) => {
            const active = statusFilter === f.id;
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => setStatusFilter(f.id)}
                className={`h-8 shrink-0 rounded-full px-3.5 text-[12px] font-semibold transition ${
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

      {/* Add Local Audiobook Folder banner */}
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
      <button
        type="button"
        onClick={() => {
          if (isAndroidNative()) {
            pickAndScanSafFolder().catch(() => {});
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
          <p className="text-[13.5px] font-semibold text-[var(--ink-primary)]">Add Local Audiobook (.m4b / .m4a / .mp3)</p>
          <p className="text-[11.5px] text-[var(--ink-secondary)]">
            {isAndroidNative() ? 'Persistent SAF folder scan — zero duplicate space.' : 'Import audio files directly in browser.'}
          </p>
        </div>
      </button>

      {catalogLoading && sourceTab === 'cloud' && !catalog.length ? (
        <div className="py-16 text-center text-[14px] text-[var(--ink-secondary)]">Loading your shelf...</div>
      ) : filtered.length === 0 ? (
        <div className="py-16 text-center text-[14px] text-[var(--ink-secondary)]">
          {sourceTab === 'local' ? 'No local audiobooks added yet.' : 'No books match your filter.'}
        </div>
      ) : layout === 'grid' ? (
        <div className="grid grid-cols-3 gap-x-3.5 gap-y-6">
          {filtered.map((b) => (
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
      ) : (
        <div className="flex flex-col gap-2">
          {filtered.map((b) => {
            const prog = progressMap[b.bookId];
            return (
              <button
                key={b.bookId}
                type="button"
                onClick={() => openBook(b)}
                className="paper-card flex items-center gap-3 rounded-[16px] p-2.5 text-left transition active:scale-[0.98]"
              >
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
                  <span className="font-mono-num shrink-0 rounded-full bg-[var(--surface-sunken)] px-2.5 py-1 text-[10.5px] font-semibold text-[var(--ink-secondary)] uppercase">
                    {prog.status === 'finished' ? 'Done' : `Ch ${prog.chapterIndex + 1}`}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
