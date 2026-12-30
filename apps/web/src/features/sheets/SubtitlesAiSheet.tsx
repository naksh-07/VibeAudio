import { useEffect, useRef, useState } from 'react';
import { findActiveCueIndex, formatShortChapterLabel, formatTimecode, parseSrt, searchSpoilerFreeCues } from '@vibeaudio/core';
import { Cpu, ShieldCheck, Sparkles, Square, Upload } from 'lucide-react';
import { vibeAiAdapter, vibeToolsAdapter } from '../../adapters/capacitor-native-adapter.ts';
import type { RagSearchHit } from '../../adapters/contracts.ts';
import { useVibeStore } from '../../stores/useVibeStore.ts';

export function SubtitlesAiSheet() {
  const {
    sheetSubTab,
    currentBook,
    currentChapterIndex,
    positionMs,
    subtitleMap,
    offlineMap,
    aiRunning,
    aiStatusText,
    setLiveAiState,
    importSrtText,
    openBook,
    seekTo,
    addBookmark,
    openSheet,
    showToast
  } = useVibeStore();

  const [tab, setTab] = useState<'transcript' | 'ai'>(sheetSubTab === 'ai' ? 'ai' : 'transcript');
  useEffect(() => {
    if (sheetSubTab === 'transcript' || sheetSubTab === 'ai') setTab(sheetSubTab);
  }, [sheetSubTab]);
  const [search, setSearch] = useState('');
  const [prompt, setPrompt] = useState('');
  const [showAllCues, setShowAllCues] = useState(false);
  const [aiModel, setAiModel] = useState<'whisper-base-en-hi' | 'indic-conformer-hi' | 'whisper-small-en-hi' | 'whisper-hinglish-int8'>('whisper-base-en-hi');
  const [ragAnswer, setRagAnswer] = useState<string>('');
  const [ragHits, setRagHits] = useState<RagSearchHit[]>([]);
  const [ragLoading, setRagLoading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const ragSeqRef = useRef(0);

  const key = currentBook ? `${currentBook.bookId}:${currentChapterIndex}` : '';
  const track = key ? subtitleMap[key] : undefined;
  const cues = track?.cues ?? [];
  const activeIdx = cues.length ? findActiveCueIndex(cues, positionMs) : -1;
  const filteredCues = search.trim()
    ? cues.filter((c) => c.text.toLowerCase().includes(search.trim().toLowerCase()))
    : cues;
  const visibleCues = showAllCues ? filteredCues : filteredCues.slice(0, 120);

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
    // Restore cached native .srt silently if Dexie has none yet
    if (vibeAiAdapter.supported && cues.length === 0) {
      vibeAiAdapter.getCachedSrt(currentBook.bookId, currentChapterIndex).then((res) => {
        if (!cancelled && res.found && res.srt) {
          importSrtText(currentBook.bookId, currentChapterIndex, res.srt, 'ai', true).catch(() => {});
        }
      });
    }
    return () => {
      cancelled = true;
    };
  }, [currentBook?.bookId, currentChapterIndex]);

  const resolvePlayableLocalUri = (): string | null => {
    if (!currentBook) return null;
    const off = offlineMap[`${currentBook.bookId}:${currentChapterIndex}`];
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
    const off = offlineMap[`${currentBook.bookId}:${currentChapterIndex}`];
    const chStartOffsetMs = off?.status === 'downloaded' ? 0 : (ch?.startMs ?? 0);
    setLiveAiState({ liveAiCues: [...cues], aiRunning: true, aiStatusText: 'Starting on-device sherpa-onnx...' });
    const res = await vibeAiAdapter.startLookaheadSubtitles({
      bookId: currentBook.bookId,
      chapterIndex: currentChapterIndex,
      fileUri: localUri,
      lang: aiModel === 'indic-conformer-hi' ? 'hi' : 'auto',
      modelId: aiModel,
      startMs: positionMs,
      chapterOffsetMs: chStartOffsetMs,
      lookaheadSec: 90
    });
    if (!res.ok) {
      setLiveAiState({ aiRunning: false, aiStatusText: res.reason || '' });
      showToast(res.reason || 'Unable to start AI subtitles');
    }
  };

  const runAskBook = async (rawQuery: string) => {
    const q = rawQuery.trim();
    if (!currentBook || !q) return;
    const seq = ++ragSeqRef.current;
    const reqBookId = currentBook.bookId;
    const reqChapterIdx = currentChapterIndex;
    const reqPosMs = positionMs;
    setRagLoading(true);
    try {
      if (vibeAiAdapter.supported) {
        // Ensure current chapter cues are indexed before searching
        if (cues.length > 0) {
          await vibeAiAdapter.indexBookCues(reqBookId, reqChapterIdx, cues);
        }
        const res = await vibeAiAdapter.querySpoilerFreeRag({
          bookId: reqBookId,
          maxChapterIndex: reqChapterIdx,
          maxPositionMs: reqPosMs,
          query: q,
          limit: 6
        });
        if (ragSeqRef.current !== seq) return;
        setRagAnswer(res.answer);
        setRagHits(res.hits || []);
      } else {
        // Clean browser fallback strictly obeying `endMs <= positionMs` spoiler guard
        const matched = searchSpoilerFreeCues(cues, reqPosMs, q, 6);
        if (ragSeqRef.current !== seq) return;
        setRagHits(matched.map((m) => ({ chapterIndex: reqChapterIdx, startMs: m.startMs, endMs: m.endMs, text: m.text })));
        setRagAnswer(
          cues.length === 0
            ? 'Import a .srt file first to search spoiler-free.'
            : matched.length
              ? `Found ${matched.length} spoiler-free cue${matched.length === 1 ? '' : 's'} up to ${formatTimecode(reqPosMs)}.`
              : 'No matches found before your current position.'
        );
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
            <span className="font-mono-num rounded-full bg-[var(--surface-sunken)] px-3 py-1 text-[11px] font-semibold text-[var(--ink-secondary)]">
              {cues.length > 0 ? `${cues.length} cues · ${track?.lang || 'auto'}` : 'No .srt loaded'}
            </span>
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

          {/* Phase 2 Live On-Device ASR Controls (48dp touch targets) */}
          <div className="paper-card flex flex-col gap-2.5 rounded-[18px] p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    { id: 'whisper-base-en-hi', label: 'EN+HI' },
                    { id: 'indic-conformer-hi', label: 'हिंदी' },
                    { id: 'whisper-small-en-hi', label: 'Small' },
                    { id: 'whisper-hinglish-int8', label: 'Hinglish' }
                  ] as const
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setAiModel(m.id)}
                    className={`min-h-[44px] min-w-[48px] rounded-full px-3 text-[11.5px] font-semibold ${
                      aiModel === m.id
                        ? 'bg-[var(--accent)] text-[var(--accent-ink)]'
                        : 'bg-[var(--surface-sunken)] text-[var(--ink-secondary)]'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                disabled={!currentBook}
                onClick={handleGenerateAi}
                className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-full px-4 text-[12px] font-semibold ${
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
                    <Sparkles className="h-3.5 w-3.5 shrink-0" /> Generate +90s
                  </>
                )}
              </button>
            </div>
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
                  const off = offlineMap[`${currentBook.bookId}:${currentChapterIndex}`];
                  const res = await vibeToolsAdapter.scheduleOvernightSrt({
                    bookId: currentBook.bookId,
                    chapterIndex: currentChapterIndex,
                    fileUri: localUri,
                    modelId: aiModel,
                    lang: aiModel === 'indic-conformer-hi' ? 'hi' : 'auto',
                    maxSec: 900,
                    startOffsetMs: off?.status === 'downloaded' ? 0 : (ch?.startMs ?? 0)
                  });
                  showToast(res.ok ? 'Scheduled 15m chapter batch when charging' : res.reason || 'Schedule failed');
                }}
                className="min-h-[44px] w-fit rounded-full bg-[var(--surface-sunken)] px-4 text-[11.5px] font-semibold text-[var(--ink-secondary)]"
              >
                Chapter Batch (15m · Charging)
              </button>
            )}
            {aiStatusText && <p className="text-[11px] font-medium text-[var(--ink-secondary)]">{aiStatusText}</p>}
          </div>

          {cues.length > 0 ? (
            <>
              <div className="va-search-pill flex h-10 items-center rounded-full bg-[var(--surface-sunken)] px-4">
                <input
                  type="search"
                  aria-label="Search subtitles"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search subtitles (EN / हिंदी / Hinglish)..."
                  className="w-full bg-transparent text-[13px] text-[var(--ink-primary)] focus:outline-none"
                />
              </div>
              <div className="flex flex-col gap-1.5">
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
                        className="font-mono-num mt-0.5 min-h-[44px] shrink-0 text-[11px] font-semibold text-[var(--accent)]"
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
                        className="min-h-[44px] min-w-[48px] shrink-0 rounded-full bg-[var(--surface-sunken)] px-3 text-[11px] font-semibold text-[var(--ink-secondary)]"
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
          <div className="inline-flex w-fit items-center gap-1.5 rounded-full bg-[var(--success-soft)] px-3 py-1 text-[11.5px] font-semibold text-[var(--success)]">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
            Spoiler-guarded up to {formatShortChapterLabel(currentBook?.chapters[currentChapterIndex]?.name, currentChapterIndex)} · {formatTimecode(positionMs)}
          </div>

          <div className="flex flex-wrap gap-1.5">
            {['Recap last cues', 'Character name', 'Key quote'].map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => {
                  setPrompt(q);
                  runAskBook(q);
                }}
                className="min-h-[36px] rounded-full bg-[var(--surface-sunken)] px-3 text-[11.5px] font-semibold text-[var(--ink-primary)]"
              >
                {q}
              </button>
            ))}
          </div>

          <div className="flex gap-2">
            <input
              type="text"
              aria-label="Ask about the book"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && prompt.trim()) runAskBook(prompt);
              }}
              placeholder="Search earlier quotes or names..."
              className="h-11 min-w-0 flex-1 rounded-full bg-[var(--surface-sunken)] px-4 text-[13px] text-[var(--ink-primary)] focus:outline-none"
            />
            <button
              type="button"
              disabled={!prompt.trim() || ragLoading || !currentBook}
              onClick={() => runAskBook(prompt)}
              className="h-11 shrink-0 rounded-full bg-[var(--accent)] px-4 text-[12.5px] font-semibold text-[var(--accent-ink)] disabled:opacity-40"
            >
              {ragLoading ? '...' : 'Ask'}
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
                  Offline Spoiler-Free Search
                </p>
                <p className="mt-1 text-[12.5px] leading-relaxed text-[var(--ink-secondary)]">
                  Uses a local offline SQLite index — every query enforces a hard cap at your current chapter &amp; timestamp so future plot points never leak.
                </p>
              </div>
            )
          )}
        </div>
      )}
    </div>
  );
}
