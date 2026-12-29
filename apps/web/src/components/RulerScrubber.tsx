import { useRef, useState } from 'react';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { formatTimecode } from '@vibeaudio/core';

interface RulerScrubberProps {
  positionMs: number;
  durationMs: number;
  playbackSpeed: number;
  chapterCount: number;
  chapterIndex: number;
  onSeek: (ms: number) => void;
}

const TOTAL_TICKS = 48;

/**
 * Tactile graduated-ruler audiobook scrubber inspired by Pocket Casts & Castro.
 * - Vertical drag changes scrub gear ratio: 1× (normal) → 0.25× (fine) → 0.1× (sentence)
 * - Floating frosted pill readout while dragging
 * - Speed-adjusted remaining time display
 * - Crisp haptic ticks every 5% detent on Android
 */
export function RulerScrubber({
  positionMs,
  durationMs,
  playbackSpeed,
  chapterCount,
  chapterIndex,
  onSeek
}: RulerScrubberProps) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);
  const [previewMs, setPreviewMs] = useState<number | null>(null);
  const [gear, setGear] = useState<'normal' | 'fine' | 'micro'>('normal');
  const startState = useRef<{ x: number; y: number; baseMs: number; lastBucket: number }>({
    x: 0,
    y: 0,
    baseMs: 0,
    lastBucket: -1
  });

  const safeDur = Math.max(1000, durationMs);
  const activeMs = dragging && previewMs !== null ? previewMs : positionMs;
  const pct = Math.min(100, Math.max(0, (activeMs / safeDur) * 100));

  const rawRemainingMs = Math.max(0, safeDur - activeMs);
  const effectiveRemainingMs = playbackSpeed > 0 ? rawRemainingMs / playbackSpeed : rawRemainingMs;

  const fireTick = () => {
    Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const clickRatio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    const initialMs = clickRatio * safeDur;
    startState.current = {
      x: e.clientX,
      y: e.clientY,
      baseMs: initialMs,
      lastBucket: Math.floor(clickRatio * 20)
    };
    setDragging(true);
    setGear('normal');
    setPreviewMs(initialMs);
    fireTick();
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect) return;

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
    setGear(nextGear);

    const dxRatio = (e.clientX - startState.current.x) / rect.width;
    const nextMs = Math.min(safeDur, Math.max(0, startState.current.baseMs + dxRatio * safeDur * factor));
    setPreviewMs(nextMs);

    const bucket = Math.floor((nextMs / safeDur) * 20);
    if (bucket !== startState.current.lastBucket) {
      startState.current.lastBucket = bucket;
      fireTick();
    }
  };

  const handlePointerUp = () => {
    if (!dragging) return;
    setDragging(false);
    setGear('normal');
    if (previewMs !== null) {
      onSeek(previewMs);
    }
    setPreviewMs(null);
  };

  return (
    <div className="relative flex flex-col gap-1.5 select-none">
      {/* Floating frosted precision readout pill while dragging */}
      {dragging && (
        <div
          className="liquid-glass pointer-events-none absolute -top-11 z-20 -translate-x-1/2 rounded-full px-3 py-1 whitespace-nowrap"
          style={{ left: `${Math.min(84, Math.max(16, pct))}%` }}
        >
          <span className="font-mono-num text-[11.5px] font-semibold text-[var(--ink-primary)]">
            {formatTimecode(activeMs)}
          </span>
          {gear !== 'normal' && (
            <span className="ml-1.5 text-[9.5px] font-bold tracking-wider text-[var(--accent)] uppercase">
              {gear === 'micro' ? '0.1× Fine' : '0.25× Fine'}
            </span>
          )}
        </div>
      )}

      {/* Interactive ruler track */}
      <div
        ref={trackRef}
        role="slider"
        tabIndex={0}
        aria-label="Audiobook precision scrubber"
        aria-valuemin={0}
        aria-valuemax={Math.round(safeDur / 1000)}
        aria-valuenow={Math.round(activeMs / 1000)}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className="relative flex h-11 cursor-grab touch-none items-center active:cursor-grabbing"
      >
        {/* Tick ruler strip */}
        <div className="pointer-events-none flex w-full items-center justify-between px-0.5">
          {Array.from({ length: TOTAL_TICKS }).map((_, i) => {
            const tickPct = (i / (TOTAL_TICKS - 1)) * 100;
            const isMajor = i % 8 === 0;
            const isMid = i % 4 === 0;
            const passed = tickPct <= pct;
            const h = isMajor ? 14 : isMid ? 9 : 5;
            return (
              <span
                key={i}
                className="w-[1.5px] rounded-full transition-colors duration-100"
                style={{
                  height: `${h}px`,
                  backgroundColor: passed
                    ? 'var(--accent)'
                    : 'var(--rule-strong)'
                }}
              />
            );
          })}
        </div>

        {/* Luminous tall needle playhead */}
        <div
          className="pointer-events-none absolute top-1/2 -translate-x-1/2 -translate-y-1/2 transition-[height] duration-150"
          style={{
            left: `${pct}%`,
            height: dragging ? '30px' : '22px'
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

      {/* Contextual timecodes */}
      <div className="font-mono-num flex items-center justify-between text-[11.5px] font-medium text-[var(--ink-tertiary)]">
        <span>{formatTimecode(activeMs)}</span>
        <span className="text-[10px] font-semibold tracking-wider text-[var(--ink-tertiary)]/80 uppercase">
          Ch {chapterIndex + 1}/{chapterCount}
        </span>
        <span>
          -{formatTimecode(effectiveRemainingMs)}
          {Math.abs(playbackSpeed - 1) > 0.04 ? ` · ${playbackSpeed.toFixed(2).replace(/\.00$/, '')}×` : ''}
        </span>
      </div>
    </div>
  );
}
