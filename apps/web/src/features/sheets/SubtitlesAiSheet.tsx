import { useEffect, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { findActiveCueIndex, formatShortChapterLabel, formatTimecode, parseSrt, searchSpoilerFreeCues, stripQuestionWords } from '@vibeaudio/core';
import { Cpu, ShieldCheck, Sparkles, Square, Trash2, Upload, X } from 'lucide-react';
import { vibeAiAdapter, vibeToolsAdapter } from '../../adapters/capacitor-native-adapter.ts';
import { askByokSpoilerFreeAi, DEFAULT_BYOK_CONFIG, type ByokAiConfig, type ByokProvider } from '../../adapters/byok-ai.ts';
import type { RagSearchHit } from '../../adapters/contracts.ts';
import { getSetting, setSetting } from '../../adapters/local-db.ts';
import {
  isBilingualAudioBook,
  resolveActiveAudioLang,
  resolveEffectiveSubtitleLang,
  resolvePreferredAsrModel,
  resolveSubtitleBookId,
  useVibeStore,
  type AsrLangPref,
  type AsrModelId
} from '../../stores/useVibeStore.ts';

export function SubtitlesAiSheet() {
  const {
    sheetSubTab,
    currentBook,
    currentChapterIndex,
    positionMs,
    subtitleMap,
    progressMap,
    asrPrefsMap,
    offlineMap,
    aiRunning,
    aiStatusText,
    setLiveAiState,
    prepareAiSubtitleRun,
    setBookAsrPref,
    clearChapterSubtitles,
    importSrtText,
    openBook,
    seekTo,
    addBookmark,
    openSheet,
    showToast
  } = useVibeStore(
    useShallow((s) => ({
      sheetSubTab: s.sheetSubTab,
      currentBook: s.currentBook,
      currentChapterIndex: s.currentChapterIndex,
      positionMs: s.positionMs,
      subtitleMap: s.subtitleMap,
      progressMap: s.progressMap,
      asrPrefsMap: s.asrPrefsMap,
      offlineMap: s.offlineMap,
      aiRunning: s.aiRunning,
      aiStatusText: s.aiStatusText,
      setLiveAiState: s.setLiveAiState,
      prepareAiSubtitleRun: s.prepareAiSubtitleRun,
      setBookAsrPref: s.setBookAsrPref,
      clearChapterSubtitles: s.clearChapterSubtitles,
      importSrtText: s.importSrtText,
      openBook: s.openBook,
      seekTo: s.seekTo,
      addBookmark: s.addBookmark,
      openSheet: s.openSheet,
      showToast: s.showToast
    }))
  );

  const [tab, setTab] = useState<'transcript' | 'ai'>(sheetSubTab === 'ai' ? 'ai' : 'transcript');
  useEffect(() => {
    if (sheetSubTab === 'transcript' || sheetSubTab === 'ai') setTab(sheetSubTab);
  }, [sheetSubTab]);
  const [search, setSearch] = useState('');
  const [prompt, setPrompt] = useState('');
  const [showAllCues, setShowAllCues] = useState(false);
  const [aiModel, setAiModel] = useState<AsrModelId>('whisper-base-en-hi');
  const [asrLang, setAsrLang] = useState<AsrLangPref>('auto');
  const [confirmClear, setConfirmClear] = useState(false);
  const clearTimerRef = useRef<number | null>(null);
  useEffect(() => () => {
    if (clearTimerRef.current !== null) window.clearTimeout(clearTimerRef.current);
  }, []);
  const [ragAnswer, setRagAnswer] = useState<string>('');
  const [ragHits, setRagHits] = useState<RagSearchHit[]>([]);
  const [ragLoading, setRagLoading] = useState(false);
  const [batchStatus, setBatchStatus] = useState<string>('none');
  const [showByok, setShowByok] = useState(false);
  const [byok, setByok] = useState<ByokAiConfig>(DEFAULT_BYOK_CONFIG);
  const fileRef = useRef<HTMLInputElement>(null);
  const promptInputRef = useRef<HTMLInputElement>(null);
  const ragSeqRef = useRef(0);
  const indexedWatermarkRef = useRef<Map<string, string>>(new Map());

  const activeAudioLang = currentBook
    ? resolveActiveAudioLang(currentBook, progressMap[currentBook.bookId]?.activeAudioLang)
    : undefined;
  const subBookId = currentBook ? resolveSubtitleBookId(currentBook, activeAudioLang) : '';
  const key = currentBook ? `${subBookId}:${currentChapterIndex}` : '';
  const track = key ? subtitleMap[key] : undefined;
  const cues = track?.cues ?? [];
  const activeIdx = cues.length ? findActiveCueIndex(cues, positionMs) : -1;
  const filteredCues = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q ? cues.filter((c) => c.text.toLowerCase().includes(q)) : cues;
  }, [cues, search]);
  const visibleCues = showAllCues ? filteredCues : filteredCues.slice(0, 120);

  // Load local-only BYOK AI settings once (scrubbed from backups/sync)
  useEffect(() => {
    let alive = true;
    Promise.all([
      getSetting<ByokProvider>('aiProvider', 'none'),
      getSetting<string>('aiApiKey', ''),
      getSetting<string>('aiModel', ''),
      getSetting<string>('aiBaseUrl', '')
    ]).then(([provider, apiKey, model, baseUrl]) => {
      if (!alive) return;
      setByok({
        provider: provider === 'gemini' || provider === 'openai' ? provider : 'none',
        apiKey: apiKey || '',
        model: model || '',
        baseUrl: baseUrl || ''
      });
    }).catch(() => {});
    return () => { alive = false; };
  }, []);

  // Poll WorkManager overnight batch state when viewing Transcript tab on Android
  useEffect(() => {
    if (!vibeToolsAdapter.supported || !currentBook || tab !== 'transcript') return;
    let alive = true;
    const poll = () => {
      vibeToolsAdapter.getOvernightSrtStatus?.({ bookId: subBookId, chapterIndex: currentChapterIndex })
        .then((r) => { if (alive && r?.state) setBatchStatus(r.state); })
        .catch(() => {});
    };
    poll();
    const id = window.setInterval(poll, 4000);
    return () => { alive = false; window.clearInterval(id); };
  }, [subBookId, currentChapterIndex, tab]);

  // Hydrate per-book/per-language ASR model & spoken-language lock (auto-switches on EN <-> HI!)
  useEffect(() => {
    if (!currentBook) return;
    const saved = asrPrefsMap[subBookId] ?? (isBilingualAudioBook(currentBook) ? undefined : asrPrefsMap[currentBook.bookId]);
    const effectiveLang = resolveEffectiveSubtitleLang(currentBook, activeAudioLang, saved, currentChapterIndex);
    setAiModel(resolvePreferredAsrModel(effectiveLang, saved?.modelId));
    setAsrLang(!isBilingualAudioBook(currentBook) && saved?.lang === 'auto' ? 'auto' : effectiveLang);
    setConfirmClear(false);
  }, [currentBook?.bookId, subBookId, currentChapterIndex, activeAudioLang, asrPrefsMap]);

  // Reset search & spoiler-guarded RAG state on book or chapter switch
  useEffect(() => {
    ragSeqRef.current += 1;
    setRagAnswer('');
    setRagHits([]);
    setRagLoading(false);
    setPrompt('');
    setSearch('');
    setShowAllCues(false);
  }, [currentBook?.bookId, currentChapterIndex]);

  useEffect(() => {
    if (!currentBook) return;
    let cancelled = false;
    // Restore cached native .srt silently if Dexie has none yet (preserve resolved lang, never 'ai' — R5-02)
    if (vibeAiAdapter.supported && cues.length === 0) {
      const savedPref = asrPrefsMap[subBookId] ?? (isBilingualAudioBook(currentBook) ? undefined : asrPrefsMap[currentBook.bookId]);
      const savedLang = resolveEffectiveSubtitleLang(currentBook, activeAudioLang, savedPref, currentChapterIndex);
      vibeAiAdapter.getCachedSrt(subBookId, currentChapterIndex).then((res) => {
        if (!cancelled && res.found && res.srt) {
          importSrtText(subBookId, currentChapterIndex, res.srt, savedLang, true, 'ai').catch(() => {});
        }
      });
    }
    return () => {
      cancelled = true;
    };
  }, [currentBook?.bookId, subBookId, currentChapterIndex]);

  const resolvePlayableLocalUri = (): string | null => {
    if (!currentBook) return null;
    const off = offlineMap[`${subBookId}:${currentChapterIndex}`];
    if (off?.status === 'downloaded' && off.localUri) return off.localUri;
    const ch = currentBook.chapters[currentChapterIndex];
    if (ch?.sourceUri && (ch.sourceUri.startsWith('content://') || ch.sourceUri.startsWith('file://'))) {
      return ch.sourceUri;
    }
    if (ch?.url && (ch.url.startsWith('content://') || ch.url.startsWith('file://'))) {
      return ch.url;
    }
    return null;
  };

  const handleGenerateAi = async () => {
    if (!currentBook) return;
    if (aiRunning) {
      await vibeAiAdapter.stopLookaheadSubtitles();
      setLiveAiState({ aiRunning: false, aiStatusText: 'Stopped.' });
      return;
    }
    const localUri = resolvePlayableLocalUri();
    if (!localUri) {
      showToast('Download this chapter offline or open a local book first');
      return;
    }
    const ch = currentBook.chapters[currentChapterIndex];
    const off = offlineMap[`${subBookId}:${currentChapterIndex}`];
    const chStartOffsetMs = off?.status === 'downloaded' ? 0 : (ch?.startMs ?? 0);
    const effectiveLang: AsrLangPref = aiModel === 'indic-conformer-hi' ? 'hi' : asrLang;
    const replaceExisting = cues.length > 0 && Boolean(track?.lang && track.lang !== effectiveLang);
    prepareAiSubtitleRun(subBookId, currentChapterIndex, effectiveLang, replaceExisting);
    setLiveAiState({
      liveAiCues: replaceExisting ? [] : [...cues],
      aiRunning: true,
      aiStatusText: replaceExisting
        ? `Replacing old (${track?.lang}) cues with ${effectiveLang.toUpperCase()}…`
        : 'Starting on-device sherpa-onnx...'
    });
    const res = await vibeAiAdapter.startLookaheadSubtitles({
      bookId: subBookId,
      chapterIndex: currentChapterIndex,
      fileUri: localUri,
      lang: effectiveLang,
      modelId: aiModel,
      startMs: replaceExisting ? 0 : positionMs,
      chapterOffsetMs: chStartOffsetMs,
      lookaheadSec: 120,
      replaceExisting
    });
    if (!res.ok) {
      setLiveAiState({ aiRunning: false, aiStatusText: res.reason || '' });
      showToast(res.reason || 'Unable to start AI subtitles');
    }
  };

  const runAskBook = async (rawQuery: string) => {
    const q = rawQuery.trim();
    if (!currentBook || !q) return;
    const isRecap = /\brecap\b/i.test(q);
    const offlineQuery = isRecap ? 'recap' : (stripQuestionWords(q) || q);
    const seq = ++ragSeqRef.current;
    const reqBookId = subBookId;
    const reqChapterIdx = currentChapterIndex;
    const reqPosMs = positionMs;
    setRagLoading(true);
    try {
      let hits: RagSearchHit[] = [];
      let baseAnswer = '';
      if (isRecap && !(byok.provider !== 'none' && byok.apiKey.trim())) {
        // Real offline recap slice: strictly the last 6 cues ending at or before current playback position
        const currentCues = subtitleMap[`${reqBookId}:${reqChapterIdx}`]?.cues ?? [];
        const sliced = currentCues.filter((c) => c.endMs <= reqPosMs).slice(-6);
        if (ragSeqRef.current !== seq) return;
        hits = sliced.map((m) => ({ chapterIndex: reqChapterIdx, startMs: m.startMs, endMs: m.endMs, text: m.text }));
        baseAnswer = currentCues.length === 0
          ? 'Import a .srt file first to recap recent lines.'
          : hits.length
            ? `Last ${hits.length} cue${hits.length === 1 ? '' : 's'} up to ${formatTimecode(reqPosMs)}.`
            : 'No completed cues yet before your current position.';
      } else if (vibeAiAdapter.supported) {
        // Index ALL cached chapters for this book so prior chapters are searchable too
        const prefix = `${reqBookId}:`;
        const chapterEntries = Object.entries(subtitleMap).filter(([k, t]) => k.startsWith(prefix) && t.cues.length > 0);
        for (const [k, trackObj] of chapterEntries) {
          const chIdx = Number(k.slice(prefix.length));
          if (Number.isFinite(chIdx) && chIdx >= 0 && chIdx <= reqChapterIdx) {
            const wm = `${trackObj.updatedAt}:${trackObj.cues.length}`;
            if (indexedWatermarkRef.current.get(k) === wm) continue;
            await vibeAiAdapter.indexBookCues(reqBookId, chIdx, trackObj.cues);
            indexedWatermarkRef.current.set(k, wm);
          }
        }
        const res = await vibeAiAdapter.querySpoilerFreeRag({
          bookId: reqBookId,
          maxChapterIndex: reqChapterIdx,
          maxPositionMs: reqPosMs,
          query: offlineQuery,
          limit: byok.provider !== 'none' && byok.apiKey.trim() ? 10 : 6
        });
        if (ragSeqRef.current !== seq) return;
        hits = res.hits || [];
        baseAnswer = res.answer;
      } else {
        // Clean browser fallback strictly obeying `endMs <= positionMs` spoiler guard across loaded chapters
        const prefix = `${reqBookId}:`;
        const collected: RagSearchHit[] = [];
        for (const [k, trackObj] of Object.entries(subtitleMap)) {
          if (!k.startsWith(prefix)) continue;
          const chIdx = Number(k.slice(prefix.length));
          if (!Number.isFinite(chIdx) || chIdx > reqChapterIdx) continue;
          if (isRecap && chIdx !== reqChapterIdx) continue;
          const cap = chIdx < reqChapterIdx ? Number.MAX_SAFE_INTEGER : reqPosMs;
          const matched = searchSpoilerFreeCues(trackObj.cues, cap, offlineQuery, 6);
          for (const m of matched) {
            collected.push({ chapterIndex: chIdx, startMs: m.startMs, endMs: m.endMs, text: m.text });
          }
        }
        if (ragSeqRef.current !== seq) return;
        hits = collected.slice(0, byok.provider !== 'none' && byok.apiKey.trim() ? 10 : 6);
        baseAnswer =
          Object.keys(subtitleMap).filter((k) => k.startsWith(prefix)).length === 0
            ? 'Import a .srt file first to search spoiler-free.'
            : hits.length
              ? isRecap
                ? `Last ${hits.length} cue${hits.length === 1 ? '' : 's'} up to ${formatTimecode(reqPosMs)}.`
                : `Found ${hits.length} spoiler-free cue${hits.length === 1 ? '' : 's'} up to ${formatTimecode(reqPosMs)}.`
              : 'No matches found before your current position.';
      }
      setRagHits(hits);
      setRagAnswer(baseAnswer);

      // Optional local-only BYOK Gemini/OpenAI synthesis over ONLY spoiler-guarded excerpts
      if (byok.provider !== 'none' && byok.apiKey.trim() && hits.length > 0) {
        const chLabel = formatShortChapterLabel(currentBook.chapters[reqChapterIdx]?.name, reqChapterIdx);
        const aiRes = await askByokSpoilerFreeAi({
          config: byok,
          bookTitle: currentBook.title,
          chapterLabel: chLabel,
          positionMs: reqPosMs,
          question: q,
          hits
        });
        if (ragSeqRef.current !== seq) return;
        if (aiRes.ok && aiRes.answer) setRagAnswer(aiRes.answer);
        else if (aiRes.error) setRagAnswer(`${baseAnswer} (${aiRes.error})`);
      }
    } catch {
      if (ragSeqRef.current === seq) showToast('Search failed — try again');
    } finally {
      if (ragSeqRef.current === seq) setRagLoading(false);
    }
  };

  return (
    <div className="flex flex-col gap-3.5">
      <div className="sticky top-0 z-20 -mx-1 bg-[var(--surface-elevated)] px-1 pt-0.5 pb-2">
        <div className="flex rounded-full bg-[var(--surface-sunken)] p-1" role="tablist" aria-label="Subtitles and AI tabs">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'transcript'}
            onClick={() => setTab('transcript')}
            className={`min-h-[44px] flex-1 rounded-full text-[12px] font-semibold transition ${
              tab === 'transcript'
                ? 'bg-[var(--surface-elevated)] text-[var(--ink-primary)] shadow-sm'
                : 'text-[var(--ink-secondary)]'
            }`}
          >
            Live Transcript (.srt)
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'ai'}
            onClick={() => setTab('ai')}
            className={`min-h-[44px] flex-1 rounded-full text-[12px] font-semibold transition ${
              tab === 'ai'
                ? 'bg-[var(--surface-elevated)] text-[var(--ink-primary)] shadow-sm'
                : 'text-[var(--ink-secondary)]'
            }`}
          >
            Ask Book (No Spoilers)
          </button>
        </div>
      </div>

      {tab === 'transcript' && (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <span className="font-mono-num rounded-full bg-[var(--surface-sunken)] px-3 py-1 text-[11px] font-semibold text-[var(--ink-secondary)]">
                {cues.length > 0
                  ? `${cues.length} ${cues.length === 1 ? 'cue' : 'cues'} · ${track?.lang || 'auto'}`
                  : 'No .srt loaded'}
              </span>
              {cues.length > 0 && currentBook && (
                <button
                  type="button"
                  onClick={async () => {
                    if (!confirmClear) {
                      setConfirmClear(true);
                      if (clearTimerRef.current !== null) window.clearTimeout(clearTimerRef.current);
                      clearTimerRef.current = window.setTimeout(() => setConfirmClear(false), 4000);
                      return;
                    }
                    setConfirmClear(false);
                    if (clearTimerRef.current !== null) {
                      window.clearTimeout(clearTimerRef.current);
                      clearTimerRef.current = null;
                    }
                    await clearChapterSubtitles(subBookId, currentChapterIndex);
                    indexedWatermarkRef.current.delete(key);
                  }}
                  aria-label={confirmClear ? 'Confirm clear saved captions' : 'Clear saved captions'}
                  className={`inline-flex min-h-[44px] items-center gap-1 rounded-full px-3 text-[11px] font-semibold transition active:scale-95 ${
                    confirmClear
                      ? 'bg-[var(--danger)] text-[var(--danger-ink)]'
                      : 'bg-[var(--danger-soft)] text-[var(--danger)]'
                  }`}
                >
                  <Trash2 className="h-3.5 w-3.5 shrink-0" />
                  {confirmClear ? 'Confirm' : 'Clear'}
                </button>
              )}
            </div>
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() => openSheet('models')}
                className="inline-flex min-h-[44px] items-center gap-1 rounded-full bg-[var(--accent-soft)] px-3.5 text-[11.5px] font-bold text-[var(--accent)]"
              >
                <Cpu className="h-3.5 w-3.5 shrink-0" /> Models
              </button>
              <input
                ref={fileRef}
                type="file"
                accept=".srt,.vtt,text/plain"
                className="hidden"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (file && currentBook) {
                    if (file.size > 5 * 1024 * 1024) {
                      showToast('Subtitle file exceeds 5 MB safety limit');
                    } else {
                      try {
                        const txt = await file.text();
                        const parsedCount = parseSrt(txt).length;
                        if (parsedCount > 0) {
                          await importSrtText(currentBook.bookId, currentChapterIndex, txt, 'auto');
                        } else {
                          showToast('No valid subtitle cues found in file');
                        }
                      } catch {
                        showToast('Could not read subtitle file');
                      }
                    }
                  }
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                disabled={!currentBook}
                className="inline-flex min-h-[44px] items-center gap-1 rounded-full bg-[var(--accent)] px-3.5 text-[11.5px] font-semibold text-[var(--accent-ink)] disabled:opacity-40"
              >
                <Upload className="h-3.5 w-3.5 shrink-0" /> Import .srt
              </button>
            </div>
          </div>

          {/* Phase 2 Live On-Device ASR Controls (balanced 4-col models + 2-col actions) */}
          <div className="paper-card flex flex-col gap-2.5 rounded-[18px] p-3">
            <div className="grid grid-cols-4 gap-1.5">
              {(
                [
                  { id: 'whisper-base-en-hi', label: 'EN+HI', sub: 'Base' },
                  { id: 'indic-conformer-hi', label: 'हिंदी', sub: 'Indic' },
                  { id: 'whisper-small-en-hi', label: 'EN+HI', sub: 'Small' },
                  { id: 'whisper-hinglish-int8', label: 'Hinglish', sub: 'Int8' }
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    setAiModel(m.id);
                    if (m.id === 'indic-conformer-hi') {
                      setAsrLang('hi');
                      if (currentBook) void setBookAsrPref(subBookId, { modelId: m.id, lang: 'hi' });
                    } else if (currentBook) {
                      void setBookAsrPref(subBookId, { modelId: m.id });
                    }
                  }}
                  className={`flex min-h-[44px] flex-col items-center justify-center rounded-full px-1.5 py-1 leading-tight transition ${
                    aiModel === m.id
                      ? 'bg-[var(--accent)] text-[var(--accent-ink)]'
                      : 'bg-[var(--surface-sunken)] text-[var(--ink-secondary)]'
                  }`}
                >
                  <span className="text-[11px] font-semibold">{m.label}</span>
                  <span className="text-[9.5px] font-medium opacity-75">{m.sub}</span>
                </button>
              ))}
            </div>
            {/* Explicit Spoken Audio Language Lock (stops Whisper auto-detecting Urdu/Cyrillic for Hindi!) */}
            {aiModel !== 'indic-conformer-hi' && (
              <div className="flex items-center justify-between gap-2">
                <span className="pl-1 text-[11px] font-semibold text-[var(--ink-secondary)]">Spoken Audio</span>
                <div className="flex rounded-full bg-[var(--surface-sunken)] p-0.5" role="tablist" aria-label="Spoken audio language">
                  {(
                    [
                      { id: 'hi', label: 'हिंदी' },
                      { id: 'en', label: 'EN' },
                      { id: 'auto', label: 'Auto' }
                    ] as const
                  ).map((l) => (
                    <button
                      key={l.id}
                      type="button"
                      role="tab"
                      aria-selected={asrLang === l.id}
                      onClick={() => {
                        setAsrLang(l.id);
                        if (currentBook) void setBookAsrPref(subBookId, { lang: l.id });
                      }}
                      className={`min-h-[44px] rounded-full px-3 text-[11px] font-semibold transition ${
                        asrLang === l.id
                          ? 'bg-[var(--surface-elevated)] text-[var(--ink-primary)] shadow-sm'
                          : 'text-[var(--ink-secondary)]'
                      }`}
                    >
                      {l.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <div className={`grid gap-2 ${vibeToolsAdapter.supported && currentBook ? 'grid-cols-2' : 'grid-cols-1'}`}>
              <button
                type="button"
                disabled={!currentBook}
                onClick={handleGenerateAi}
                className={`inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-full px-3 text-[12px] font-semibold ${
                  aiRunning
                    ? 'bg-[var(--danger-soft)] text-[var(--danger)]'
                    : 'bg-[var(--accent-soft)] text-[var(--accent)]'
                } disabled:opacity-40`}
              >
                {aiRunning ? (
                  <>
                    <Square className="h-3.5 w-3.5 shrink-0 fill-current" /> Stop AI
                  </>
                ) : (
                  <>
                    <Sparkles className="h-3.5 w-3.5 shrink-0" /> Generate +120s
                  </>
                )}
              </button>
              {vibeToolsAdapter.supported && currentBook && (
                <button
                  type="button"
                  onClick={async () => {
                    const localUri = resolvePlayableLocalUri();
                    if (!localUri) {
                      showToast('Download this chapter offline or open a local file first');
                      return;
                    }
                    const ch = currentBook.chapters[currentChapterIndex];
                    const off = offlineMap[`${subBookId}:${currentChapterIndex}`];
                    const res = await vibeToolsAdapter.scheduleOvernightSrt({
                      bookId: subBookId,
                      chapterIndex: currentChapterIndex,
                      fileUri: localUri,
                      modelId: aiModel,
                      lang: aiModel === 'indic-conformer-hi' ? 'hi' : asrLang,
                      maxSec: 900,
                      startOffsetMs: off?.status === 'downloaded' ? 0 : (ch?.startMs ?? 0)
                    });
                    if (res.ok) setBatchStatus('enqueued');
                    showToast(res.ok ? 'Scheduled 15m chapter batch when charging' : res.reason || 'Schedule failed');
                  }}
                  className="inline-flex min-h-[44px] items-center justify-center rounded-full bg-[var(--surface-sunken)] px-3 text-[11.5px] font-semibold text-[var(--ink-secondary)]"
                >
                  Batch 15m (Charging)
                </button>
              )}
            </div>
            {vibeToolsAdapter.supported && currentBook && (batchStatus === 'enqueued' || batchStatus === 'running' || batchStatus === 'blocked') && (
              <div className="inline-flex w-fit items-center gap-2 rounded-full bg-[var(--accent-soft)] px-3 py-1.5 text-[11px] font-semibold text-[var(--accent)]">
                <span>Batch: {batchStatus}</span>
                <button
                  type="button"
                  onClick={async () => {
                    await vibeToolsAdapter.cancelOvernightSrt?.({ bookId: subBookId, chapterIndex: currentChapterIndex });
                    setBatchStatus('cancelled');
                    showToast('Cancelled chapter batch');
                  }}
                  className="font-bold underline"
                >
                  Cancel
                </button>
              </div>
            )}
            {aiStatusText && <p className="text-[11px] font-medium text-[var(--ink-secondary)]">{aiStatusText}</p>}
          </div>

          {cues.length > 0 ? (
            <>
              <div className="va-search-pill flex h-11 items-center gap-2 rounded-full bg-[var(--surface-sunken)] pl-4 pr-1.5">
                <input
                  type="search"
                  aria-label="Search subtitles"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search subtitles (EN / हिंदी / Hinglish)..."
                  className="h-full min-w-0 flex-1 bg-transparent text-[13px] text-[var(--ink-primary)] focus:outline-none"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch('')}
                    aria-label="Clear subtitle search"
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[var(--ink-tertiary)] transition active:bg-[var(--surface-elevated)]"
                  >
                    <X className="h-4 w-4 shrink-0" />
                  </button>
                )}
              </div>
              <div className="flex flex-col gap-2 border-t border-[var(--hairline)] pt-2.5">
                {visibleCues.map((cue) => {
                  const isActive = cues[activeIdx]?.index === cue.index;
                  return (
                    <div
                      key={`${cue.startMs}-${cue.index}`}
                      className={`flex items-start gap-2.5 rounded-[14px] px-3 py-2 transition ${
                        isActive ? 'bg-[var(--accent-soft)]' : 'hover:bg-[var(--surface-sunken)]/50'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => seekTo(cue.startMs, false)}
                        className="font-mono-num inline-flex min-h-[44px] shrink-0 items-start pt-0.5 text-[11px] font-semibold text-[var(--accent)]"
                      >
                        {formatTimecode(cue.startMs)}
                      </button>
                      <button
                        type="button"
                        onClick={() => seekTo(cue.startMs, false)}
                        className={`font-display min-w-0 flex-1 break-words text-left text-[15px] leading-[1.35] ${
                          isActive ? 'font-semibold text-[var(--ink-primary)]' : 'text-[var(--ink-secondary)]'
                        }`}
                      >
                        {cue.text}
                      </button>
                      <button
                        type="button"
                        onClick={() => addBookmark(`Cue ${formatTimecode(cue.startMs)}`, '', cue.text, cue.startMs)}
                        className="mt-0.5 min-h-[40px] shrink-0 rounded-full border border-[var(--hairline)] bg-[var(--surface-sunken)]/60 px-3 text-[11px] font-semibold text-[var(--ink-secondary)] transition active:scale-95"
                      >
                        Save
                      </button>
                    </div>
                  );
                })}
                {filteredCues.length > 120 && (
                  <button
                    type="button"
                    onClick={() => setShowAllCues((v) => !v)}
                    className="mt-1 min-h-[40px] rounded-full bg-[var(--surface-sunken)] text-[12px] font-semibold text-[var(--ink-primary)]"
                  >
                    {showAllCues ? 'Show first 120' : `Show all ${filteredCues.length} cues`}
                  </button>
                )}
              </div>
            </>
          ) : (
            <div className="paper-card flex flex-col items-center gap-2.5 rounded-[20px] p-6 text-center">
              <p className="font-display text-[19px] font-medium text-[var(--ink-primary)]">
                Sync .srt or generate offline
              </p>
              <p className="text-[12.5px] leading-relaxed text-[var(--ink-secondary)]">
                Import any English/Hindi .srt file, or download a model pack and tap Generate +90s for on-device captions cached permanently.
              </p>
              <button
                type="button"
                onClick={() => openSheet('models')}
                className="mt-1 min-h-[40px] rounded-full bg-[var(--surface-sunken)] px-4 text-[12px] font-semibold text-[var(--ink-primary)]"
              >
                Manage AI Model Packs
              </button>
            </div>
          )}
        </div>
      )}

      {tab === 'ai' && (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex w-fit items-center gap-1.5 rounded-full bg-[var(--success-soft)] px-3 py-1 text-[11.5px] font-semibold text-[var(--success)]">
              <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
              Spoiler-guarded up to {formatShortChapterLabel(currentBook?.chapters[currentChapterIndex]?.name, currentChapterIndex)} · {formatTimecode(positionMs)}
            </div>
            <button
              type="button"
              onClick={() => setShowByok((v) => !v)}
              className="min-h-[40px] rounded-full bg-[var(--surface-sunken)] px-3.5 text-[11px] font-semibold text-[var(--ink-secondary)]"
            >
              {byok.provider !== 'none' && byok.apiKey ? `AI: ${byok.provider === 'gemini' ? 'Gemini' : 'OpenAI'}` : 'BYOK AI Key'}
            </button>
          </div>

          {showByok && (
            <div className="paper-card flex flex-col gap-2 rounded-[16px] p-3 text-[12px]">
              <p className="text-[11px] text-[var(--ink-secondary)]">
                Stored strictly on-device (excluded from backups &amp; cloud sync). Only spoiler-guarded excerpts up to your current position are sent.
              </p>
              <div className="flex gap-1.5">
                {(['none', 'gemini', 'openai'] as const).map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setByok((prev) => ({ ...prev, provider: p }))}
                    className={`min-h-[40px] flex-1 rounded-full text-[11px] font-semibold ${
                      byok.provider === p ? 'bg-[var(--accent)] text-[var(--accent-ink)]' : 'bg-[var(--surface-sunken)] text-[var(--ink-secondary)]'
                    }`}
                  >
                    {p === 'none' ? 'Offline Only' : p === 'gemini' ? 'Gemini' : 'OpenAI'}
                  </button>
                ))}
              </div>
              {byok.provider !== 'none' && (
                <>
                  <input
                    type="password"
                    value={byok.apiKey}
                    onChange={(e) => setByok((prev) => ({ ...prev, apiKey: e.target.value }))}
                    placeholder={byok.provider === 'gemini' ? 'Gemini API Key' : 'OpenAI-compatible API Key'}
                    className="h-10 rounded-full bg-[var(--surface-sunken)] px-3.5 text-[12px] text-[var(--ink-primary)]"
                  />
                  <input
                    type="text"
                    value={byok.model}
                    onChange={(e) => setByok((prev) => ({ ...prev, model: e.target.value }))}
                    placeholder={byok.provider === 'gemini' ? 'Model (default: gemini-2.5-flash)' : 'Model (default: gpt-4o-mini)'}
                    className="h-10 rounded-full bg-[var(--surface-sunken)] px-3.5 text-[12px] text-[var(--ink-primary)]"
                  />
                  {byok.provider === 'openai' && (
                    <input
                      type="url"
                      value={byok.baseUrl || ''}
                      onChange={(e) => setByok((prev) => ({ ...prev, baseUrl: e.target.value }))}
                      placeholder="HTTPS Base URL (default: api.openai.com/v1)"
                      className="h-10 rounded-full bg-[var(--surface-sunken)] px-3.5 text-[12px] text-[var(--ink-primary)]"
                    />
                  )}
                </>
              )}
              <button
                type="button"
                onClick={async () => {
                  const isOffline = byok.provider === 'none';
                  const cleanKey = isOffline ? '' : byok.apiKey.trim();
                  const cleanModel = isOffline ? '' : byok.model.trim();
                  const cleanBase = isOffline ? '' : (byok.baseUrl || '').trim();
                  await Promise.all([
                    setSetting('aiProvider', byok.provider),
                    setSetting('aiApiKey', cleanKey),
                    setSetting('aiModel', cleanModel),
                    setSetting('aiBaseUrl', cleanBase)
                  ]);
                  if (isOffline) {
                    setByok({ ...DEFAULT_BYOK_CONFIG });
                  }
                  setShowByok(false);
                  showToast(isOffline ? 'Switched to offline-only search (API key wiped)' : 'BYOK AI key saved locally');
                }}
                className="h-10 rounded-full bg-[var(--accent)] text-[12px] font-semibold text-[var(--accent-ink)]"
              >
                Save AI Settings
              </button>
            </div>
          )}

          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => {
                setPrompt('Recap last 6 cues');
                runAskBook('Recap last 6 cues');
              }}
              className="min-h-[40px] rounded-full bg-[var(--surface-sunken)] px-3.5 text-[11.5px] font-semibold text-[var(--ink-primary)]"
            >
              Recap last cues
            </button>
            <button
              type="button"
              onClick={() => {
                setPrompt('Who is ');
                promptInputRef.current?.focus();
              }}
              className="min-h-[40px] rounded-full bg-[var(--surface-sunken)] px-3.5 text-[11.5px] font-semibold text-[var(--ink-primary)]"
            >
              Who is …?
            </button>
          </div>

          <div className="flex gap-2">
            <input
              ref={promptInputRef}
              type="text"
              aria-label="Ask about the book"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && prompt.trim()) runAskBook(prompt);
              }}
              placeholder={byok.provider !== 'none' && byok.apiKey ? 'Ask anything spoiler-free (EN/HI/Hinglish)...' : 'Search earlier quotes or names...'}
              className="h-11 min-w-0 flex-1 rounded-full bg-[var(--surface-sunken)] px-4 text-[13px] text-[var(--ink-primary)]"
            />
            <button
              type="button"
              disabled={!prompt.trim() || ragLoading || !currentBook}
              onClick={() => runAskBook(prompt)}
              className="h-11 shrink-0 rounded-full bg-[var(--accent)] px-4 text-[12.5px] font-semibold text-[var(--accent-ink)] disabled:bg-[var(--surface-sunken)] disabled:text-[var(--ink-tertiary)]"
            >
              {ragLoading ? '...' : byok.provider !== 'none' && byok.apiKey ? 'Ask' : 'Search'}
            </button>
          </div>

          {ragAnswer && (
            <p className="text-[12px] font-medium text-[var(--ink-secondary)]">{ragAnswer}</p>
          )}

          {ragHits.length > 0 ? (
            <div className="flex flex-col gap-2">
              {ragHits.map((hit, idx) => (
                <button
                  key={`${hit.chapterIndex}-${hit.startMs}-${idx}`}
                  type="button"
                  onClick={() => {
                    if (currentBook) openBook(currentBook, hit.chapterIndex, true, hit.startMs);
                  }}
                  className="paper-card flex flex-col gap-1 rounded-[16px] p-3.5 text-left transition active:scale-[0.99]"
                >
                  <span className="font-mono-num text-[11px] font-semibold text-[var(--accent)]">
                    {formatShortChapterLabel(currentBook?.chapters[hit.chapterIndex]?.name, hit.chapterIndex)} · {formatTimecode(hit.startMs)}
                  </span>
                  <span className="font-display text-[15px] leading-[1.35] text-[var(--ink-primary)]">
                    {hit.text}
                  </span>
                </button>
              ))}
            </div>
          ) : (
            !ragAnswer && (
              <div className="paper-card rounded-[20px] p-4">
                <p className="font-display text-[17px] font-medium text-[var(--ink-primary)]">
                  {byok.provider !== 'none' && byok.apiKey ? 'Spoiler-Free BYOK AI' : 'Offline Search (No Spoilers)'}
                </p>
                <p className="mt-1 text-[12.5px] leading-relaxed text-[var(--ink-secondary)]">
                  {byok.provider !== 'none' && byok.apiKey
                    ? 'Finds matching transcript moments strictly up to your current position, then asks your configured AI key without sending future chapters.'
                    : 'Searches your offline SQLite transcript index across all loaded chapters with Hindi/English stopwords and word-boundary matching. Add an optional BYOK Gemini/OpenAI key above for AI answers.'}
                </p>
              </div>
            )
          )}
        </div>
      )}
    </div>
  );
}
