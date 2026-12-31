import { useEffect, useMemo, useRef, useState } from 'react';
import { motion, useDragControls, type MotionStyle } from 'framer-motion';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { computeBookElapsedTotal, formatShortChapterLabel } from '@vibeaudio/core';
import { useShallow } from 'zustand/react/shallow';
import { AuroraBackdrop } from '../components/AuroraBackdrop.tsx';
import { extractCoverAccent, type CoverAccentTheme } from '../domain/cover-palette.ts';
import { resolveActiveAudioLang, resolveSubtitleKey, useVibeStore } from '../stores/useVibeStore.ts';
import { PLAYER_SURFACE_SPRING } from './player/playerMotion.ts';
import { PlayerHeader } from './player/PlayerHeader.tsx';
import { PlayerHeroStage } from './player/PlayerHeroStage.tsx';
import { PlayerToolsTray } from './player/PlayerToolsTray.tsx';
import { PlayerTransportDock } from './player/PlayerTransportDock.tsx';
import { usePlayerChoreography } from './player/usePlayerChoreography.ts';

function formatSubLangBadge(rawLang?: string): string {
  if (!rawLang) return 'CC';
  const clean = rawLang.trim().toLowerCase();
  if (!clean || clean === 'auto') return 'CC';
  if (clean.startsWith('hi') && clean.includes('nglish')) return 'CC · HG';
  if (clean.startsWith('hi')) return 'CC · HI';
  if (clean.startsWith('en')) return 'CC · EN';
  return `CC · ${clean.slice(0, 2).toUpperCase()}`;
}

/**
 * Slim orchestrator shell for VibeAudio v4's calm Now Playing surface.
 * - Retains signature warm Ceramic Liquid-Glass chrome & gold Play button
 * - Zero root `useSyncClock` (isolated inside `LiveCaptionBand`)
 * - 3 states (`PAUSED` / `PLAYING_CALM` / `CC_IMMERSION`) with `0px` vertical shift
 */
