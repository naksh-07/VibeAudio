import { useEffect, useRef, useState } from 'react';
import { formatTimecode } from '@vibeaudio/core';
import { FileDown, Import, Trash2 } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { VibeSelect } from '../../components/VibeSelect.tsx';
import { downloadBlob } from '../../domain/download-blob.ts';
import { useVibeStore } from '../../stores/useVibeStore.ts';

export function CharactersSheet() {
  const {
    currentBook,
    currentChapterIndex,
    localBooks,
    catalog,
    charactersMap,
    addCharacter,
    deleteCharacter,
    importCharactersFromBook,
    exportSabpXmlForBook,
    openBook,
    closeSheet,
    showToast
  } = useVibeStore(
    useShallow((s) => ({
      currentBook: s.currentBook,
      currentChapterIndex: s.currentChapterIndex,
      localBooks: s.localBooks,
      catalog: s.catalog,
      charactersMap: s.charactersMap,
      addCharacter: s.addCharacter,
      deleteCharacter: s.deleteCharacter,
      importCharactersFromBook: s.importCharactersFromBook,
      exportSabpXmlForBook: s.exportSabpXmlForBook,
      openBook: s.openBook,
      closeSheet: s.closeSheet,
      showToast: s.showToast
    }))
  );

  const [charName, setCharName] = useState('');
  const [charNote, setCharNote] = useState('');
  const [search, setSearch] = useState('');
  const [confirmDeleteCharId, setConfirmDeleteCharId] = useState<string | null>(null);
  const confirmCharTimerRef = useRef<number | null>(null);
  useEffect(() => {
    return () => {
      if (confirmCharTimerRef.current !== null) window.clearTimeout(confirmCharTimerRef.current);
    };
  }, []);
  const [sourceBookId, setSourceBookId] = useState('');

  if (!currentBook) {
    return <p className="py-10 text-center text-[13px] text-[var(--ink-secondary)]">Open a book to manage characters.</p>;
  }

  const list = (charactersMap[currentBook.bookId] || []).filter(
    (c) =>
      !search.trim() ||
      c.name.toLowerCase().includes(search.toLowerCase()) ||
      c.roleNote.toLowerCase().includes(search.toLowerCase())
  );

  const seenCharBooks = new Set<string>();
  const otherBooksWithChars = [...localBooks, ...catalog].filter((b) => {
    if (b.bookId === currentBook.bookId || seenCharBooks.has(b.bookId)) return false;
    if ((charactersMap[b.bookId]?.length ?? 0) === 0) return false;
    seenCharBooks.add(b.bookId);
    return true;
  });

  const handleExportXml = async () => {
    const all = charactersMap[currentBook.bookId] || [];
    if (all.length === 0) {
      showToast('Add a character first before exporting');
      return;
    }
    try {
      const xml = await exportSabpXmlForBook(currentBook.bookId, 'characters');
      const blob = new Blob([xml], { type: 'application/xml' });
      const res = await downloadBlob(blob, 'characters.sabp.xml');
      showToast(res.ok ? 'Ready to save characters.sabp.xml' : res.reason || 'Could not export characters XML');
    } catch {
      showToast('Could not export characters XML');
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-2 rounded-[18px] bg-[var(--surface-sunken)] p-3">
        <input
          type="text"
          aria-label="Character name"
          value={charName}
          onChange={(e) => setCharName(e.target.value)}
          placeholder="Character name..."
          className="h-11 rounded-full bg-[var(--surface-elevated)] px-3.5 text-[13px] text-[var(--ink-primary)]"
        />
        <div className="flex gap-2">
          <input
            type="text"
            aria-label="Character role or reminder"
            value={charNote}
            onChange={(e) => setCharNote(e.target.value)}
            placeholder="Role or reminder..."
            className="h-11 min-w-0 flex-1 rounded-full bg-[var(--surface-elevated)] px-3.5 text-[13px] text-[var(--ink-primary)]"
          />
          <button
            type="button"
            disabled={!charName.trim()}
            onClick={() => {
              if (!charName.trim()) return;
              addCharacter(currentBook.bookId, charName, charNote);
              setCharName('');
              setCharNote('');
            }}
            className="h-11 rounded-full bg-[var(--accent)] px-4 text-[12px] font-semibold text-[var(--accent-ink)] disabled:opacity-40"
          >
            Add
          </button>
        </div>
      </div>

      {/* Series Import (SABP gem!) */}
      {otherBooksWithChars.length > 0 && (
        <div className="flex gap-2">
          <div className="min-w-0 flex-1">
            <VibeSelect
              label="Import characters from series book"
              className="w-full"
              value={sourceBookId}
              onChange={(e) => setSourceBookId(e.target.value)}
            >
              <option value="">Import from series book...</option>
              {otherBooksWithChars.map((b) => (
                <option key={b.bookId} value={b.bookId}>
                  {b.title} ({charactersMap[b.bookId].length})
                </option>
              ))}
            </VibeSelect>
          </div>
          <button
            type="button"
            disabled={!sourceBookId}
            onClick={async () => {
              await importCharactersFromBook(sourceBookId, currentBook.bookId);
              setSourceBookId('');
            }}
            className="inline-flex h-11 items-center gap-1 rounded-full bg-[var(--accent-soft)] px-3 text-[12px] font-semibold text-[var(--accent)] disabled:opacity-40"
          >
            <Import className="h-3.5 w-3.5 shrink-0" /> Import
          </button>
        </div>
      )}

      <div className="flex items-center gap-2">
        <input
          type="search"
          aria-label="Search characters"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search characters..."
          className="h-11 min-w-0 flex-1 rounded-full bg-[var(--surface-sunken)] px-3.5 text-[13px] text-[var(--ink-primary)]"
        />
        <button
          type="button"
          onClick={handleExportXml}
          className="inline-flex h-11 shrink-0 items-center gap-1 rounded-full bg-[var(--surface-sunken)] px-3.5 text-[11.5px] font-semibold text-[var(--ink-primary)]"
        >
          <FileDown className="h-3.5 w-3.5 shrink-0" /> XML
        </button>
      </div>

      {list.length === 0 ? (
        <p className="py-8 text-center text-[13px] text-[var(--ink-secondary)]">
          Track characters, houses, or terms across multi-book series.
        </p>
      ) : (
        list.map((ch) => (
          <div key={ch.id} className="paper-card flex items-start justify-between gap-2 rounded-[16px] p-3.5">
            <div className="min-w-0 flex-1">
              <p className="font-display break-words text-[16px] font-semibold text-[var(--ink-primary)]">{ch.name}</p>
              {ch.roleNote && <p className="break-words text-[12.5px] text-[var(--ink-secondary)]">{ch.roleNote}</p>}
              {typeof ch.firstHeardMs === 'number' && (
                <button
                  type="button"
                  onClick={() => {
                    openBook(currentBook, ch.firstHeardChapterIndex ?? currentChapterIndex, true, ch.firstHeardMs!);
                    closeSheet();
                  }}
                  className="font-mono-num inline-flex min-h-[44px] items-center text-[11px] font-semibold text-[var(--accent)] underline decoration-dotted underline-offset-2"
                >
                  First heard · {formatTimecode(ch.firstHeardMs)}
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                if (confirmDeleteCharId !== ch.id) {
                  setConfirmDeleteCharId(ch.id);
                  if (confirmCharTimerRef.current !== null) window.clearTimeout(confirmCharTimerRef.current);
                  confirmCharTimerRef.current = window.setTimeout(() => setConfirmDeleteCharId((prev) => (prev === ch.id ? null : prev)), 4000);
                  showToast(`Tap again to remove ${ch.name}`);
                  return;
                }
                setConfirmDeleteCharId(null);
                if (confirmCharTimerRef.current !== null) {
                  window.clearTimeout(confirmCharTimerRef.current);
                  confirmCharTimerRef.current = null;
                }
                deleteCharacter(currentBook.bookId, ch.id);
                showToast(`Removed ${ch.name}`);
              }}
              className={`flex h-11 shrink-0 items-center justify-center rounded-full text-[11px] font-bold transition ${
                confirmDeleteCharId === ch.id
                  ? 'bg-[var(--danger)] px-3 text-[var(--danger-ink)]'
                  : 'w-11 text-[var(--ink-tertiary)] hover:text-[var(--danger)]'
              }`}
              aria-label={confirmDeleteCharId === ch.id ? `Confirm delete ${ch.name}` : `Delete ${ch.name}`}
            >
              {confirmDeleteCharId === ch.id ? 'Confirm' : <Trash2 className="h-4 w-4 shrink-0" />}
            </button>
          </div>
        ))
      )}
    </div>
  );
}
