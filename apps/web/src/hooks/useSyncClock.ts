import { useEffect, useRef, useState } from 'react';
import { useVibeStore } from '../stores/useVibeStore.ts';

export function getAudioRouteLatencyMs(route?: 'bt_a2dp' | 'bt_le' | 'wired' | 'speaker'): number {
  if (route === 'bt_a2dp') return 180;
  if (route === 'bt_le') return 40;
  return 0;
}

/**
 * Display-synchronized playback clock for live CC & Immersion Reader highlighting.
 * Throttled to ~6 Hz (160ms) with >=100ms delta deadband to keep jank low on Android WebView
 * while interpolating smoothly between native playbackState ticks and compensating for BT latency.
 */
export function useSyncClock(active = true): number {
  const positionMs = useVibeStore((s) => s.positionMs);
  const durationMs = useVibeStore((s) => s.durationMs);
  const isPlaying = useVibeStore((s) => s.isPlaying);
  const playbackSpeed = useVibeStore((s) => s.playbackSpeed);
  const audioRoute = useVibeStore((s) => s.audioRoute);
  const syncNudgeMs = useVibeStore((s) => s.syncNudgeMs);

  const anchorRef = useRef<{ posMs: number; perfMs: number }>({
    posMs: positionMs,
    perfMs: typeof performance !== 'undefined' ? performance.now() : 0
  });
  const lastEmittedRef = useRef(positionMs);
  const [displayMs, setDisplayMs] = useState(positionMs);

  useEffect(() => {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    anchorRef.current = { posMs: positionMs, perfMs: now };
  }, [positionMs, isPlaying]);

  useEffect(() => {
    const compensated = Math.max(0, positionMs - getAudioRouteLatencyMs(audioRoute) + syncNudgeMs);
    const clamped = durationMs > 0 ? Math.min(durationMs, compensated) : compensated;
    if (!isPlaying || Math.abs(clamped - lastEmittedRef.current) >= 80) {
      lastEmittedRef.current = clamped;
      setDisplayMs(clamped);
    }
  }, [positionMs, durationMs, audioRoute, syncNudgeMs, isPlaying]);

  useEffect(() => {
    if (!active || !isPlaying || typeof window === 'undefined') return;
    const id = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const elapsed = Math.max(0, Math.min(1200, now - anchorRef.current.perfMs));
      const pred = anchorRef.current.posMs + elapsed * playbackSpeed;
      const compensated = Math.max(0, pred - getAudioRouteLatencyMs(audioRoute) + syncNudgeMs);
      const clamped = durationMs > 0 ? Math.min(durationMs, compensated) : compensated;
      if (Math.abs(clamped - lastEmittedRef.current) >= 100) {
        lastEmittedRef.current = clamped;
        setDisplayMs(clamped);
      }
    }, 160);
    return () => window.clearInterval(id);
  }, [active, isPlaying, playbackSpeed, audioRoute, syncNudgeMs, durationMs]);

  return displayMs;
}
