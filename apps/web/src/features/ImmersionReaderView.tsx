import { useEffect, useMemo, useRef, useState } from 'react';
import {
  applySyncMapToChapter,
  findActiveCue,
  findActiveSentence,
  formatTimecode,
  matchChapterNumber,
  type EbookDocument,
  type EbookLang,
  type EbookSyncMap
} from '@vibeaudio/core';
import {
  ArrowDown,
  Bookmark,
  ChevronDown,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Type,
  Upload
} from 'lucide-react';
import { importEbookFile, importSyncMapFile } from '../adapters/ebook-loader.ts';
import { db } from '../adapters/local-db.ts';
import { useVibeStore } from '../stores/useVibeStore.ts';

export default function ImmersionReaderView() {
  const {
    currentBook,
    currentChapterIndex,
    isPlaying,
    positionMs,
    durationMs,
    playbackSpeed,
    subtitleMap,
    effects,
    setReaderOpen,
    togglePlayPause,
    skipBy,
    seekTo,
    openBook,
    addBookmark,
    showToast
  } = useVibeStore();

  const [docs, setDocs] = useState<Record<string, EbookDocument>>({});
  const [syncMaps, setSyncMaps] = useState<Record<string, EbookSyncMap>>({});
  const [lang, setLang] = useState<EbookLang>('en');
  const [fontSize, setFontSize] = useState(19);
  const [followAudio, setFollowAudio] = useState(true);
  const [showAa, setShowAa] = useState(false);
  const [userScrolledAway, setUserScrolledAway] = useState(false);
  const [importing, setImporting] = useState(false);

  const fileRef = useRef<HTMLInputElement>(null);
  const syncRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const activeSentRef = useRef<HTMLSpanElement>(null);
  const programmaticScrollRef = useRef(false);

  useEffect(() => {
    if (!currentBook) return;
    let mounted = true;
    Promise.all([
      db.ebooks.where('bookId').equals(currentBook.bookId).toArray(),
      db.ebookSyncMaps.where('bookId').equals(currentBook.bookId).toArray()
    ]).then(([ebList, smList]) => {
      if (!mounted) return;
      const dMap: Record<string, EbookDocument> = {};
      for (const d of ebList) dMap[d.lang] = d;
      const sMap: Record<string, EbookSyncMap> = {};
      for (const s of smList) sMap[s.lang] = s;
      setDocs(dMap);
      setSyncMaps(sMap);
      if (dMap.en && !dMap.hi) setLang('en');
      else if (dMap.hi && !dMap.en) setLang('hi');
      else if (dMap.hi) {
        const chName = currentBook.chapters[currentChapterIndex]?.name || '';
        setLang(/[\u0900-\u097F]/.test(chName) ? 'hi' : 'en');
      }
    });
    return () => {
      mounted = false;
    };
  }, [currentBook?.bookId]);

  const activeDoc = docs[lang] || docs.en || docs.hi || null;
  const activeSync = syncMaps[activeDoc?.lang || lang];
  const currentChName = currentBook?.chapters[currentChapterIndex]?.name || '';
  const targetChNum = matchChapterNumber(currentChName) ?? 1;

  const readerChapter = useMemo(() => {
    if (!activeDoc) return null;
    return (
      activeDoc.chapters.find((c) => c.chapterNum === targetChNum) ||
      activeDoc.chapters[0] ||
      null
    );
  }, [activeDoc, targetChNum]);

  const timedSentences = useMemo(() => {
    if (!readerChapter) return [];
    return applySyncMapToChapter(
      readerChapter.sentences,
      activeSync?.chapterAlignments?.[readerChapter.chapterNum]
    );
  }, [readerChapter, activeSync]);

  const cues = currentBook ? subtitleMap[`${currentBook.bookId}:${currentChapterIndex}`]?.cues ?? [] : [];
  const activeCue = cues.length ? findActiveCue(cues, positionMs) : null;

  const syncState = useMemo(
    () =>
      findActiveSentence(
        timedSentences,
        positionMs,
        durationMs,
        activeCue?.text,
        activeSync?.source
      ),
    [timedSentences, positionMs, durationMs, activeCue?.text, activeSync?.source]
  );

  // Smooth auto-scroll to active sentence unless user scrolled away manually
  useEffect(() => {
    if (!followAudio || userScrolledAway || !activeSentRef.current) return;
    programmaticScrollRef.current = true;
    activeSentRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const t = window.setTimeout(() => {
      programmaticScrollRef.current = false;
    }, 600);
    return () => window.clearTimeout(t);
  }, [syncState.index, followAudio, userScrolledAway, readerChapter?.chapterNum]);

  const handleImportEbook = async (file: File) => {
    if (!currentBook) return;
    setImporting(true);
    try {
      const doc = await importEbookFile(file, currentBook.bookId, currentBook.title, currentBook.author);
      await db.ebooks.put(doc);
      setDocs((prev) => ({ ...prev, [doc.lang]: doc }));
      setLang(doc.lang);
      showToast(
        `Loaded ${doc.chapters.length} ${doc.lang === 'hi' ? 'Hindi' : 'English'} chapters`
      );
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Unable to load ebook');
    } finally {
      setImporting(false);
    }
  };

  const handleImportSync = async (file: File) => {
    if (!currentBook) return;
    try {
      const map = await importSyncMapFile(file, currentBook.bookId, lang);
      await db.ebookSyncMaps.put(map);
      setSyncMaps((prev) => ({ ...prev, [lang]: map }));
      showToast('Exact sync map linked!');
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Invalid .sync.json');
    }
  };

  const handleSwitchLang = async (nextLang: EbookLang) => {
    setLang(nextLang);
    setUserScrolledAway(false);
    if (!currentBook) return;
    // Also swap audio track cleanly by chapter number if book has bilingual chapters_en (e.g. Harry Potter 1!)
    if (nextLang === 'en' && currentBook.chaptersEn?.length) {
      const idx = currentBook.chaptersEn.findIndex((c) => matchChapterNumber(c.name) === targetChNum);
      if (idx >= 0) {
        const swapped = { ...currentBook, chapters: currentBook.chaptersEn };
        await openBook(swapped, idx, isPlaying);
        showToast(`Switched to English · Ch ${targetChNum}`);
      }
    }
  };

  const badgeLabel =
    syncState.tier === 'exact_smil'
      ? 'Exact SMIL'
      : syncState.tier === 'exact_aligned'
        ? 'Exact Sync'
        : syncState.tier === 'live_fuzzy'
          ? 'Live Match'
          : 'Est. Sync';

  if (!currentBook) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Immersion Ebook Reader"
      className="fixed inset-0 z-[70] flex flex-col bg-[var(--canvas)] text-[var(--ink-primary)]"
      style={{ paddingTop: 'var(--safe-top)', paddingBottom: 'var(--safe-bottom)' }}
    >
      {/* Hidden File Pickers */}
      <input
        ref={fileRef}
        type="file"
        accept=".epub,.pdf,.json,application/epub+zip,application/pdf,application/json"
        className="hidden"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (f) await handleImportEbook(f);
          e.target.value = '';
        }}
      />
      <input
        ref={syncRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (f) await handleImportSync(f);
          e.target.value = '';
        }}
      />

      {/* Top Editorial Bar */}
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--hairline)] px-3 py-2.5">
        <button
          type="button"
          onClick={() => setReaderOpen(false)}
          aria-label="Close reader"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--surface-sunken)] text-[var(--ink-primary)]"
        >
          <ChevronDown className="h-5 w-5" />
        </button>

        <div className="min-w-0 flex-1 text-center">
          <p className="truncate font-display text-[15px] font-semibold text-[var(--ink-primary)]">
            {readerChapter?.title || currentBook.title}
          </p>
          <p className="font-mono-num text-[11px] font-medium text-[var(--accent)]">
            {activeDoc ? `${badgeLabel} · Ch ${targetChNum}` : 'Link Ebook'}
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {(docs.en || docs.hi) && (
            <button
              type="button"
              onClick={() => handleSwitchLang(lang === 'en' ? 'hi' : 'en')}
              className="min-h-[36px] rounded-full bg-[var(--accent-soft)] px-2.5 text-[11px] font-bold text-[var(--accent)]"
            >
              {lang === 'en' ? 'EN' : 'हिंदी'}
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowAa((v) => !v)}
            aria-label="Typography settings"
            className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--surface-sunken)] text-[var(--ink-primary)]"
          >
            <Type className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Compact Aa Typography Popover */}
      {showAa && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-[var(--hairline)] bg-[var(--surface-elevated)] px-5 py-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setFontSize((s) => Math.max(15, s - 1))}
              className="h-9 w-9 rounded-full bg-[var(--surface-sunken)] text-[13px] font-bold"
            >
              A-
            </button>
            <span className="font-mono-num w-9 text-center text-[12px] font-semibold">{fontSize}</span>
            <button
              type="button"
              onClick={() => setFontSize((s) => Math.min(28, s + 1))}
              className="h-9 w-9 rounded-full bg-[var(--surface-sunken)] text-[15px] font-bold"
            >
              A+
            </button>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setFollowAudio((v) => !v)}
              className={`min-h-[34px] rounded-full px-3 text-[11.5px] font-semibold ${
                followAudio ? 'bg-[var(--accent)] text-[var(--accent-ink)]' : 'bg-[var(--surface-sunken)] text-[var(--ink-secondary)]'
              }`}
            >
              {followAudio ? 'Auto-Scroll On' : 'Auto-Scroll Off'}
            </button>
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="min-h-[34px] rounded-full bg-[var(--surface-sunken)] px-3 text-[11.5px] font-semibold text-[var(--ink-primary)]"
            >
              + Book
            </button>
            <button
              type="button"
              onClick={() => syncRef.current?.click()}
              className="min-h-[34px] rounded-full bg-[var(--surface-sunken)] px-3 text-[11.5px] font-semibold text-[var(--ink-primary)]"
            >
              + Sync
            </button>
          </div>
        </div>
      )}

      {/* Main Reflowable Reading Canvas */}
      <div
        ref={scrollRef}
        onScroll={() => {
          if (!programmaticScrollRef.current && followAudio) {
            setUserScrolledAway(true);
          }
        }}
        className="relative flex-1 overflow-y-auto px-6 py-6"
      >
        {!activeDoc ? (
          <div className="mx-auto flex max-w-[340px] flex-col items-center gap-3 py-14 text-center">
            <h2 className="font-display text-[26px] font-semibold text-[var(--ink-primary)]">
              Immersion Reading
            </h2>
            <p className="text-[13px] leading-relaxed text-[var(--ink-secondary)]">
              Import an <strong>.epub</strong>, <strong>.pdf</strong> (Hindi Kruti Dev auto-fixed to Unicode!), or pre-built{' '}
              <strong>.ebook.json</strong> to read along live with audio.
            </p>
            <button
              type="button"
              disabled={importing}
              onClick={() => fileRef.current?.click()}
              className="mt-2 inline-flex h-12 items-center gap-2 rounded-full bg-[var(--accent)] px-6 text-[13.5px] font-semibold text-[var(--accent-ink)]"
            >
              <Upload className="h-4 w-4 shrink-0" />
              {importing ? 'Importing…' : 'Import Ebook File'}
            </button>
          </div>
        ) : (
          <article
            className="font-display mx-auto max-w-[660px] pb-20 text-[var(--ink-primary)]"
            style={{ fontSize: `${fontSize}px`, lineHeight: 1.72 }}
          >
            <h2 className="mb-5 text-[1.45em] leading-[1.25] font-semibold text-[var(--ink-primary)]">
              {readerChapter?.title || activeDoc.title}
            </h2>
            <div className="flex flex-col gap-3">
              {timedSentences.map((sent, idx) => {
                const isActive = idx === syncState.index;
                return (
                  <span
                    key={sent.id}
                    ref={isActive ? activeSentRef : undefined}
                    onClick={() => {
                      const target =
                        typeof sent.startMs === 'number'
                          ? sent.startMs
                          : Math.round((idx / Math.max(1, timedSentences.length)) * Math.max(0, durationMs));
                      seekTo(target, false);
                      setUserScrolledAway(false);
                    }}
                    className={`cursor-pointer rounded-[10px] px-2.5 py-1 transition-colors duration-200 ${
                      isActive
                        ? 'border-l-[3px] border-[var(--accent)] bg-[var(--accent-soft)] font-medium text-[var(--ink-primary)]'
                        : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                    }`}
                  >
                    {sent.text}
                  </span>
                );
              })}
            </div>
          </article>
        )}
      </div>

      {/* Re-Sync floating button when scrolled manually away */}
      {userScrolledAway && activeDoc && (
        <button
          type="button"
          onClick={() => {
            setUserScrolledAway(false);
            activeSentRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
          }}
          className="liquid-glass fixed bottom-24 left-1/2 z-[75] inline-flex min-h-[38px] -translate-x-1/2 items-center gap-1.5 rounded-full px-4 text-[12px] font-semibold text-[var(--accent)]"
        >
          <ArrowDown className="h-3.5 w-3.5" /> Jump to Audio
        </button>
      )}

      {/* Quiet Compact Bottom Audio Bar */}
      <footer className="flex shrink-0 items-center justify-between gap-2 border-t border-[var(--hairline)] bg-[var(--surface-elevated)] px-4 py-2.5">
        <span className="font-mono-num w-14 text-[11.5px] font-medium text-[var(--ink-secondary)]">
          {formatTimecode(positionMs)}
        </span>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => skipBy(-effects.skipBackSec)}
            aria-label={`Rewind ${effects.skipBackSec} seconds`}
            className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--surface-sunken)] text-[var(--ink-primary)]"
          >
            <RotateCcw className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => togglePlayPause()}
            aria-label={isPlaying ? 'Pause' : 'Play'}
            className="flex h-12 w-12 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--accent-ink)]"
          >
            {isPlaying ? <Pause className="h-5 w-5 fill-current" /> : <Play className="ml-0.5 h-5 w-5 fill-current" />}
          </button>
          <button
            type="button"
            onClick={() => skipBy(effects.skipForwardSec)}
            aria-label={`Forward ${effects.skipForwardSec} seconds`}
            className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--surface-sunken)] text-[var(--ink-primary)]"
          >
            <RotateCw className="h-4 w-4" />
          </button>
        </div>

        <div className="flex w-14 items-center justify-end gap-1">
          <button
            type="button"
            onClick={() => {
              const s = timedSentences[syncState.index];
              addBookmark(
                `Page ${s?.pageNum || targetChNum}`,
                '',
                s?.text?.slice(0, 260) || '',
                positionMs
              );
            }}
            aria-label="Bookmark current sentence"
            className="flex h-10 w-10 items-center justify-center rounded-full text-[var(--ink-secondary)] active:text-[var(--accent)]"
          >
            <Bookmark className="h-4 w-4" />
          </button>
          <span className="sr-only">{playbackSpeed}x</span>
        </div>
      </footer>
    </div>
  );
}
