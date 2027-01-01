import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import {
  applySyncMapToChapter,
  buildChapterSyncIndex,
  buildCumulativeCharWeights,
  createSyncAnchorState,
  findActiveCue,
  findActiveSentence,
  findActiveWordIndex,
  findParallelSentenceIndex,
  formatTimecode,
  matchChapterNumber,
  stripRunningHeaderNoise,
  type EbookDocument,
  type EbookLang,
  type EbookSentence,
  type EbookSyncMap,
  type SyncAnchorState
} from '@vibeaudio/core';
import {
  ArrowDown,
  Bookmark,
  BookOpen,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Upload
} from 'lucide-react';
import { isAndroidNative, SafLibrary, vibeAiAdapter } from '../adapters/capacitor-native-adapter.ts';
import { importEbookBundle, importSyncMapFile } from '../adapters/ebook-loader.ts';
import { db, getSetting, setSetting } from '../adapters/local-db.ts';
import { useSyncClock } from '../hooks/useSyncClock.ts';
import {
  resolveActiveAudioLang,
  resolveSubtitleBookId,
  resolveSubtitleKey,
  useVibeStore
} from '../stores/useVibeStore.ts';

type ReaderViewMode = 'en' | 'hi' | 'both';

interface ReaderSentenceRowProps {
  idx: number;
  sent: EbookSentence;
  pairedText?: string;
  isActive: boolean;
  activeWordIdx: number;
  readingRuler: boolean;
  activeRef?: React.RefObject<HTMLButtonElement | null>;
  onSelect: (idx: number, startMs?: number) => void;
}

const ReaderSentenceRow = memo(function ReaderSentenceRow({
  idx,
  sent,
  pairedText,
  isActive,
  activeWordIdx,
  readingRuler,
  activeRef,
  onSelect
}: ReaderSentenceRowProps) {
  return (
    <button
      type="button"
      ref={isActive ? activeRef : undefined}
      onClick={() => onSelect(idx, sent.startMs)}
      className={`w-full cursor-pointer rounded-[12px] px-2.5 py-1.5 text-left transition-colors duration-200 ${
        isActive
          ? 'border-l-[3px] border-[var(--accent)] bg-[var(--accent-soft)] font-medium text-[var(--ink-primary)]'
          : readingRuler
            ? 'text-[var(--ink-secondary)] opacity-45 hover:opacity-90'
            : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
      }`}
    >
      <span>
        {isActive && sent.words?.length && activeWordIdx >= 0
          ? sent.words.map((w, wi) => (
              <span
                key={wi}
                className={wi === activeWordIdx ? 'rounded-[4px] bg-[var(--accent)]/25 px-0.5 text-[var(--ink-primary)]' : ''}
              >
                {w.text}{' '}
              </span>
            ))
          : stripRunningHeaderNoise(sent.text)}
      </span>
      {pairedText && (
        <span className="mt-1 block border-t border-[var(--hairline)] pt-1 text-[0.84em] leading-[1.6] text-[var(--ink-tertiary)]">
          {stripRunningHeaderNoise(pairedText)}
        </span>
      )}
    </button>
  );
});

