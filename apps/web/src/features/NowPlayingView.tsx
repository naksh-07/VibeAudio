import { useEffect, useMemo, useRef, useState } from 'react';
import { motion, useDragControls } from 'framer-motion';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { formatShortChapterLabel } from '@vibeaudio/core';
import { useShallow } from 'zustand/react/shallow';
import { AuroraBackdrop } from '../components/AuroraBackdrop.tsx';
import { useVibeStore } from '../stores/useVibeStore.ts';
import { PLAYER_SURFACE_SPRING } from './player/playerMotion.ts';
import { PlayerHeader } from './player/PlayerHeader.tsx';
import { PlayerHeroStage } from './player/PlayerHeroStage.tsx';
import { PlayerToolsTray } from './player/PlayerToolsTray.tsx';
import { PlayerTransportDock } from './player/PlayerTransportDock.tsx';
import { usePlayerChoreography } from './player/usePlayerChoreography.ts';

/**
 * Slim orchestrator shell for VibeAudio v4's calm Now Playing surface.
 * - Retains signature warm Ceramic Liquid-Glass chrome & gold Play button
 * - Zero root `useSyncClock` (isolated inside `LiveCaptionBand`)
 * - 3 states (`PAUSED` / `PLAYING_CALM` / `CC_IMMERSION`) with `0px` vertical shift
 */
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
    playerTrayOpen,
    bookmarksMap,
    bookRulesMap,
    progressMap,
    subtitleMap,
    lastAutoRewindFeedback,
    setPlayerOpen,
    setPlayerTrayOpen,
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
      playerTrayOpen: s.playerTrayOpen,
      bookmarksMap: s.bookmarksMap,
      bookRulesMap: s.bookRulesMap,
      progressMap: s.progressMap,
      subtitleMap: s.subtitleMap,
      lastAutoRewindFeedback: s.lastAutoRewindFeedback,
      setPlayerOpen: s.setPlayerOpen,
      setPlayerTrayOpen: s.setPlayerTrayOpen,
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

  const rootRef = useRef<HTMLDivElement>(null);
  const dragControls = useDragControls();
  const [scrubbing, setScrubbing] = useState(false);
  const [nudgeOpen, setNudgeOpen] = useState(false);

  const choreo = usePlayerChoreography({
    isPlaying,
    subtitleOverlayOpen,
    trayOpen: playerTrayOpen,
    nudgeOpen,
    scrubbing
  });

  useEffect(() => {
    setFastSyncPolling(subtitleOverlayOpen);
    return () => {
      setFastSyncPolling(false);
    };
  }, [subtitleOverlayOpen, setFastSyncPolling]);

  // Close nudge popover automatically when leaving CC stage
  useEffect(() => {
    if (!subtitleOverlayOpen && nudgeOpen) setNudgeOpen(false);
  }, [subtitleOverlayOpen, nudgeOpen]);

  // Restore focus to invoking element (MiniPlayerDock) on dismiss
  useEffect(() => {
    const prevFocus = document.activeElement as HTMLElement | null;
    rootRef.current?.focus({ preventScroll: true });
    return () => {
      prevFocus?.focus?.({ preventScroll: true });
    };
  }, []);

  const { bookTotalMs, priorChaptersMs } = useMemo(() => {
    if (!currentBook || currentBook.chapters.length === 0) {
      return { bookTotalMs: undefined as number | undefined, priorChaptersMs: undefined as number | undefined };
    }
    const allHaveDur = currentBook.chapters.every((c) => (c.durationMs ?? 0) > 0);
    if (!allHaveDur) {
      return { bookTotalMs: undefined as number | undefined, priorChaptersMs: undefined as number | undefined };
    }
    let total = 0;
    let prior = 0;
    for (let i = 0; i < currentBook.chapters.length; i += 1) {
      const d = currentBook.chapters[i].durationMs ?? 0;
      total += d;
      if (i < currentChapterIndex) prior += d;
    }
    return { bookTotalMs: total, priorChaptersMs: prior };
  }, [currentBook, currentChapterIndex]);

  if (!currentBook) return null;

  const ch = currentBook.chapters[currentChapterIndex];
  const chShortLabel = formatShortChapterLabel(ch?.name, currentChapterIndex);
  const rules = bookRulesMap[currentBook.bookId];
  const chapterBookmarks = (bookmarksMap[currentBook.bookId] || [])
    .filter((b) => b.chapterIndex === currentChapterIndex)
    .map((b) => b.positionMs);
  const subTrack = subtitleMap[`${currentBook.bookId}:${currentChapterIndex}`];
  const cues = subTrack?.cues ?? [];
  const subLangLabel = subTrack?.lang && subTrack.lang !== 'auto' ? `CC · ${subTrack.lang.toUpperCase()}` : 'CC';
  const hasBilingualAudio = Boolean(currentBook.chaptersHi?.length && currentBook.chaptersEn?.length);
  const savedLang = progressMap[currentBook.bookId]?.activeAudioLang;
  const isAudioEn = savedLang
    ? savedLang === 'en'
    : Boolean(currentBook.chaptersEn?.length && currentBook.chapters[0]?.url === currentBook.chaptersEn[0]?.url);
  const sleepLabel = sleep.active
    ? sleep.mode === 'end_of_chapter'
      ? 'End Ch'
      : `${Math.ceil(sleep.remainingSec / 60)}m`
    : 'Sleep';
  const bookElapsedMs = priorChaptersMs !== undefined ? priorChaptersMs + positionMs : undefined;
  const autoRewindBanner =
    lastAutoRewindFeedback && Date.now() < lastAutoRewindFeedback.expiresAtMs
      ? { rewindSec: lastAutoRewindFeedback.rewindSec }
      : null;

  return (
    <motion.div
      ref={rootRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label="Now Playing"
      layoutId="va-player-surface"
      initial={{ opacity: 0.9, y: '18%' }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: '100%' }}
      transition={PLAYER_SURFACE_SPRING}
      drag={scrubbing || playerTrayOpen ? false : 'y'}
      dragControls={dragControls}
      dragListener={false}
      dragConstraints={{ top: 0, bottom: 0 }}
      dragElastic={{ top: 0.05, bottom: 0.45 }}
      onDragEnd={(_, info) => {
        if (info.offset.y > 110 || info.velocity.y > 650) {
          Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
          setPlayerOpen(false);
        }
      }}
      onFocusCapture={choreo.onFocusCapture}
      onBlurCapture={choreo.onBlurCapture}
      className="fixed inset-0 z-50 flex flex-col bg-[var(--canvas)] px-5 outline-none"
      style={{
        paddingTop: 'calc(10px + var(--safe-top))',
        paddingBottom: 'calc(10px + var(--safe-bottom))'
      }}
    >
      {resolvedTheme !== 'amoled' && (
        <AuroraBackdrop
          coverUrl={currentBook.cover}
          theme={resolvedTheme === 'light' ? 'light' : 'dark'}
          paused={!isPlaying}
        />
      )}

      <PlayerHeader
        controlsLocked={controlsLocked}
        isDimmed={choreo.isDimmed}
        dragControls={dragControls}
        scrubbing={scrubbing}
        onMinimize={() => setPlayerOpen(false)}
        onUnlock={() => setControlsLocked(false)}
        onOpenDetails={() => openBookDetails(currentBook.bookId)}
      />

      <PlayerHeroStage
        book={currentBook}
        chapterLabel={chShortLabel}
        isPlaying={isPlaying}
        subtitleOverlayOpen={subtitleOverlayOpen}
        cues={cues}
        syncNudgeMs={syncNudgeMs}
        nudgeOpen={nudgeOpen}
        controlsLocked={controlsLocked}
        scrubbing={scrubbing}
        onWakeHud={choreo.wakeHud}
        onOpenTray={() => setPlayerTrayOpen(true)}
        onOpenChapters={() => openSheet('chapters', 'chapters')}
        onOpenTranscript={() => openSheet('subai', 'transcript')}
        onToggleNudge={() => setNudgeOpen((v) => !v)}
        onNudge={setSyncNudgeMs}
      />

      <PlayerTransportDock
        positionMs={positionMs}
        durationMs={durationMs}
        playbackSpeed={playbackSpeed}
        chapterCount={Math.max(currentBook.chapters.length, currentBook.totalChapters || 1)}
        chapterIndex={currentChapterIndex}
        chapterShortLabel={chShortLabel}
        readoutMode={readoutMode}
        bookElapsedMs={bookElapsedMs}
        bookTotalMs={bookTotalMs}
        bookmarkPositionsMs={chapterBookmarks}
        effects={effects}
        rules={rules}
        isPlaying={isPlaying}
        controlsLocked={controlsLocked}
        subtitleOverlayOpen={subtitleOverlayOpen}
        subLangLabel={subLangLabel}
        sleepActive={sleep.active}
        sleepLabel={sleepLabel}
        isDimmed={choreo.isDimmed}
        dockOpacity={choreo.dockOpacity}
        secondaryOpacity={choreo.secondaryOpacity}
        trayOpen={playerTrayOpen}
        autoRewindBanner={autoRewindBanner}
        onUndoAutoRewind={undoAutoRewind}
        onSeek={(ms) => seekTo(ms, true)}
        onCycleReadout={cycleReadoutMode}
        onScrubbingChange={(active) => {
          setScrubbing(active);
          setScrubbingMode(active);
        }}
        onPrevChapter={() => changeChapter(currentChapterIndex - 1, true)}
        onNextChapter={() => changeChapter(currentChapterIndex + 1, true)}
        onSkipBy={skipBy}
        onTogglePlayPause={togglePlayPause}
        onOpenSleep={() => openSheet('sleep')}
        onToggleCc={() => setSubtitleOverlayOpen(!subtitleOverlayOpen)}
        onOpenTranscript={() => openSheet('subai', 'transcript')}
        onOpenAsk={() => openSheet('subai', 'ai')}
        onQuickBookmark={() => {
          void addBookmark();
        }}
        onEditBookmark={() => openSheet('mark', 'bookmark')}
        onOpenTray={() => setPlayerTrayOpen(true)}
      />

      <PlayerToolsTray
        open={playerTrayOpen}
        playbackSpeed={playbackSpeed}
        voiceBoost={effects.voiceBoost}
        controlsLocked={controlsLocked}
        hasBilingualAudio={hasBilingualAudio}
        isAudioEn={isAudioEn}
        onClose={() => setPlayerTrayOpen(false)}
        onOpenStudio={() => openSheet('audio', 'voice')}
        onOpenChapters={() => openSheet('chapters', 'chapters')}
        onOpenReader={() => setReaderOpen(true)}
        onOpenDriveMode={() => setDriveModeOpen(true)}
        onOpenHistory={() => openSheet('history')}
        onSwitchLanguage={() => switchAudioLanguage(isAudioEn ? 'hi' : 'en')}
        onToggleLock={() => setControlsLocked(!controlsLocked)}
        onOpenDetails={() => openBookDetails(currentBook.bookId)}
      />
    </motion.div>
  );
}
