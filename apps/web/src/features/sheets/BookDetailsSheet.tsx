import { useEffect, useRef, useState } from 'react';
import { Download, FileDown, Image as ImageIcon, Play, Trash2, Upload, Wand2 } from 'lucide-react';
import { isAndroidNative, SafLibrary, vibeToolsAdapter } from '../../adapters/capacitor-native-adapter.ts';
import { lookupOpenLibraryMetadata, type EnrichedBookPreview } from '../../adapters/metadata-enrichment.ts';
import { downloadBlob } from '../../domain/download-blob.ts';
import { useShallow } from 'zustand/react/shallow';
import { HardcoverJacket } from '../../components/HardcoverJacket.tsx';
import { useVibeStore } from '../../stores/useVibeStore.ts';

export function BookDetailsSheet() {
  const {
    activeBookDetailId,
    currentBook,
    localBooks,
    catalog,
    progressMap,
    offlineMap,
    openBook,
    closeSheet,
    downloadChapter,
    deleteOfflineBook,
    updateBookMetadata,
    setManualBookStatus,
    addToQueue,
    exportSabpXmlForBook,
    importSabpXmlForBook,
    showToast
  } = useVibeStore(
    useShallow((s) => ({
      activeBookDetailId: s.activeBookDetailId,
      currentBook: s.currentBook,
      localBooks: s.localBooks,
      catalog: s.catalog,
      progressMap: s.progressMap,
      offlineMap: s.offlineMap,
      openBook: s.openBook,
      closeSheet: s.closeSheet,
      downloadChapter: s.downloadChapter,
      deleteOfflineBook: s.deleteOfflineBook,
      updateBookMetadata: s.updateBookMetadata,
      setManualBookStatus: s.setManualBookStatus,
      addToQueue: s.addToQueue,
      exportSabpXmlForBook: s.exportSabpXmlForBook,
      importSabpXmlForBook: s.importSabpXmlForBook,
      showToast: s.showToast
    }))
  );

  const book =
    [...localBooks, ...catalog].find((b) => b.bookId === activeBookDetailId) ?? currentBook;

  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(book?.title ?? '');
  const [author, setAuthor] = useState(book?.author ?? '');
  const [narrator, setNarrator] = useState(book?.narrator ?? '');
  const [series, setSeries] = useState(book?.series ?? '');
  const [description, setDescription] = useState(book?.description ?? '');
  const [loadingMeta, setLoadingMeta] = useState(false);
  const [loadingCovers, setLoadingCovers] = useState(false);
  const [coverChoices, setCoverChoices] = useState<string[]>([]);
  const [writingTags, setWritingTags] = useState(false);
  const [preview, setPreview] = useState<EnrichedBookPreview | null>(null);
  const xmlRef = useRef<HTMLInputElement>(null);
  const enrichSeqRef = useRef(0);
  const [confirmDeleteOffline, setConfirmDeleteOffline] = useState(false);
  const deleteOfflineTimerRef = useRef<number | null>(null);
  const coverSeqRef = useRef(0);
  const activeBookIdRef = useRef(book?.bookId ?? '');
  activeBookIdRef.current = book?.bookId ?? '';

  useEffect(() => {
    return () => {
      if (deleteOfflineTimerRef.current !== null) {
        window.clearTimeout(deleteOfflineTimerRef.current);
        deleteOfflineTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    enrichSeqRef.current += 1;
    coverSeqRef.current += 1;
    if (deleteOfflineTimerRef.current !== null) {
      window.clearTimeout(deleteOfflineTimerRef.current);
      deleteOfflineTimerRef.current = null;
    }
    setConfirmDeleteOffline(false);
    setLoadingMeta(false);
    setLoadingCovers(false);
    setEditing(false);
    setPreview(null);
    setCoverChoices([]);
    setTitle(book?.title ?? '');
    setAuthor(book?.author ?? '');
    setNarrator(book?.narrator ?? '');
    setSeries(book?.series ?? '');
    setDescription(book?.description ?? '');
  // Reset form strictly when switching books so background updates never wipe unsaved edits
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book?.bookId]);

  if (!book) {
    return <p className="py-10 text-center text-[13px] text-[var(--ink-secondary)]">No book selected.</p>;
  }

  const prog = progressMap[book.bookId];
  const activeStatus = prog?.status ?? 'new';
  const hasOffline = Object.keys(offlineMap).some(
    (k) => k.startsWith(`${book.bookId}:`) && offlineMap[k].status === 'downloaded'
  );

  const handleEnrich = async () => {
    const seq = ++enrichSeqRef.current;
    const reqBookId = book.bookId;
    setLoadingMeta(true);
    try {
      const res = await lookupOpenLibraryMetadata(book.title, book.author);
      if (enrichSeqRef.current !== seq || activeBookIdRef.current !== reqBookId) return;
      if (!res) showToast('No match found on OpenLibrary (or offline)');
      else setPreview(res);
    } catch {
      if (enrichSeqRef.current === seq && activeBookIdRef.current === reqBookId) {
        showToast('OpenLibrary lookup failed (offline?)');
      }
    } finally {
      if (enrichSeqRef.current === seq) setLoadingMeta(false);
    }
  };

  const handleFindCovers = async () => {
    const seq = ++coverSeqRef.current;
    const reqBookId = book.bookId;
    setLoadingCovers(true);
    try {
      const q = encodeURIComponent(`${book.title} ${book.author}`.trim());
      const res = await fetch(`https://itunes.apple.com/search?media=audiobook&limit=6&term=${q}`, {
        signal: AbortSignal.timeout(8000)
      });
      if (!res.ok) throw new Error('Cover search failed');
      const data = (await res.json()) as { results?: Array<{ artworkUrl100?: string }> };
      if (coverSeqRef.current !== seq || activeBookIdRef.current !== reqBookId) return;
      const urls = Array.from(
        new Set(
          (data.results || [])
            .map((r) => r.artworkUrl100?.replace('100x100bb', '600x600bb'))
            .filter((u): u is string => Boolean(u && u.startsWith('https://')))
        )
      );
      if (!urls.length) showToast('No covers found — try editing title first');
      setCoverChoices(urls);
    } catch {
      if (coverSeqRef.current === seq && activeBookIdRef.current === reqBookId) {
        showToast('Cover search unavailable (offline?)');
      }
    } finally {
      if (coverSeqRef.current === seq) setLoadingCovers(false);
    }
  };

  const handleExportXml = async (kind: 'bookmarks' | 'characters') => {
    try {
      const xml = await exportSabpXmlForBook(book.bookId, kind);
      const blob = new Blob([xml], { type: 'application/xml' });
      const res = await downloadBlob(blob, `${kind}.sabp.xml`);
      showToast(res.ok ? `Ready to save ${kind}.sabp.xml` : res.reason || 'Failed to export SABP XML');
    } catch {
      showToast('Failed to export SABP XML');
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start gap-4">
        <HardcoverJacket
          src={book.cover}
          title={book.title}
          author={book.author}
          size="hero"
          isLocal={book.sourceKind === 'local'}
        />
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-bold tracking-[0.14em] text-[var(--accent)] uppercase">
            {book.sourceKind === 'local' ? 'Local SAF' : 'Cloud'} · {book.totalChapters || book.chapters.length} ch
          </p>
          <h3 className="font-display mt-0.5 text-[22px] leading-tight font-semibold text-[var(--ink-primary)]">
            {book.title}
          </h3>
          <p className="font-display text-[14px] italic text-[var(--ink-secondary)]">{book.author}</p>
          {book.narrator && <p className="mt-1 text-[11.5px] text-[var(--ink-tertiary)]">Narrated by {book.narrator}</p>}
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {book.series && (
              <span className="inline-block rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-[11px] font-bold text-[var(--accent)]">
                {book.series}
              </span>
            )}
            {Boolean(book.chaptersHi?.length && book.chaptersEn?.length) && (
              <span className="inline-block rounded-full bg-[var(--success-soft)] px-2.5 py-0.5 text-[11px] font-bold text-[var(--success)]">
                HI + EN Audio
              </span>
            )}
          </div>
          {book.fileFingerprint && (
            <p className="font-mono-num mt-2 truncate text-[11px] text-[var(--ink-tertiary)]">
              ID: {book.fileFingerprint.slice(0, 14)}… (rename-proof)
            </p>
          )}
        </div>
      </div>

      {/* Primary Play & Offline Controls */}
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => {
            openBook(book, undefined, true);
            closeSheet();
          }}
          className="inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-full bg-[var(--accent)] text-[13px] font-semibold text-[var(--accent-ink)]"
        >
          <Play className="h-4 w-4 shrink-0 fill-current" /> {prog ? 'Continue Listening' : 'Play Audiobook'}
        </button>
        {book.sourceKind === 'cloud' && isAndroidNative() && (
          hasOffline ? (
            <button
              type="button"
              onClick={async () => {
                if (!confirmDeleteOffline) {
                  setConfirmDeleteOffline(true);
                  if (deleteOfflineTimerRef.current !== null) window.clearTimeout(deleteOfflineTimerRef.current);
                  deleteOfflineTimerRef.current = window.setTimeout(() => {
                    deleteOfflineTimerRef.current = null;
                    setConfirmDeleteOffline(false);
                  }, 4000);
                  showToast('Tap again to delete offline files');
                  return;
                }
                if (deleteOfflineTimerRef.current !== null) {
                  window.clearTimeout(deleteOfflineTimerRef.current);
                  deleteOfflineTimerRef.current = null;
                }
                setConfirmDeleteOffline(false);
                await deleteOfflineBook(book.bookId);
              }}
              aria-label={confirmDeleteOffline ? 'Confirm remove offline files' : 'Remove offline files'}
              className={`flex h-11 shrink-0 items-center justify-center rounded-full text-[11.5px] font-bold transition ${
                confirmDeleteOffline
                  ? 'bg-[var(--danger)] px-3.5 text-[var(--danger-ink)]'
                  : 'w-11 bg-[var(--danger-soft)] text-[var(--danger)]'
              }`}
            >
              {confirmDeleteOffline ? 'Confirm' : <Trash2 className="h-4.5 w-4.5 shrink-0" />}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                if (book.sourceKind === 'cloud' && !book.chapters.length && !book.dataPath) {
                  showToast('Open book first to load chapters before downloading');
                  return;
                }
                void downloadChapter(book, prog?.chapterIndex ?? 0);
              }}
              aria-label="Download current chapter offline"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--surface-sunken)] text-[var(--ink-primary)]"
            >
              <Download className="h-4.5 w-4.5 shrink-0" />
            </button>
          )
        )}
      </div>

      {/* State & Queue */}
      <div className="flex flex-wrap items-center gap-1.5">
        <div className="flex min-w-0 flex-1 gap-1.5" role="tablist" aria-label="Book status">
          {(['new', 'started', 'finished'] as const).map((st) => (
            <button
              key={st}
              type="button"
              role="tab"
              aria-selected={activeStatus === st}
              onClick={() => setManualBookStatus(book.bookId, st)}
              className={`min-h-[44px] flex-1 rounded-full text-[12px] font-semibold capitalize ${
                activeStatus === st
                  ? 'bg-[var(--accent)] text-[var(--accent-ink)]'
                  : 'bg-[var(--surface-sunken)] text-[var(--ink-secondary)]'
              }`}
            >
              {st}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => addToQueue(book.bookId)}
          className="min-h-[44px] shrink-0 rounded-full bg-[var(--accent-soft)] px-3.5 text-[12px] font-bold text-[var(--accent)]"
        >
          + Queue
        </button>
      </div>

      {/* Live OpenLibrary Metadata & Cover Art Enrichment */}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={loadingMeta}
          onClick={handleEnrich}
          className="inline-flex h-11 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-full bg-[var(--surface-sunken)] px-2.5 text-[12px] font-semibold text-[var(--ink-primary)] disabled:opacity-50"
        >
          <Wand2 className="h-4 w-4 shrink-0 text-[var(--accent)]" />
          <span className="truncate">{loadingMeta ? 'Fetching…' : 'Metadata'}</span>
        </button>
        <button
          type="button"
          disabled={loadingCovers}
          onClick={handleFindCovers}
          className="inline-flex h-11 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-full bg-[var(--surface-sunken)] px-2.5 text-[12px] font-semibold text-[var(--ink-primary)] disabled:opacity-50"
        >
          <ImageIcon className="h-4 w-4 shrink-0 text-[var(--accent)]" />
          <span className="truncate">{loadingCovers ? 'Searching…' : 'Find Cover'}</span>
        </button>
        <button
          type="button"
          onClick={() => setEditing(!editing)}
          className="h-11 min-w-0 flex-1 rounded-full bg-[var(--surface-sunken)] px-2.5 text-[12px] font-semibold text-[var(--ink-primary)]"
        >
          {editing ? 'Cancel' : 'Edit Tags'}
        </button>
      </div>

      {coverChoices.length > 0 && (
        <div className="paper-card flex flex-col gap-2 rounded-[20px] p-3.5">
          <div className="flex items-center justify-between">
            <p className="text-[11px] font-bold tracking-wider text-[var(--accent)] uppercase">Tap to Apply Cover</p>
            <button type="button" onClick={() => setCoverChoices([])} className="inline-flex min-h-[44px] items-center px-2 text-[11.5px] font-semibold text-[var(--ink-tertiary)]">
              Close
            </button>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {coverChoices.map((u) => (
              <button
                key={u}
                type="button"
                onClick={async () => {
                  await updateBookMetadata(book.bookId, { cover: u });
                  setCoverChoices([]);
                  showToast('Cover art updated');
                }}
                className="overflow-hidden rounded-[10px] border border-[var(--hairline)] transition active:scale-95"
              >
                <img src={u} alt="Cover choice" className="aspect-square w-full object-cover" />
              </button>
            ))}
          </div>
        </div>
      )}

      {preview && (
        <div className="paper-card flex flex-col gap-2.5 rounded-[20px] border border-[var(--accent)]/35 p-3.5">
          <p className="text-[11px] font-bold tracking-wider text-[var(--accent)] uppercase">
            OpenLibrary Match Preview
          </p>
          <div className="flex items-start gap-3">
            {preview.coverUrl && (
              <img
                src={preview.coverUrl}
                alt={preview.title || 'Preview cover'}
                className="h-16 w-11 shrink-0 rounded-[6px] object-cover"
              />
            )}
            <div className="min-w-0 flex-1">
              <p className="font-display text-[17px] font-semibold text-[var(--ink-primary)]">
                {preview.title} {preview.publishYear ? `(${preview.publishYear})` : ''}
              </p>
              {preview.author && <p className="text-[12px] text-[var(--ink-secondary)]">{preview.author}</p>}
            </div>
          </div>
          {preview.description && (
            <p className="line-clamp-3 text-[12px] leading-relaxed text-[var(--ink-secondary)]">{preview.description}</p>
          )}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={async () => {
                await updateBookMetadata(book.bookId, {
                  title: preview.title || book.title,
                  author: preview.author || book.author,
                  description: preview.description || book.description,
                  cover: preview.coverUrl || book.cover
                });
                setPreview(null);
              }}
              className="h-11 flex-1 rounded-full bg-[var(--accent)] text-[12px] font-semibold text-[var(--accent-ink)]"
            >
              Apply Preview
            </button>
            <button
              type="button"
              onClick={() => setPreview(null)}
              className="h-11 rounded-full bg-[var(--surface-sunken)] px-4 text-[12px] font-semibold text-[var(--ink-primary)]"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {editing && (
        <div className="paper-card flex flex-col gap-2 rounded-[20px] p-3.5">
          <input aria-label="Book title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Title" className="h-11 rounded-full bg-[var(--surface-sunken)] px-3.5 text-[13px] text-[var(--ink-primary)]" />
          <input aria-label="Author" value={author} onChange={(e) => setAuthor(e.target.value)} placeholder="Author" className="h-11 rounded-full bg-[var(--surface-sunken)] px-3.5 text-[13px] text-[var(--ink-primary)]" />
          <input aria-label="Narrator" value={narrator} onChange={(e) => setNarrator(e.target.value)} placeholder="Narrator" className="h-11 rounded-full bg-[var(--surface-sunken)] px-3.5 text-[13px] text-[var(--ink-primary)]" />
          <input aria-label="Series name" value={series} onChange={(e) => setSeries(e.target.value)} placeholder="Series name" className="h-11 rounded-full bg-[var(--surface-sunken)] px-3.5 text-[13px] text-[var(--ink-primary)]" />
          <textarea aria-label="Synopsis / info.txt" value={description} onChange={(e) => setDescription(e.target.value)} rows={3} placeholder="Book description (synced to info.txt on local folders)" className="resize-none rounded-[16px] bg-[var(--surface-sunken)] p-3 text-[12.5px] text-[var(--ink-primary)]" />
          <div className="flex gap-2">
            <button
              type="button"
              onClick={async () => {
                await updateBookMetadata(book.bookId, { title, author, narrator, series, description });
                if (isAndroidNative() && book.localFolderUri && description.trim()) {
                  await SafLibrary.writeTextSidecar({
                    folderUri: book.localFolderUri,
                    filename: 'info.txt',
                    content: description.trim()
                  }).catch(() => {});
                }
                setEditing(false);
              }}
              className="h-11 flex-1 rounded-full bg-[var(--accent)] text-[13px] font-semibold text-[var(--accent-ink)]"
            >
              Save Metadata
            </button>
            {isAndroidNative() && book.sourceKind === 'local' && book.chapters[0]?.url && (
              <button
                type="button"
                disabled={writingTags}
                onClick={async () => {
                  // CRITICAL FIX: use actual content:// / file:// URI (`chapters[0].url`), NOT bare filename `sourceUri`!
                  const targetUri = book.chapters[0].url;
                  if (!targetUri || (!targetUri.startsWith('content://') && !targetUri.startsWith('file://'))) {
                    showToast('Local SAF file URI unavailable');
                    return;
                  }
                  setWritingTags(true);
                  try {
                    const res = await vibeToolsAdapter.editAudioTags({
                      uri: targetUri,
                      title,
                      author,
                      narrator,
                      series,
                      comment: description
                    });
                    if (res.ok) {
                      await updateBookMetadata(book.bookId, { title, author, narrator, series, description });
                      showToast(
                        book.chapters.length > 1
                          ? `Tags written to Track 1 of ${book.chapters.length}`
                          : 'Tags written to audio file'
                      );
                      setEditing(false);
                    } else {
                      showToast(res.reason || 'Tag write failed');
                    }
                  } finally {
                    setWritingTags(false);
                  }
                }}
                className="h-11 shrink-0 rounded-full bg-[var(--surface-sunken)] px-4 text-[12px] font-semibold text-[var(--ink-primary)] disabled:opacity-50"
              >
                {writingTags ? 'Writing…' : 'Write to File'}
              </button>
            )}
          </div>
        </div>
      )}

      {book.description && (
        <div className="paper-card rounded-[18px] p-3.5">
          <p className="text-[11px] font-bold tracking-wider text-[var(--ink-tertiary)] uppercase">Synopsis</p>
          <p className="mt-1 text-[12.5px] leading-relaxed text-[var(--ink-secondary)]">{book.description}</p>
        </div>
      )}

      {/* SABP Sidecar Migration */}
      <div className="paper-card flex flex-col gap-2.5 rounded-[20px] p-3.5">
        <p className="text-[12.5px] font-semibold text-[var(--ink-primary)]">SABP XML Sidecars (Portable)</p>
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => handleExportXml('bookmarks')}
            className="inline-flex h-11 items-center justify-center gap-1 rounded-full bg-[var(--surface-sunken)] text-[12px] font-semibold text-[var(--ink-primary)]"
          >
            <FileDown className="h-3.5 w-3.5 shrink-0" /> Bookmarks XML
          </button>
          <button
            type="button"
            onClick={() => handleExportXml('characters')}
            className="inline-flex h-11 items-center justify-center gap-1 rounded-full bg-[var(--surface-sunken)] text-[12px] font-semibold text-[var(--ink-primary)]"
          >
            <FileDown className="h-3.5 w-3.5 shrink-0" /> Characters XML
          </button>
        </div>
        <input
          ref={xmlRef}
          type="file"
          accept=".xml,text/xml"
          className="hidden"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            if (file) {
              try {
                const xml = await file.text();
                const parsedXml = new DOMParser().parseFromString(xml, 'application/xml');
                const hasCharTag =
                  parsedXml.getElementsByTagName('character').length > 0 &&
                  parsedXml.getElementsByTagName('bookmark').length === 0;
                const kind = hasCharTag ? 'characters' : 'bookmarks';
                const n = await importSabpXmlForBook(book.bookId, kind, xml);
                showToast(n > 0 ? `Imported ${n} ${kind} from SABP XML` : 'No valid entries found in XML');
              } catch {
                showToast('Could not read XML file');
              }
            }
            e.target.value = '';
          }}
        />
        <button
          type="button"
          onClick={() => xmlRef.current?.click()}
          className="inline-flex h-11 items-center justify-center gap-1.5 rounded-full bg-[var(--accent-soft)] text-[12px] font-semibold text-[var(--accent)]"
        >
          <Upload className="h-3.5 w-3.5 shrink-0" /> Import *.sabp.xml
        </button>
      </div>
    </div>
  );
}