export function NowPlayingView({ inert = false }: { inert?: boolean }) {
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
    autoCcPhase,
    autoCcMessage,
    autoCcDownloadPct,
    autoCcRecommendedPackId,
    syncNudgeMs,
    playerTrayOpen,
    bookmarksMap,
    bookRulesMap,
    progressMap,
    subtitleMap,
    setPlayerOpen,
    setPlayerTrayOpen,
    setDriveModeOpen,
    setReaderOpen,
    openSheet,
    openBookDetails,
    setControlsLocked,
    cycleReadoutMode,
    setSubtitleOverlayOpen,
    ensureLiveCaptionsForCurrentChapter,
    cancelAutoCc,
    quickDownloadModelPack,
    setSyncNudgeMs,
    switchAudioLanguage,
    togglePlayPause,
    seekTo,
    setScrubbingMode,
    skipBy,
    changeChapter,
    addBookmark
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
      autoCcPhase: s.autoCcPhase,
      autoCcMessage: s.autoCcMessage,
      autoCcDownloadPct: s.autoCcDownloadPct,
      autoCcRecommendedPackId: s.autoCcRecommendedPackId,
      syncNudgeMs: s.syncNudgeMs,
      playerTrayOpen: s.playerTrayOpen,
      bookmarksMap: s.bookmarksMap,
      bookRulesMap: s.bookRulesMap,
      progressMap: s.progressMap,
      subtitleMap: s.subtitleMap,
      setPlayerOpen: s.setPlayerOpen,
      setPlayerTrayOpen: s.setPlayerTrayOpen,
      setDriveModeOpen: s.setDriveModeOpen,
      setReaderOpen: s.setReaderOpen,
      openSheet: s.openSheet,
      openBookDetails: s.openBookDetails,
      setControlsLocked: s.setControlsLocked,
      cycleReadoutMode: s.cycleReadoutMode,
      setSubtitleOverlayOpen: s.setSubtitleOverlayOpen,
      ensureLiveCaptionsForCurrentChapter: s.ensureLiveCaptionsForCurrentChapter,
      cancelAutoCc: s.cancelAutoCc,
      quickDownloadModelPack: s.quickDownloadModelPack,
      setSyncNudgeMs: s.setSyncNudgeMs,
      switchAudioLanguage: s.switchAudioLanguage,
      togglePlayPause: s.togglePlayPause,
      seekTo: s.seekTo,
      setScrubbingMode: s.setScrubbingMode,
      skipBy: s.skipBy,
      changeChapter: s.changeChapter,
      addBookmark: s.addBookmark
    }))
  );

  const rootRef = useRef<HTMLDivElement>(null);
  const dragControls = useDragControls();
  const [scrubbing, setScrubbing] = useState(false);
  const [nudgeOpen, setNudgeOpen] = useState(false);
  const [adaptiveAccent, setAdaptiveAccent] = useState<CoverAccentTheme | null>(null);

  const activeCoverUrl = currentBook?.cover || '';
  useEffect(() => {
    let alive = true;
    extractCoverAccent(activeCoverUrl, resolvedTheme).then((theme) => {
      if (alive) setAdaptiveAccent(theme);
    });
    return () => {
      alive = false;
    };
  }, [activeCoverUrl, resolvedTheme]);

  const choreo = usePlayerChoreography({
    isPlaying,
    subtitleOverlayOpen,
    trayOpen: playerTrayOpen,
    nudgeOpen,
    scrubbing
  });

  const activeAudioLang = currentBook ? resolveActiveAudioLang(currentBook, progressMap[currentBook.bookId]?.activeAudioLang) : undefined;
  const subTrack = currentBook ? subtitleMap[resolveSubtitleKey(currentBook, currentChapterIndex, activeAudioLang)] : undefined;
  const cues = subTrack?.cues ?? [];

  // Close inline nudge controls when leaving CC stage, switching chapters, or landing on an empty-cue chapter
  useEffect(() => {
    if ((!subtitleOverlayOpen || cues.length === 0) && nudgeOpen) setNudgeOpen(false);
  }, [subtitleOverlayOpen, cues.length, currentChapterIndex, nudgeOpen]);

  // Blur focused child before marking NowPlayingView or its sibling container inert/aria-hidden
  useEffect(() => {
    if (!inert && !playerTrayOpen) return;
    const active = document.activeElement as HTMLElement | null;
    if (active && typeof active.blur === 'function' && active !== document.body) {
      active.blur();
    }
  }, [inert, playerTrayOpen]);

  // Move focus in on open; restore focus to re-mounted MiniPlayerDock open button on close
  useEffect(() => {
    rootRef.current?.focus({ preventScroll: true });
    return () => {
      window.requestAnimationFrame(() => {
        const trigger = document.querySelector<HTMLButtonElement>('[data-va-open-player="true"]');
        trigger?.focus?.({ preventScroll: true });
      });
    };
  }, []);

  const bookId = currentBook?.bookId;
  const chapterBookmarks = useMemo(() => {
    if (!bookId) return [];
    return (bookmarksMap[bookId] || [])
      .filter((b) => b.chapterIndex === currentChapterIndex)
      .map((b) => b.positionMs);
  }, [bookId, bookmarksMap, currentChapterIndex]);

  const { bookElapsedMs, bookTotalMs } = useMemo(() => {
    if (!currentBook || currentBook.chapters.length === 0) {
      return { bookElapsedMs: undefined as number | undefined, bookTotalMs: undefined as number | undefined };
    }
    const totalCh = Math.max(currentBook.chapters.length, currentBook.totalChapters || 1);
    const res = computeBookElapsedTotal(currentBook.chapters, currentChapterIndex, positionMs, durationMs, totalCh);
    return {
      bookElapsedMs: res.bookTotalMs > 0 ? res.bookElapsedMs : undefined,
      bookTotalMs: res.bookTotalMs > 0 ? res.bookTotalMs : undefined
    };
  }, [currentBook, currentChapterIndex, positionMs, durationMs]);

  if (!currentBook) return null;

  const ch = currentBook.chapters[currentChapterIndex];
  const chShortLabel = formatShortChapterLabel(ch?.name, currentChapterIndex);
  const rules = bookRulesMap[currentBook.bookId];
  const subLangLabel = formatSubLangBadge(subTrack?.lang);
  const hasBilingualAudio = Boolean(currentBook.chaptersHi?.length && currentBook.chaptersEn?.length);
  const savedLang = progressMap[currentBook.bookId]?.activeAudioLang;
  const isAudioEn = savedLang
    ? savedLang === 'en'
    : Boolean(
        currentBook.chaptersEn?.length &&
          currentBook.chaptersHi?.length &&
          currentBook.chapters === currentBook.chaptersEn
      );
  const sleepLabel = sleep.active
    ? sleep.mode === 'end_of_chapter'
      ? 'End Ch'
      : sleep.remainingSec <= 0
        ? 'Ending'
        : `${Math.max(1, Math.ceil(sleep.remainingSec / 60))}m`
    : 'Sleep';

  return (
    <motion.div
      ref={rootRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label="Now Playing"
      inert={inert || undefined}
      aria-hidden={inert || undefined}
      initial={{ opacity: 1, y: '100%' }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 1, y: '100%' }}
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
      style={
        {
          paddingTop: 'calc(10px + var(--safe-top))',
          paddingBottom: 'calc(12px + var(--safe-bottom))',
          '--va-scrubber-chip': resolvedTheme === 'light' ? 'rgba(28, 24, 20, 0.07)' : 'rgba(255, 248, 236, 0.09)',
          ...(adaptiveAccent
            ? {
                '--accent': adaptiveAccent.accent,
                '--accent-2': adaptiveAccent.accent2,
                '--accent-ink': adaptiveAccent.accentInk,
                '--accent-soft': adaptiveAccent.accentSoft,
                '--accent-glow': adaptiveAccent.accentGlow
              }
            : {})
        } as MotionStyle
      }
    >
      <AuroraBackdrop
        coverUrl={currentBook.cover}
        theme={resolvedTheme === 'light' ? 'light' : 'dark'}
        paused={!isPlaying}
        className={resolvedTheme === 'amoled' ? 'opacity-65' : ''}
      />

      {/* Sibling inert isolation prevents Tab/TalkBack escaping behind open PlayerToolsTray */}
      <div
        className="flex min-h-0 flex-1 flex-col"
        inert={playerTrayOpen}
        aria-hidden={playerTrayOpen || undefined}
      >
        <PlayerHeader
          controlsLocked={controlsLocked}
          isDimmed={choreo.isDimmed}
          hasBilingualAudio={hasBilingualAudio}
          isAudioEn={isAudioEn}
          dragControls={dragControls}
          scrubbing={scrubbing}
          onMinimize={() => setPlayerOpen(false)}
          onUnlock={() => setControlsLocked(false)}
          onSwitchLanguage={() => switchAudioLanguage(isAudioEn ? 'hi' : 'en')}
          onOpenDetails={() => {
            const active = document.activeElement as HTMLElement | null;
            if (active && typeof active.blur === 'function' && active !== document.body) {
              active.blur();
            }
            setPlayerTrayOpen(true);
          }}
          trayOpen={playerTrayOpen}
        />

        <PlayerHeroStage
          book={currentBook}
          chapterLabel={chShortLabel}
          isPlaying={isPlaying}
          subtitleOverlayOpen={subtitleOverlayOpen}
          cues={cues}
          autoCcPhase={autoCcPhase}
          autoCcMessage={autoCcMessage}
          autoCcDownloadPct={autoCcDownloadPct}
          autoCcRecommendedPackId={autoCcRecommendedPackId}
          onQuickDownloadModel={(packId) => {
            void quickDownloadModelPack(packId);
          }}
          onCancelAutoCc={() => {
            void cancelAutoCc();
          }}
          onRetryAutoCc={() => {
            void ensureLiveCaptionsForCurrentChapter();
          }}
          syncNudgeMs={syncNudgeMs}
          nudgeOpen={nudgeOpen}
          scrubbing={scrubbing}
          onWakeHud={choreo.wakeHud}
          onOpenTray={() => setPlayerTrayOpen(true)}
          onOpenChapters={() => openSheet('chapters', 'chapters')}
          onOpenTranscript={() => openSheet('subai', 'transcript')}
          onToggleNudge={() => setNudgeOpen((v) => !v)}
          onCloseNudge={() => setNudgeOpen(false)}
          onNudge={setSyncNudgeMs}
        />

        <PlayerTransportDock
          positionMs={positionMs}
          durationMs={durationMs}
          playbackSpeed={playbackSpeed}
          chapterCount={Math.max(currentBook.chapters.length, currentBook.totalChapters || 1)}
          playableChapterCount={currentBook.chapters.length}
          chapterIndex={currentChapterIndex}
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
          onWakeHud={choreo.wakeHud}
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
        />
      </div>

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
