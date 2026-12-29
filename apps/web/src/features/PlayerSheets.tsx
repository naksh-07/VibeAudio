import { useState } from 'react';
import { formatTimecode, type SkipSilenceLevel } from '@vibeaudio/core';
import { motion } from 'framer-motion';
import { Check, Plus, Trash2, X } from 'lucide-react';
import {
  SleepArcDial,
  SpeedRuler,
  StudioEqualizer,
  VibeToggle,
  WaveformBars
} from '../components/StudioControls.tsx';
import { useVibeStore } from '../stores/useVibeStore.ts';

export function PlayerSheets() {
  const {
    activeSheet,
    setActiveSheet,
    currentBook,
    currentChapterIndex,
    isPlaying,
    positionMs,
    durationMs,
    playbackSpeed,
    bookmarksMap,
    charactersMap,
    offlineMap,
    effects,
    sleep,
    openBook,
    seekTo,
    setSpeed,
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
      <motion.button
        type="button"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={() => setActiveSheet(null)}
        className="absolute inset-0 bg-[var(--scrim)] backdrop-blur-sm"
        aria-label="Close sheet"
      />

      <motion.div
        initial={{ y: '100%' }}
        animate={{ y: 0 }}
        exit={{ y: '100%' }}
        transition={{ type: 'spring', stiffness: 360, damping: 36 }}
        drag="y"
        dragConstraints={{ top: 0, bottom: 0 }}
        dragElastic={{ top: 0, bottom: 0.45 }}
        onDragEnd={(_, info) => {
          if (info.offset.y > 100 || info.velocity.y > 600) setActiveSheet(null);
        }}
        className="liquid-glass-sheet relative z-10 mx-auto flex max-h-[84dvh] w-full max-w-[520px] flex-col rounded-t-[30px] px-5 pt-2.5"
        style={{ paddingBottom: 'calc(22px + var(--safe-bottom))' }}
      >
        <div className="mx-auto mb-3.5 h-[4px] w-10 rounded-full bg-[var(--ink-tertiary)]/40" />

        {isCollectionTab && (
          <>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="font-display text-[24px] font-semibold capitalize text-[var(--ink-primary)]">{activeSheet}</h2>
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
                      ? 'bg-[var(--surface-elevated)] text-[var(--ink-primary)] shadow-sm'
                      : 'text-[var(--ink-secondary)]'
                  }`}
                >
                  {tab}
                </button>
              ))}
            </div>

            <div className="no-scrollbar flex-1 overflow-y-auto pb-2">
              {activeSheet === 'chapters' && (
                <div className="flex flex-col divide-y divide-[var(--hairline)]">
                  <input
                    type="search"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Find chapter..."
                    className="mb-2 h-10 w-full rounded-full bg-[var(--surface-sunken)] px-4 text-[13px] text-[var(--ink-primary)] placeholder:text-[var(--ink-tertiary)] focus:outline-none"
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
                          className="flex items-center justify-between gap-3 px-1 py-3 text-left transition active:opacity-70"
                        >
                          <div className="flex min-w-0 flex-1 items-center gap-3">
                            <span className="font-mono-num w-6 shrink-0 text-[11px] font-semibold text-[var(--ink-tertiary)]">
                              {active ? <WaveformBars active={isPlaying} /> : String(c.index + 1).padStart(2, '0')}
                            </span>
                            <div className="min-w-0 flex-1">
                              <p
                                className={`truncate text-[14px] font-medium ${
                                  active ? 'text-[var(--accent)] font-semibold' : 'text-[var(--ink-primary)]'
                                }`}
                              >
                                {c.name}
                              </p>
                            </div>
                          </div>
                          <div className="flex shrink-0 items-center gap-2">
                            {c.durationMs ? (
                              <span className="font-mono-num text-[11px] text-[var(--ink-tertiary)]">
                                {formatTimecode(c.durationMs)}
                              </span>
                            ) : null}
                            {dl && <Check className="h-3.5 w-3.5 text-[var(--success)]" />}
                          </div>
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
                      className="h-10 min-w-0 flex-1 rounded-full bg-[var(--surface-sunken)] px-4 text-[13px] text-[var(--ink-primary)] focus:outline-none"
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
                    <p className="py-10 text-center text-[13px] text-[var(--ink-secondary)]">No bookmarks yet.</p>
                  ) : (
                    bookmarks.map((bm) => (
                      <div key={bm.id} className="paper-card flex items-start gap-2 rounded-[16px] p-3.5">
                        <button
                          type="button"
                          onClick={() => {
                            openBook(currentBook, bm.chapterIndex, true).then(() => seekTo(bm.positionMs, false));
                            setActiveSheet(null);
                          }}
                          className="min-w-0 flex-1 text-left"
                        >
                          <p className="font-display text-[15.5px] font-semibold text-[var(--ink-primary)]">{bm.label}</p>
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
                  <div className="flex flex-col gap-2 rounded-[18px] bg-[var(--surface-sunken)] p-3">
                    <input
                      type="text"
                      value={charName}
                      onChange={(e) => setCharName(e.target.value)}
                      placeholder="Character name..."
                      className="h-9 rounded-full bg-[var(--surface-elevated)] px-3.5 text-[13px] text-[var(--ink-primary)] focus:outline-none"
                    />
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={charNote}
                        onChange={(e) => setCharNote(e.target.value)}
                        placeholder="Role or reminder..."
                        className="h-9 min-w-0 flex-1 rounded-full bg-[var(--surface-elevated)] px-3.5 text-[13px] text-[var(--ink-primary)] focus:outline-none"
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
                    <p className="py-10 text-center text-[13px] text-[var(--ink-secondary)]">Track story characters and notes here.</p>
                  ) : (
                    characters.map((ch) => (
                      <div key={ch.id} className="paper-card flex items-start justify-between gap-2 rounded-[16px] p-3.5">
                        <div>
                          <p className="font-display text-[16px] font-semibold text-[var(--ink-primary)]">{ch.name}</p>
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

        {/* Audio Studio (5-Band SVG Curve EQ + Speed Ruler + Volume Boost + Spring Toggles) */}
        {activeSheet === 'eq' && (
          <div className="no-scrollbar flex flex-col gap-4 overflow-y-auto pb-2">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-[24px] font-semibold text-[var(--ink-primary)]">Audio Studio</h2>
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

            <StudioEqualizer
              bands={effects.bands}
              presetId={effects.presetId}
              onSelectPreset={(id) => applyEqPreset(id)}
              onChangeBand={(idx, db) => {
                const nextBands = [...effects.bands] as [number, number, number, number, number];
                nextBands[idx] = db;
                setEffects({ presetId: 'custom', bands: nextBands });
              }}
            />

            <SpeedRuler
              speed={playbackSpeed}
              remainingMs={Math.max(0, durationMs - positionMs)}
              onChange={(sp) => setSpeed(sp)}
            />

            <div className="paper-card flex flex-col gap-2 rounded-[20px] p-3.5">
              <div className="flex items-center justify-between">
                <span className="text-[13px] font-semibold text-[var(--ink-primary)]">Volume Boost</span>
                <span className="font-mono-num text-[12px] font-semibold text-[var(--accent)]">
                  +{effects.volumeBoostDb} dB · Safe limiter
                </span>
              </div>
              <div className="relative flex h-6 items-center">
                <div className="h-[5px] w-full overflow-hidden rounded-full bg-[var(--surface-sunken)]">
                  <div className="h-full rounded-full bg-[var(--accent)]" style={{ width: `${(effects.volumeBoostDb / 15) * 100}%` }} />
                </div>
                <input
                  type="range"
                  min={0}
                  max={15}
                  step={1}
                  value={effects.volumeBoostDb}
                  onChange={(e) => setEffects({ volumeBoostDb: Number(e.target.value) })}
                  className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                  aria-label="Volume boost dB"
                />
                <div
                  className="pointer-events-none absolute h-[18px] w-[18px] -translate-x-1/2 rounded-full border-2 border-[var(--accent)] bg-[var(--surface-elevated)] shadow-md"
                  style={{ left: `${(effects.volumeBoostDb / 15) * 100}%` }}
                />
              </div>
            </div>

            <div className="paper-card flex flex-col gap-2 rounded-[20px] p-3.5">
              <span className="text-[13px] font-semibold text-[var(--ink-primary)]">Skip Silence</span>
              <div className="flex rounded-full bg-[var(--surface-sunken)] p-1">
                {(['off', 'gentle', 'normal', 'aggressive'] as SkipSilenceLevel[]).map((lvl) => (
                  <button
                    key={lvl}
                    type="button"
                    onClick={() => setEffects({ skipSilence: lvl })}
                    className={`h-8 flex-1 rounded-full text-[11.5px] font-semibold capitalize transition ${
                      effects.skipSilence === lvl
                        ? 'bg-[var(--surface-elevated)] text-[var(--ink-primary)] shadow-sm'
                        : 'text-[var(--ink-secondary)]'
                    }`}
                  >
                    {lvl}
                  </button>
                ))}
              </div>
            </div>

            <div className="paper-card flex flex-col divide-y divide-[var(--hairline)] rounded-[20px] px-4">
              <div className="flex items-center justify-between py-3.5">
                <div>
                  <p className="text-[13.5px] font-semibold text-[var(--ink-primary)]">Smart Auto-Rewind</p>
                  <p className="text-[11.5px] text-[var(--ink-secondary)]">3s / 10s / 30s based on pause gap</p>
                </div>
                <VibeToggle
                  checked={effects.autoRewindEnabled}
                  onChange={(v) => setEffects({ autoRewindEnabled: v })}
                  label="Toggle smart auto-rewind"
                />
              </div>
              <div className="flex items-center justify-between py-3.5">
                <div>
                  <p className="text-[13.5px] font-semibold text-[var(--ink-primary)]">Shake to Reset Sleep</p>
                  <p className="text-[11.5px] text-[var(--ink-secondary)]">Active only during timer / grace</p>
                </div>
                <VibeToggle
                  checked={effects.shakeToResetSleep}
                  onChange={(v) => setEffects({ shakeToResetSleep: v })}
                  label="Toggle shake to reset sleep timer"
                />
              </div>
            </div>
          </div>
        )}

        {/* Circular Arc Sleep Timer Dial */}
        {activeSheet === 'sleep' && (
          <div className="flex flex-col gap-3 pb-2">
            <h2 className="font-display text-center text-[24px] font-semibold text-[var(--ink-primary)]">Sleep Timer</h2>
            <SleepArcDial
              active={sleep.active}
              mode={sleep.mode}
              remainingSec={sleep.remainingSec}
              onPickMinutes={(min) => {
                startSleepTimer(min);
                setActiveSheet(null);
              }}
              onPickEndOfChapter={() => {
                startSleepTimer('end_of_chapter');
                setActiveSheet(null);
              }}
              onCancel={() => {
                cancelSleepTimer();
                setActiveSheet(null);
              }}
            />
          </div>
        )}
      </motion.div>
    </div>
  );
}
