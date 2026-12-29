import { useEffect, useRef, useState } from 'react';
import { Download, Sparkles, Upload } from 'lucide-react';
import { lookupOpenLibraryMetadata, type EnrichedBookPreview } from '../../adapters/metadata-enrichment.ts';
import { HardcoverJacket } from '../../components/HardcoverJacket.tsx';
import { useVibeStore } from '../../stores/useVibeStore.ts';

export function BookDetailsSheet() {
  const {
    activeBookDetailId,
    currentBook,
    localBooks,
    catalog,
    progressMap,
    updateBookMetadata,
    setManualBookStatus,
    addToQueue,
    exportSabpXmlForBook,
    importSabpXmlForBook,
    showToast
  } = useVibeStore();

  const book =
    [...localBooks, ...catalog].find((b) => b.bookId === activeBookDetailId) ?? currentBook;

  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(book?.title ?? '');
  const [author, setAuthor] = useState(book?.author ?? '');
  const [narrator, setNarrator] = useState(book?.narrator ?? '');
  const [series, setSeries] = useState(book?.series ?? '');
  const [loadingMeta, setLoadingMeta] = useState(false);
  const [preview, setPreview] = useState<EnrichedBookPreview | null>(null);
  const xmlRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setEditing(false);
    setPreview(null);
    setTitle(book?.title ?? '');
    setAuthor(book?.author ?? '');
    setNarrator(book?.narrator ?? '');
    setSeries(book?.series ?? '');
  }, [book?.bookId, book?.title, book?.author, book?.narrator, book?.series]);

  if (!book) {
    return <p className="py-10 text-center text-[13px] text-[var(--ink-secondary)]">No book selected.</p>;
  }

  const prog = progressMap[book.bookId];

  const handleEnrich = async () => {
    setLoadingMeta(true);
    try {
      const res = await lookupOpenLibraryMetadata(book.title, book.author);
      if (!res) showToast('No match found on OpenLibrary (or offline)');
      else setPreview(res);
    } catch {
      showToast('OpenLibrary lookup failed (offline?)');
    } finally {
      setLoadingMeta(false);
    }
  };

  const handleExportXml = async (kind: 'bookmarks' | 'characters') => {
    const xml = await exportSabpXmlForBook(book.bookId, kind);
    const blob = new Blob([xml], { type: 'application/xml' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${kind}.sabp.xml`;
    a.click();
    URL.revokeObjectURL(url);
    showToast(`Exported ${kind}.sabp.xml`);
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
          <p className="text-[10px] font-bold tracking-[0.14em] text-[var(--accent)] uppercase">
            {book.sourceKind === 'local' ? 'Local SAF' : 'Cloud'} · {book.totalChapters || book.chapters.length} ch
          </p>
          <h3 className="font-display mt-0.5 text-[22px] leading-tight font-semibold text-[var(--ink-primary)]">
            {book.title}
          </h3>
          <p className="font-display text-[14px] italic text-[var(--ink-secondary)]">{book.author}</p>
          {book.narrator && <p className="mt-1 text-[11.5px] text-[var(--ink-tertiary)]">Narrated by {book.narrator}</p>}
          {book.series && (
            <span className="mt-1.5 inline-block rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-[10.5px] font-bold text-[var(--accent)]">
              {book.series}
            </span>
          )}
          {book.fileFingerprint && (
            <p className="font-mono-num mt-2 truncate text-[9.5px] text-[var(--ink-tertiary)]">
              ID: {book.fileFingerprint.slice(0, 14)}… (rename-proof)
            </p>
          )}
        </div>
      </div>

      {/* State & Queue */}
      <div className="flex gap-1.5">
        {(['new', 'started', 'finished'] as const).map((st) => (
          <button
            key={st}
            type="button"
            onClick={() => setManualBookStatus(book.bookId, st)}
            className={`h-9 flex-1 rounded-full text-[11.5px] font-semibold capitalize ${
              prog?.status === st
                ? 'bg-[var(--accent)] text-[var(--accent-ink)]'
                : 'bg-[var(--surface-sunken)] text-[var(--ink-secondary)]'
            }`}
          >
            {st}
          </button>
        ))}
        <button
          type="button"
          onClick={() => addToQueue(book.bookId)}
          className="h-9 rounded-full bg-[var(--accent-soft)] px-3 text-[11.5px] font-bold text-[var(--accent)]"
        >
          + Queue
        </button>
      </div>

      {/* Live OpenLibrary Metadata Enrichment */}
      <div className="flex gap-2">
        <button
          type="button"
          disabled={loadingMeta}
          onClick={handleEnrich}
          className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-full bg-[var(--accent)] text-[12.5px] font-semibold text-[var(--accent-ink)] disabled:opacity-50"
        >
          <Sparkles className="h-3.5 w-3.5" /> {loadingMeta ? 'Fetching...' : 'Enrich (OpenLibrary)'}
        </button>
        <button
          type="button"
          onClick={() => setEditing(!editing)}
          className="h-10 rounded-full bg-[var(--surface-sunken)] px-4 text-[12.5px] font-semibold text-[var(--ink-primary)]"
        >
          {editing ? 'Cancel' : 'Edit Tags'}
        </button>
      </div>

      {preview && (
        <div className="paper-card flex flex-col gap-2.5 rounded-[18px] border border-[var(--accent)]/35 p-3.5">
          <p className="text-[11px] font-bold tracking-wider text-[var(--accent)] uppercase">
            OpenLibrary Match Preview
          </p>
          <p className="font-display text-[17px] font-semibold text-[var(--ink-primary)]">
            {preview.title} {preview.publishYear ? `(${preview.publishYear})` : ''}
          </p>
          {preview.author && <p className="text-[12px] text-[var(--ink-secondary)]">{preview.author}</p>}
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
              className="h-9 flex-1 rounded-full bg-[var(--accent)] text-[12px] font-semibold text-[var(--accent-ink)]"
            >
              Apply Preview
            </button>
            <button
              type="button"
              onClick={() => setPreview(null)}
              className="h-9 rounded-full bg-[var(--surface-sunken)] px-4 text-[12px] font-semibold text-[var(--ink-primary)]"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {editing && (
        <div className="paper-card flex flex-col gap-2 rounded-[18px] p-3.5">
          <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Title" className="h-9 rounded-full bg-[var(--surface-sunken)] px-3.5 text-[13px] text-[var(--ink-primary)]" />
          <input value={author} onChange={(e) => setAuthor(e.target.value)} placeholder="Author" className="h-9 rounded-full bg-[var(--surface-sunken)] px-3.5 text-[13px] text-[var(--ink-primary)]" />
          <input value={narrator} onChange={(e) => setNarrator(e.target.value)} placeholder="Narrator" className="h-9 rounded-full bg-[var(--surface-sunken)] px-3.5 text-[13px] text-[var(--ink-primary)]" />
          <input value={series} onChange={(e) => setSeries(e.target.value)} placeholder="Series name" className="h-9 rounded-full bg-[var(--surface-sunken)] px-3.5 text-[13px] text-[var(--ink-primary)]" />
          <button
            type="button"
            onClick={async () => {
              await updateBookMetadata(book.bookId, { title, author, narrator, series });
              setEditing(false);
            }}
            className="h-10 rounded-full bg-[var(--accent)] text-[12.5px] font-semibold text-[var(--accent-ink)]"
          >
            Save Metadata
          </button>
        </div>
      )}

      {book.description && (
        <div className="paper-card rounded-[18px] p-3.5">
          <p className="text-[11px] font-bold tracking-wider text-[var(--ink-tertiary)] uppercase">Synopsis</p>
          <p className="mt-1 text-[12.5px] leading-relaxed text-[var(--ink-secondary)]">{book.description}</p>
        </div>
      )}

      {/* SABP Sidecar Migration */}
      <div className="paper-card flex flex-col gap-2.5 rounded-[18px] p-3.5">
        <p className="text-[12px] font-semibold text-[var(--ink-primary)]">SABP XML Sidecars (Portable)</p>
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => handleExportXml('bookmarks')}
            className="inline-flex h-9 items-center justify-center gap-1 rounded-full bg-[var(--surface-sunken)] text-[11.5px] font-semibold text-[var(--ink-primary)]"
          >
            <Download className="h-3.5 w-3.5" /> Bookmarks XML
          </button>
          <button
            type="button"
            onClick={() => handleExportXml('characters')}
            className="inline-flex h-9 items-center justify-center gap-1 rounded-full bg-[var(--surface-sunken)] text-[11.5px] font-semibold text-[var(--ink-primary)]"
          >
            <Download className="h-3.5 w-3.5" /> Characters XML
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
              const xml = await file.text();
              const kind = xml.includes('<character>') ? 'characters' : 'bookmarks';
              const n = await importSabpXmlForBook(book.bookId, kind, xml);
              showToast(`Imported ${n} ${kind} from SABP XML`);
            }
            e.target.value = '';
          }}
        />
        <button
          type="button"
          onClick={() => xmlRef.current?.click()}
          className="inline-flex h-9 items-center justify-center gap-1.5 rounded-full bg-[var(--accent-soft)] text-[11.5px] font-semibold text-[var(--accent)]"
        >
          <Upload className="h-3.5 w-3.5" /> Import *.sabp.xml
        </button>
      </div>
    </div>
  );
}