function resolveTargetChapterNum(
  rawName: string,
  chapters?: Array<{ name?: string; url?: string }>,
  currentChapterIndex = 0
): number | null {
  // Handle anthologies / multi-story books where display names repeat (e.g. "Part 1" repeated across 6 stories!)
  if (chapters && chapters.length > 1) {
    const counts = new Map<string, number>();
    for (const c of chapters) {
      const key = (c.name || '').trim().toLowerCase();
      if (key) counts.set(key, (counts.get(key) || 0) + 1);
    }
    const curKey = (rawName || '').trim().toLowerCase();
    if (curKey && (counts.get(curKey) || 0) > 1) {
      const curUrl = chapters[currentChapterIndex]?.url || '';
      const fnMatch = /(?:chapter|ch|part|ep|track)[_\s-]*0*(\d{1,3})\.(?:mp3|m4a|m4b|opus|ogg|wav|flac|aac)(?:[?#]|$)/i.exec(curUrl);
      if (fnMatch) return Number(fnMatch[1]);
      return currentChapterIndex + 1;
    }
  }
  const num = matchChapterNumber(rawName);
  if (num !== null) return num;
  const lower = (rawName || '').toLowerCase();
  if (lower.includes('opening credit') || lower.includes('end credit') || lower.includes('copyright')) {
    return null;
  }
  if (
    lower.includes('prologue') ||
    lower.includes('front matter') ||
    lower.includes('introduction') ||
    lower.includes('preface') ||
    lower.includes('foreword') ||
    lower.includes('प्रस्तावना') ||
    lower.includes('भूमिका')
  ) {
    return 0;
  }
  return null;
}

export default function ImmersionReaderView() {
  const {
    currentBook,
    currentChapterIndex,
    isPlaying,
    durationMs,
    playbackSpeed,
    subtitleMap,
    progressMap,
    effects,
    syncNudgeMs,
    autoCcPhase,
    autoCcDownloadPct,
    aiRunning,
    setReaderOpen,
    setSubtitleOverlayOpen,
    ensureLiveCaptionsForCurrentChapter,
    setSyncNudgeMs,
    importSrtText,
    togglePlayPause,
    skipBy,
    seekTo,
    switchAudioLanguage,
    addBookmark,
    showToast
  } = useVibeStore(
    useShallow((s) => ({
      currentBook: s.currentBook,
      currentChapterIndex: s.currentChapterIndex,
      isPlaying: s.isPlaying,
      durationMs: s.durationMs,
      playbackSpeed: s.playbackSpeed,
      subtitleMap: s.subtitleMap,
      progressMap: s.progressMap,
      effects: s.effects,
      syncNudgeMs: s.syncNudgeMs,
      autoCcPhase: s.autoCcPhase,
      autoCcDownloadPct: s.autoCcDownloadPct,
      aiRunning: s.aiRunning,
      setReaderOpen: s.setReaderOpen,
      setSubtitleOverlayOpen: s.setSubtitleOverlayOpen,
      ensureLiveCaptionsForCurrentChapter: s.ensureLiveCaptionsForCurrentChapter,
      setSyncNudgeMs: s.setSyncNudgeMs,
      importSrtText: s.importSrtText,
      togglePlayPause: s.togglePlayPause,
      skipBy: s.skipBy,
      seekTo: s.seekTo,
      switchAudioLanguage: s.switchAudioLanguage,
      addBookmark: s.addBookmark,
      showToast: s.showToast
    }))
  );

  const [docs, setDocs] = useState<Record<string, EbookDocument>>({});
  const [syncMaps, setSyncMaps] = useState<Record<string, EbookSyncMap>>({});
  const [stagedFiles, setStagedFiles] = useState<Array<{ fileName: string; bookId: string; lang: string; title: string; author: string; sizeBytes: number }>>([]);
  const [autoLoading, setAutoLoading] = useState(false);
  const [lang, setLang] = useState<EbookLang>('en');
  const [viewMode, setViewMode] = useState<ReaderViewMode>('en');
  const [manualChapterNum, setManualChapterNum] = useState<number | null>(null);
  const [readingRuler, setReadingRuler] = useState(false);
  const [fontSize, setFontSize] = useState(19);
  const [followAudio, setFollowAudio] = useState(true);
  const [linkAudioLang, setLinkAudioLang] = useState(false);
  const [pairOffset, setPairOffset] = useState(0);
  const [showAa, setShowAa] = useState(false);
  const [userScrolledAway, setUserScrolledAway] = useState(false);
  const [importing, setImporting] = useState(false);

  useEffect(() => {
    let alive = true;
    getSetting<boolean>('readerLinkAudioLang', false)
      .then((v) => {
        if (alive) setLinkAudioLang(Boolean(v));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const fileRef = useRef<HTMLInputElement>(null);
  const syncRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const aaRef = useRef<HTMLDivElement>(null);
  const activeSentRef = useRef<HTMLButtonElement>(null);
  const programmaticScrollRef = useRef(false);
  const anchorStateRef = useRef<SyncAnchorState>(createSyncAnchorState());
  const activeBookIdRef = useRef<string>(currentBook?.bookId ?? '');
  activeBookIdRef.current = currentBook?.bookId ?? '';
  const syncPosMs = useSyncClock(true);

  useEffect(() => {
    setUserScrolledAway(false);
    setManualChapterNum(null);
    setPairOffset(0);
    anchorStateRef.current = createSyncAnchorState();
  }, [currentChapterIndex, currentBook?.bookId]);

  // Close Aa popover on outside click / Escape
  useEffect(() => {
    if (!showAa) return;
    const onDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node | null;
      if (aaRef.current && target && !aaRef.current.contains(target)) {
        setShowAa(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopImmediatePropagation();
        e.preventDefault();
        setShowAa(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('touchstart', onDown);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [showAa]);

  // Immediately yield programmatic auto-scroll the instant user touches or wheels
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const yieldScroll = () => {
      programmaticScrollRef.current = false;
    };
    el.addEventListener('touchstart', yieldScroll, { passive: true });
    el.addEventListener('wheel', yieldScroll, { passive: true });
    return () => {
      el.removeEventListener('touchstart', yieldScroll);
      el.removeEventListener('wheel', yieldScroll);
    };
  }, []);

  useEffect(() => {
    // Immediately clear stale state from previous book
    setDocs({});
    setSyncMaps({});
    setStagedFiles([]);
    setAutoLoading(false);
    if (!currentBook) return;
    const targetBookId = currentBook.bookId;
    let mounted = true;
    (async () => {
      const [ebList, smList] = await Promise.all([
        db.ebooks.where('bookId').equals(targetBookId).toArray(),
        db.ebookSyncMaps.where('bookId').equals(targetBookId).toArray()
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
          setStagedFiles((files || []).filter((f) => !f.bookId || f.bookId === targetBookId));
          const matches = (files || []).filter((f) => {
            if (f.bookId !== targetBookId) return false;
            const targetLang = f.lang === 'hi' ? 'hi' : 'en';
            const existing = dMap[targetLang];
            if (!existing) return true;
            // Only refresh previously auto-loaded staged bundles when sizeBytes changed (never overwrite user imports!)
            if (!existing.sourceName?.includes('[staged]')) return false;
            return !existing.sourceName.includes(`[sz:${f.sizeBytes}]`);
          });
          if (matches.length > 0) {
            setAutoLoading(true);
            try {
              for (const m of matches) {
                if (!mounted) break;
                try {
                  const res = await SafLibrary.readAppEbook({ fileName: m.fileName });
                  if (!mounted) break;
                  if (!res.found || !res.content) continue;
                  const raw = JSON.parse(res.content) as EbookDocument;
                  if (!Array.isArray(raw.chapters)) continue;
                  const l: EbookLang = raw.lang === 'hi' ? 'hi' : 'en';
                  const normalized: EbookDocument = {
                    ...raw,
                    id: `${targetBookId}:${l}`,
                    bookId: targetBookId,
                    lang: l,
                    sourceName: `${raw.sourceName || m.fileName} [staged] [sz:${m.sizeBytes}] [v2]`,
                    updatedAt: new Date().toISOString()
                  };
                  await db.ebooks.put(normalized);
                  // Preserve user-imported or forced-align sync maps on staged ebook refresh
                  const existingMap = sMap[l];
                  if (existingMap && existingMap.source !== 'forced_align' && existingMap.source !== 'imported') {
                    await db.ebookSyncMaps.delete(`${targetBookId}:${l}`).catch(() => {});
                    delete sMap[l];
                  }
                  dMap[l] = normalized;
                } catch {
                  // Skip unreadable file silently
                }
              }
            } finally {
              if (mounted) setAutoLoading(false);
            }
          }
        } catch {
          if (mounted) setAutoLoading(false);
        }
      }

      if (!mounted) return;
      setDocs({ ...dMap });
      setSyncMaps(sMap);
      if (dMap.en && !dMap.hi) {
        setLang('en');
        setViewMode('en');
      } else if (dMap.hi && !dMap.en) {
        setLang('hi');
        setViewMode('hi');
      } else if (dMap.hi && dMap.en) {
        const savedLang = progressMap[targetBookId]?.activeAudioLang;
        if (savedLang === 'hi' || savedLang === 'en') {
          setLang(savedLang);
          setViewMode(savedLang);
        } else {
          const chName = currentBook.chapters[currentChapterIndex]?.name || '';
          const detected: EbookLang = /[\u0900-\u097F]/.test(chName) ? 'hi' : 'en';
          setLang(detected);
          setViewMode(detected);
        }
      }

      // Auto-load matching companion .srt/.vtt from SAF folder or cached native .srt if no cues loaded yet
      const activeAudioLangNow = resolveActiveAudioLang(currentBook, progressMap[targetBookId]?.activeAudioLang);
      const subBookIdNow = resolveSubtitleBookId(currentBook, activeAudioLangNow);
      const chKey = resolveSubtitleKey(currentBook, currentChapterIndex, activeAudioLangNow);
      const existingCues = useVibeStore.getState().subtitleMap[chKey]?.cues ?? [];
      if (existingCues.length === 0) {
        if (isAndroidNative() && currentBook.localFolderUri && currentBook.companionDocs?.length) {
          const ch = currentBook.chapters[currentChapterIndex];
          const stem = (ch?.sourceUri || ch?.name || '').replace(/\.[^.]+$/, '').toLowerCase();
          const srtDoc = currentBook.companionDocs.find((d) => {
            if (d.type !== 'srt' && (d.type as string) !== 'vtt') return false;
            const dStem = d.name.replace(/\.[^.]+$/, '').toLowerCase();
            return (stem && (dStem === stem || dStem.includes(stem))) || currentBook.companionDocs!.filter((x) => x.type === 'srt').length === 1;
          });
          if (srtDoc) {
            SafLibrary.readTextSidecar({ folderUri: currentBook.localFolderUri, filename: srtDoc.name })
              .then((res) => {
                if (mounted && res?.content) {
                  importSrtText(subBookIdNow, currentChapterIndex, res.content, activeAudioLangNow, true).catch(() => {});
                }
              })
              .catch(() => {});
          }
        } else if (vibeAiAdapter.supported) {
          vibeAiAdapter.getCachedSrt(subBookIdNow, currentChapterIndex)
            .then((res) => {
              if (mounted && res.found && res.srt) {
                importSrtText(subBookIdNow, currentChapterIndex, res.srt, activeAudioLangNow, true, 'ai').catch(() => {});
              }
            })
            .catch(() => {});
        }
      }
    })();
    return () => {
      mounted = false;
    };
  }, [currentBook?.bookId]);

  const activeDoc = docs[lang] || docs.en || docs.hi || null;
  const secondaryLang: EbookLang = lang === 'en' ? 'hi' : 'en';
  const secondaryDoc = docs[secondaryLang] || null;
  const isParallel = viewMode === 'both' && Boolean(docs.en && docs.hi);
  const activeSync = syncMaps[activeDoc?.lang || lang];
  const currentChName = currentBook?.chapters[currentChapterIndex]?.name || '';
  const autoChNum = resolveTargetChapterNum(currentChName, currentBook?.chapters, currentChapterIndex);
  const targetChNum = manualChapterNum !== null ? manualChapterNum : autoChNum;

  const readerChapter = useMemo(() => {
    if (!activeDoc || targetChNum === null) return null;
    return activeDoc.chapters.find((c) => c.chapterNum === targetChNum) || null;
  }, [activeDoc, targetChNum]);

  const secondaryChapter = useMemo(() => {
    if (!isParallel || !secondaryDoc || targetChNum === null) return null;
    return secondaryDoc.chapters.find((c) => c.chapterNum === targetChNum) || null;
  }, [isParallel, secondaryDoc, targetChNum]);

  const timedSentences = useMemo(() => {
    if (!readerChapter) return [];
    return applySyncMapToChapter(
      readerChapter.sentences,
      activeSync?.chapterAlignments?.[readerChapter.chapterNum]
    );
  }, [readerChapter, activeSync]);

  const chapterSyncIndex = useMemo(() => buildChapterSyncIndex(timedSentences), [timedSentences]);

  const primaryCharWeights = useMemo(
    () => buildCumulativeCharWeights(timedSentences),
    [timedSentences]
  );

  const secondaryCharWeights = useMemo(
    () => buildCumulativeCharWeights(secondaryChapter?.sentences ?? []),
    [secondaryChapter?.sentences]
  );

  const handleSentenceSelect = useCallback(
    (idx: number, startMs?: number) => {
      if (typeof startMs === 'number') {
        seekTo(startMs, false);
      } else if (durationMs > 0) {
        seekTo(Math.round((idx / Math.max(1, timedSentences.length)) * durationMs), false);
      }
      setUserScrolledAway(false);
    },
    [seekTo, durationMs, timedSentences.length]
  );

  useEffect(() => {
    anchorStateRef.current = createSyncAnchorState();
  }, [activeDoc?.id, readerChapter?.chapterNum]);

  const activeAudioLang = currentBook
    ? resolveActiveAudioLang(currentBook, progressMap[currentBook.bookId]?.activeAudioLang)
    : undefined;
  const subKey = currentBook ? resolveSubtitleKey(currentBook, currentChapterIndex, activeAudioLang) : '';
  const cues = subKey ? subtitleMap[subKey]?.cues ?? [] : [];
  const activeCue = cues.length ? findActiveCue(cues, syncPosMs) : null;

  // Auto-start whole-chapter Live Match captions silently when Reader has an ebook linked but no cues yet
  const autoSyncStartedKeyRef = useRef('');
  useEffect(() => {
    if (!currentBook || !activeDoc || !vibeAiAdapter.supported) return;
    if (cues.length > 0 || activeSync?.source === 'smil' || activeSync?.source === 'forced_align') return;
    if (aiRunning || autoCcPhase !== 'idle') return;
    if (autoSyncStartedKeyRef.current === subKey) return;
    autoSyncStartedKeyRef.current = subKey;
    const st = useVibeStore.getState();
    if (!st.subtitleOverlayOpen) {
      setSubtitleOverlayOpen(true);
    } else {
      void ensureLiveCaptionsForCurrentChapter();
    }
  }, [currentBook?.bookId, activeDoc?.id, subKey, cues.length, activeSync?.source, aiRunning, autoCcPhase, setSubtitleOverlayOpen, ensureLiveCaptionsForCurrentChapter]);

  const syncState = useMemo(
    () =>
      findActiveSentence(
        timedSentences,
        syncPosMs,
        durationMs,
        activeCue?.text,
        activeSync?.source,
        chapterSyncIndex,
        anchorStateRef.current
      ),
    [timedSentences, syncPosMs, durationMs, activeCue?.text, activeSync?.source, chapterSyncIndex]
  );

  const activeWordIdx = useMemo(
    () => findActiveWordIndex(timedSentences[syncState.index], syncPosMs),
    [timedSentences, syncState.index, syncPosMs]
  );

  const chapterNums = useMemo(() => activeDoc?.chapters.map((c) => c.chapterNum) ?? [], [activeDoc]);
  const currentChPos = targetChNum !== null ? chapterNums.indexOf(targetChNum) : -1;

  // Smooth auto-scroll to active sentence unless user scrolled away manually
  useEffect(() => {
    if (!followAudio || userScrolledAway || !activeSentRef.current) return;
    const container = scrollRef.current;
    programmaticScrollRef.current = true;
    const clear = () => {
      programmaticScrollRef.current = false;
    };
    const onScrollEnd = () => clear();
    container?.addEventListener('scrollend', onScrollEnd, { once: true });
    activeSentRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const t = window.setTimeout(clear, 2000);
    return () => {
      window.clearTimeout(t);
      container?.removeEventListener('scrollend', onScrollEnd);
      programmaticScrollRef.current = false;
    };
  }, [syncState.index, followAudio, userScrolledAway, readerChapter?.chapterNum]);

  const handleImportEbook = async (file: File) => {
    if (!currentBook) return;
    const targetBookId = currentBook.bookId;
    const targetTitle = currentBook.title;
    const targetAuthor = currentBook.author;
    setImporting(true);
    try {
      const { doc, syncMap } = await importEbookBundle(file, targetBookId, targetTitle, targetAuthor);
      await db.ebooks.put(doc);
      if (syncMap) {
        await db.ebookSyncMaps.put(syncMap);
      } else {
        await db.ebookSyncMaps.delete(`${targetBookId}:${doc.lang}`).catch(() => {});
      }
      if (activeBookIdRef.current !== targetBookId) return;
      setDocs((prev) => ({ ...prev, [doc.lang]: doc }));
      setSyncMaps((prev) => {
        if (syncMap) return { ...prev, [doc.lang]: syncMap };
        const next = { ...prev };
        delete next[doc.lang];
        return next;
      });
      setLang(doc.lang);
      setViewMode(doc.lang);
      setUserScrolledAway(false);
      if (scrollRef.current) scrollRef.current.scrollTop = 0;
      showToast(
        syncMap
          ? `Loaded ${doc.chapters.length} chapters with exact EPUB3 SMIL sync`
          : `Loaded ${doc.chapters.length} ${doc.lang === 'hi' ? 'Hindi' : 'English'} chapters`
      );
    } catch (e) {
      if (activeBookIdRef.current === targetBookId) {
        showToast(e instanceof Error ? e.message : 'Unable to load ebook');
      }
    } finally {
      setImporting(false);
    }
  };

  const handleImportSync = async (file: File) => {
    if (!currentBook) return;
    const targetBookId = currentBook.bookId;
    const targetLang = lang;
    try {
      const map = await importSyncMapFile(file, targetBookId, targetLang);
      await db.ebookSyncMaps.put(map);
      if (activeBookIdRef.current !== targetBookId) return;
      setSyncMaps((prev) => ({ ...prev, [targetLang]: map }));
      showToast('Exact sync map linked!');
    } catch (e) {
      if (activeBookIdRef.current === targetBookId) {
        showToast(e instanceof Error ? e.message : 'Invalid .sync.json');
      }
    }
  };

  const loadStagedByName = async (fileName: string) => {
    if (!currentBook || !isAndroidNative()) return;
    const targetBookId = currentBook.bookId;
    setImporting(true);
    try {
      const res = await SafLibrary.readAppEbook({ fileName });
      if (!res.found || !res.content) throw new Error('Ebook file not found');
      const raw = JSON.parse(res.content) as EbookDocument;
      if (!Array.isArray(raw.chapters)) throw new Error('Invalid .ebook.json');
      const l: EbookLang = raw.lang === 'hi' ? 'hi' : 'en';
      const matchedStaged = stagedFiles.find((f) => f.fileName === fileName);
      const szTag = matchedStaged ? ` [sz:${matchedStaged.sizeBytes}]` : '';
      const normalized: EbookDocument = {
        ...raw,
        id: `${targetBookId}:${l}`,
        bookId: targetBookId,
        lang: l,
        sourceName: `${raw.sourceName || fileName} [staged]${szTag} [v2]`,
        updatedAt: new Date().toISOString()
      };
      await db.ebooks.put(normalized);
      const existingMap = syncMaps[l];
      if (existingMap && existingMap.source !== 'forced_align' && existingMap.source !== 'imported') {
        await db.ebookSyncMaps.delete(`${targetBookId}:${l}`).catch(() => {});
      }
      if (activeBookIdRef.current !== targetBookId) return;
      setDocs((prev) => ({ ...prev, [l]: normalized }));
      setSyncMaps((prev) => {
        if (existingMap && (existingMap.source === 'forced_align' || existingMap.source === 'imported')) return prev;
        const next = { ...prev };
        delete next[l];
        return next;
      });
      setLang(l);
      setViewMode(l);
      setUserScrolledAway(false);
      if (scrollRef.current) scrollRef.current.scrollTop = 0;
      showToast(`Loaded ${normalized.chapters.length} ${l === 'hi' ? 'Hindi' : 'English'} chapters`);
    } catch (e) {
      if (activeBookIdRef.current === targetBookId) {
        showToast(e instanceof Error ? e.message : 'Unable to load staged ebook');
      }
    } finally {
      setImporting(false);
    }
  };

  const handleSwitchLang = async (nextLang: EbookLang) => {
    setLang(nextLang);
    setUserScrolledAway(false);
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
    if (!currentBook || !linkAudioLang) return;
    // Swap audio track ONLY when user opted into Link Audio AND target audio language actually exists & differs
    const hasAudioForLang = nextLang === 'en' ? Boolean(currentBook.chaptersEn?.length) : Boolean(currentBook.chaptersHi?.length);
    if (hasAudioForLang) {
      const savedLang = progressMap[currentBook.bookId]?.activeAudioLang;
      const curIsEn = savedLang
        ? savedLang === 'en'
        : Boolean(currentBook.chaptersEn?.length && currentBook.chapters[0]?.url === currentBook.chaptersEn[0]?.url);
      const alreadySame = nextLang === 'en' ? curIsEn : !curIsEn;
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
          : autoCcPhase === 'downloading_model' || autoCcPhase === 'downloading_audio'
            ? `Syncing ${Math.round(autoCcDownloadPct)}%`
            : autoCcPhase === 'generating' || autoCcPhase === 'checking'
              ? 'Syncing…'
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
        accept=".epub,.pdf,.txt,.json,application/epub+zip,application/pdf,text/plain,application/json"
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
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--hairline)] px-3 py-2">
        <button
          type="button"
          onClick={() => setReaderOpen(false)}
          aria-label="Close reader"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--surface-sunken)] text-[var(--ink-primary)]"
        >
          <ChevronDown className="h-5 w-5" />
        </button>

        <div className="min-w-0 flex-1 text-center">
          <p className="truncate font-display text-[15px] font-semibold text-[var(--ink-primary)]">
            {readerChapter?.title || currentBook.title}
          </p>
          <p className="font-mono-num text-[11px] font-medium text-[var(--accent)]">
            {activeDoc
              ? targetChNum !== null && readerChapter
                ? `${badgeLabel} · Ch ${targetChNum}`
                : 'No matching chapter'
              : 'Link Ebook'}
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowAa((v) => !v)}
          aria-label="Typography settings"
          className="font-display flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--surface-sunken)] text-[14px] font-semibold text-[var(--ink-primary)]"
        >
          Aa
        </button>
      </header>

      {/* Symmetric bilingual language switcher sub-bar (keeps header centered on 360dp+) */}
      {docs.en && docs.hi && (
        <div className="flex shrink-0 justify-center border-b border-[var(--hairline)] px-4 py-1.5">
          <div className="flex w-full max-w-[300px] rounded-full bg-[var(--surface-sunken)] p-1" role="group" aria-label="Reader language">
            {(['en', 'hi', 'both'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => {
                  setViewMode(m);
                  if (m !== 'both') handleSwitchLang(m);
                }}
                className={`min-h-[38px] flex-1 rounded-full px-3 text-[11.5px] font-bold transition ${
                  viewMode === m
                    ? 'bg-[var(--accent)] text-[var(--accent-ink)]'
                    : 'text-[var(--ink-secondary)]'
                }`}
              >
                {m === 'en' ? 'EN' : m === 'hi' ? 'हिंदी' : 'EN+HI'}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Compact Aa Typography & Sync Popover */}
      {showAa && (
        <div ref={aaRef} className="flex shrink-0 flex-col gap-2.5 border-b border-[var(--hairline)] bg-[var(--surface-elevated)] px-4 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                aria-label="Decrease font size"
                onClick={() => setFontSize((s) => Math.max(15, s - 1))}
                className="h-11 w-11 rounded-full bg-[var(--surface-sunken)] text-[13px] font-bold"
              >
                A-
              </button>
              <span className="font-mono-num w-8 text-center text-[12px] font-semibold">{fontSize}</span>
              <button
                type="button"
                aria-label="Increase font size"
                onClick={() => setFontSize((s) => Math.min(28, s + 1))}
                className="h-11 w-11 rounded-full bg-[var(--surface-sunken)] text-[15px] font-bold"
              >
                A+
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setFollowAudio((v) => !v)}
                className={`min-h-[40px] rounded-full px-3 text-[11px] font-semibold ${
                  followAudio ? 'bg-[var(--accent)] text-[var(--accent-ink)]' : 'bg-[var(--surface-sunken)] text-[var(--ink-secondary)]'
                }`}
              >
                {followAudio ? 'Auto-Scroll' : 'Manual Scroll'}
              </button>
              <button
                type="button"
                onClick={() => setReadingRuler((v) => !v)}
                className={`min-h-[40px] rounded-full px-3 text-[11px] font-semibold ${
                  readingRuler ? 'bg-[var(--accent)] text-[var(--accent-ink)]' : 'bg-[var(--surface-sunken)] text-[var(--ink-secondary)]'
                }`}
              >
                Ruler
              </button>
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="min-h-[40px] rounded-full bg-[var(--surface-sunken)] px-3 text-[11px] font-semibold text-[var(--ink-primary)]"
              >
                + Book
              </button>
              <button
                type="button"
                onClick={() => syncRef.current?.click()}
                className="min-h-[44px] rounded-full bg-[var(--surface-sunken)] px-3 text-[11px] font-semibold text-[var(--ink-primary)]"
              >
                + Sync
              </button>
            </div>
          </div>
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="font-semibold text-[var(--ink-secondary)]">Live Sync Nudge</span>
            <div className="flex items-center gap-1.5">
              <button type="button" onClick={() => setSyncNudgeMs(syncNudgeMs - 250)} className="min-h-[44px] rounded-full bg-[var(--surface-sunken)] px-3 py-1 font-semibold">−0.25s</button>
              <button type="button" onClick={() => setSyncNudgeMs(0)} className="font-mono-num min-h-[44px] min-w-[46px] text-center font-bold text-[var(--accent)]">
                {syncNudgeMs === 0 ? '0.0s' : `${syncNudgeMs > 0 ? '+' : ''}${(syncNudgeMs / 1000).toFixed(2).replace(/0$/, '')}s`}
              </button>
              <button type="button" onClick={() => setSyncNudgeMs(syncNudgeMs + 250)} className="min-h-[44px] rounded-full bg-[var(--surface-sunken)] px-3 py-1 font-semibold">+0.25s</button>
            </div>
          </div>
          {docs.en && docs.hi && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <button
                type="button"
                onClick={() => {
                  const next = !linkAudioLang;
                  setLinkAudioLang(next);
                  setSetting('readerLinkAudioLang', next).catch(() => {});
                  showToast(next ? 'Text & audio language linked' : 'Text language decoupled from audio');
                }}
                className={`min-h-[44px] rounded-full px-3 font-semibold ${
                  linkAudioLang
                    ? 'bg-[var(--accent)] text-[var(--accent-ink)]'
                    : 'bg-[var(--surface-sunken)] text-[var(--ink-secondary)]'
                }`}
              >
                {linkAudioLang ? 'Link Audio: On' : 'Link Audio: Off'}
              </button>
              <div className="flex items-center gap-1.5">
                <span className="font-semibold text-[var(--ink-secondary)]">Pair Offset</span>
                <button
                  type="button"
                  onClick={() => setPairOffset((v) => Math.max(-5, v - 1))}
                  className="min-h-[40px] min-w-[38px] rounded-full bg-[var(--surface-sunken)] px-2.5 font-semibold"
                >
                  −1
                </button>
                <button
                  type="button"
                  onClick={() => setPairOffset(0)}
                  className="font-mono-num min-h-[40px] min-w-[36px] text-center font-bold text-[var(--accent)]"
                >
                  {pairOffset > 0 ? `+${pairOffset}` : pairOffset}
                </button>
                <button
                  type="button"
                  onClick={() => setPairOffset((v) => Math.min(5, v + 1))}
                  className="min-h-[40px] min-w-[38px] rounded-full bg-[var(--surface-sunken)] px-2.5 font-semibold"
                >
                  +1
                </button>
              </div>
            </div>
          )}
          {chapterNums.length > 1 && (
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <button
                type="button"
                disabled={currentChPos <= 0}
                onClick={() => setManualChapterNum(chapterNums[Math.max(0, (currentChPos < 0 ? 1 : currentChPos) - 1)])}
                className="inline-flex min-h-[40px] items-center gap-1 rounded-full bg-[var(--surface-sunken)] px-3 font-semibold disabled:opacity-35"
              >
                <ChevronLeft className="h-3.5 w-3.5" /> Prev Ch
              </button>
              <span className="font-mono-num text-[var(--ink-tertiary)]">
                Text Ch {targetChNum ?? '—'} {manualChapterNum !== null ? '(Manual)' : '(Auto)'}
              </span>
              <button
                type="button"
                disabled={currentChPos >= chapterNums.length - 1}
                onClick={() => setManualChapterNum(chapterNums[Math.min(chapterNums.length - 1, (currentChPos < 0 ? -1 : currentChPos) + 1)])}
                className="inline-flex min-h-[40px] items-center gap-1 rounded-full bg-[var(--surface-sunken)] px-3 font-semibold disabled:opacity-35"
              >
                Next Ch <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>
      )}

      {/* Main Reflowable Reading Canvas */}
      <div
        ref={scrollRef}
        onScroll={() => {
          if (programmaticScrollRef.current || !followAudio) return;
          const container = scrollRef.current;
          const sent = activeSentRef.current;
          if (container && sent) {
            const cr = container.getBoundingClientRect();
            const sr = sent.getBoundingClientRect();
            const distFromCenter = Math.abs((sr.top + sr.height / 2) - (cr.top + cr.height / 2));
            if (distFromCenter < cr.height * 0.45) {
              setUserScrolledAway(false);
              return;
            }
          }
          setUserScrolledAway(true);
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
                : 'Import an .epub, .pdf (Hindi Kruti Dev auto-fixed to Unicode), .txt, or pre-built .ebook.json to read along live with audio.'}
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
        ) : !readerChapter ? (
          <div className="mx-auto flex max-w-[380px] flex-col items-center gap-3 py-12 text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-full bg-[var(--surface-sunken)] text-[var(--ink-secondary)]">
              <BookOpen className="h-6 w-6" />
            </div>
            <h2 className="font-display text-[24px] font-semibold text-[var(--ink-primary)]">
              Pick a text chapter
            </h2>
            <p className="text-[13px] leading-relaxed text-[var(--ink-secondary)]">
              {targetChNum === null
                ? `“${currentChName || `Track ${currentChapterIndex + 1}`}” has no auto-matched chapter number in ${activeDoc.title}.`
                : `Chapter ${targetChNum} was not found in this ${activeDoc.lang === 'hi' ? 'Hindi' : 'English'} ebook edition.`}
            </p>
            {chapterNums.length > 0 && (
              <div className="mt-1 flex max-h-[200px] w-full flex-wrap justify-center gap-1.5 overflow-y-auto px-2">
                {activeDoc.chapters.slice(0, 60).map((c) => (
                  <button
                    key={c.chapterNum}
                    type="button"
                    onClick={() => setManualChapterNum(c.chapterNum)}
                    className="min-h-[34px] rounded-full bg-[var(--surface-sunken)] px-3 text-[12px] font-semibold text-[var(--ink-primary)] active:bg-[var(--accent-soft)] active:text-[var(--accent)]"
                  >
                    Ch {c.chapterNum}
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : (
          <article
            key={`${activeDoc.id}:${readerChapter.chapterNum}:${viewMode}`}
            className="font-display mx-auto max-w-[660px] pb-20 text-[var(--ink-primary)]"
            style={{ fontSize: `${fontSize}px`, lineHeight: 1.72 }}
          >
            <h2 className="mb-5 text-[1.45em] leading-[1.25] font-semibold text-[var(--ink-primary)]">
              {readerChapter.title || activeDoc.title}
            </h2>
            <div className="flex flex-col gap-3">
              {(() => {
                let lastPairedIdx = -1;
                return timedSentences.map((sent, idx) => {
                  const isActive = idx === syncState.index;
                  const pairedIdx =
                    isParallel && secondaryChapter?.sentences?.length
                      ? findParallelSentenceIndex(idx, primaryCharWeights, secondaryCharWeights, pairOffset)
                      : -1;
                  // Prevent duplicate secondary paragraph back-to-back on non-active rows,
                  // while ALWAYS keeping the active sentence's translation visible (VA-21)
                  const showPaired = pairedIdx >= 0 && (isActive || pairedIdx !== lastPairedIdx);
                  if (pairedIdx >= 0) lastPairedIdx = pairedIdx;
                  const pairedText = showPaired ? secondaryChapter?.sentences?.[pairedIdx]?.text : undefined;
                  return (
                    <ReaderSentenceRow
                      key={sent.id}
                      idx={idx}
                      sent={sent}
                      pairedText={pairedText}
                      isActive={isActive}
                      activeWordIdx={isActive ? activeWordIdx : -1}
                      readingRuler={readingRuler}
                      activeRef={activeSentRef}
                      onSelect={handleSentenceSelect}
                    />
                  );
                });
              })()}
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
          {formatTimecode(syncPosMs)}
        </span>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => skipBy(-effects.skipBackSec)}
            aria-label={`Rewind ${effects.skipBackSec} seconds`}
            className="flex h-12 w-12 flex-col items-center justify-center gap-0.5 rounded-full bg-[var(--surface-sunken)] text-[var(--ink-primary)] transition active:scale-90"
          >
            <RotateCcw className="h-[15px] w-[15px] shrink-0" />
            <span className="font-mono-num text-[10.5px] leading-none font-bold">{effects.skipBackSec}</span>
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
            className="flex h-12 w-12 flex-col items-center justify-center gap-0.5 rounded-full bg-[var(--surface-sunken)] text-[var(--ink-primary)] transition active:scale-90"
          >
            <RotateCw className="h-[15px] w-[15px] shrink-0" />
            <span className="font-mono-num text-[10.5px] leading-none font-bold">{effects.skipForwardSec}</span>
          </button>
        </div>

        <div className="flex w-14 items-center justify-end gap-1">
          <button
            type="button"
            onClick={() => {
              const s = timedSentences[syncState.index];
              addBookmark(
                s?.pageNum ? `Page ${s.pageNum}` : `Ch ${targetChNum ?? currentChapterIndex + 1}`,
                '',
                s?.text?.slice(0, 260) || '',
                useVibeStore.getState().positionMs
              );
            }}
            aria-label="Bookmark current sentence"
            className="flex h-11 w-11 items-center justify-center rounded-full text-[var(--ink-secondary)] active:text-[var(--accent)]"
          >
            <Bookmark className="h-4 w-4" />
          </button>
          <span className="sr-only">{playbackSpeed}x</span>
        </div>
      </footer>
    </div>
  );
}
