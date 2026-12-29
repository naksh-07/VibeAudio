import { motion } from 'framer-motion';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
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
import { AuroraBackdrop } from '../components/AuroraBackdrop.tsx';
import { HardcoverJacket } from '../components/HardcoverJacket.tsx';
import { RulerScrubber } from '../components/RulerScrubber.tsx';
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
  const offState = offlineMap[`${currentBook.bookId}:${currentChapterIndex}`];

  const cycleSpeed = () => {
    Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
    const steps = [0.75, 1.0, 1.25, 1.5, 1.75, 2.0, 2.5, 3.0];
    const idx = steps.findIndex((s) => Math.abs(s - playbackSpeed) < 0.05);
    setSpeed(steps[(idx + 1) % steps.length]).catch(() => {});
  };

  return (
    <motion.div
      layoutId="va-player-surface"
      initial={{ opacity: 0.9, y: '18%' }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: '100%' }}
      transition={{ type: 'spring', stiffness: 310, damping: 32, mass: 0.9 }}
      drag="y"
      dragConstraints={{ top: 0, bottom: 0 }}
      dragElastic={{ top: 0, bottom: 0.45 }}
      onDragEnd={(_, info) => {
        if (info.offset.y > 110 || info.velocity.y > 650) {
          Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
          setPlayerOpen(false);
        }
      }}
      className="fixed inset-0 z-50 flex flex-col justify-between overflow-hidden bg-[var(--canvas)] px-6"
      style={{
        paddingTop: 'calc(10px + var(--safe-top))',
        paddingBottom: 'calc(18px + var(--safe-bottom))'
      }}
    >
      {/* Apple Music 3-Blob Drifting Cover-Art Aurora */}
      <AuroraBackdrop coverUrl={currentBook.cover} theme={resolvedTheme} />

      {/* Drag pill + Minimal Header */}
      <div className="relative z-10 mx-auto w-full max-w-[440px]">
        <div className="mx-auto mb-3 h-[4px] w-10 rounded-full bg-[var(--ink-tertiary)]/35" />
        <header className="flex items-center justify-between">
          <button
            type="button"
            onClick={() => setPlayerOpen(false)}
            className="liquid-glass flex h-9 w-9 items-center justify-center rounded-full text-[var(--ink-primary)] transition active:scale-90"
            aria-label="Close player"
          >
            <ChevronDown className="h-5 w-5" />
          </button>
          <div className="text-center">
            <p className="text-[10px] font-bold tracking-[0.18em] text-[var(--ink-tertiary)] uppercase">
              {currentBook.sourceKind === 'local'
                ? 'On Device · Local'
                : offState?.status === 'downloaded'
                  ? 'Downloaded Offline'
                  : 'Now Listening'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => downloadChapter(currentBook, currentChapterIndex)}
            disabled={currentBook.sourceKind === 'local' || offState?.status === 'downloaded'}
            className="liquid-glass flex h-9 w-9 items-center justify-center rounded-full text-[var(--ink-primary)] disabled:opacity-40"
            aria-label="Download chapter offline"
          >
            <Download className="h-4 w-4" />
          </button>
        </header>
      </div>

      {/* Centered 3D Hardcover Jacket + Editorial Metadata */}
      <div className="relative z-10 mx-auto my-2 flex w-full max-w-[440px] flex-col items-center">
        <motion.div
          animate={{ scale: isPlaying ? 1 : 0.94 }}
          transition={{ type: 'spring', stiffness: 260, damping: 24 }}
        >
          <HardcoverJacket
            layoutId="va-player-cover"
            src={currentBook.cover}
            title={currentBook.title}
            author={currentBook.author}
            size="player"
            isLocal={currentBook.sourceKind === 'local'}
          />
        </motion.div>

        <div className="mt-7 w-full text-left">
          <p className="truncate text-[11px] font-bold tracking-[0.14em] text-[var(--accent)] uppercase">
            {ch?.name || `Chapter ${currentChapterIndex + 1}`}
          </p>
          <motion.h1
            layoutId="va-player-title"
            className="font-display mt-1 line-clamp-2 text-[30px] leading-[1.06] font-semibold text-[var(--ink-primary)]"
          >
            {currentBook.title}
          </motion.h1>
          <p className="font-display mt-0.5 text-[15px] italic text-[var(--ink-secondary)]">
            {currentBook.author}
          </p>
        </div>
      </div>

      {/* Ruler Scrubber + Tactile Transport Deck */}
      <div className="relative z-10 mx-auto flex w-full max-w-[440px] flex-col gap-5">
        <RulerScrubber
          positionMs={positionMs}
          durationMs={durationMs}
          playbackSpeed={playbackSpeed}
          chapterCount={currentBook.chapters.length}
          chapterIndex={currentChapterIndex}
          onSeek={(ms) => seekTo(ms, true)}
        />

        {/* Sculpted Transport */}
        <div className="flex items-center justify-between px-1">
          <button
            type="button"
            onClick={() => {
              Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
              changeChapter(currentChapterIndex - 1, true);
            }}
            disabled={currentChapterIndex === 0}
            className="flex h-11 w-11 items-center justify-center rounded-full text-[var(--ink-secondary)] transition active:scale-90 disabled:opacity-30"
            aria-label="Previous chapter"
          >
            <SkipBack className="h-6 w-6" />
          </button>

          <button
            type="button"
            onClick={() => {
              Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
              skipBy(-effects.skipBackSec);
            }}
            className="flex h-13 w-13 flex-col items-center justify-center rounded-full text-[var(--ink-primary)] transition active:scale-88"
            aria-label={`Rewind ${effects.skipBackSec} seconds`}
          >
            <RotateCcw className="h-6 w-6" />
            <span className="font-mono-num text-[9.5px] font-semibold">{effects.skipBackSec}</span>
          </button>

          <div className="relative flex items-center justify-center">
            {isPlaying && (
              <span
                aria-hidden="true"
                className="play-halo-active pointer-events-none absolute h-[92px] w-[92px] rounded-full bg-[var(--accent-glow)] blur-md"
              />
            )}
            <button
              type="button"
              onClick={() => {
                Haptics.impact({ style: ImpactStyle.Medium }).catch(() => {});
                togglePlayPause();
              }}
              className="relative flex h-[76px] w-[76px] items-center justify-center rounded-full text-[var(--accent-ink)] shadow-[0_16px_38px_var(--accent-glow)] transition active:scale-92"
              style={{
                background: 'linear-gradient(145deg, var(--accent-2) 0%, var(--accent) 68%)'
              }}
              aria-label={isPlaying ? 'Pause playback' : 'Start playback'}
            >
              {isPlaying ? <Pause className="h-8 w-8 fill-current" /> : <Play className="ml-1 h-8 w-8 fill-current" />}
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
              skipBy(effects.skipForwardSec);
            }}
            className="flex h-13 w-13 flex-col items-center justify-center rounded-full text-[var(--ink-primary)] transition active:scale-88"
            aria-label={`Forward ${effects.skipForwardSec} seconds`}
          >
            <RotateCw className="h-6 w-6" />
            <span className="font-mono-num text-[9.5px] font-semibold">{effects.skipForwardSec}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
              changeChapter(currentChapterIndex + 1, true);
            }}
            disabled={currentChapterIndex >= currentBook.chapters.length - 1}
            className="flex h-11 w-11 items-center justify-center rounded-full text-[var(--ink-secondary)] transition active:scale-90 disabled:opacity-30"
            aria-label="Next chapter"
          >
            <SkipForward className="h-6 w-6" />
          </button>
        </div>

        {/* Liquid Glass Utility Pill Strip */}
        <div className="no-scrollbar -mx-6 flex gap-2 overflow-x-auto px-6 py-0.5">
          <button
            type="button"
            onClick={cycleSpeed}
            className="liquid-glass flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-[12px] font-semibold text-[var(--ink-primary)]"
          >
            <Gauge className="h-3.5 w-3.5 text-[var(--accent)]" />
            <span className="font-mono-num">{playbackSpeed.toFixed(2).replace(/\.00$/, '')}×</span>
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
            <Sliders className="h-3.5 w-3.5 text-[var(--accent)]" /> Studio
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
            className="liquid-glass flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-[12px] font-semibold text-[var(--ink-primary)] disabled:opacity-35"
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

        {/* Hairline Peek Row */}
        <div className="flex items-center justify-around border-t border-[var(--hairline)] pt-2.5">
          {(['chapters', 'bookmarks', 'characters'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setActiveSheet(tab)}
              className="text-[11px] font-bold tracking-[0.14em] text-[var(--ink-secondary)] uppercase transition active:text-[var(--accent)]"
            >
              {tab}
            </button>
          ))}
        </div>
      </div>
    </motion.div>
  );
}
