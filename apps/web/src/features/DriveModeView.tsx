import { formatTimecode } from '@vibeaudio/core';
import { Bookmark, Pause, Play, RotateCcw, RotateCw, Undo2, X } from 'lucide-react';
import { useVibeStore } from '../stores/useVibeStore.ts';

export function DriveModeView() {
  const {
    currentBook,
    currentChapterIndex,
    isPlaying,
    positionMs,
    durationMs,
    effects,
    lastUndoAvailable,
    setDriveModeOpen,
    togglePlayPause,
    skipBy,
    addBookmark,
    undoLastJump
  } = useVibeStore();

  if (!currentBook) return null;
  const remainingMs = Math.max(0, durationMs - positionMs);

  return (
    <div
      className="fixed inset-0 z-[70] flex flex-col justify-between bg-[#151312] px-5 text-[#F2ECE4]"
      style={{
        paddingTop: 'calc(20px + var(--safe-top))',
        paddingBottom: 'calc(24px + var(--safe-bottom))'
      }}
    >
      <header className="text-center">
        <p className="text-[11px] font-bold tracking-[0.16em] text-[#E2924C] uppercase">Drive Mode</p>
        <h1 className="font-display mt-1 line-clamp-1 text-[26px] font-semibold">{currentBook.title}</h1>
        <p className="font-mono-num mt-1 text-[13px] text-[#A89F96]">
          Ch {currentChapterIndex + 1} · -{formatTimecode(remainingMs)} left
        </p>
      </header>

      <div className="flex flex-col items-center gap-6">
        <button
          type="button"
          onClick={() => togglePlayPause()}
          className="flex h-[132px] w-[132px] items-center justify-center rounded-full bg-[#E2924C] text-[#1B1714] shadow-[0_18px_48px_rgba(226,146,76,0.34)] transition active:scale-92"
          aria-label={isPlaying ? 'Pause' : 'Play'}
        >
          {isPlaying ? <Pause className="h-14 w-14 fill-current" /> : <Play className="ml-2 h-14 w-14 fill-current" />}
        </button>

        <div className="grid w-full max-w-[400px] grid-cols-2 gap-4">
          <button
            type="button"
            onClick={() => skipBy(-effects.skipBackSec)}
            className="flex h-[112px] flex-col items-center justify-center gap-1 rounded-[24px] border border-white/10 bg-[#1F1C1A] active:scale-95"
          >
            <RotateCcw className="h-9 w-9 text-[#E2924C]" />
            <span className="font-mono-num text-[18px] font-semibold">-{effects.skipBackSec}s</span>
          </button>
          <button
            type="button"
            onClick={() => skipBy(effects.skipForwardSec)}
            className="flex h-[112px] flex-col items-center justify-center gap-1 rounded-[24px] border border-white/10 bg-[#1F1C1A] active:scale-95"
          >
            <RotateCw className="h-9 w-9 text-[#E2924C]" />
            <span className="font-mono-num text-[18px] font-semibold">+{effects.skipForwardSec}s</span>
          </button>
        </div>

        <div className="grid w-full max-w-[400px] grid-cols-2 gap-4">
          <button
            type="button"
            onClick={() => addBookmark('Drive mark')}
            className="flex h-[68px] items-center justify-center gap-2 rounded-[20px] border border-white/10 bg-[#1F1C1A] text-[15px] font-semibold active:scale-95"
          >
            <Bookmark className="h-5 w-5 text-[#E2924C]" /> Bookmark
          </button>
          <button
            type="button"
            onClick={() => undoLastJump()}
            disabled={!lastUndoAvailable}
            className="flex h-[68px] items-center justify-center gap-2 rounded-[20px] border border-white/10 bg-[#1F1C1A] text-[15px] font-semibold active:scale-95 disabled:opacity-40"
          >
            <Undo2 className="h-5 w-5" /> Undo
          </button>
        </div>
      </div>

      <button
        type="button"
        onClick={() => setDriveModeOpen(false)}
        className="mx-auto inline-flex h-12 items-center gap-2 rounded-full border border-white/15 bg-[#2A2623] px-7 text-[14px] font-semibold"
      >
        <X className="h-4 w-4" /> Exit Drive Mode
      </button>
    </div>
  );
}
