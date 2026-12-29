import { formatTimecode } from '@vibeaudio/core';
import { motion } from 'framer-motion';
import {
  Bookmark,
  Car,
  ChevronDown,
  Download,
  Gauge,
  Moon,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  SkipBack,
  SkipForward,
  Sliders,
  Undo2,
  Users
} from 'lucide-react';
import { buildFallbackCoverSvg } from '../domain/cover-palette.ts';
import { useVibeStore } from '../stores/useVibeStore.ts';

export function NowPlayingView() {
  const {
    currentBook,
    currentChapterIndex,
    isPlaying,
    positionMs,
    durationMs,
    playbackSpeed,
    effects,
    sleep,
    ambientGlow,
    resolvedTheme,
    offlineMap,
    lastUndoAvailable,
    setPlayerOpen,
    setDriveModeOpen,
    setActiveSheet,
    togglePlayPause,
    seekTo,
    skipBy,
    changeChapter,
    setSpeed,
    addBookmark,
    undoLastJump,
    downloadChapter
  } = useVibeStore();

  if (!currentBook) return null;

  const ch = currentBook.chapters[currentChapterIndex];
  const remainingMs = Math.max(0, durationMs - positionMs);
  const progressPct = durationMs > 0 ? Math.min(100, (positionMs / durationMs) * 100) : 0;
  const coverSrc = currentBook.cover || buildFallbackCoverSvg(currentBook.title, currentBook.author);
  const offState = offlineMap[`${currentBook.bookId}:${currentChapterIndex}`];

  const cycleSpeed = () => {
    const steps = [0.75, 1.0, 1.25, 1.5, 1.75, 2.0, 2.5, 3.0];
    const idx = steps.findIndex((s) => Math.abs(s - playbackSpeed) < 0.05);
    const next = steps[(idx + 1) % steps.length];
    setSpeed(next).catch(() => {});
  };

  return (
    <motion.div
      initial={{ y: '100%' }}
      animate={{ y: 0 }}
      exit={{ y: '100%' }}
      transition={{ type: 'spring', stiffness: 320, damping: 34 }}
      className="fixed inset-0 z-50 flex flex-col justify-between overflow-y-auto bg-[var(--canvas)] px-5 pb-6"
      style={{
        paddingTop: 'calc(12px + var(--safe-top))',
        paddingBottom: 'calc(20px + var(--safe-bottom))',
        backgroundImage: `radial-gradient(circle at 50% 22%, ${
          resolvedTheme === 'dark' ? ambientGlow.dark : ambientGlow.light
        }, transparent 62%)`
      }}
    >
      {/* Header */}
      <header className="mx-auto flex w-full max-w-[440px] items-center justify-between">
        <button
          type="button"
          onClick={() => setPlayerOpen(false)}
          className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--surface-sunken)]/70 text-[var(--ink-primary)] backdrop-blur-md transition active:scale-90"
          aria-label="Close player"
        >
          <ChevronDown className="h-5 w-5" />
        </button>
        <div className="text-center">
          <p className="text-[10.5px] font-bold tracking-[0.14em] text-[var(--ink-tertiary)] uppercase">
            Chapter {currentChapterIndex + 1} of {currentBook.chapters.length}
          </p>
          <p className="font-mono-num text-[11px] font-medium text-[var(--ink-secondary)]">
            {currentBook.sourceKind === 'local' ? 'On Phone · Local' : offState?.status === 'downloaded' ? 'Downloaded Offline' : 'Streaming'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => downloadChapter(currentBook, currentChapterIndex)}
          disabled={currentBook.sourceKind === 'local' || offState?.status === 'downloaded'}
          className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--surface-sunken)]/70 text-[var(--ink-primary)] backdrop-blur-md disabled:opacity-40"
          aria-label="Download chapter offline"
        >
          <Download className="h-4.5 w-4.5" />
        </button>
      </header>

      {/* Center cover + title */}
      <div className="mx-auto my-4 flex w-full max-w-[440px] flex-col items-center">
        <div className="relative aspect-[2/3] w-[min(62vw,236px)] overflow-hidden rounded-[18px] cover-jacket">
          <img
            src={coverSrc}
            alt={currentBook.title}
            className="h-full w-full object-cover"
            onError={(e) => {
              const img = e.currentTarget;
              if (!img.src.startsWith('data:')) img.src = buildFallbackCoverSvg(currentBook.title, currentBook.author);
            }}
          />
        </div>

        <div className="mt-6 w-full text-center">
          <h1 className="font-display line-clamp-2 text-[28px] leading-[1.12] font-semibold text-[var(--ink-primary)]">
            {currentBook.title}
          </h1>
          <p className="mt-1 text-[14px] font-medium text-[var(--ink-secondary)]">{currentBook.author}</p>
          <p className="mt-1 truncate text-[12.5px] font-medium text-[var(--accent)]">{ch?.name}</p>
        </div>
      </div>

      {/* Scrubber & main transport deck */}
      <div className="mx-auto flex w-full max-w-[440px] flex-col gap-5">
        <div className="flex flex-col gap-1.5">
          <div className="relative flex h-6 items-center">
            <div className="h-[5px] w-full overflow-hidden rounded-full bg-[var(--surface-sunken)]">
              <div className="h-full rounded-full bg-[var(--accent)]" style={{ width: `${progressPct}%` }} />
            </div>
            <input
              type="range"
              min={0}
              max={Math.max(1, Math.round(durationMs))}
              value={Math.min(Math.round(durationMs), Math.round(positionMs))}
              onChange={(e) => seekTo(Number(e.target.value), true)}
              className="vibe-range absolute inset-0 h-full w-full opacity-100"
              aria-label="Seek audio position"
            />
          </div>
          <div className="font-mono-num flex justify-between text-[12px] font-medium text-[var(--ink-tertiary)]">
            <span>{formatTimecode(positionMs)}</span>
            <span>-{formatTimecode(remainingMs)}</span>
          </div>
        </div>

        {/* Transport buttons */}
        <div className="flex items-center justify-between px-2">
          <button
            type="button"
            onClick={() => changeChapter(currentChapterIndex - 1, true)}
            disabled={currentChapterIndex === 0}
            className="flex h-11 w-11 items-center justify-center rounded-full text-[var(--ink-secondary)] transition active:scale-90 disabled:opacity-30"
            aria-label="Previous chapter"
          >
            <SkipBack className="h-6 w-6" />
          </button>
          <button
            type="button"
            onClick={() => skipBy(-effects.skipBackSec)}
            className="relative flex h-13 w-13 flex-col items-center justify-center rounded-full text-[var(--ink-primary)] transition active:scale-90"
            aria-label={`Rewind ${effects.skipBackSec} seconds`}
          >
            <RotateCcw className="h-6 w-6" />
            <span className="font-mono-num text-[9.5px] font-semibold">{effects.skipBackSec}</span>
          </button>
          <button
            type="button"
            onClick={() => togglePlayPause()}
            className="flex h-[74px] w-[74px] items-center justify-center rounded-full bg-[var(--accent)] text-[var(--accent-ink)] shadow-[0_14px_34px_var(--accent-glow)] transition active:scale-92"
            aria-label={isPlaying ? 'Pause playback' : 'Start playback'}
          >
            {isPlaying ? <Pause className="h-8 w-8 fill-current" /> : <Play className="ml-1 h-8 w-8 fill-current" />}
          </button>
          <button
            type="button"
            onClick={() => skipBy(effects.skipForwardSec)}
            className="relative flex h-13 w-13 flex-col items-center justify-center rounded-full text-[var(--ink-primary)] transition active:scale-90"
            aria-label={`Forward ${effects.skipForwardSec} seconds`}
          >
            <RotateCw className="h-6 w-6" />
            <span className="font-mono-num text-[9.5px] font-semibold">{effects.skipForwardSec}</span>
          </button>
          <button
            type="button"
            onClick={() => changeChapter(currentChapterIndex + 1, true)}
            disabled={currentChapterIndex >= currentBook.chapters.length - 1}
            className="flex h-11 w-11 items-center justify-center rounded-full text-[var(--ink-secondary)] transition active:scale-90 disabled:opacity-30"
            aria-label="Next chapter"
          >
            <SkipForward className="h-6 w-6" />
          </button>
        </div>

        {/* Liquid Glass quick utility strip */}
        <div className="no-scrollbar -mx-5 flex gap-2 overflow-x-auto px-5 py-1">
          <button
            type="button"
            onClick={cycleSpeed}
            className="liquid-glass flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-[12px] font-semibold text-[var(--ink-primary)]"
          >
            <Gauge className="h-3.5 w-3.5 text-[var(--accent)]" />
            <span className="font-mono-num">{playbackSpeed.toFixed(2).replace(/\.00$/, '')}x</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveSheet('sleep')}
            className={`liquid-glass flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-[12px] font-semibold ${
              sleep.active ? 'text-[var(--accent)]' : 'text-[var(--ink-primary)]'
            }`}
          >
            <Moon className="h-3.5 w-3.5" />
            <span className="font-mono-num">
              {sleep.active ? (sleep.mode === 'end_of_chapter' ? 'End Ch' : `${Math.ceil(sleep.remainingSec / 60)}m`) : 'Sleep'}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setActiveSheet('eq')}
            className="liquid-glass flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-[12px] font-semibold text-[var(--ink-primary)]"
          >
            <Sliders className="h-3.5 w-3.5 text-[var(--accent)]" /> EQ
          </button>
          <button
            type="button"
            onClick={() => addBookmark()}
            className="liquid-glass flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-[12px] font-semibold text-[var(--ink-primary)]"
          >
            <Bookmark className="h-3.5 w-3.5" /> Mark
          </button>
          <button
            type="button"
            onClick={() => undoLastJump()}
            disabled={!lastUndoAvailable}
            className="liquid-glass flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-[12px] font-semibold text-[var(--ink-primary)] disabled:opacity-40"
          >
            <Undo2 className="h-3.5 w-3.5" /> Undo
          </button>
          <button
            type="button"
            onClick={() => setActiveSheet('characters')}
            className="liquid-glass flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-[12px] font-semibold text-[var(--ink-primary)]"
          >
            <Users className="h-3.5 w-3.5" /> Cast
          </button>
          <button
            type="button"
            onClick={() => setDriveModeOpen(true)}
            className="liquid-glass flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-[12px] font-semibold text-[var(--ink-primary)]"
          >
            <Car className="h-3.5 w-3.5" /> Drive
          </button>
        </div>

        {/* Bottom peek triggers for Chapters / Bookmarks / Characters */}
        <div className="grid grid-cols-3 gap-2 pt-1">
          {(['chapters', 'bookmarks', 'characters'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setActiveSheet(tab)}
              className="paper-card h-10 rounded-full text-[12px] font-semibold capitalize text-[var(--ink-secondary)] transition active:scale-95"
            >
              {tab}
            </button>
          ))}
        </div>
      </div>
    </motion.div>
  );
}
