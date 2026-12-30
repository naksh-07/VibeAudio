import { useEffect, useRef, useState } from 'react';
import { motion, useDragControls } from 'framer-motion';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { findActiveCue } from '@vibeaudio/core';
import {
  Bookmark,
  BookOpen,
  Captions,
  Car,
  ChevronDown,
  History,
  Lock,
  Moon,
  MoreHorizontal,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  SkipBack,
  SkipForward,
  Sparkles,
  Unlock
} from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { AuroraBackdrop } from '../components/AuroraBackdrop.tsx';
import { HardcoverJacket } from '../components/HardcoverJacket.tsx';
import { RulerScrubber } from '../components/RulerScrubber.tsx';
import { useSyncClock } from '../hooks/useSyncClock.ts';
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
    controlsLocked,
    readoutMode,
    subtitleOverlayOpen,
    syncNudgeMs,
    bookmarksMap,
    bookRulesMap,
    progressMap,
    subtitleMap,
    lastAutoRewindFeedback,
    setPlayerOpen,
    setDriveModeOpen,
    setReaderOpen,
    openSheet,
    openBookDetails,
    setControlsLocked,
    cycleReadoutMode,
    setSubtitleOverlayOpen,
    setSyncNudgeMs,
    setFastSyncPolling,
    switchAudioLanguage,
    togglePlayPause,
    seekTo,
    setScrubbingMode,
    skipBy,
    changeChapter,
    addBookmark,
    undoAutoRewind
  } = useVibeStore(
    useShallow((s) => ({
      currentBook: s.currentBook,
      currentChapterIndex: s.currentChapterIndex,
      isPlaying: s.isPlaying,
      positionMs: s.positionMs,
      durationMs: s.durationMs,
      playbackSpeed: s.playbackSpeed,
      effects: s.effects,
      sleep: s.sleep,
      resolvedTheme: s.resolvedTheme,
      controlsLocked: s.controlsLocked,
      readoutMode: s.readoutMode,
      subtitleOverlayOpen: s.subtitleOverlayOpen,
      syncNudgeMs: s.syncNudgeMs,
      bookmarksMap: s.bookmarksMap,
      bookRulesMap: s.bookRulesMap,
      progressMap: s.progressMap,
      subtitleMap: s.subtitleMap,
      lastAutoRewindFeedback: s.lastAutoRewindFeedback,
      setPlayerOpen: s.setPlayerOpen,
      setDriveModeOpen: s.setDriveModeOpen,
      setReaderOpen: s.setReaderOpen,
      openSheet: s.openSheet,
      openBookDetails: s.openBookDetails,
      setControlsLocked: s.setControlsLocked,
      cycleReadoutMode: s.cycleReadoutMode,
      setSubtitleOverlayOpen: s.setSubtitleOverlayOpen,
      setSyncNudgeMs: s.setSyncNudgeMs,
      setFastSyncPolling: s.setFastSyncPolling,
      switchAudioLanguage: s.switchAudioLanguage,
      togglePlayPause: s.togglePlayPause,
      seekTo: s.seekTo,
      setScrubbingMode: s.setScrubbingMode,
      skipBy: s.skipBy,
      changeChapter: s.changeChapter,
      addBookmark: s.addBookmark,
      undoAutoRewind: s.undoAutoRewind
    }))
  );

  const rewTimer = useRef<number | null>(null);
  const rewFired = useRef(false);
  const rewActive = useRef(false);
  const rewStart = useRef<{ x: number; y: number } | null>(null);
  const fwdTimer = useRef<number | null>(null);
  const fwdFired = useRef(false);
  const fwdActive = useRef(false);
  const fwdStart = useRef<{ x: number; y: number } | null>(null);
  const markTimer = useRef<number | null>(null);
  const markFired = useRef(false);
  const markActive = useRef(false);
  const markStart = useRef<{ x: number; y: number } | null>(null);
  const ccTimer = useRef<number | null>(null);
  const ccFired = useRef(false);
  const ccActive = useRef(false);
  const ccStart = useRef<{ x: number; y: number } | null>(null);
  const heroScrollRef = useRef<HTMLDivElement>(null);
  const dragControls = useDragControls();
  const [scrubbing, setScrubbing] = useState(false);
  const syncPosMs = useSyncClock(subtitleOverlayOpen);

  useEffect(() => {
    setFastSyncPolling(subtitleOverlayOpen);
    return () => {
      setFastSyncPolling(false);
    };
  }, [subtitleOverlayOpen, setFastSyncPolling]);

  useEffect(() => {
    return () => {
      if (rewTimer.current !== null) window.clearTimeout(rewTimer.current);
      if (fwdTimer.current !== null) window.clearTimeout(fwdTimer.current);
      if (markTimer.current !== null) window.clearTimeout(markTimer.current);
      if (ccTimer.current !== null) window.clearTimeout(ccTimer.current);
    };
  }, []);

  if (!currentBook) return null;

  const ch = currentBook.chapters[currentChapterIndex];
  const rules = bookRulesMap[currentBook.bookId];
  const chapterBookmarks = (bookmarksMap[currentBook.bookId] || [])
    .filter((b) => b.chapterIndex === currentChapterIndex)
    .map((b) => b.positionMs);
  const subTrack = subtitleMap[`${currentBook.bookId}:${currentChapterIndex}`];
  const cues = subTrack?.cues ?? [];
  const subLangLabel = subTrack?.lang && subTrack.lang !== 'auto' ? `CC · ${subTrack.lang.toUpperCase()}` : 'CC';
  const activeCue = cues.length > 0 ? findActiveCue(cues, subtitleOverlayOpen ? syncPosMs : positionMs) : null;
  const savedLang = progressMap[currentBook.bookId]?.activeAudioLang;
  const isAudioEn = savedLang
    ? savedLang === 'en'
    : Boolean(currentBook.chaptersEn?.length && currentBook.chapters[0]?.url === currentBook.chaptersEn[0]?.url);
  const hasAllChapterDurs = currentBook.chapters.length > 0 && currentBook.chapters.every((c) => (c.durationMs ?? 0) > 0);
  const bookTotalMs = hasAllChapterDurs
    ? currentBook.chapters.reduce((sum, c) => sum + (c.durationMs ?? 0), 0)
    : undefined;
  const bookElapsedMs = hasAllChapterDurs
    ? currentBook.chapters.slice(0, currentChapterIndex).reduce((sum, c) => sum + (c.durationMs ?? 0), 0) + positionMs
    : undefined;

  const makeHoldHandlers = (
    timerRef: React.MutableRefObject<number | null>,
    firedRef: React.MutableRefObject<boolean>,
    activeRef: React.MutableRefObject<boolean>,
    startRef: React.MutableRefObject<{ x: number; y: number } | null>,
    onTap: () => void,
    onHold: () => void
  ) => ({
    onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
      if (controlsLocked) return;
      activeRef.current = true;
      firedRef.current = false;
      startRef.current = { x: e.clientX, y: e.clientY };
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => {
        if (!activeRef.current) return;
        firedRef.current = true;
        Haptics.impact({ style: ImpactStyle.Medium }).catch(() => {});
        onHold();
      }, 480);
    },
    onPointerMove: (e: React.PointerEvent<HTMLButtonElement>) => {
      if (!activeRef.current || !startRef.current) return;
      const dx = e.clientX - startRef.current.x;
      const dy = e.clientY - startRef.current.y;
      if (Math.hypot(dx, dy) > 12) {
        activeRef.current = false;
        startRef.current = null;
        if (timerRef.current !== null) {
          window.clearTimeout(timerRef.current);
          timerRef.current = null;
        }
      }
    },
    onPointerUp: () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      startRef.current = null;
      if (!activeRef.current) return;
      activeRef.current = false;
      if (!controlsLocked && !firedRef.current) {
        Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
        onTap();
      }
    },
    onPointerCancel: () => {
      activeRef.current = false;
      startRef.current = null;
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    },
    onPointerLeave: () => {
      activeRef.current = false;
      startRef.current = null;
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    },
    onKeyDown: (e: React.KeyboardEvent<HTMLButtonElement>) => {
      if (controlsLocked || e.repeat) return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        onTap();
      }
    }
  });

  const rewHandlers = makeHoldHandlers(rewTimer, rewFired, rewActive, rewStart, () => skipBy(-effects.skipBackSec), () => skipBy(-effects.skipBigBackSec));
  const fwdHandlers = makeHoldHandlers(fwdTimer, fwdFired, fwdActive, fwdStart, () => skipBy(effects.skipForwardSec), () => skipBy(effects.skipBigForwardSec));
  const markHandlers = makeHoldHandlers(markTimer, markFired, markActive, markStart, () => { void addBookmark(); }, () => openSheet('mark', 'bookmark'));
  const ccHandlers = makeHoldHandlers(
    ccTimer,
    ccFired,
    ccActive,
    ccStart,
    () => setSubtitleOverlayOpen(!subtitleOverlayOpen),
    () => openSheet('subai', 'transcript')
  );

  return (
    <motion.div
      role="dialog"
      aria-modal="true"
      aria-label="Now Playing"
      layoutId="va-player-surface"
      initial={{ opacity: 0.9, y: '18%' }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: '100%' }}
      transition={{ type: 'spring', stiffness: 310, damping: 32, mass: 0.9 }}
      drag={scrubbing ? false : 'y'}
      dragControls={dragControls}
      dragListener={false}
      dragConstraints={{ top: 0, bottom: 0 }}
      dragElastic={{ top: 0, bottom: 0.45 }}
      onDragEnd={(_, info) => {
        if (info.offset.y > 110 || info.velocity.y > 650) {
          Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
          setPlayerOpen(false);
        }
      }}
      className="fixed inset-0 z-50 flex flex-col bg-[var(--canvas)] px-5"
      style={{
        paddingTop: 'calc(10px + var(--safe-top))',
        paddingBottom: 'calc(14px + var(--safe-bottom))'
      }}
    >
      {resolvedTheme !== 'amoled' && (
        <AuroraBackdrop
          coverUrl={currentBook.cover}
          theme={resolvedTheme === 'light' ? 'light' : 'dark'}
          paused={!isPlaying}
        />
      )}

      {/* Minimal Top Bar */}
      <div
        className="relative z-10 mx-auto w-full max-w-[440px] shrink-0 touch-none"
        onPointerDown={(e) => {
          if (!scrubbing && !(e.target as HTMLElement).closest('button')) {
            dragControls.start(e);
          }
        }}
      >
        <div className="mx-auto mb-2.5 h-[4px] w-10 rounded-full bg-[var(--ink-tertiary)]/35" />
        <header className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setPlayerOpen(false)}
            className="liquid-glass flex h-12 w-12 items-center justify-center rounded-full text-[var(--ink-primary)] transition active:scale-90"
            aria-label="Minimize player"
          >
            <ChevronDown className="h-5 w-5" />
          </button>

          <button
            type="button"
            onClick={() => openBookDetails(currentBook.bookId)}
            className="flex min-w-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-center"
          >
            <span className="h-2 w-2 shrink-0 rounded-full bg-[var(--success)]" />
            <span className="truncate text-[10px] font-bold tracking-[0.16em] text-[var(--ink-secondary)] uppercase">
              {currentBook.sourceKind === 'local' ? 'On Phone · Offline' : 'Now Listening'}
            </span>
          </button>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setControlsLocked(!controlsLocked)}
              className={`liquid-glass flex h-11 w-11 items-center justify-center rounded-full transition active:scale-90 ${
                controlsLocked ? 'text-[var(--accent)] ring-1 ring-[var(--accent)]' : 'text-[var(--ink-primary)]'
              }`}
              aria-label={controlsLocked ? 'Unlock seek controls' : 'Lock seek controls'}
            >
              {controlsLocked ? <Lock className="h-4.5 w-4.5" /> : <Unlock className="h-4.5 w-4.5" />}
            </button>
            <button
              type="button"
              onClick={() => openBookDetails(currentBook.bookId)}
              className="liquid-glass flex h-11 w-11 items-center justify-center rounded-full text-[var(--ink-primary)]"
              aria-label="Book details and metadata"
            >
              <MoreHorizontal className="h-5 w-5" />
            </button>
          </div>
        </header>
      </div>

      {/* Hero Stage: 3D Hardcover + Optional Live .srt Glass Band */}
      <div
        ref={heroScrollRef}
        className="no-scrollbar relative z-10 mx-auto my-1 flex min-h-0 w-full max-w-[440px] flex-1 flex-col items-center overflow-y-auto py-1 pb-2"
      >
        <div className="my-auto flex w-full flex-col items-center">
        <div className="relative shrink-0">
          <motion.div
            animate={{ scale: isPlaying ? (subtitleOverlayOpen ? 0.64 : 1) : (subtitleOverlayOpen ? 0.62 : 0.94) }}
            transition={{ type: 'spring', stiffness: 260, damping: 24 }}
            className={subtitleOverlayOpen ? '-my-11' : ''}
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

          {/* Immersion Ebook Reader Corner Pill (sits cleanly outside jacket text) */}
          <button
            type="button"
            onClick={() => setReaderOpen(true)}
            aria-label="Open Immersion Ebook Reader"
            className={`liquid-glass absolute -right-2 z-20 inline-flex min-h-[36px] items-center gap-1 rounded-full px-3 text-[11px] font-bold text-[var(--ink-primary)] transition active:scale-95 ${
              subtitleOverlayOpen ? '-bottom-1' : '-bottom-2.5'
            }`}
          >
            <BookOpen className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" /> Read
          </button>
        </div>

        {/* Live Subtitle Glass Band (compact fixed slot prevents cover/author clipping & vertical jump) */}
        {subtitleOverlayOpen && (
          <div className={`liquid-glass mt-2 flex w-full flex-col items-center justify-center gap-1 rounded-[16px] px-3 py-1.5 ${cues.length > 0 ? 'min-h-[72px]' : 'min-h-[52px]'}`}>
            <button
              type="button"
              onClick={() => openSheet('subai', 'transcript')}
              className="w-full text-center"
            >
              <p className="font-display line-clamp-2 text-[15px] leading-snug font-medium text-[var(--ink-primary)]">
                {activeCue ? activeCue.text : cues.length > 0 ? 'Listening between cues…' : 'Tap to load or generate .srt captions'}
              </p>
            </button>
            {cues.length > 0 && (
              <div className="flex items-center gap-2 text-[10.5px] font-semibold text-[var(--ink-tertiary)]">
                <button
                  type="button"
                  onClick={() => setSyncNudgeMs(syncNudgeMs - 250)}
                  aria-label="Captions 0.25s earlier"
                  className="rounded-full bg-[var(--surface-sunken)] px-2 py-0.5 text-[var(--ink-secondary)] active:scale-95"
                >
                  −0.25s
                </button>
                <button
                  type="button"
                  onClick={() => setSyncNudgeMs(0)}
                  className="font-mono-num min-w-[44px] text-center"
                  title="Tap to reset sync nudge"
                >
                  {syncNudgeMs === 0 ? '0.0s' : `${syncNudgeMs > 0 ? '+' : ''}${(syncNudgeMs / 1000).toFixed(2).replace(/0$/, '')}s`}
                </button>
                <button
                  type="button"
                  onClick={() => setSyncNudgeMs(syncNudgeMs + 250)}
                  aria-label="Captions 0.25s later"
                  className="rounded-full bg-[var(--surface-sunken)] px-2 py-0.5 text-[var(--ink-secondary)] active:scale-95"
                >
                  +0.25s
                </button>
              </div>
            )}
          </div>
        )}

        {/* Inline Auto-Rewind Undo Feedback */}
        {lastAutoRewindFeedback && Date.now() < lastAutoRewindFeedback.expiresAtMs && (
          <div className="mt-2 inline-flex items-center gap-2 rounded-full bg-[var(--accent-soft)] px-3 py-1 text-[11px] font-semibold text-[var(--accent)]">
            <span>Rewound {lastAutoRewindFeedback.rewindSec}s after pause</span>
            <button type="button" onClick={undoAutoRewind} className="underline font-bold">
              Undo
            </button>
          </div>
        )}

        {/* Editorial Metadata */}
        <div className={`w-full text-left ${subtitleOverlayOpen ? 'mt-1.5' : 'mt-2.5'}`}>
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => openSheet('chapters', 'chapters')}
              className="truncate text-[11px] font-bold tracking-[0.14em] text-[var(--accent)] uppercase"
            >
              {ch?.name || `Chapter ${currentChapterIndex + 1}`}
            </button>
            <div className="flex shrink-0 items-center gap-1.5">
              {Boolean(currentBook.chaptersHi?.length && currentBook.chaptersEn?.length) && (
                <button
                  type="button"
                  onClick={() => switchAudioLanguage(isAudioEn ? 'hi' : 'en')}
                  className="rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-[10.5px] font-bold text-[var(--accent)]"
                >
                  {isAudioEn ? 'EN' : 'हिंदी'}
                </button>
              )}
              {(effects.voiceBoost || Math.abs(playbackSpeed - 1) > 0.04) && (
                <button
                  type="button"
                  onClick={() => openSheet('audio', 'voice')}
                  className="font-mono-num shrink-0 rounded-full bg-[var(--surface-sunken)] px-2.5 py-0.5 text-[11px] font-bold text-[var(--ink-secondary)]"
                >
                  {playbackSpeed.toFixed(2).replace(/\.?0+$/, '')}×{effects.voiceBoost ? ' · Boost' : ''}
                </button>
              )}
            </div>
          </div>
          <motion.h1
            layoutId="va-player-title"
            className={`font-display mt-0.5 line-clamp-2 font-semibold text-[var(--ink-primary)] ${
              subtitleOverlayOpen ? 'text-[21px] leading-[1.18]' : 'text-[24px] leading-[1.2]'
            }`}
          >
            {currentBook.title}
          </motion.h1>
          <p className="font-display mt-0.5 truncate text-[14px] leading-[1.3] italic text-[var(--ink-secondary)]">
            {currentBook.author}
            {currentBook.narrator ? ` · Narr. ${currentBook.narrator}` : ''}
          </p>
        </div>
        </div>
      </div>

      {/* Scrubber, Transport & Calm 5-Pill Strip */}
      <div className="relative z-10 mx-auto flex w-full max-w-[440px] shrink-0 flex-col gap-2">
        <RulerScrubber
          positionMs={positionMs}
          durationMs={durationMs}
          playbackSpeed={playbackSpeed}
          chapterCount={Math.max(currentBook.chapters.length, currentBook.totalChapters || 1)}
          chapterIndex={currentChapterIndex}
          readoutMode={readoutMode}
          bookElapsedMs={bookElapsedMs}
          bookTotalMs={bookTotalMs}
          bookmarkPositionsMs={chapterBookmarks}
          skipIntroSec={rules?.skipIntroSec}
          skipOutroSec={rules?.skipOutroSec}
          disabled={controlsLocked}
          onSeek={(ms) => seekTo(ms, true)}
          onCycleReadout={cycleReadoutMode}
          onScrubbingChange={(active) => { setScrubbing(active); setScrubbingMode(active); }}
        />

        {/* Transport Deck (Lock hides/disables seek buttons cleanly) */}
        <div className="flex items-center justify-between px-1">
          <button
            type="button"
            onClick={() => changeChapter(currentChapterIndex - 1, true)}
            disabled={controlsLocked || currentChapterIndex === 0}
            className="flex h-12 w-12 items-center justify-center rounded-full text-[var(--ink-secondary)] transition active:scale-90 disabled:opacity-25"
            aria-label="Previous chapter"
          >
            <SkipBack className="h-6 w-6" />
          </button>

          <button
            type="button"
            disabled={controlsLocked}
            {...rewHandlers}
            className="flex h-14 w-14 flex-col items-center justify-center rounded-full text-[var(--ink-primary)] transition active:scale-88 disabled:opacity-25"
            aria-label={`Rewind ${effects.skipBackSec}s (hold for ${effects.skipBigBackSec}s)`}
          >
            <RotateCcw className="h-6 w-6" />
            <span className="font-mono-num text-[9.5px] font-bold">{effects.skipBackSec}</span>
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
            disabled={controlsLocked}
            {...fwdHandlers}
            className="flex h-14 w-14 flex-col items-center justify-center rounded-full text-[var(--ink-primary)] transition active:scale-88 disabled:opacity-25"
            aria-label={`Forward ${effects.skipForwardSec}s (hold for ${effects.skipBigForwardSec}s)`}
          >
            <RotateCw className="h-6 w-6" />
            <span className="font-mono-num text-[9.5px] font-bold">{effects.skipForwardSec}</span>
          </button>

          <button
            type="button"
            onClick={() => changeChapter(currentChapterIndex + 1, true)}
            disabled={controlsLocked || currentChapterIndex >= currentBook.chapters.length - 1}
            className="flex h-12 w-12 items-center justify-center rounded-full text-[var(--ink-secondary)] transition active:scale-90 disabled:opacity-25"
            aria-label="Next chapter"
          >
            <SkipForward className="h-6 w-6" />
          </button>
        </div>

        {/* Calm 5-Pill Liquid Glass Utility Strip */}
        <div className="liquid-glass grid grid-cols-5 rounded-full p-1">
          <button
            type="button"
            onClick={() => openSheet('audio', 'voice')}
            className="flex h-12 flex-col items-center justify-center gap-0.5 rounded-full text-[11px] font-semibold text-[var(--ink-primary)] transition active:bg-[var(--accent-soft)]"
          >
            <span className="font-mono-num text-[12px] leading-none font-bold text-[var(--accent)]">
              {playbackSpeed.toFixed(2).replace(/\.?0+$/, '')}×
            </span>
            <span className="leading-none">Studio</span>
          </button>
          <button
            type="button"
            onClick={() => openSheet('sleep')}
            className={`flex h-12 flex-col items-center justify-center gap-0.5 rounded-full text-[11px] font-semibold transition active:bg-[var(--accent-soft)] ${
              sleep.active ? 'text-[var(--accent)]' : 'text-[var(--ink-primary)]'
            }`}
          >
            <Moon className="h-4 w-4 shrink-0" />
            <span className="font-mono-num leading-none">
              {sleep.active ? (sleep.mode === 'end_of_chapter' ? 'End Ch' : `${Math.ceil(sleep.remainingSec / 60)}m`) : 'Sleep'}
            </span>
          </button>
          <button
            type="button"
            {...ccHandlers}
            aria-pressed={subtitleOverlayOpen}
            aria-label="Toggle live captions (hold to open transcript)"
            className={`flex h-12 flex-col items-center justify-center gap-0.5 rounded-full text-[11px] font-semibold transition active:bg-[var(--accent-soft)] ${
              subtitleOverlayOpen ? 'bg-[var(--accent-soft)] text-[var(--accent)] ring-1 ring-[var(--accent)]/40' : 'text-[var(--ink-primary)]'
            }`}
          >
            <Captions className="h-4 w-4 shrink-0" />
            <span className="leading-none">{subLangLabel}</span>
          </button>
          <button
            type="button"
            onClick={() => openSheet('subai', 'ai')}
            className="flex h-12 flex-col items-center justify-center gap-0.5 rounded-full text-[11px] font-semibold text-[var(--accent)] transition active:bg-[var(--accent-soft)]"
          >
            <Sparkles className="h-4 w-4 shrink-0" />
            <span className="leading-none">Ask Book</span>
          </button>
          <button
            type="button"
            disabled={controlsLocked}
            {...markHandlers}
            aria-label="Quick bookmark (hold to edit or make quote card)"
            className="flex h-12 flex-col items-center justify-center gap-0.5 rounded-full text-[11px] font-semibold text-[var(--ink-primary)] transition active:bg-[var(--accent-soft)] disabled:opacity-35"
          >
            <Bookmark className="h-4 w-4 shrink-0" />
            <span className="leading-none">Mark</span>
          </button>
        </div>

        {/* Quiet Footer Peek */}
        <div className="flex shrink-0 items-center justify-between border-t border-[var(--hairline)] pt-1">
          <button
            type="button"
            onClick={() => openSheet('chapters', 'chapters')}
            className="min-h-[48px] text-[11px] font-bold tracking-[0.12em] text-[var(--ink-secondary)] uppercase transition active:text-[var(--accent)]"
          >
            Chapters · Files · Match
          </button>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => openSheet('history')}
              className="flex h-12 w-12 items-center justify-center rounded-full text-[var(--ink-secondary)] active:text-[var(--accent)]"
              aria-label="History rescue log"
            >
              <History className="h-4.5 w-4.5" />
            </button>
            <button
              type="button"
              onClick={() => setDriveModeOpen(true)}
              className="flex h-12 w-12 items-center justify-center rounded-full text-[var(--ink-secondary)] active:text-[var(--accent)]"
              aria-label="Open Drive Mode"
            >
              <Car className="h-4.5 w-4.5" />
            </button>
          </div>
        </div>
      </div>
    </motion.div>
  );
}
