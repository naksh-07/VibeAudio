import { useEffect, useRef, useState } from 'react';
import { formatShortChapterLabel, formatTimecode } from '@vibeaudio/core';
import { Download, Pause, Play, RotateCcw, RotateCw, Scissors, Share2, Trash2 } from 'lucide-react';
import { vibeToolsAdapter } from '../../adapters/capacitor-native-adapter.ts';
import { VibeToggle } from '../../components/StudioControls.tsx';
import { renderQuoteCardPng } from '../../domain/quote-card-canvas.ts';
import { useShallow } from 'zustand/react/shallow';
import { downloadBlob } from '../../domain/download-blob.ts';
import { useVibeStore } from '../../stores/useVibeStore.ts';

export function BookmarkQuoteSheet() {
  const {
    sheetSubTab,
    currentBook,
    localBooks,
    catalog,
    currentChapterIndex,
    isPlaying,
    durationMs,
    bookmarksMap,
    offlineMap,
    editingBookmarkId,
    editingBookmarkBookId,
    addBookmark,
    updateBookmark,
    deleteBookmark,
    togglePlayPause,
    seekTo,
    showToast,
    closeSheet
  } = useVibeStore(
    useShallow((s) => ({
      sheetSubTab: s.sheetSubTab,
      currentBook: s.currentBook,
      localBooks: s.localBooks,
      catalog: s.catalog,
      currentChapterIndex: s.currentChapterIndex,
      isPlaying: s.isPlaying,
      durationMs: s.durationMs,
      bookmarksMap: s.bookmarksMap,
      offlineMap: s.offlineMap,
      editingBookmarkId: s.editingBookmarkId,
      editingBookmarkBookId: s.editingBookmarkBookId,
      addBookmark: s.addBookmark,
      updateBookmark: s.updateBookmark,
      deleteBookmark: s.deleteBookmark,
      togglePlayPause: s.togglePlayPause,
      seekTo: s.seekTo,
      showToast: s.showToast,
      closeSheet: s.closeSheet
    }))
  );

  const [tab, setTab] = useState<'bookmark' | 'quote' | 'clip'>(
    sheetSubTab === 'quote' ? 'quote' : sheetSubTab === 'clip' ? 'clip' : 'bookmark'
  );
  useEffect(() => {
    if (sheetSubTab === 'bookmark' || sheetSubTab === 'quote' || sheetSubTab === 'clip') setTab(sheetSubTab);
  }, [sheetSubTab]);

  const targetBookId = editingBookmarkBookId || currentBook?.bookId || '';
  const targetBook =
    [...localBooks, ...catalog].find((b) => b.bookId === targetBookId) ?? currentBook;
  const bookmarks = targetBookId ? bookmarksMap[targetBookId] || [] : [];
  const existing = editingBookmarkId ? bookmarks.find((b) => b.id === editingBookmarkId) : null;
  const targetChIndex = existing ? existing.chapterIndex : currentChapterIndex;
  const isEditingActiveChapter = Boolean(
    targetBook && currentBook && targetBook.bookId === currentBook.bookId && targetChIndex === currentChapterIndex
  );
  const targetDurationMs = isEditingActiveChapter
    ? (durationMs || targetBook?.chapters[targetChIndex]?.durationMs || 0)
    : (targetBook?.chapters[targetChIndex]?.durationMs || 0);
  const targetChLabel = formatShortChapterLabel(targetBook?.chapters[targetChIndex]?.name, targetChIndex);

  const [label, setLabel] = useState(existing?.label ?? '');
  const [note, setNote] = useState(existing?.note ?? '');
  const [trimmedMs, setTrimmedMs] = useState(() => existing?.positionMs ?? useVibeStore.getState().positionMs);
  const [quoteText, setQuoteText] = useState(existing?.quoteText || existing?.note || '');
  const [aspect, setAspect] = useState<'1:1' | '9:16'>('1:1');
  const [cardTheme, setCardTheme] = useState<'light' | 'dark' | 'accent'>('light');
  const [watermark, setWatermark] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [confirmDeleteBm, setConfirmDeleteBm] = useState(false);
  const confirmBmTimerRef = useRef<number | null>(null);
  useEffect(() => {
    return () => {
      if (confirmBmTimerRef.current !== null) window.clearTimeout(confirmBmTimerRef.current);
    };
  }, []);
  const [clipDurationSec, setClipDurationSec] = useState<15 | 30 | 60>(15);
  const [clipFormat, setClipFormat] = useState<'m4a' | 'opus'>('m4a');
  const [clipExporting, setClipExporting] = useState(false);

  useEffect(() => {
    if (existing) {
      setLabel(existing.label);
      setNote(existing.note);
      setTrimmedMs(existing.positionMs);
      setQuoteText(existing.quoteText || existing.note || '');
    } else {
      setLabel('');
      setNote('');
      setQuoteText('');
      setTrimmedMs(useVibeStore.getState().positionMs);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [existing?.id]);

  const handleSaveBookmark = async () => {
    if (!targetBook) return;
    if (existing) {
      await updateBookmark(targetBook.bookId, existing.id, { label, note, quoteText, positionMs: trimmedMs });
      showToast('Bookmark updated');
    } else if (currentBook) {
      await addBookmark(label || `${targetChLabel} mark`, note, quoteText, trimmedMs);
    }
    closeSheet();
  };

  const handleExportQuote = async () => {
    if (!targetBook) return;
    if (!quoteText.trim()) {
      showToast('Enter a quote first');
      return;
    }
    setExporting(true);
    try {
      const ch = targetBook.chapters[targetChIndex];
      const blob = await renderQuoteCardPng({
        quote: quoteText,
        bookTitle: targetBook.title,
        author: targetBook.author,
        chapterLabel: ch?.name || targetChLabel,
        timestampLabel: formatTimecode(trimmedMs),
        aspect,
        theme: cardTheme,
        showWatermark: watermark
      });
      const slug = targetBook.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
      const res = await downloadBlob(blob, `${slug || 'vibeaudio'}-quote.png`);
      showToast(res.ok ? 'Quote card ready to share/save!' : res.reason || 'Unable to export quote card');
    } catch {
      showToast('Unable to render quote card');
    } finally {
      setExporting(false);
    }
  };

  if (!targetBook) {
    return <p className="py-10 text-center text-[13px] text-[var(--ink-secondary)]">Open an audiobook first.</p>;
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="sticky top-0 z-20 -mx-1 bg-[var(--surface-elevated)] px-1 pt-0.5 pb-2">
        <div className="flex rounded-full bg-[var(--surface-sunken)] p-1" role="tablist" aria-label="Bookmark and quote tabs">
          {(
            [
              { id: 'bookmark', label: 'Bookmark' },
              { id: 'quote', label: 'Quote Card' },
              { id: 'clip', label: 'Audio Clip' }
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
              className={`min-h-[44px] flex-1 rounded-full text-[12px] font-semibold transition ${
                tab === t.id
                  ? 'bg-[var(--surface-elevated)] text-[var(--ink-primary)] shadow-sm'
                  : 'text-[var(--ink-secondary)]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {tab === 'bookmark' && (
        <div className="flex flex-col gap-3">
          {/* SABP-style Embedded Inline Mini-Player (-5s / Play / +5s) */}
          <div className="paper-card flex flex-col gap-2.5 rounded-[20px] p-3.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="truncate font-semibold text-[var(--ink-secondary)]">
                {targetChLabel}
              </span>
              <span className="font-mono-num font-bold text-[var(--accent)]">
                {formatTimecode(trimmedMs)}
              </span>
            </div>
            <div className="flex items-center justify-center gap-4">
              <button
                type="button"
                onClick={() => {
                  const nextMs = Math.max(0, trimmedMs - 5000);
                  setTrimmedMs(nextMs);
                  if (isEditingActiveChapter) seekTo(nextMs, false);
                }}
                className="flex h-11 items-center gap-1 rounded-full bg-[var(--surface-sunken)] px-4 text-[12px] font-bold text-[var(--ink-primary)]"
              >
                <RotateCcw className="h-4 w-4 shrink-0" /> -5s
              </button>
              <button
                type="button"
                disabled={!isEditingActiveChapter}
                onClick={() => togglePlayPause()}
                className="flex h-12 w-12 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--accent-ink)] shadow-[0_6px_16px_var(--accent-glow)] disabled:bg-[var(--surface-sunken)] disabled:text-[var(--ink-tertiary)] disabled:shadow-none"
                aria-label={isPlaying && isEditingActiveChapter ? 'Pause' : 'Play'}
              >
                {isPlaying && isEditingActiveChapter ? <Pause className="h-5 w-5 shrink-0 fill-current" /> : <Play className="ml-0.5 h-5 w-5 shrink-0 fill-current" />}
              </button>
              <button
                type="button"
                onClick={() => {
                  const nextMs = targetDurationMs > 0 ? Math.min(targetDurationMs, trimmedMs + 5000) : trimmedMs + 5000;
                  setTrimmedMs(nextMs);
                  if (isEditingActiveChapter) seekTo(nextMs, false);
                }}
                className="flex h-11 items-center gap-1 rounded-full bg-[var(--surface-sunken)] px-4 text-[12px] font-bold text-[var(--ink-primary)]"
              >
                +5s <RotateCw className="h-4 w-4 shrink-0" />
              </button>
            </div>
          </div>

          <input
            type="text"
            aria-label="Bookmark title"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Bookmark title (e.g. Key moment)"
            className="h-11 rounded-full bg-[var(--surface-sunken)] px-4 text-[13.5px] text-[var(--ink-primary)]"
          />
          <textarea
            aria-label="Bookmark note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Note or excerpt (supports English & हिंदी)..."
            rows={3}
            className="resize-none rounded-[18px] bg-[var(--surface-sunken)] p-3.5 text-[13.5px] text-[var(--ink-primary)]"
          />

          <div className="flex gap-2">
            <button
              type="button"
              onClick={handleSaveBookmark}
              className="h-11 flex-1 rounded-full bg-[var(--accent)] text-[13.5px] font-semibold text-[var(--accent-ink)]"
            >
              {existing ? 'Update Bookmark' : 'Save Bookmark'}
            </button>
            {existing && (
              <button
                type="button"
                onClick={() => {
                  if (!confirmDeleteBm) {
                    setConfirmDeleteBm(true);
                    if (confirmBmTimerRef.current !== null) window.clearTimeout(confirmBmTimerRef.current);
                    confirmBmTimerRef.current = window.setTimeout(() => setConfirmDeleteBm(false), 4000);
                    showToast('Tap delete again to remove bookmark');
                    return;
                  }
                  setConfirmDeleteBm(false);
                  if (confirmBmTimerRef.current !== null) {
                    window.clearTimeout(confirmBmTimerRef.current);
                    confirmBmTimerRef.current = null;
                  }
                  deleteBookmark(targetBook.bookId, existing.id);
                  showToast('Bookmark deleted');
                  closeSheet();
                }}
                className={`flex h-11 shrink-0 items-center justify-center gap-1 rounded-full text-[11.5px] font-bold transition ${
                  confirmDeleteBm
                    ? 'bg-[var(--danger)] px-3.5 text-[var(--danger-ink)]'
                    : 'w-11 bg-[var(--danger-soft)] text-[var(--danger)]'
                }`}
                aria-label={confirmDeleteBm ? 'Confirm delete bookmark' : 'Delete bookmark'}
              >
                {confirmDeleteBm ? 'Confirm' : <Trash2 className="h-4.5 w-4.5" />}
              </button>
            )}
          </div>
        </div>
      )}

      {tab === 'quote' && (
        <div className="flex flex-col gap-3">
          {/* Live Editorial Preview matching export aspect */}
          <div
            className={`mx-auto flex w-full flex-col justify-between rounded-[22px] p-5 transition-colors ${
              cardTheme === 'dark'
                ? 'bg-[#161311] text-[#F5EFE6]'
                : cardTheme === 'accent'
                  ? 'bg-[#6E270A] text-[#FAF6EE]'
                  : 'border border-[var(--hairline)] bg-[#F8F4EC] text-[#1C1814]'
            } ${aspect === '9:16' ? 'aspect-[9/16] max-w-[172px]' : 'aspect-square max-w-[260px]'}`}
          >
            <span className="font-display text-[34px] leading-none opacity-60">“</span>
            <p
              className={`font-display my-2 line-clamp-6 overflow-hidden leading-[1.35] font-medium ${
                quoteText.length > 180
                  ? 'text-[13.5px]'
                  : quoteText.length > 100
                    ? 'text-[15px]'
                    : 'text-[17px]'
              }`}
            >
              {quoteText || 'Write or paste a memorable line…'}
            </p>
            <div className="flex items-end justify-between gap-2 text-[11px] opacity-80">
              <div className="min-w-0 flex-1">
                <p className="font-display truncate font-semibold">{targetBook.title}</p>
                <p className="font-mono-num truncate">{targetChLabel} · {formatTimecode(trimmedMs)}</p>
              </div>
              {watermark && <span className="shrink-0 font-bold tracking-widest uppercase">VibeAudio</span>}
            </div>
          </div>

          <textarea
            aria-label="Quote text"
            value={quoteText}
            onChange={(e) => setQuoteText(e.target.value)}
            rows={2}
            placeholder="Paste or type a quote (EN / हिंदी)..."
            className="resize-none rounded-[16px] bg-[var(--surface-sunken)] p-3 text-[13px] text-[var(--ink-primary)]"
          />

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex gap-1.5">
              {(['light', 'dark', 'accent'] as const).map((th) => (
                <button
                  key={th}
                  type="button"
                  onClick={() => setCardTheme(th)}
                  className={`min-h-[44px] rounded-full px-3 text-[11px] font-semibold capitalize ${
                    cardTheme === th ? 'bg-[var(--accent)] text-[var(--accent-ink)]' : 'bg-[var(--surface-sunken)] text-[var(--ink-secondary)]'
                  }`}
                >
                  {th}
                </button>
              ))}
            </div>
            <div className="flex gap-1.5">
              {(['1:1', '9:16'] as const).map((ar) => (
                <button
                  key={ar}
                  type="button"
                  onClick={() => setAspect(ar)}
                  className={`font-mono-num min-h-[44px] rounded-full px-3 text-[11px] font-semibold ${
                    aspect === ar ? 'bg-[var(--ink-primary)] text-[var(--canvas)]' : 'bg-[var(--surface-sunken)] text-[var(--ink-secondary)]'
                  }`}
                >
                  {ar}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between">
            <span className="text-[12.5px] font-medium text-[var(--ink-secondary)]">Show subtle VibeAudio watermark</span>
            <VibeToggle checked={watermark} onChange={setWatermark} label="Toggle watermark" />
          </div>

          <button
            type="button"
            disabled={exporting}
            onClick={handleExportQuote}
            className="inline-flex h-11 items-center justify-center gap-2 rounded-full bg-[var(--accent)] text-[13.5px] font-semibold text-[var(--accent-ink)]"
          >
            <Download className="h-4 w-4 shrink-0" /> {exporting ? 'Rendering PNG...' : 'Save Quote Card PNG'}
          </button>
        </div>
      )}

      {tab === 'clip' && (
        <div className="paper-card flex flex-col gap-3.5 rounded-[20px] p-4">
          <div>
            <p className="font-display text-[19px] font-medium text-[var(--ink-primary)]">Audio Clip Export</p>
            <p className="mt-0.5 text-[12px] text-[var(--ink-secondary)]">
              Trim from <span className="font-mono-num font-semibold text-[var(--accent)]">{formatTimecode(trimmedMs)}</span> via on-device FFmpeg.
            </p>
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-[11.5px] font-semibold text-[var(--ink-secondary)]">Clip Length</span>
            <div className="flex rounded-full bg-[var(--surface-sunken)] p-1">
              {([15, 30, 60] as const).map((sec) => (
                <button
                  key={sec}
                  type="button"
                  onClick={() => setClipDurationSec(sec)}
                  className={`font-mono-num min-h-[44px] flex-1 rounded-full text-[12px] font-semibold transition ${
                    clipDurationSec === sec
                      ? 'bg-[var(--surface-elevated)] text-[var(--ink-primary)] shadow-sm'
                      : 'text-[var(--ink-secondary)]'
                  }`}
                >
                  {sec}s
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-[11.5px] font-semibold text-[var(--ink-secondary)]">Format</span>
            <div className="flex rounded-full bg-[var(--surface-sunken)] p-1">
              {(['m4a', 'opus'] as const).map((fmt) => (
                <button
                  key={fmt}
                  type="button"
                  onClick={() => setClipFormat(fmt)}
                  className={`min-h-[44px] flex-1 rounded-full text-[12px] font-semibold uppercase transition ${
                    clipFormat === fmt
                      ? 'bg-[var(--surface-elevated)] text-[var(--ink-primary)] shadow-sm'
                      : 'text-[var(--ink-secondary)]'
                  }`}
                >
                  {fmt === 'm4a' ? 'M4A (AAC 96k)' : 'Opus (64k)'}
                </button>
              ))}
            </div>
          </div>

          <button
            type="button"
            disabled={clipExporting}
            onClick={async () => {
              const off = offlineMap[`${targetBook.bookId}:${targetChIndex}`];
              const ch = targetBook.chapters[targetChIndex];
              const uri =
                off?.status === 'downloaded' && off.localUri
                  ? off.localUri
                  : ch?.sourceUri?.startsWith('content://') || ch?.sourceUri?.startsWith('file://')
                    ? ch.sourceUri
                    : ch?.url;
              if (!uri || (!uri.startsWith('content://') && !uri.startsWith('file://'))) {
                showToast('Download this chapter offline or open a local file first');
                return;
              }
              const chOffsetMs = off?.status === 'downloaded' ? 0 : (ch?.startMs ?? 0);
              const rawEndMs = trimmedMs + clipDurationSec * 1000;
              const safeEndMs = targetDurationMs > 0 ? Math.min(targetDurationMs, rawEndMs) : rawEndMs;
              if (safeEndMs <= trimmedMs + 500) {
                showToast('Clip start is too close to the end of this chapter');
                return;
              }
              setClipExporting(true);
              try {
                const res = await vibeToolsAdapter.exportAudioClip({
                  fileUri: uri,
                  startMs: chOffsetMs + trimmedMs,
                  endMs: chOffsetMs + safeEndMs,
                  format: clipFormat,
                  share: true
                });
                if (res.ok) {
                  showToast(`Exported ${Math.round((safeEndMs - trimmedMs) / 1000)}s .${clipFormat} clip`);
                } else {
                  showToast(res.reason || 'Clip export failed');
                }
              } finally {
                setClipExporting(false);
              }
            }}
            className="inline-flex h-11 items-center justify-center gap-2 rounded-full bg-[var(--accent)] text-[13.5px] font-semibold text-[var(--accent-ink)] disabled:opacity-50"
          >
            {clipExporting ? (
              <>
                <Scissors className="h-4 w-4 shrink-0 animate-pulse" /> Cutting clip...
              </>
            ) : (
              <>
                <Share2 className="h-4 w-4 shrink-0" /> Export &amp; Share Clip
              </>
            )}
          </button>
        </div>
      )}
    </div>
  );
}
