import { useEffect, useState } from 'react';
import { formatTimecode } from '@vibeaudio/core';
import { Download, Pause, Play, RotateCcw, RotateCw, Trash2 } from 'lucide-react';
import { renderQuoteCardPng } from '../../domain/quote-card-canvas.ts';
import { useVibeStore } from '../../stores/useVibeStore.ts';

export function BookmarkQuoteSheet() {
  const {
    sheetSubTab,
    currentBook,
    currentChapterIndex,
    isPlaying,
    positionMs,
    bookmarksMap,
    editingBookmarkId,
    addBookmark,
    updateBookmark,
    deleteBookmark,
    togglePlayPause,
    previewSeek,
    showToast,
    closeSheet
  } = useVibeStore();

  const [tab, setTab] = useState<'bookmark' | 'quote' | 'clip'>(
    sheetSubTab === 'quote' ? 'quote' : sheetSubTab === 'clip' ? 'clip' : 'bookmark'
  );

  const bookmarks = currentBook ? bookmarksMap[currentBook.bookId] || [] : [];
  const existing = editingBookmarkId ? bookmarks.find((b) => b.id === editingBookmarkId) : null;

  const [label, setLabel] = useState(existing?.label ?? '');
  const [note, setNote] = useState(existing?.note ?? '');
  const [quoteText, setQuoteText] = useState(
    existing?.quoteText || existing?.note || 'You have power over your mind — not outside events.'
  );
  const [aspect, setAspect] = useState<'1:1' | '9:16'>('1:1');
  const [cardTheme, setCardTheme] = useState<'light' | 'dark' | 'accent'>('light');
  const [watermark, setWatermark] = useState(true);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    if (existing) {
      setLabel(existing.label);
      setNote(existing.note);
      if (existing.quoteText) setQuoteText(existing.quoteText);
    }
  }, [existing]);

  const handleSaveBookmark = async () => {
    if (!currentBook) return;
    if (existing) {
      await updateBookmark(currentBook.bookId, existing.id, { label, note, quoteText });
      showToast('Bookmark updated');
    } else {
      await addBookmark(label || `Ch ${currentChapterIndex + 1} mark`, note, quoteText);
    }
    closeSheet();
  };

  const handleExportQuote = async () => {
    if (!currentBook) return;
    setExporting(true);
    try {
      const ch = currentBook.chapters[currentChapterIndex];
      const blob = await renderQuoteCardPng({
        quote: quoteText,
        bookTitle: currentBook.title,
        author: currentBook.author,
        chapterLabel: ch?.name || `Chapter ${currentChapterIndex + 1}`,
        timestampLabel: formatTimecode(existing?.positionMs ?? positionMs),
        aspect,
        theme: cardTheme,
        showWatermark: watermark
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${currentBook.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-quote.png`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('Quote card PNG saved!');
    } catch {
      showToast('Unable to render quote card');
    } finally {
      setExporting(false);
    }
  };

  if (!currentBook) {
    return <p className="py-10 text-center text-[13px] text-[var(--ink-secondary)]">Open an audiobook first.</p>;
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex rounded-full bg-[var(--surface-sunken)] p-1">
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
            onClick={() => setTab(t.id)}
            className={`h-8 flex-1 rounded-full text-[12px] font-semibold transition ${
              tab === t.id
                ? 'bg-[var(--surface-elevated)] text-[var(--ink-primary)] shadow-sm'
                : 'text-[var(--ink-secondary)]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'bookmark' && (
        <div className="flex flex-col gap-3">
          {/* SABP-style Embedded Inline Mini-Player (-5s / Play / +5s) */}
          <div className="paper-card flex flex-col gap-2.5 rounded-[20px] p-3.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="truncate font-semibold text-[var(--ink-secondary)]">
                {currentBook.chapters[currentChapterIndex]?.name || `Chapter ${currentChapterIndex + 1}`}
              </span>
              <span className="font-mono-num font-bold text-[var(--accent)]">
                {formatTimecode(existing?.positionMs ?? positionMs)}
              </span>
            </div>
            <div className="flex items-center justify-center gap-4">
              <button
                type="button"
                onClick={() => previewSeek(-5000)}
                className="flex h-11 items-center gap-1 rounded-full bg-[var(--surface-sunken)] px-4 text-[12px] font-bold text-[var(--ink-primary)]"
              >
                <RotateCcw className="h-4 w-4" /> -5s
              </button>
              <button
                type="button"
                onClick={() => togglePlayPause()}
                className="flex h-12 w-12 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--accent-ink)]"
                aria-label={isPlaying ? 'Pause' : 'Play'}
              >
                {isPlaying ? <Pause className="h-5 w-5 fill-current" /> : <Play className="ml-0.5 h-5 w-5 fill-current" />}
              </button>
              <button
                type="button"
                onClick={() => previewSeek(5000)}
                className="flex h-11 items-center gap-1 rounded-full bg-[var(--surface-sunken)] px-4 text-[12px] font-bold text-[var(--ink-primary)]"
              >
                +5s <RotateCw className="h-4 w-4" />
              </button>
            </div>
          </div>

          <input
            type="text"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Bookmark title (e.g. Stoic Citadel)"
            className="h-11 rounded-full bg-[var(--surface-sunken)] px-4 text-[13.5px] text-[var(--ink-primary)] focus:outline-none"
          />
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Note or excerpt (supports English & हिंदी)..."
            rows={3}
            className="rounded-[18px] bg-[var(--surface-sunken)] p-3.5 text-[13.5px] text-[var(--ink-primary)] focus:outline-none"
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
                  deleteBookmark(currentBook.bookId, existing.id);
                  closeSheet();
                }}
                className="flex h-11 w-11 items-center justify-center rounded-full bg-[var(--danger-soft)] text-[var(--danger)]"
                aria-label="Delete bookmark"
              >
                <Trash2 className="h-4.5 w-4.5" />
              </button>
            )}
          </div>
        </div>
      )}

      {tab === 'quote' && (
        <div className="flex flex-col gap-3">
          {/* Live Editorial Preview */}
          <div
            className={`flex flex-col justify-between rounded-[22px] p-5 transition-colors ${
              cardTheme === 'dark'
                ? 'bg-[#161311] text-[#F5EFE6]'
                : cardTheme === 'accent'
                  ? 'bg-[#A93F10] text-[#FAF6EE]'
                  : 'border border-[var(--hairline)] bg-[#F8F4EC] text-[#1C1814]'
            } ${aspect === '9:16' ? 'min-h-[250px]' : 'min-h-[190px]'}`}
          >
            <span className="font-display text-[36px] leading-none opacity-60">“</span>
            <p className="font-display my-2 text-[18px] leading-snug font-medium">{quoteText}</p>
            <div className="flex items-end justify-between text-[11px] opacity-80">
              <div>
                <p className="font-display font-semibold">{currentBook.title}</p>
                <p className="font-mono-num">{formatTimecode(existing?.positionMs ?? positionMs)}</p>
              </div>
              {watermark && <span className="font-bold tracking-widest uppercase">VibeAudio</span>}
            </div>
          </div>

          <textarea
            value={quoteText}
            onChange={(e) => setQuoteText(e.target.value)}
            rows={2}
            placeholder="Quote text..."
            className="rounded-[16px] bg-[var(--surface-sunken)] p-3 text-[13px] text-[var(--ink-primary)] focus:outline-none"
          />

          <div className="flex items-center justify-between gap-2">
            <div className="flex gap-1.5">
              {(['light', 'dark', 'accent'] as const).map((th) => (
                <button
                  key={th}
                  type="button"
                  onClick={() => setCardTheme(th)}
                  className={`h-8 rounded-full px-3 text-[11px] font-semibold capitalize ${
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
                  className={`font-mono-num h-8 rounded-full px-2.5 text-[11px] font-semibold ${
                    aspect === ar ? 'bg-[var(--ink-primary)] text-[var(--canvas)]' : 'bg-[var(--surface-sunken)] text-[var(--ink-secondary)]'
                  }`}
                >
                  {ar}
                </button>
              ))}
            </div>
          </div>

          <label className="flex items-center gap-2 text-[12px] text-[var(--ink-secondary)]">
            <input type="checkbox" checked={watermark} onChange={(e) => setWatermark(e.target.checked)} />
            Show subtle VibeAudio watermark
          </label>

          <button
            type="button"
            disabled={exporting}
            onClick={handleExportQuote}
            className="inline-flex h-11 items-center justify-center gap-2 rounded-full bg-[var(--accent)] text-[13.5px] font-semibold text-[var(--accent-ink)]"
          >
            <Download className="h-4 w-4" /> {exporting ? 'Rendering PNG...' : 'Save Quote Card PNG'}
          </button>
        </div>
      )}

      {tab === 'clip' && (
        <div className="paper-card flex flex-col gap-2 rounded-[20px] p-5 text-center">
          <p className="font-display text-[19px] font-medium text-[var(--ink-primary)]">Audio Clip Export (15–60s)</p>
          <p className="text-[12.5px] text-[var(--ink-secondary)]">
            Native .m4a / .opus stream clipping via dev.ffmpegkit-maintained:ffmpeg-kit-full:8.1.7 unlocks in
            Phase 2 to keep Prototype v1 APK lean.
          </p>
        </div>
      )}
    </div>
  );
}
