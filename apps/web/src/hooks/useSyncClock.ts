import { useEffect, useRef, useState } from 'react';
import { useVibeStore } from '../stores/useVibeStore.ts';

export function getAudioRouteLatencyMs(route?: 'bt_a2dp' | 'bt_le' | 'wired' | 'speaker'): number {
  if (route === 'bt_a2dp') return 180;
  if (route === 'bt_le') return 40;
  return 0;
}

/**
 * High-precision display clock for live CC & Immersion Reader highlighting.
 * Interpolates smoothly between native playbackState ticks via requestAnimationFrame,
 * compensates for Bluetooth A2DP / LE Audio codec latency, and applies user `syncNudgeMs`.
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
  const [displayMs, setDisplayMs] = useState(positionMs);

  // Re-anchor whenever authoritative player position updates
  useEffect(() => {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    anchorRef.current = { posMs: positionMs, perfMs: now };
    const compensated = Math.max(0, positionMs - getAudioRouteLatencyMs(audioRoute) + syncNudgeMs);
    setDisplayMs(durationMs > 0 ? Math.min(durationMs, compensated) : compensated);
  }, [positionMs, durationMs, audioRoute, syncNudgeMs, isPlaying]);

  useEffect(() => {
    if (!active || !isPlaying || typeof requestAnimationFrame !== 'function') return;
    let rafId = 0;
    let lastPush = 0;
    const step = (now: number) => {
      // Update React at ~20 Hz (50ms) — silky for word/sentence sync with minimal CPU overhead
      if (now - lastPush >= 50) {
        lastPush = now;
        const elapsed = Math.max(0, Math.min(1200, now - anchorRef.current.perfMs));
        const pred = anchorRef.current.posMs + elapsed * playbackSpeed;
        const compensated = Math.max(0, pred - getAudioRouteLatencyMs(audioRoute) + syncNudgeMs);
        setDisplayMs(durationMs > 0 ? Math.min(durationMs, compensated) : compensated);
      }
      rafId = requestAnimationFrame(step);
    };
    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [active, isPlaying, playbackSpeed, audioRoute, syncNudgeMs, durationMs]);

  return displayMs;
}
