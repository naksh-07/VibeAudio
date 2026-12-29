import { useRef } from 'react';
import { FolderPlus, ImagePlus, RefreshCw, Trash2 } from 'lucide-react';
import { isAndroidNative } from '../adapters/capacitor-native-adapter.ts';
import { buildFallbackCoverSvg } from '../domain/cover-palette.ts';
import { VibeToggle } from '../components/StudioControls.tsx';
import { useVibeStore } from '../stores/useVibeStore.ts';

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

export function OnDeviceView() {
  const {
    safFolders,
    localBooks,
    catalog,
    offlineMap,
    autoDeleteFinished,
    cacheCapGb,
    openBook,
    importLocalFiles,
    pickAndScanSafFolder,
    rescanSafFolders,
    deleteOfflineBook,
    setStoragePrefs,
    setBookCover
  } = useVibeStore();

  const fileInputRef = useRef<HTMLInputElement>(null);
  const coverInputRef = useRef<HTMLInputElement>(null);
  const coverTargetBookId = useRef<string | null>(null);

  const downloadedEntries = Object.values(offlineMap).filter((o) => o.status === 'downloaded');
  const usedBytes = downloadedEntries.reduce((sum, o) => sum + (o.sizeBytes ?? 0), 0);
  const capBytes = cacheCapGb * 1024 ** 3;
  const pct = Math.min(100, Math.round((usedBytes / Math.max(1, capBytes)) * 100));

  const downloadedBookIds = Array.from(new Set(downloadedEntries.map((o) => o.bookId)));
  const downloadedBooks = downloadedBookIds
    .map((id) => catalog.find((b) => b.bookId === id))
    .filter((b): b is NonNullable<typeof b> => Boolean(b));

  return (
    <div className="mx-auto flex w-full max-w-[520px] flex-col gap-5 px-4 pt-3 pb-44">
      <header className="pt-[var(--safe-top)]">
        <h1 className="font-display text-[30px] leading-none font-semibold text-[var(--ink-primary)]">On Device</h1>
        <p className="mt-1 text-[13px] text-[var(--ink-secondary)]">Offline downloads & in-place phone audiobook folders.</p>
      </header>

      {/* Storage usage card */}
      <section className="paper-card flex flex-col gap-3 rounded-[22px] p-4">
        <div className="flex items-baseline justify-between">
          <span className="text-[13px] font-semibold text-[var(--ink-primary)]">Offline Cache</span>
          <span className="font-mono-num text-[12px] font-semibold text-[var(--accent)]">
            {formatBytes(usedBytes)} / {cacheCapGb} GB cap
          </span>
        </div>
        <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--surface-sunken)]">
          <div className="h-full rounded-full bg-[var(--accent)] transition-[width]" style={{ width: `${Math.max(2, pct)}%` }} />
        </div>
        <div className="flex items-center justify-between pt-1">
          <div>
            <p className="text-[13.5px] font-semibold text-[var(--ink-primary)]">Auto-delete finished chapters</p>
            <p className="text-[11.5px] text-[var(--ink-secondary)]">Off by default (manual delete)</p>
          </div>
          <VibeToggle
            checked={autoDeleteFinished}
            onChange={(v) => setStoragePrefs({ autoDeleteFinished: v })}
            label="Toggle auto-delete finished chapters"
          />
        </div>
        <div className="flex items-center justify-between pt-1">
          <span className="text-[13px] font-medium text-[var(--ink-secondary)]">Cache cap</span>
          <div className="flex gap-1.5">
            {[1, 2, 4, 8].map((gb) => (
              <button
                key={gb}
                type="button"
                onClick={() => setStoragePrefs({ cacheCapGb: gb })}
                className={`font-mono-num h-7 rounded-full px-2.5 text-[11px] font-semibold ${
                  cacheCapGb === gb
                    ? 'bg-[var(--accent)] text-[var(--accent-ink)]'
                    : 'bg-[var(--surface-sunken)] text-[var(--ink-secondary)]'
                }`}
              >
                {gb}G
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* Local In-Place SAF Folders */}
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
      <input
        ref={coverInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          const bid = coverTargetBookId.current;
          if (file && bid) {
            setBookCover(bid, URL.createObjectURL(file)).catch(() => {});
          }
          e.target.value = '';
        }}
      />

      <section className="flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-[20px] font-semibold text-[var(--ink-primary)]">Local Folders (In-Place)</h2>
          <div className="flex gap-2">
            {isAndroidNative() && (
              <button
                type="button"
                onClick={() => rescanSafFolders()}
                className="paper-card flex h-8 w-8 items-center justify-center rounded-full text-[var(--ink-secondary)]"
                aria-label="Rescan folders"
              >
                <RefreshCw className="h-3.5 w-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => (isAndroidNative() ? pickAndScanSafFolder() : fileInputRef.current?.click())}
              className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[var(--accent)] px-3.5 text-[12px] font-semibold text-[var(--accent-ink)]"
            >
              <FolderPlus className="h-3.5 w-3.5" /> Add
            </button>
          </div>
        </div>

        {safFolders.length > 0 && (
          <div className="flex flex-col gap-2">
            {safFolders.map((f) => (
              <div key={f.uri} className="paper-card flex items-center justify-between rounded-[16px] px-3.5 py-3">
                <div className="min-w-0">
                  <p className="truncate text-[13.5px] font-semibold text-[var(--ink-primary)]">{f.label}</p>
                  <p className="font-mono-num text-[11px] text-[var(--ink-tertiary)]">{f.bookCount} books · SAF persistent</p>
                </div>
              </div>
            ))}
          </div>
        )}

        {localBooks.length === 0 ? (
          <div className="paper-card rounded-[18px] p-5 text-center text-[13px] text-[var(--ink-secondary)]">
            No local `.m4b` / `.m4a` / `.mp3` audiobooks yet. Tap <strong>Add</strong> to pick a folder or files.
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {localBooks.map((b) => (
              <div key={b.bookId} className="paper-card flex items-center gap-3 rounded-[16px] p-2.5">
                <button type="button" onClick={() => openBook(b)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                  <img
                    src={b.cover || buildFallbackCoverSvg(b.title, b.author)}
                    alt={b.title}
                    className="h-14 w-10 shrink-0 rounded-[8px] object-cover"
                  />
                  <div className="min-w-0">
                    <p className="font-display truncate text-[15.5px] font-semibold text-[var(--ink-primary)]">{b.title}</p>
                    <p className="truncate text-[11.5px] text-[var(--ink-secondary)]">
                      {b.author} · {b.chapters.length} ch
                    </p>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    coverTargetBookId.current = b.bookId;
                    coverInputRef.current?.click();
                  }}
                  className="p-2 text-[var(--ink-secondary)]"
                  aria-label="Pick custom cover art"
                >
                  <ImagePlus className="h-4.5 w-4.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Downloaded Cloud Books */}
      <section className="flex flex-col gap-3">
        <h2 className="font-display text-[20px] font-semibold text-[var(--ink-primary)]">Downloaded Books</h2>
        {downloadedBooks.length === 0 ? (
          <div className="paper-card rounded-[18px] p-5 text-center text-[13px] text-[var(--ink-secondary)]">
            Cloud chapters you download offline appear here.
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {downloadedBooks.map((b) => (
              <div key={b.bookId} className="paper-card flex items-center gap-3 rounded-[16px] p-2.5">
                <button type="button" onClick={() => openBook(b)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                  <img
                    src={b.cover || buildFallbackCoverSvg(b.title, b.author)}
                    alt={b.title}
                    className="h-12 w-9 shrink-0 rounded-[8px] object-cover"
                  />
                  <div className="min-w-0">
                    <p className="font-display truncate text-[15px] font-semibold text-[var(--ink-primary)]">{b.title}</p>
                    <p className="truncate text-[11.5px] text-[var(--ink-secondary)]">{b.author}</p>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => deleteOfflineBook(b.bookId)}
                  className="p-2 text-[var(--danger)]"
                  aria-label="Remove offline files"
                >
                  <Trash2 className="h-4.5 w-4.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
