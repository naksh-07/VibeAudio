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
  BookOpen,
  ChevronDown,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Upload
} from 'lucide-react';
import { isAndroidNative, SafLibrary } from '../adapters/capacitor-native-adapter.ts';
import { importEbookBundle, importSyncMapFile } from '../adapters/ebook-loader.ts';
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
    switchAudioLanguage,
    addBookmark,
    showToast
  } = useVibeStore();

  const [docs, setDocs] = useState<Record<string, EbookDocument>>({});
  const [syncMaps, setSyncMaps] = useState<Record<string, EbookSyncMap>>({});
  const [stagedFiles, setStagedFiles] = useState<Array<{ fileName: string; bookId: string; lang: string; title: string; author: string; sizeBytes: number }>>([]);
  const [autoLoading, setAutoLoading] = useState(false);
  const [lang, setLang] = useState<EbookLang>('en');
  const [fontSize, setFontSize] = useState(19);
  const [followAudio, setFollowAudio] = useState(true);
  const [showAa, setShowAa] = useState(false);
  const [userScrolledAway, setUserScrolledAway] = useState(false);
  const [importing, setImporting] = useState(false);

  const fileRef = useRef<HTMLInputElement>(null);
  const syncRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const activeSentRef = useRef<HTMLButtonElement>(null);
  const programmaticScrollRef = useRef(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setReaderOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [setReaderOpen]);

  useEffect(() => {
    setUserScrolledAway(false);
  }, [currentChapterIndex]);

  useEffect(() => {
    if (!currentBook) return;
    let mounted = true;
    (async () => {
      const [ebList, smList] = await Promise.all([
        db.ebooks.where('bookId').equals(currentBook.bookId).toArray(),
        db.ebookSyncMaps.where('bookId').equals(currentBook.bookId).toArray()
      ]);
      if (!mounted) return;
      const dMap: Record<string, EbookDocument> = {};
      for (const d of ebList) dMap[d.lang] = d;
      const sMap: Record<string, EbookSyncMap> = {};
      for (const s of smList) sMap[s.lang] = s;

      // Zero-friction Android auto-discovery from app Ebooks folder (e.g. HP1 EN + HI)
      if (isAndroidNative()) {
        try {
          const { files } = await SafLibrary.listAppEbooks();
          if (!mounted) return;
          setStagedFiles((files || []).filter((f) => !f.bookId || f.bookId === currentBook.bookId));
          const matches = (files || []).filter((f) => {
            if (f.bookId !== currentBook.bookId) return false;
            const targetLang = f.lang === 'hi' ? 'hi' : 'en';
            const existing = dMap[targetLang];
            // Auto-load missing OR re-sync updated staged ebook bundles (e.g. upgraded Kruti Dev Unicode fixes)
            return !existing || !existing.sourceName?.includes('v2');
          });
          if (matches.length > 0) {
            setAutoLoading(true);
            for (const m of matches) {
              try {
                const res = await SafLibrary.readAppEbook({ fileName: m.fileName });
                if (!res.found || !res.content) continue;
                const raw = JSON.parse(res.content) as EbookDocument;
                if (!Array.isArray(raw.chapters)) continue;
                const l: EbookLang = raw.lang === 'hi' ? 'hi' : 'en';
                const normalized: EbookDocument = {
                  ...raw,
                  id: `${currentBook.bookId}:${l}`,
                  bookId: currentBook.bookId,
                  lang: l,
                  sourceName: `${raw.sourceName || m.fileName} [v2]`,
                  updatedAt: new Date().toISOString()
                };
                await db.ebooks.put(normalized);
                dMap[l] = normalized;
              } catch {
                // Skip unreadable file silently
              }
            }
            if (mounted) setAutoLoading(false);
          }
        } catch {
          if (mounted) setAutoLoading(false);
        }
      }

      if (!mounted) return;
      setDocs({ ...dMap });
      setSyncMaps(sMap);
      if (dMap.en && !dMap.hi) setLang('en');
      else if (dMap.hi && !dMap.en) setLang('hi');
      else if (dMap.hi && dMap.en) {
        const chName = currentBook.chapters[currentChapterIndex]?.name || '';
        setLang(/[\u0900-\u097F]/.test(chName) ? 'hi' : 'en');
      }
    })();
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
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setReaderOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [setReaderOpen]);

  useEffect(() => {
    setUserScrolledAway(false);
  }, [currentChapterIndex]);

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
      const { doc, syncMap } = await importEbookBundle(file, currentBook.bookId, currentBook.title, currentBook.author);
      await db.ebooks.put(doc);
      setDocs((prev) => ({ ...prev, [doc.lang]: doc }));
      if (syncMap) {
        await db.ebookSyncMaps.put(syncMap);
        setSyncMaps((prev) => ({ ...prev, [doc.lang]: syncMap }));
      }
      setLang(doc.lang);
      showToast(
        syncMap
          ? `Loaded ${doc.chapters.length} chapters with exact EPUB3 SMIL sync`
          : `Loaded ${doc.chapters.length} ${doc.lang === 'hi' ? 'Hindi' : 'English'} chapters`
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

  const loadStagedByName = async (fileName: string) => {
    if (!currentBook || !isAndroidNative()) return;
    setImporting(true);
    try {
      const res = await SafLibrary.readAppEbook({ fileName });
      if (!res.found || !res.content) throw new Error('Ebook file not found');
      const raw = JSON.parse(res.content) as EbookDocument;
      if (!Array.isArray(raw.chapters)) throw new Error('Invalid .ebook.json');
      const l: EbookLang = raw.lang === 'hi' ? 'hi' : 'en';
      const normalized: EbookDocument = {
        ...raw,
        id: `${currentBook.bookId}:${l}`,
        bookId: currentBook.bookId,
        lang: l,
        sourceName: `${raw.sourceName || fileName} [v2]`,
        updatedAt: new Date().toISOString()
      };
      await db.ebooks.put(normalized);
      setDocs((prev) => ({ ...prev, [l]: normalized }));
      setLang(l);
      showToast(`Loaded ${normalized.chapters.length} ${l === 'hi' ? 'Hindi' : 'English'} chapters`);
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Unable to load staged ebook');
    } finally {
      setImporting(false);
    }
  };

  const handleSwitchLang = async (nextLang: EbookLang) => {
    setLang(nextLang);
    setUserScrolledAway(false);
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
    if (!currentBook) return;
    // Swap audio track ONLY when target audio language actually exists & has playable chapters
    const hasAudioForLang = nextLang === 'en' ? Boolean(currentBook.chaptersEn?.length) : Boolean(currentBook.chaptersHi?.length);
    if (hasAudioForLang) {
      const alreadySame = nextLang === 'en'
        ? currentBook.chapters === currentBook.chaptersEn
        : currentBook.chapters === currentBook.chaptersHi;
      if (!alreadySame) {
        await switchAudioLanguage(nextLang);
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
          {docs.en && docs.hi && (
            <div className="flex rounded-full bg-[var(--surface-sunken)] p-0.5" role="group" aria-label="Reader language">
              {(['en', 'hi'] as const).map((l) => (
                <button
                  key={l}
                  type="button"
                  onClick={() => handleSwitchLang(l)}
                  className={`min-h-[30px] rounded-full px-2.5 text-[11px] font-bold transition ${
                    lang === l
                      ? 'bg-[var(--accent)] text-[var(--accent-ink)]'
                      : 'text-[var(--ink-secondary)]'
                  }`}
                >
                  {l === 'en' ? 'EN' : 'हिंदी'}
                </button>
              ))}
            </div>
          )}
          <button
            type="button"
            onClick={() => setShowAa((v) => !v)}
            aria-label="Typography settings"
            className="font-display flex h-10 w-10 items-center justify-center rounded-full bg-[var(--surface-sunken)] text-[14px] font-semibold text-[var(--ink-primary)]"
          >
            Aa
          </button>
        </div>
      </header>

      {/* Compact Aa Typography Popover */}
      {showAa && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-[var(--hairline)] bg-[var(--surface-elevated)] px-5 py-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              aria-label="Decrease font size"
              onClick={() => setFontSize((s) => Math.max(15, s - 1))}
              className="h-10 w-10 rounded-full bg-[var(--surface-sunken)] text-[13px] font-bold"
            >
              A-
            </button>
            <span className="font-mono-num w-9 text-center text-[12px] font-semibold">{fontSize}</span>
            <button
              type="button"
              aria-label="Increase font size"
              onClick={() => setFontSize((s) => Math.min(28, s + 1))}
              className="h-10 w-10 rounded-full bg-[var(--surface-sunken)] text-[15px] font-bold"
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
          <div className="mx-auto flex max-w-[360px] flex-col items-center gap-3 py-12 text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent)]">
              <BookOpen className="h-6 w-6" />
            </div>
            <h2 className="font-display text-[26px] font-semibold text-[var(--ink-primary)]">
              {autoLoading ? 'Loading ebook…' : 'Immersion Reading'}
            </h2>
            <p className="text-[13px] leading-relaxed text-[var(--ink-secondary)]">
              {autoLoading
                ? 'Linking your offline English & Hindi book editions automatically…'
                : 'Import an .epub, .pdf (Hindi Kruti Dev auto-fixed to Unicode), or pre-built .ebook.json to read along live with audio.'}
            </p>
            {stagedFiles.length > 0 && !autoLoading && (
              <div className="mt-1 flex w-full flex-col gap-2 text-left">
                {stagedFiles.map((f) => (
                  <button
                    key={f.fileName}
                    type="button"
                    disabled={importing}
                    onClick={() => loadStagedByName(f.fileName)}
                    className="paper-card flex items-center justify-between gap-2 rounded-[16px] px-4 py-3 transition active:scale-[0.98]"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] font-semibold text-[var(--ink-primary)]">{f.title}</p>
                      <p className="text-[11px] text-[var(--ink-tertiary)]">
                        {f.lang === 'hi' ? 'हिंदी · Unicode' : 'English'} · {Math.round(f.sizeBytes / 1024)} KB
                      </p>
                    </div>
                    <span className="shrink-0 rounded-full bg-[var(--accent-soft)] px-3 py-1 text-[11px] font-bold text-[var(--accent)]">
                      Load
                    </span>
                  </button>
                ))}
              </div>
            )}
            <button
              type="button"
              disabled={importing || autoLoading}
              onClick={() => fileRef.current?.click()}
              className="mt-2 inline-flex h-12 items-center gap-2 rounded-full bg-[var(--accent)] px-6 text-[13.5px] font-semibold text-[var(--accent-ink)] disabled:opacity-50"
            >
              <Upload className="h-4 w-4 shrink-0" />
              {importing ? 'Importing…' : 'Import Ebook File'}
            </button>
          </div>
        ) : (
          <article
            key={`${activeDoc.id}:${readerChapter?.chapterNum ?? targetChNum}`}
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
                  <button
                    key={sent.id}
                    type="button"
                    ref={isActive ? (activeSentRef as React.RefObject<HTMLButtonElement | null>) : undefined}
                    onClick={() => {
                      if (typeof sent.startMs === 'number') {
                        seekTo(sent.startMs, false);
                      } else if (durationMs > 0) {
                        seekTo(Math.round((idx / Math.max(1, timedSentences.length)) * durationMs), false);
                      }
                      setUserScrolledAway(false);
                    }}
                    className={`w-full cursor-pointer rounded-[10px] px-2.5 py-1 text-left transition-colors duration-200 ${
                      isActive
                        ? 'border-l-[3px] border-[var(--accent)] bg-[var(--accent-soft)] font-medium text-[var(--ink-primary)]'
                        : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                    }`}
                  >
                    {sent.text}
                  </button>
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
          style={{ bottom: 'calc(92px + var(--safe-bottom))' }}
          className="liquid-glass fixed left-1/2 z-[75] inline-flex min-h-[38px] -translate-x-1/2 items-center gap-1.5 rounded-full px-4 text-[12px] font-semibold text-[var(--accent)]"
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
