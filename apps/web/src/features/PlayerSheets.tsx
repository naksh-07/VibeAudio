import { useState } from 'react';
import { EQ_PRESETS, formatTimecode, type SkipSilenceLevel } from '@vibeaudio/core';
import { motion } from 'framer-motion';
import { Check, Plus, Trash2, X } from 'lucide-react';
import { useVibeStore } from '../stores/useVibeStore.ts';

const BAND_LABELS = ['60Hz', '250Hz', '1kHz', '4kHz', '16kHz'];

export function PlayerSheets() {
  const {
    activeSheet,
    setActiveSheet,
    currentBook,
    currentChapterIndex,
    positionMs,
    bookmarksMap,
    charactersMap,
    offlineMap,
    effects,
    sleep,
    openBook,
    seekTo,
    addBookmark,
    deleteBookmark,
    addCharacter,
    deleteCharacter,
    setEffects,
    applyEqPreset,
    startSleepTimer,
    cancelSleepTimer
  } = useVibeStore();

  const [bmNote, setBmNote] = useState('');
  const [charName, setCharName] = useState('');
  const [charNote, setCharNote] = useState('');
  const [search, setSearch] = useState('');

  if (!activeSheet || !currentBook) return null;

  const isCollectionTab = activeSheet === 'chapters' || activeSheet === 'bookmarks' || activeSheet === 'characters';
  const bookmarks = bookmarksMap[currentBook.bookId] || [];
  const characters = charactersMap[currentBook.bookId] || [];

  return (
    <div className="fixed inset-0 z-[60] flex flex-col justify-end">
      <button
        type="button"
        onClick={() => setActiveSheet(null)}
        className="absolute inset-0 bg-[var(--scrim)] backdrop-blur-sm"
        aria-label="Close sheet"
      />

      <motion.div
        initial={{ y: '100%' }}
        animate={{ y: 0 }}
        exit={{ y: '100%' }}
        transition={{ type: 'spring', stiffness: 360, damping: 36 }}
        className="liquid-glass-sheet relative z-10 mx-auto flex max-h-[82dvh] w-full max-w-[520px] flex-col rounded-t-[28px] px-4 pt-2.5"
        style={{ paddingBottom: 'calc(20px + var(--safe-bottom))' }}
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-[var(--ink-tertiary)]/40" />

        {/* Chapters / Bookmarks / Characters sheet */}
        {isCollectionTab && (
          <>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="font-display text-[22px] font-semibold capitalize text-[var(--ink-primary)]">{activeSheet}</h2>
              <button
                type="button"
                onClick={() => setActiveSheet(null)}
                className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--surface-sunken)] text-[var(--ink-secondary)]"
                aria-label="Close"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mb-3 flex rounded-full bg-[var(--surface-sunken)] p-1">
              {(['chapters', 'bookmarks', 'characters'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setActiveSheet(tab)}
                  className={`h-8 flex-1 rounded-full text-[12px] font-semibold capitalize transition ${
                    activeSheet === tab
                      ? 'bg-[var(--surface-card)] text-[var(--ink-primary)] shadow-sm'
                      : 'text-[var(--ink-secondary)]'
                  }`}
                >
                  {tab}
                </button>
              ))}
            </div>

            <div className="no-scrollbar flex-1 overflow-y-auto pb-2">
              {activeSheet === 'chapters' && (
                <div className="flex flex-col gap-1.5">
                  <input
                    type="search"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Find chapter..."
                    className="mb-2 h-10 w-full rounded-full bg-[var(--surface-sunken)] px-3.5 text-[13px] text-[var(--ink-primary)] placeholder:text-[var(--ink-tertiary)] focus:outline-none"
                  />
                  {currentBook.chapters
                    .filter((c) => !search.trim() || c.name.toLowerCase().includes(search.trim().toLowerCase()))
                    .map((c) => {
                      const active = c.index === currentChapterIndex;
                      const dl = offlineMap[`${currentBook.bookId}:${c.index}`]?.status === 'downloaded';
                      return (
                        <button
                          key={c.index}
                          type="button"
                          onClick={() => {
                            openBook(currentBook, c.index, true);
                            setActiveSheet(null);
                          }}
                          className={`flex items-center justify-between gap-3 rounded-[14px] px-3 py-2.5 text-left transition ${
                            active
                              ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                              : 'bg-[var(--surface-card)] text-[var(--ink-primary)]'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-[13.5px] font-semibold">{c.name}</p>
                            {c.durationMs ? (
                              <p className="font-mono-num text-[11px] text-[var(--ink-tertiary)]">
                                {formatTimecode(c.durationMs)}
                              </p>
                            ) : null}
                          </div>
                          {dl && <Check className="h-4 w-4 shrink-0 text-[var(--success)]" />}
                        </button>
                      );
                    })}
                </div>
              )}

              {activeSheet === 'bookmarks' && (
                <div className="flex flex-col gap-2.5">
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={bmNote}
                      onChange={(e) => setBmNote(e.target.value)}
                      placeholder={`Note at ${formatTimecode(positionMs)}...`}
                      className="h-10 min-w-0 flex-1 rounded-full bg-[var(--surface-sunken)] px-3.5 text-[13px] text-[var(--ink-primary)] placeholder:text-[var(--ink-tertiary)] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        addBookmark(undefined, bmNote);
                        setBmNote('');
                      }}
                      className="inline-flex h-10 shrink-0 items-center gap-1 rounded-full bg-[var(--accent)] px-4 text-[12.5px] font-semibold text-[var(--accent-ink)]"
                    >
                      <Plus className="h-4 w-4" /> Save
                    </button>
                  </div>
                  {bookmarks.length === 0 ? (
                    <p className="py-8 text-center text-[13px] text-[var(--ink-secondary)]">No bookmarks saved for this book yet.</p>
                  ) : (
                    bookmarks.map((bm) => (
                      <div key={bm.id} className="paper-card flex items-start gap-2 rounded-[14px] p-3">
                        <button
                          type="button"
                          onClick={() => {
                            openBook(currentBook, bm.chapterIndex, true).then(() => seekTo(bm.positionMs, false));
                            setActiveSheet(null);
                          }}
                          className="min-w-0 flex-1 text-left"
                        >
                          <p className="text-[13px] font-semibold text-[var(--ink-primary)]">{bm.label}</p>
                          <p className="font-mono-num text-[11px] text-[var(--accent)]">
                            Ch {bm.chapterIndex + 1} · {formatTimecode(bm.positionMs)}
                          </p>
                          {bm.note && <p className="mt-1 text-[12.5px] text-[var(--ink-secondary)]">{bm.note}</p>}
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteBookmark(currentBook.bookId, bm.id)}
                          className="p-1.5 text-[var(--ink-tertiary)] hover:text-[var(--danger)]"
                          aria-label="Delete bookmark"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    ))
                  )}
                </div>
              )}

              {activeSheet === 'characters' && (
                <div className="flex flex-col gap-2.5">
                  <div className="flex flex-col gap-2 rounded-[16px] bg-[var(--surface-sunken)] p-3">
                    <input
                      type="text"
                      value={charName}
                      onChange={(e) => setCharName(e.target.value)}
                      placeholder="Character name..."
                      className="h-9 rounded-full bg-[var(--surface-card)] px-3 text-[13px] text-[var(--ink-primary)] focus:outline-none"
                    />
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={charNote}
                        onChange={(e) => setCharNote(e.target.value)}
                        placeholder="Role or reminder..."
                        className="h-9 min-w-0 flex-1 rounded-full bg-[var(--surface-card)] px-3 text-[13px] text-[var(--ink-primary)] focus:outline-none"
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
                  {characters.length === 0 ? (
                    <p className="py-8 text-center text-[13px] text-[var(--ink-secondary)]">Track story characters and relationships here.</p>
                  ) : (
                    characters.map((ch) => (
                      <div key={ch.id} className="paper-card flex items-start justify-between gap-2 rounded-[14px] p-3">
                        <div>
                          <p className="font-display text-[15px] font-semibold text-[var(--ink-primary)]">{ch.name}</p>
                          {ch.roleNote && <p className="text-[12.5px] text-[var(--ink-secondary)]">{ch.roleNote}</p>}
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
              )}
            </div>
          </>
        )}

        {/* 5-Band EQ & Audio Effects Sheet */}
        {activeSheet === 'eq' && (
          <div className="no-scrollbar flex flex-col gap-4 overflow-y-auto pb-2">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-[22px] font-semibold text-[var(--ink-primary)]">Audio Effects</h2>
              <button
                type="button"
                onClick={() => {
                  applyEqPreset('flat');
                  setEffects({ volumeBoostDb: 0, skipSilence: 'off' });
                }}
                className="text-[12.5px] font-semibold text-[var(--accent)]"
              >
                Reset
              </button>
            </div>

            <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4">
              {EQ_PRESETS.map((p) => {
                const active = effects.presetId === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => applyEqPreset(p.id)}
                    className={`h-8 shrink-0 rounded-full px-3.5 text-[12px] font-semibold transition ${
                      active ? 'bg-[var(--accent)] text-[var(--accent-ink)]' : 'bg-[var(--surface-sunken)] text-[var(--ink-secondary)]'
                    }`}
                  >
                    {p.label}
                  </button>
                );
              })}
            </div>

            {/* 5-Band sliders */}
            <div className="paper-card grid grid-cols-5 gap-2 rounded-[20px] px-2 py-4">
              {BAND_LABELS.map((label, idx) => {
                const val = effects.bands[idx] ?? 0;
                return (
                  <div key={label} className="flex flex-col items-center gap-2">
                    <span className="font-mono-num text-[10.5px] font-semibold text-[var(--accent)]">
                      {val > 0 ? `+${val}` : val}
                    </span>
                    <div className="flex h-[110px] items-center justify-center">
                      <input
                        type="range"
                        min={-12}
                        max={12}
                        step={0.5}
                        value={val}
                        onChange={(e) => {
                          const nextBands = [...effects.bands] as [number, number, number, number, number];
                          nextBands[idx] = Number(e.target.value);
                          setEffects({ presetId: 'custom', bands: nextBands });
                        }}
                        className="vibe-range w-[100px] -rotate-90"
                        aria-label={`${label} equalizer band`}
                      />
                    </div>
                    <span className="font-mono-num text-[10px] font-medium text-[var(--ink-tertiary)]">{label}</span>
                  </div>
                );
              })}
            </div>

            {/* Volume Boost */}
            <div className="paper-card flex flex-col gap-2 rounded-[18px] p-3.5">
              <div className="flex items-center justify-between">
                <span className="text-[13.5px] font-semibold text-[var(--ink-primary)]">Volume Boost</span>
                <span className="font-mono-num text-[12px] font-semibold text-[var(--accent)]">
                  +{effects.volumeBoostDb} dB · Safe limiter
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={15}
                step={1}
                value={effects.volumeBoostDb}
                onChange={(e) => setEffects({ volumeBoostDb: Number(e.target.value) })}
                className="vibe-range h-5 w-full"
                aria-label="Volume boost in decibels"
              />
            </div>

            {/* Skip Silence */}
            <div className="paper-card flex flex-col gap-2 rounded-[18px] p-3.5">
              <span className="text-[13.5px] font-semibold text-[var(--ink-primary)]">Skip Silence</span>
              <div className="flex rounded-full bg-[var(--surface-sunken)] p-1">
                {(['off', 'gentle', 'normal', 'aggressive'] as SkipSilenceLevel[]).map((lvl) => (
                  <button
                    key={lvl}
                    type="button"
                    onClick={() => setEffects({ skipSilence: lvl })}
                    className={`h-8 flex-1 rounded-full text-[11.5px] font-semibold capitalize ${
                      effects.skipSilence === lvl
                        ? 'bg-[var(--surface-card)] text-[var(--ink-primary)] shadow-sm'
                        : 'text-[var(--ink-secondary)]'
                    }`}
                  >
                    {lvl}
                  </button>
                ))}
              </div>
            </div>

            {/* Playback Intelligence Toggles */}
            <div className="paper-card flex flex-col divide-y divide-[var(--hairline)] rounded-[18px] px-3.5">
              <label className="flex cursor-pointer items-center justify-between py-3">
                <div>
                  <p className="text-[13.5px] font-semibold text-[var(--ink-primary)]">Auto-rewind after pause</p>
                  <p className="text-[11.5px] text-[var(--ink-secondary)]">Smart ladder (3s / 10s / 30s)</p>
                </div>
                <input
                  type="checkbox"
                  checked={effects.autoRewindEnabled}
                  onChange={(e) => setEffects({ autoRewindEnabled: e.target.checked })}
                  className="h-5 w-5 accent-[var(--accent)]"
                />
              </label>
              <label className="flex cursor-pointer items-center justify-between py-3">
                <div>
                  <p className="text-[13.5px] font-semibold text-[var(--ink-primary)]">Shake to reset sleep timer</p>
                  <p className="text-[11.5px] text-[var(--ink-secondary)]">Active only during timer / grace window</p>
                </div>
                <input
                  type="checkbox"
                  checked={effects.shakeToResetSleep}
                  onChange={(e) => setEffects({ shakeToResetSleep: e.target.checked })}
                  className="h-5 w-5 accent-[var(--accent)]"
                />
              </label>
            </div>
          </div>
        )}

        {/* Sleep Timer Sheet */}
        {activeSheet === 'sleep' && (
          <div className="flex flex-col gap-3 pb-2">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-[22px] font-semibold text-[var(--ink-primary)]">Sleep Timer</h2>
              {sleep.active && (
                <button
                  type="button"
                  onClick={() => {
                    cancelSleepTimer();
                    setActiveSheet(null);
                  }}
                  className="text-[13px] font-semibold text-[var(--danger)]"
                >
                  Turn Off
                </button>
              )}
            </div>
            <p className="text-[12.5px] text-[var(--ink-secondary)]">
              Smooth 15s volume fadeout before pausing. Shake your phone to resume (+15m).
            </p>
            <div className="grid grid-cols-3 gap-2.5">
              {[5, 10, 15, 30, 45, 60].map((min) => (
                <button
                  key={min}
                  type="button"
                  onClick={() => {
                    startSleepTimer(min);
                    setActiveSheet(null);
                  }}
                  className="paper-card font-mono-num h-12 rounded-[14px] text-[14px] font-semibold text-[var(--ink-primary)] active:scale-95"
                >
                  {min} min
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => {
                startSleepTimer('end_of_chapter');
                setActiveSheet(null);
              }}
              className="paper-card h-12 w-full rounded-[14px] text-[13.5px] font-semibold text-[var(--accent)] active:scale-[0.98]"
            >
              Stop at end of current chapter
            </button>
          </div>
        )}
      </motion.div>
    </div>
  );
}
