import { useEffect, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { computeBookElapsedTotal, computePageMatchTimestamp, formatTimecode } from '@vibeaudio/core';
import { BookOpen, Check, Download, Loader2, Trash2 } from 'lucide-react';
import { isAndroidNative, SafLibrary } from '../../adapters/capacitor-native-adapter.ts';
import { VibeToggle, WaveformBars } from '../../components/StudioControls.tsx';
import { resolveActiveAudioLang, resolveSubtitleBookId, useVibeStore } from '../../stores/useVibeStore.ts';

function cleanDisplayFileName(raw: string | undefined, fallback: string): string {
  if (!raw) return fallback;
  if (raw.startsWith('content://') || raw.startsWith('file://')) {
    try {
      const decoded = decodeURIComponent(raw);
      return decoded.split(/[/:]/).pop() || fallback;
    } catch {
      return fallback;
    }
  }
  return raw;
}

export function ChaptersDocsSheet() {
  const {
    sheetSubTab,
    currentBook,
    currentChapterIndex,
    isPlaying,
    durationMs,
    offlineMap,
    bookmarksMap,
    bookRulesMap,
    progressMap,
    openBook,
    downloadChapter,
    cancelOfflineChapter,
    deleteFinishedFiles,
    switchAudioLanguage,
    importSrtText,
    openSheet,
    setReaderOpen,
    showToast,
    closeSheet
  } = useVibeStore(
    useShallow((s) => ({
      sheetSubTab: s.sheetSubTab,
      currentBook: s.currentBook,
      currentChapterIndex: s.currentChapterIndex,
      isPlaying: s.isPlaying,
      durationMs: s.durationMs,
      offlineMap: s.offlineMap,
      bookmarksMap: s.bookmarksMap,
      bookRulesMap: s.bookRulesMap,
      progressMap: s.progressMap,
      openBook: s.openBook,
      downloadChapter: s.downloadChapter,
      cancelOfflineChapter: s.cancelOfflineChapter,
      deleteFinishedFiles: s.deleteFinishedFiles,
      switchAudioLanguage: s.switchAudioLanguage,
      importSrtText: s.importSrtText,
      openSheet: s.openSheet,
      setReaderOpen: s.setReaderOpen,
      showToast: s.showToast,
      closeSheet: s.closeSheet
    }))
  );

  const [tab, setTab] = useState<'chapters' | 'files' | 'match'>(
    sheetSubTab === 'files' ? 'files' : sheetSubTab === 'match' ? 'match' : 'chapters'
  );
  useEffect(() => {
    if (sheetSubTab === 'chapters' || sheetSubTab === 'files' || sheetSubTab === 'match') {
      setTab(sheetSubTab);
    }
  }, [sheetSubTab]);
  const [search, setSearch] = useState('');
  const [showAllChapters, setShowAllChapters] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [includeBookmarked, setIncludeBookmarked] = useState(false); // Unchecked safety default!
  const [pageNum, setPageNum] = useState('120');
  const [totalPages, setTotalPages] = useState('320');

  useEffect(() => {
    setDeleteConfirmOpen(false);
    setIncludeBookmarked(false);
    setSearch('');
    setPageNum('120');
    setTotalPages('320');
  }, [currentBook?.bookId]);

  if (!currentBook) {
    return <p className="py-10 text-center text-[13px] text-[var(--ink-secondary)]">Select a book first.</p>;
  }

  const savedLang = progressMap[currentBook.bookId]?.activeAudioLang;
  const activeAudioLang = resolveActiveAudioLang(currentBook, savedLang);
  const offBookId = resolveSubtitleBookId(currentBook, activeAudioLang);
  const isAudioEn = activeAudioLang === 'en';
  const rules = bookRulesMap[currentBook.bookId];
  const showRawFilenames = rules ? !rules.showId3Titles : false;
  const totalCh = Math.max(currentBook.chapters.length, currentBook.totalChapters || 1);
  const { bookTotalMs } = computeBookElapsedTotal(currentBook.chapters, currentChapterIndex, 0, durationMs, totalCh);
  const hasRealDurs = bookTotalMs !== undefined && bookTotalMs > 0;
  const totalBookDurationMs = hasRealDurs
    ? bookTotalMs
    : (durationMs > 0 ? durationMs : 600_000) * totalCh;
  const parsedPage = Math.max(1, Number(pageNum) || 1);
  const parsedTotal = Math.max(1, Number(totalPages) || 1);
  const clampedPage = Math.min(parsedPage, parsedTotal);
  const pageTargetMs = computePageMatchTimestamp(clampedPage, parsedTotal, totalBookDurationMs);
  const activeOrRemainingUrls = new Set(
    currentBook.chapters.slice(currentChapterIndex).map((c) => c.url).filter(Boolean)
  );
  const finishedFiles = currentBook.chapters
    .slice(0, currentChapterIndex)
    .filter((f) => !activeOrRemainingUrls.has(f.url));
  const isSingleFileContainer = new Set(currentBook.chapters.map((c) => c.url)).size <= 1;
  const bmCount = (bookmarksMap[currentBook.bookId] || []).length;

  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex rounded-full bg-[var(--surface-sunken)] p-1" role="tablist" aria-label="Chapters, files, and page match">
        {(
          [
            { id: 'chapters', label: 'Chapters' },
            { id: 'files', label: 'Files' },
            { id: 'match', label: 'Docs & Match' }
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={`min-h-[38px] flex-1 rounded-full text-[12px] font-semibold transition ${
              tab === t.id
                ? 'bg-[var(--surface-elevated)] text-[var(--ink-primary)] shadow-sm'
                : 'text-[var(--ink-secondary)]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'chapters' && (
        <div className="flex flex-col gap-1">
          {Boolean(currentBook.chaptersHi?.length && currentBook.chaptersEn?.length) && (
            <div className="mb-2 flex rounded-full bg-[var(--surface-sunken)] p-1" role="tablist" aria-label="Audio language">
              <button
                type="button"
                role="tab"
                aria-selected={!isAudioEn}
                onClick={() => switchAudioLanguage('hi')}
                className={`min-h-[38px] flex-1 rounded-full text-[12px] font-semibold transition ${
                  !isAudioEn
                    ? 'bg-[var(--surface-elevated)] text-[var(--ink-primary)] shadow-sm'
                    : 'text-[var(--ink-secondary)]'
                }`}
              >
                हिंदी Audio
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={isAudioEn}
                onClick={() => switchAudioLanguage('en')}
                className={`min-h-[38px] flex-1 rounded-full text-[12px] font-semibold transition ${
                  isAudioEn
                    ? 'bg-[var(--surface-elevated)] text-[var(--ink-primary)] shadow-sm'
                    : 'text-[var(--ink-secondary)]'
                }`}
              >
                English Audio
              </button>
            </div>
          )}
          <div className="va-search-pill mb-2 flex h-11 w-full items-center rounded-full bg-[var(--surface-sunken)] px-4">
            <input
              type="search"
              aria-label="Find chapter"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Find chapter..."
              className="h-full w-full bg-transparent text-[13px] text-[var(--ink-primary)] focus:outline-none"
            />
          </div>
          <div className="flex flex-col divide-y divide-[var(--hairline)]">
            {(() => {
              const q = search.trim().toLowerCase();
              const matched = currentBook.chapters.filter((c) => !q || c.name.toLowerCase().includes(q));
              const needsWindow = !q && !showAllChapters && matched.length > 80;
              const startIdx = needsWindow ? Math.max(0, Math.min(currentChapterIndex - 20, matched.length - 80)) : 0;
              const visible = needsWindow ? matched.slice(startIdx, startIdx + 80) : matched;
              return (
                <>
                  {visible.map((c) => {
                const active = c.index === currentChapterIndex;
                const offState = offlineMap[`${offBookId}:${c.index}`];
                const dl = offState?.status === 'downloaded';
                const dlActive = offState?.status === 'downloading' || offState?.status === 'queued';
                return (
                  <div key={c.index} className="flex min-h-[50px] items-center gap-2 py-1">
                    <button
                      type="button"
                      onClick={() => {
                        openBook(currentBook, c.index, true);
                        closeSheet();
                      }}
                      className="flex min-h-[44px] min-w-0 flex-1 items-center gap-3 px-1 text-left"
                    >
                      <span className="font-mono-num w-6 shrink-0 text-[11px] font-semibold text-[var(--ink-tertiary)]">
                        {active && isPlaying ? <WaveformBars active /> : String(c.index + 1).padStart(2, '0')}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className={`truncate text-[14px] ${active ? 'font-semibold text-[var(--accent)]' : 'font-medium text-[var(--ink-primary)]'}`}>
                          {showRawFilenames ? cleanDisplayFileName(c.sourceUri, c.name) : c.name}
                        </p>
                        {c.sourceBadge && (
                          <span className="text-[11px] font-bold tracking-wider text-[var(--ink-tertiary)] uppercase">
                            {c.sourceBadge}
                          </span>
                        )}
                      </div>
                      {c.durationMs ? (
                        <span className="font-mono-num shrink-0 text-[11px] text-[var(--ink-tertiary)]">
                          {formatTimecode(c.durationMs)}
                        </span>
                      ) : null}
                    </button>
                    {dl ? (
                      <Check className="mr-2 h-4 w-4 shrink-0 text-[var(--success)]" aria-label="Downloaded" />
                    ) : dlActive ? (
                      <button
                        type="button"
                        onClick={() => cancelOfflineChapter(offBookId, c.index)}
                        aria-label={`Cancel download (${offState?.progressPercent ?? 0}%)`}
                        title="Tap to cancel download"
                        className="inline-flex h-10 min-w-[56px] shrink-0 items-center justify-center gap-1 rounded-full bg-[var(--accent-soft)] px-2 text-[11px] font-bold text-[var(--accent)] active:scale-95"
                      >
                        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                        <span className="font-mono-num">{offState?.progressPercent ? `${offState.progressPercent}%` : '×'}</span>
                      </button>
                    ) : currentBook.sourceKind === 'cloud' && isAndroidNative() ? (
                      <button
                        type="button"
                        aria-label={`Download ${c.name}`}
                        onClick={() => downloadChapter(currentBook, c.index, { audioLang: activeAudioLang })}
                        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--surface-sunken)] text-[var(--ink-secondary)] active:scale-95"
                      >
                        <Download className="h-4 w-4 shrink-0" />
                      </button>
                    ) : null}
                  </div>
                );
              })}
                  {needsWindow && (
                    <button
                      type="button"
                      onClick={() => setShowAllChapters(true)}
                      className="mt-2 min-h-[44px] rounded-full bg-[var(--surface-sunken)] text-[12px] font-semibold text-[var(--ink-primary)]"
                    >
                      Show all {matched.length} chapters
                    </button>
                  )}
                </>
              );
            })()}
          </div>
        </div>
      )}

      {tab === 'files' && (
        <div className="flex flex-col gap-3">
          <div className="paper-card flex flex-col divide-y divide-[var(--hairline)] rounded-[18px] px-3.5">
            {currentBook.chapters.slice(0, 60).map((c) => {
              const done = c.index < currentChapterIndex;
              return (
                <div key={c.index} className="flex items-center justify-between py-2.5 text-[12.5px]">
                  <span className={`truncate ${done ? 'text-[var(--ink-tertiary)] line-through' : 'text-[var(--ink-primary)]'}`}>
                    {cleanDisplayFileName(c.sourceUri, c.name)}
                  </span>
                  <span className="font-mono-num ml-2 shrink-0 text-[11px] text-[var(--ink-tertiary)]">
                    {done ? 'Done' : c.index === currentChapterIndex ? 'Playing' : 'Queued'}
                  </span>
                </div>
              );
            })}
            {currentBook.chapters.length > 60 && (
              <p className="py-2 text-center text-[11px] text-[var(--ink-tertiary)]">
                Showing first 60 of {currentBook.chapters.length} files
              </p>
            )}
          </div>

          {currentBook.sourceKind === 'local' && !isSingleFileContainer && finishedFiles.length > 0 && !deleteConfirmOpen && (
            <button
              type="button"
              onClick={() => setDeleteConfirmOpen(true)}
              className="inline-flex h-11 items-center justify-center gap-2 rounded-full bg-[var(--danger-soft)] text-[13px] font-semibold text-[var(--danger)]"
            >
              <Trash2 className="h-4 w-4" /> Delete {finishedFiles.length} Finished Files
            </button>
          )}
          {currentBook.sourceKind === 'local' && isSingleFileContainer && currentChapterIndex > 0 && (
            <p className="rounded-[14px] bg-[var(--surface-sunken)] px-3.5 py-2.5 text-[11.5px] text-[var(--ink-secondary)]">
              Single-file container detected — delete finished files is disabled to protect remaining chapters.
            </p>
          )}

          {deleteConfirmOpen && (
            <div className="paper-card flex flex-col gap-3 rounded-[18px] border border-[var(--danger)]/35 p-4">
              <p className="text-[13px] font-semibold text-[var(--danger)]">
                Delete {finishedFiles.length} finished audio files?
              </p>
              <div className="flex items-center justify-between gap-2 text-[12.5px] text-[var(--ink-secondary)]">
                <span>Include bookmarked files ({bmCount} guarded)</span>
                <VibeToggle
                  checked={includeBookmarked}
                  onChange={setIncludeBookmarked}
                  label="Include bookmarked files"
                />
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setDeleteConfirmOpen(false)}
                  className="h-10 flex-1 rounded-full bg-[var(--surface-sunken)] text-[12.5px] font-semibold text-[var(--ink-primary)]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await deleteFinishedFiles(
                      currentBook.bookId,
                      finishedFiles.map((f) => f.url),
                      includeBookmarked
                    );
                    setDeleteConfirmOpen(false);
                  }}
                  className="h-11 flex-1 rounded-full bg-[var(--danger)] text-[12.5px] font-semibold text-[var(--danger-ink)]"
                >
                  Confirm Delete
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'match' && (
        <div className="flex flex-col gap-3">
          <div className="paper-card flex flex-col gap-3 rounded-[20px] p-4">
            <div className="flex items-center gap-2">
              <BookOpen className="h-4.5 w-4.5 text-[var(--accent)]" />
              <span className="font-display text-[19px] font-semibold text-[var(--ink-primary)]">
                Physical Book Page Match
              </span>
            </div>
            <p className="text-[12px] text-[var(--ink-secondary)]">
              Enter your physical book page to jump straight to the matching audio moment.
            </p>
            <div className="grid grid-cols-2 gap-2.5">
              <label className="flex flex-col gap-1 text-[11px] font-semibold text-[var(--ink-secondary)]">
                Current Page
                <input
                  type="number"
                  min={1}
                  value={pageNum}
                  onChange={(e) => setPageNum(e.target.value)}
                  className="font-mono-num h-10 rounded-full bg-[var(--surface-sunken)] px-3.5 text-[14px] text-[var(--ink-primary)]"
                />
              </label>
              <label className="flex flex-col gap-1 text-[11px] font-semibold text-[var(--ink-secondary)]">
                Total Pages
                <input
                  type="number"
                  min={1}
                  value={totalPages}
                  onChange={(e) => setTotalPages(e.target.value)}
                  className="font-mono-num h-10 rounded-full bg-[var(--surface-sunken)] px-3.5 text-[14px] text-[var(--ink-primary)]"
                />
              </label>
            </div>
            <button
              type="button"
              onClick={() => {
                // Jump using the exact same totalBookDurationMs as pageTargetMs so displayed preview always matches
                let targetCh = 0;
                let inChOffset = 0;
                if (hasRealDurs) {
                  let acc = 0;
                  for (let i = 0; i < currentBook.chapters.length; i += 1) {
                    const d = currentBook.chapters[i].durationMs ?? 0;
                    if (pageTargetMs < acc + d || i === currentBook.chapters.length - 1) {
                      targetCh = i;
                      inChOffset = Math.max(0, Math.round(pageTargetMs - acc));
                      break;
                    }
                    acc += d;
                  }
                } else {
                  const chCount = Math.max(1, currentBook.chapters.length);
                  const perChMs = totalBookDurationMs / chCount;
                  targetCh = Math.min(chCount - 1, Math.floor(pageTargetMs / perChMs));
                  inChOffset = Math.max(0, Math.round(pageTargetMs - targetCh * perChMs));
                }
                openBook(currentBook, targetCh, true, inChOffset);
                closeSheet();
              }}
              className="font-mono-num h-11 rounded-full bg-[var(--accent)] text-[13px] font-semibold text-[var(--accent-ink)]"
            >
              Jump to ~{formatTimecode(pageTargetMs)}
            </button>
          </div>

          <div className="paper-card flex flex-col gap-2.5 rounded-[18px] p-4">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[13px] font-semibold text-[var(--ink-primary)]">Immersion Ebook Reader</p>
              <button
                type="button"
                onClick={() => {
                  closeSheet();
                  setReaderOpen(true);
                }}
                className="min-h-[42px] rounded-full bg-[var(--accent)] px-3.5 text-[11.5px] font-semibold text-[var(--accent-ink)]"
              >
                Open Reader
              </button>
            </div>
            {(currentBook.companionDocs ?? []).length > 0 ? (
              <div className="flex flex-col gap-1.5">
                {currentBook.companionDocs!.map((d) => (
                  <button
                    key={d.uri}
                    type="button"
                    onClick={async () => {
                      const ext = (d.type || '').toLowerCase();
                      if (ext === 'srt' || ext === 'vtt') {
                        if (isAndroidNative() && currentBook.localFolderUri) {
                          try {
                            const res = await SafLibrary.readTextSidecar({
                              folderUri: currentBook.localFolderUri,
                              filename: d.name
                            });
                            if (res?.content) {
                              await importSrtText(currentBook.bookId, currentChapterIndex, res.content, 'auto');
                              openSheet('subai', 'transcript');
                              return;
                            }
                          } catch {
                            showToast(`Could not read ${d.name}`);
                            return;
                          }
                        }
                        openSheet('subai', 'transcript');
                      } else if (ext === 'epub' || ext === 'pdf' || ext === 'txt' || ext === 'json') {
                        closeSheet();
                        setReaderOpen(true);
                      } else if (d.name.toLowerCase() === 'info.txt' && currentBook.description) {
                        showToast(currentBook.description.slice(0, 120));
                      } else {
                        showToast(`${d.name} (${ext.toUpperCase()})`);
                      }
                    }}
                    className="flex min-h-[38px] items-center justify-between rounded-[12px] bg-[var(--surface-sunken)] px-3 py-1.5 text-left text-[12px] font-medium text-[var(--ink-primary)] active:scale-[0.99]"
                  >
                    <span className="truncate">{d.name}</span>
                    <span className="ml-2 shrink-0 rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-bold text-[var(--accent)]">
                      {d.type.toUpperCase()}
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <p className="text-[12px] text-[var(--ink-tertiary)]">
                Import any .epub, .pdf (Hindi Kruti Dev auto-fixed!), or pre-built .ebook.json inside the Reader.
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
