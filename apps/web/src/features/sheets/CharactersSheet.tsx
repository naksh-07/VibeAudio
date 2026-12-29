import { useState } from 'react';
import { formatTimecode } from '@vibeaudio/core';
import { Download, Import, Trash2 } from 'lucide-react';
import { useVibeStore } from '../../stores/useVibeStore.ts';

export function CharactersSheet() {
  const {
    currentBook,
    localBooks,
    catalog,
    charactersMap,
    addCharacter,
    deleteCharacter,
    importCharactersFromBook,
    exportSabpXmlForBook,
    showToast
  } = useVibeStore();

  const [charName, setCharName] = useState('');
  const [charNote, setCharNote] = useState('');
  const [search, setSearch] = useState('');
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

  const otherBooksWithChars = [...localBooks, ...catalog].filter(
    (b) => b.bookId !== currentBook.bookId && (charactersMap[b.bookId]?.length ?? 0) > 0
  );

  const handleExportXml = async () => {
    const xml = await exportSabpXmlForBook(currentBook.bookId, 'characters');
    const blob = new Blob([xml], { type: 'application/xml' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'characters.sabp.xml';
    a.click();
    URL.revokeObjectURL(url);
    showToast('Exported characters.sabp.xml');
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-2 rounded-[18px] bg-[var(--surface-sunken)] p-3">
        <input
          type="text"
          value={charName}
          onChange={(e) => setCharName(e.target.value)}
          placeholder="Character name..."
          className="h-9 rounded-full bg-[var(--surface-elevated)] px-3.5 text-[13px] text-[var(--ink-primary)] focus:outline-none"
        />
        <div className="flex gap-2">
          <input
            type="text"
            value={charNote}
            onChange={(e) => setCharNote(e.target.value)}
            placeholder="Role or reminder..."
            className="h-9 min-w-0 flex-1 rounded-full bg-[var(--surface-elevated)] px-3.5 text-[13px] text-[var(--ink-primary)] focus:outline-none"
          />
          <button
            type="button"
            onClick={() => {
              if (!charName.trim()) return;
              addCharacter(currentBook.bookId, charName, charNote);
              setCharName('');
              setCharNote('');
            }}
            className="h-9 rounded-full bg-[var(--accent)] px-4 text-[12px] font-semibold text-[var(--accent-ink)]"
          >
            Add
          </button>
        </div>
      </div>

      {/* Series Import (SABP gem!) */}
      {otherBooksWithChars.length > 0 && (
        <div className="flex gap-2">
          <select
            value={sourceBookId}
            onChange={(e) => setSourceBookId(e.target.value)}
            className="h-9 min-w-0 flex-1 rounded-full bg-[var(--surface-sunken)] px-3 text-[12px] text-[var(--ink-primary)]"
          >
            <option value="">Import from series book...</option>
            {otherBooksWithChars.map((b) => (
              <option key={b.bookId} value={b.bookId}>
                {b.title} ({charactersMap[b.bookId].length})
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={!sourceBookId}
            onClick={() => importCharactersFromBook(sourceBookId, currentBook.bookId)}
            className="inline-flex h-9 items-center gap-1 rounded-full bg-[var(--accent-soft)] px-3 text-[11.5px] font-semibold text-[var(--accent)] disabled:opacity-40"
          >
            <Import className="h-3.5 w-3.5" /> Import
          </button>
        </div>
      )}

      <div className="flex items-center gap-2">
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search characters..."
          className="h-9 min-w-0 flex-1 rounded-full bg-[var(--surface-sunken)] px-3.5 text-[12.5px] text-[var(--ink-primary)] focus:outline-none"
        />
        <button
          type="button"
          onClick={handleExportXml}
          className="inline-flex h-9 shrink-0 items-center gap-1 rounded-full bg-[var(--surface-sunken)] px-3 text-[11px] font-semibold text-[var(--ink-primary)]"
        >
          <Download className="h-3.5 w-3.5" /> XML
        </button>
      </div>

      {list.length === 0 ? (
        <p className="py-8 text-center text-[13px] text-[var(--ink-secondary)]">
          Track characters, houses, or terms across multi-book series.
        </p>
      ) : (
        list.map((ch) => (
          <div key={ch.id} className="paper-card flex items-start justify-between gap-2 rounded-[16px] p-3.5">
            <div>
              <p className="font-display text-[16px] font-semibold text-[var(--ink-primary)]">{ch.name}</p>
              {ch.roleNote && <p className="text-[12.5px] text-[var(--ink-secondary)]">{ch.roleNote}</p>}
              {typeof ch.firstHeardMs === 'number' && (
                <p className="font-mono-num mt-0.5 text-[10.5px] text-[var(--accent)]">
                  First heard · {formatTimecode(ch.firstHeardMs)}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => deleteCharacter(currentBook.bookId, ch.id)}
              className="p-1.5 text-[var(--ink-tertiary)] hover:text-[var(--danger)]"
              aria-label="Delete character"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        ))
      )}
    </div>
  );
}
