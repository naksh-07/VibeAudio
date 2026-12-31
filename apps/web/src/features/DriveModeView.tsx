import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { motion } from 'framer-motion';
import { computeBookElapsedTotal, formatProgressReadout, formatShortChapterLabel } from '@vibeaudio/core';
import { Bookmark, Pause, Play, RotateCcw, RotateCw, Undo2, X } from 'lucide-react';
import { isAndroidNative } from '../adapters/capacitor-native-adapter.ts';
import { AuroraBackdrop } from '../components/AuroraBackdrop.tsx';
import { extractCoverAccent, type CoverAccentTheme } from '../domain/cover-palette.ts';
import { useDialogFocusTrap } from '../hooks/useDialogFocusTrap.ts';
import { useVibeStore } from '../stores/useVibeStore.ts';

export function DriveModeView() {
  const currentBook = useVibeStore((s) => s.currentBook);
  const currentChapterIndex = useVibeStore((s) => s.currentChapterIndex);
  const isPlaying = useVibeStore((s) => s.isPlaying);
  const positionMs = useVibeStore((s) => s.positionMs);
  const durationMs = useVibeStore((s) => s.durationMs);
  const playbackSpeed = useVibeStore((s) => s.playbackSpeed);
  const readoutMode = useVibeStore((s) => s.readoutMode);
  const effects = useVibeStore((s) => s.effects);
  const lastUndoAvailable = useVibeStore((s) => s.lastUndoAvailable);
  const historyStack = useVibeStore((s) => s.historyStack);
  const resolvedTheme = useVibeStore((s) => s.resolvedTheme);
  const setDriveModeOpen = useVibeStore((s) => s.setDriveModeOpen);
  const cycleReadoutMode = useVibeStore((s) => s.cycleReadoutMode);
  const togglePlayPause = useVibeStore((s) => s.togglePlayPause);
  const skipBy = useVibeStore((s) => s.skipBy);
  const addBookmark = useVibeStore((s) => s.addBookmark);
  const undoLastJump = useVibeStore((s) => s.undoLastJump);
  const [webWakeActive, setWebWakeActive] = useState(false);
  const [adaptiveAccent, setAdaptiveAccent] = useState<CoverAccentTheme | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const exitBtnRef = useRef<HTMLButtonElement>(null);
  useDialogFocusTrap(Boolean(currentBook), dialogRef, exitBtnRef);

  const activeCoverUrl = currentBook?.cover || '';
  useEffect(() => {
    let alive = true;
    const targetTheme = resolvedTheme === 'amoled' ? 'amoled' : 'dark';
    extractCoverAccent(activeCoverUrl, targetTheme).then((theme) => {
      if (alive) setAdaptiveAccent(theme);
    });
    return () => {
      alive = false;
    };
  }, [activeCoverUrl, resolvedTheme]);

  // Request Screen Wake Lock on Web/PWA (Android uses FLAG_KEEP_SCREEN_ON natively)
  useEffect(() => {
    if (isAndroidNative()) {
      setWebWakeActive(true);
      return;
    }
    const nav = navigator as Navigator & {
      wakeLock?: { request(type: 'screen'): Promise<{ release(): Promise<void> }> };
    };
    if (!nav.wakeLock) return;
    let sentinel: {
      release(): Promise<void>;
      addEventListener?: (ev: string, cb: () => void) => void;
      removeEventListener?: (ev: string, cb: () => void) => void;
    } | null = null;
    let active = true;
    const onRelease = () => {
      if (active) setWebWakeActive(false);
    };
    const acquire = async () => {
      try {
        if (sentinel) {
          const prev = sentinel;
          sentinel = null;
          prev.removeEventListener?.('release', onRelease);
          await prev.release().catch(() => {});
        }
        const next = await nav.wakeLock!.request('screen');
        if (!active) {
          await next.release().catch(() => {});
          return;
        }
        sentinel = next;
        sentinel.addEventListener?.('release', onRelease);
        setWebWakeActive(true);
      } catch {
        if (active) setWebWakeActive(false);
      }
    };
    void acquire();
    const onVis = () => {
      if (document.visibilityState === 'visible') void acquire();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      active = false;
      document.removeEventListener('visibilitychange', onVis);
      sentinel?.removeEventListener?.('release', onRelease);
      sentinel?.release().catch(() => {});
    };
  }, []);

  if (!currentBook) return null;

  const ch = currentBook.chapters[currentChapterIndex];
  const chLabel = formatShortChapterLabel(ch?.name, currentChapterIndex);
  const totalCh = Math.max(currentBook.chapters.length, currentBook.totalChapters || 1);
  const elapsedRes = computeBookElapsedTotal(
    currentBook.chapters,
    currentChapterIndex,
    positionMs,
    durationMs,
    totalCh
  );
  const bookTotalMs = elapsedRes.bookTotalMs > 0 ? elapsedRes.bookTotalMs : undefined;
  const bookElapsedMs = elapsedRes.bookTotalMs > 0 ? elapsedRes.bookElapsedMs : undefined;
  const readout = formatProgressReadout({
    mode: readoutMode,
    positionMs,
    durationMs,
    bookElapsedMs,
    bookTotalMs,
    chapterIndex: currentChapterIndex,
    totalChapters: totalCh,
    playbackSpeed
  });
  const bg = resolvedTheme === 'amoled' ? '#050505' : '#12100F';

  return (
    <motion.div
      ref={dialogRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label="Drive Mode"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.2 }}
      className="fixed inset-0 z-[75] flex flex-col justify-between gap-4 overflow-y-auto px-5 text-[#F5EFE6]"
      style={
        {
          backgroundColor: bg,
          paddingTop: 'calc(16px + var(--safe-top))',
          paddingBottom: 'calc(20px + var(--safe-bottom))',
          '--accent': adaptiveAccent?.accent ?? '#E89B54',
          '--accent-2': adaptiveAccent?.accent2 ?? '#D9863D',
          '--accent-ink': adaptiveAccent?.accentInk ?? '#171310',
          '--accent-soft': adaptiveAccent?.accentSoft ?? 'rgba(232,155,84,0.16)',
          '--accent-glow': adaptiveAccent?.accentGlow ?? 'rgba(232,155,84,0.34)'
        } as CSSProperties
      }
    >
      <AuroraBackdrop
        coverUrl={currentBook.cover}
        theme="dark"
        paused={!isPlaying}
        className={resolvedTheme === 'amoled' ? 'opacity-40' : 'opacity-45'}
      />

      <header className="relative z-10 shrink-0 text-center">
        <p className="inline-flex items-center gap-1.5 text-[11px] font-bold tracking-[0.16em] text-[var(--accent)] uppercase">
          <span className="h-2 w-2 rounded-full bg-[var(--accent)]" /> Drive Mode{webWakeActive ? ' · Screen Awake' : ''}
        </p>
        <h1 className="font-display mt-1 line-clamp-2 px-2 py-0.5 text-[clamp(20px,5.2vw,25px)] leading-[1.35] font-semibold">{currentBook.title}</h1>
        <button
          type="button"
          onClick={cycleReadoutMode}
          className="font-mono-num mt-1 inline-flex min-h-[48px] items-center rounded-full bg-white/10 px-4 text-[13px] text-[#B6ACA2]"
        >
          {chLabel} · {readout}
        </button>
      </header>

      <div className="relative z-10 my-auto flex flex-col items-center gap-[clamp(14px,3vh,24px)] py-2">
        <button
          type="button"
          onClick={() => togglePlayPause()}
          className="flex h-[clamp(98px,18vh,136px)] w-[clamp(98px,18vh,136px)] items-center justify-center rounded-full bg-[var(--accent)] text-[var(--accent-ink)] shadow-[0_18px_48px_var(--accent-glow)] transition active:scale-92"
          aria-label={isPlaying ? 'Pause' : 'Play'}
        >
          {isPlaying ? <Pause className="h-12 w-12 shrink-0 fill-current" /> : <Play className="ml-1.5 h-12 w-12 shrink-0 fill-current" />}
        </button>

        <div className="grid w-full max-w-[400px] grid-cols-2 gap-3.5">
          <button
            type="button"
            onClick={() => skipBy(-effects.skipBackSec)}
            className="flex h-[clamp(80px,14vh,112px)] flex-col items-center justify-center gap-1 rounded-[24px] border border-white/12 bg-[#1C1917] active:scale-95"
          >
            <RotateCcw className="h-8 w-8 shrink-0 text-[var(--accent)]" />
            <span className="font-mono-num text-[17px] font-semibold">-{effects.skipBackSec}s</span>
          </button>
          <button
            type="button"
            onClick={() => skipBy(effects.skipForwardSec)}
            className="flex h-[clamp(80px,14vh,112px)] flex-col items-center justify-center gap-1 rounded-[24px] border border-white/12 bg-[#1C1917] active:scale-95"
          >
            <RotateCw className="h-8 w-8 shrink-0 text-[var(--accent)]" />
            <span className="font-mono-num text-[17px] font-semibold">+{effects.skipForwardSec}s</span>
          </button>
        </div>

        <div className="grid w-full max-w-[400px] grid-cols-2 gap-3.5">
          <button
            type="button"
            onClick={() => addBookmark('Drive mark')}
            className="flex h-[clamp(54px,8vh,68px)] items-center justify-center gap-2 rounded-[20px] border border-white/12 bg-[#1C1917] text-[15px] font-semibold active:scale-95"
          >
            <Bookmark className="h-5 w-5 shrink-0 text-[var(--accent)]" /> Bookmark
          </button>
          <button
            type="button"
            onClick={() => undoLastJump()}
            disabled={!lastUndoAvailable && historyStack.length === 0}
            className="flex h-[clamp(54px,8vh,68px)] items-center justify-center gap-2 rounded-[20px] border border-white/12 bg-[#1C1917] text-[15px] font-semibold active:scale-95 disabled:opacity-40"
          >
            <Undo2 className="h-5 w-5 shrink-0" /> Undo
          </button>
        </div>
      </div>

      <button
        ref={exitBtnRef}
        type="button"
        onClick={() => setDriveModeOpen(false)}
        className="relative z-10 mx-auto inline-flex min-h-[48px] shrink-0 items-center gap-2 rounded-full border border-white/15 bg-[#26221F] px-7 text-[14px] font-semibold"
      >
        <X className="h-4 w-4 shrink-0" /> Exit Drive Mode
      </button>
    </motion.div>
  );
}
