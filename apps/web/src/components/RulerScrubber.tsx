import { useEffect, useRef, useState } from 'react';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { formatProgressReadout, formatTimecode, type ProgressReadoutMode } from '@vibeaudio/core';

interface RulerScrubberProps {
  positionMs: number;
  durationMs: number;
  playbackSpeed: number;
  chapterCount: number;
  chapterIndex: number;
  readoutMode: ProgressReadoutMode;
  bookElapsedMs?: number;
  bookTotalMs?: number;
  bookmarkPositionsMs?: number[];
  skipIntroSec?: number;
  skipOutroSec?: number;
  disabled?: boolean;
  includeSpeed?: boolean;
  onSeek: (ms: number) => void;
  onCycleReadout: () => void;
  onScrubbingChange?: (active: boolean) => void;
}

const TOTAL_TICKS = 48;

export function RulerScrubber({
  positionMs,
  durationMs,
  playbackSpeed,
  chapterCount,
  chapterIndex,
  readoutMode,
  bookElapsedMs,
  bookTotalMs,
  bookmarkPositionsMs = [],
  skipIntroSec = 0,
  skipOutroSec = 0,
  disabled = false,
  includeSpeed = true,
  onSeek,
  onCycleReadout,
  onScrubbingChange
}: RulerScrubberProps) {
  const trackRef = useRef<HTMLDivElement>(null);
  const activePointerIdRef = useRef<number | null>(null);
  const lastPreviewMsRef = useRef<number | null>(null);
  const gearRef = useRef<'normal' | 'fine' | 'micro'>('normal');
  const onScrubbingChangeRef = useRef(onScrubbingChange);
  onScrubbingChangeRef.current = onScrubbingChange;
  const [dragging, setDragging] = useState(false);
  const [previewMs, setPreviewMs] = useState<number | null>(null);
  const [gear, setGear] = useState<'normal' | 'fine' | 'micro'>('normal');
  const startState = useRef<{ x: number; y: number; baseMs: number; lastBucket: number }>({
    x: 0,
    y: 0,
    baseMs: 0,
    lastBucket: -1
  });

  const hasDuration = Number.isFinite(durationMs) && durationMs > 0;
  const isDisabled = disabled || !hasDuration;
  const safeDur = hasDuration ? durationMs : 0;
  const activeMs = dragging && previewMs !== null ? previewMs : positionMs;
  const pct = hasDuration ? Math.min(100, Math.max(0, (activeMs / safeDur) * 100)) : 0;

  const introPct = hasDuration && skipIntroSec > 0 ? Math.min(25, ((skipIntroSec * 1000) / safeDur) * 100) : 0;
  const outroPct = hasDuration && skipOutroSec > 0 ? Math.min(25, ((skipOutroSec * 1000) / safeDur) * 100) : 0;

  useEffect(() => {
    if (isDisabled && activePointerIdRef.current !== null) {
      activePointerIdRef.current = null;
      lastPreviewMsRef.current = null;
      gearRef.current = 'normal';
      setDragging(false);
      setGear('normal');
      setPreviewMs(null);
      onScrubbingChangeRef.current?.(false);
    }
  }, [isDisabled]);

  useEffect(() => {
    return () => {
      if (activePointerIdRef.current !== null) {
        activePointerIdRef.current = null;
        onScrubbingChangeRef.current?.(false);
      }
    };
  }, []);

  const fireTick = () => {
    Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isDisabled || activePointerIdRef.current !== null) return;
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    activePointerIdRef.current = e.pointerId;
    e.currentTarget.setPointerCapture(e.pointerId);
    const clickRatio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    const initialMs = clickRatio * safeDur;
    startState.current = {
      x: e.clientX,
      y: e.clientY,
      baseMs: initialMs,
      lastBucket: Math.floor(clickRatio * 20)
    };
    lastPreviewMsRef.current = initialMs;
    gearRef.current = 'normal';
    setDragging(true);
    setGear('normal');
    setPreviewMs(initialMs);
    onScrubbingChange?.(true);
    fireTick();
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isDisabled || e.pointerId !== activePointerIdRef.current) return;
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;

    const dy = Math.abs(e.clientY - startState.current.y);
    let factor = 1;
    let nextGear: 'normal' | 'fine' | 'micro' = 'normal';
    if (dy > 90) {
      factor = 0.1;
      nextGear = 'micro';
    } else if (dy > 38) {
      factor = 0.25;
      nextGear = 'fine';
    }
    if (nextGear !== gearRef.current) {
      // Re-anchor horizontal drag origin on gear shift so scaling never teleports the playhead backward
      startState.current.x = e.clientX;
      startState.current.baseMs = lastPreviewMsRef.current ?? startState.current.baseMs;
      gearRef.current = nextGear;
      setGear(nextGear);
    }

    const dxRatio = (e.clientX - startState.current.x) / rect.width;
    const nextMs = Math.min(safeDur, Math.max(0, startState.current.baseMs + dxRatio * safeDur * factor));
    lastPreviewMsRef.current = nextMs;
    setPreviewMs(nextMs);

    const bucket = Math.floor((nextMs / safeDur) * 20);
    if (bucket !== startState.current.lastBucket) {
      startState.current.lastBucket = bucket;
      fireTick();
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (activePointerIdRef.current === null || e.pointerId !== activePointerIdRef.current) return;
    activePointerIdRef.current = null;
    const commitMs = lastPreviewMsRef.current;
    lastPreviewMsRef.current = null;
    gearRef.current = 'normal';
    setDragging(false);
    setGear('normal');
    onScrubbingChange?.(false);
    if (commitMs !== null && !isDisabled) {
      onSeek(commitMs);
    }
    setPreviewMs(null);
  };

  const handlePointerCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    if (activePointerIdRef.current === null || e.pointerId !== activePointerIdRef.current) return;
    activePointerIdRef.current = null;
    lastPreviewMsRef.current = null;
    gearRef.current = 'normal';
    setDragging(false);
    setGear('normal');
    setPreviewMs(null);
    onScrubbingChange?.(false);
  };

  const readoutText =
    readoutMode === 'elapsed_total' && hasDuration
      ? `of ${formatTimecode(safeDur)}`
      : formatProgressReadout({
          mode: readoutMode,
          positionMs: activeMs,
          durationMs: safeDur,
          chapterIndex,
          totalChapters: chapterCount,
          playbackSpeed,
          bookElapsedMs,
          bookTotalMs,
          includeSpeed
        });

  return (
    <div className={`relative flex flex-col gap-0 select-none ${isDisabled ? 'opacity-50' : ''}`}>
      {dragging && (
        <div
          className="liquid-glass pointer-events-none absolute -top-11 z-20 -translate-x-1/2 rounded-full px-3 py-1 whitespace-nowrap"
          style={{ left: `clamp(78px, ${pct}%, calc(100% - 78px))` }}
        >
          <span className="font-mono-num text-[12px] font-semibold text-[var(--ink-primary)]">
            {formatTimecode(activeMs)}
          </span>
          {gear !== 'normal' && (
            <span className="ml-1.5 text-[11px] font-bold tracking-wider text-[var(--accent)] uppercase">
              {gear === 'micro' ? '0.1× Fine' : '0.25× Fine'}
            </span>
          )}
        </div>
      )}

      <div
        ref={trackRef}
        role="slider"
        tabIndex={isDisabled ? -1 : 0}
        aria-label="Audiobook precision scrubber"
        aria-disabled={isDisabled}
        aria-valuemin={0}
        aria-valuemax={Math.round(safeDur / 1000)}
        aria-valuenow={Math.round(activeMs / 1000)}
        aria-valuetext={`${formatTimecode(activeMs)} of ${formatTimecode(safeDur)}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onKeyDown={(e) => {
          if (isDisabled) return;
          const step = e.shiftKey ? 30_000 : 10_000;
          if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
            e.preventDefault();
            onSeek(Math.max(0, activeMs - step));
          } else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
            e.preventDefault();
            onSeek(Math.min(safeDur, activeMs + step));
          } else if (e.key === 'PageDown') {
            e.preventDefault();
            onSeek(Math.max(0, activeMs - 60_000));
          } else if (e.key === 'PageUp') {
            e.preventDefault();
            onSeek(Math.min(safeDur, activeMs + 60_000));
          } else if (e.key === 'Home') {
            e.preventDefault();
            onSeek(0);
          } else if (e.key === 'End') {
            e.preventDefault();
            onSeek(safeDur);
          }
        }}
        className={`relative flex h-10 touch-none items-center ${isDisabled ? 'cursor-not-allowed' : 'cursor-grab active:cursor-grabbing'}`}
      >
        {/* Intro / Outro trim zones */}
        {introPct > 0 && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute top-2 bottom-2 left-0 rounded-l bg-[var(--warning-soft)]"
            style={{ width: `${introPct}%` }}
          />
        )}
        {outroPct > 0 && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute top-2 bottom-2 right-0 rounded-r bg-[var(--warning-soft)]"
            style={{ width: `${outroPct}%` }}
          />
        )}

        {/* Bookmark amber pin markers */}
        {hasDuration && bookmarkPositionsMs.map((posMs, idx) => {
          const pinPct = Math.min(99, Math.max(1, (posMs / safeDur) * 100));
          return (
            <span
              key={`${Math.round(posMs)}-${idx}`}
              aria-hidden="true"
              className="pointer-events-none absolute top-0.5 h-2 w-2 -translate-x-1/2 rounded-full bg-[var(--warning)] shadow-sm ring-1 ring-[var(--canvas)]"
              style={{ left: `${pinPct}%` }}
            />
          );
        })}

        {/* 48-tick ruler strip */}
        <div aria-hidden="true" className="pointer-events-none flex w-full items-center justify-between px-0.5">
          {Array.from({ length: TOTAL_TICKS }).map((_, i) => {
            const tickPct = (i / (TOTAL_TICKS - 1)) * 100;
            const isMajor = i % 8 === 0;
            const isMid = i % 4 === 0;
            const passed = tickPct <= pct;
            const h = isMajor ? 15 : isMid ? 10 : 5;
            return (
              <span
                key={i}
                className="w-[1.5px] rounded-full transition-colors duration-100"
                style={{
                  height: `${h}px`,
                  backgroundColor: passed ? 'var(--accent)' : 'var(--rule-strong)'
                }}
              />
            );
          })}
        </div>

        {/* Luminous tall needle playhead (GPU scaleY only, zero height reflow) */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 h-[24px] -translate-x-1/2 -translate-y-1/2 transition-transform duration-150"
          style={{
            left: `${pct}%`,
            transform: `scaleY(${dragging ? 1.33 : 1})`
          }}
        >
          <div
            className="h-full w-[3.5px] rounded-full bg-[var(--accent)]"
            style={{
              boxShadow: dragging ? '0 0 14px var(--accent-glow), 0 0 4px var(--accent)' : '0 2px 6px rgba(0,0,0,0.35)'
            }}
          />
        </div>
      </div>

      {/* Tap-toggle remaining time pill (44px invisible tap area, slim visual weight matching elapsed time) */}
      <div className="font-mono-num flex items-center justify-between text-[12px] font-medium text-[var(--ink-secondary)]">
        <span>{formatTimecode(activeMs)}</span>
        <button
          type="button"
          onClick={onCycleReadout}
          aria-label={`Progress readout ${readoutText}. Tap to cycle display mode`}
          className="-my-2 flex min-h-[44px] items-center transition active:scale-95"
          title="Tap to cycle Chapter left / Book left / % / Total / Files"
        >
          <span className="rounded-full bg-[var(--va-scrubber-chip,var(--surface-sunken))] px-2.5 py-1 text-[11px] leading-none font-semibold text-[var(--ink-secondary)]">
            {readoutText}
          </span>
        </button>
      </div>
    </div>
  );
}
