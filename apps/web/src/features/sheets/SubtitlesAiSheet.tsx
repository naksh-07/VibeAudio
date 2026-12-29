import { useRef, useState } from 'react';
import { findActiveCueIndex, formatTimecode } from '@vibeaudio/core';
import { Cpu, ShieldCheck, Upload } from 'lucide-react';
import { useVibeStore } from '../../stores/useVibeStore.ts';

export function SubtitlesAiSheet() {
  const {
    sheetSubTab,
    currentBook,
    currentChapterIndex,
    positionMs,
    subtitleMap,
    importSrtText,
    seekTo,
    addBookmark,
    openSheet,
    showToast
  } = useVibeStore();

  const [tab, setTab] = useState<'transcript' | 'ai'>(sheetSubTab === 'ai' ? 'ai' : 'transcript');
  const [search, setSearch] = useState('');
  const [prompt, setPrompt] = useState('');
  const [showAllCues, setShowAllCues] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const key = currentBook ? `${currentBook.bookId}:${currentChapterIndex}` : '';
  const track = key ? subtitleMap[key] : undefined;
  const cues = track?.cues ?? [];
  const activeIdx = cues.length ? findActiveCueIndex(cues, positionMs) : -1;
  const filteredCues = search.trim()
    ? cues.filter((c) => c.text.toLowerCase().includes(search.trim().toLowerCase()))
    : cues;
  const visibleCues = showAllCues ? filteredCues : filteredCues.slice(0, 120);

  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex rounded-full bg-[var(--surface-sunken)] p-1" role="tablist" aria-label="Subtitles and AI tabs">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'transcript'}
          onClick={() => setTab('transcript')}
          className={`min-h-[38px] flex-1 rounded-full text-[12px] font-semibold transition ${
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
          className={`min-h-[38px] flex-1 rounded-full text-[12px] font-semibold transition ${
            tab === 'ai'
              ? 'bg-[var(--surface-elevated)] text-[var(--ink-primary)] shadow-sm'
              : 'text-[var(--ink-secondary)]'
          }`}
        >
          Ask Book (No Spoilers)
        </button>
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
                className="inline-flex min-h-[38px] items-center gap-1 rounded-full bg-[var(--accent-soft)] px-3 text-[11.5px] font-bold text-[var(--accent)]"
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
                    const txt = await file.text();
                    await importSrtText(currentBook.bookId, currentChapterIndex, txt, 'auto');
                  }
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                disabled={!currentBook}
                className="inline-flex min-h-[38px] items-center gap-1 rounded-full bg-[var(--accent)] px-3.5 text-[11.5px] font-semibold text-[var(--accent-ink)] disabled:opacity-40"
              >
                <Upload className="h-3.5 w-3.5 shrink-0" /> Import .srt
              </button>
            </div>
          </div>

          {cues.length > 0 ? (
            <>
              <input
                type="search"
                aria-label="Search subtitles"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search subtitles (EN / हिंदी / Hinglish)..."
                className="h-10 rounded-full bg-[var(--surface-sunken)] px-4 text-[13px] text-[var(--ink-primary)] focus:outline-none"
              />
              <div className="flex flex-col gap-1.5">
                {visibleCues.map((cue) => {
                  const isActive = cues[activeIdx]?.index === cue.index;
                  return (
                    <div
                      key={cue.index}
                      className={`flex items-start gap-2.5 rounded-[14px] px-3 py-2 transition ${
                        isActive ? 'bg-[var(--accent-soft)]' : 'hover:bg-[var(--surface-sunken)]/50'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => seekTo(cue.startMs, false)}
                        className="font-mono-num mt-0.5 shrink-0 text-[11px] font-semibold text-[var(--accent)]"
                      >
                        {formatTimecode(cue.startMs)}
                      </button>
                      <button
                        type="button"
                        onClick={() => seekTo(cue.startMs, false)}
                        className={`font-display flex-1 text-left text-[15px] leading-[1.35] ${
                          isActive ? 'font-semibold text-[var(--ink-primary)]' : 'text-[var(--ink-secondary)]'
                        }`}
                      >
                        {cue.text}
                      </button>
                      <button
                        type="button"
                        onClick={() => addBookmark(`Cue ${formatTimecode(cue.startMs)}`, '', cue.text, cue.startMs)}
                        className="min-h-[34px] shrink-0 rounded-full bg-[var(--surface-sunken)] px-2.5 text-[11px] font-semibold text-[var(--ink-secondary)]"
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
                Sync .srt subtitles offline
              </p>
              <p className="text-[12.5px] leading-relaxed text-[var(--ink-secondary)]">
                Import any English, Hindi (Devanagari), or Hinglish .srt / .vtt file now. Live on-device
                AI transcription arrives in a future update.
              </p>
              <button
                type="button"
                onClick={() => openSheet('models')}
                className="mt-1 min-h-[40px] rounded-full bg-[var(--surface-sunken)] px-4 text-[12px] font-semibold text-[var(--ink-primary)]"
              >
                Preview AI Model Packs (8–848 MB)
              </button>
            </div>
          )}
        </div>
      )}

      {tab === 'ai' && (
        <div className="flex flex-col gap-3">
          <div className="inline-flex w-fit items-center gap-1.5 rounded-full bg-[var(--success-soft)] px-3 py-1 text-[11.5px] font-semibold text-[var(--success)]">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
            Spoiler-guarded up to {formatTimecode(positionMs)}
          </div>

          <div className="flex flex-wrap gap-1.5">
            {['Who is this character?', 'Recap last 30 min', 'Find a quote'].map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => {
                  setPrompt(q);
                  showToast('On-device book Q&A is coming soon');
                }}
                className="min-h-[36px] rounded-full bg-[var(--surface-sunken)] px-3 text-[11.5px] font-semibold text-[var(--ink-primary)]"
              >
                {q}
              </button>
            ))}
          </div>

          <div className="paper-card rounded-[20px] p-4">
            <p className="font-display text-[17px] font-medium text-[var(--ink-primary)]">
              Spoiler-Free Companion
            </p>
            <p className="mt-1 text-[12.5px] leading-relaxed text-[var(--ink-secondary)]">
              When live transcription is enabled in an upcoming update, every question will search strictly up to your
              current playback position — completely offline and spoiler-free.
            </p>
          </div>

          <div className="flex gap-2">
            <input
              type="text"
              aria-label="Ask about the book"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="Ask anything up to current position..."
              className="h-11 min-w-0 flex-1 rounded-full bg-[var(--surface-sunken)] px-4 text-[13px] text-[var(--ink-primary)] focus:outline-none"
            />
            <button
              type="button"
              disabled={!prompt.trim()}
              onClick={() => showToast('On-device book Q&A is coming soon')}
              className="h-11 shrink-0 rounded-full bg-[var(--accent)] px-4 text-[12.5px] font-semibold text-[var(--accent-ink)] disabled:opacity-40"
            >
              Ask
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
