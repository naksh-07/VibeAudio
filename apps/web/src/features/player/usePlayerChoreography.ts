import { useCallback, useEffect, useRef, useState } from 'react';

export type PlayerStageState = 'PAUSED' | 'PLAYING_CALM' | 'CC_IMMERSION';

export const PLAY_INITIAL_DIM_MS = 2500;
export const WAKE_REDIM_MS = 5000;

export function resolveStageState(isPlaying: boolean, subtitleOverlayOpen: boolean): PlayerStageState {
  if (subtitleOverlayOpen) return 'CC_IMMERSION';
  return isPlaying ? 'PLAYING_CALM' : 'PAUSED';
}

interface ChoreographyOptions {
  isPlaying: boolean;
  subtitleOverlayOpen: boolean;
  trayOpen: boolean;
  nudgeOpen: boolean;
  scrubbing: boolean;
}

/**
 * 3-state player choreography (`PAUSED` / `PLAYING_CALM` / `CC_IMMERSION`) with opacity-only
 * calm attenuation on playback. Never hides controls or shifts `y` — every dimmed control stays
 * immediately 1-tap live, and keyboard/TalkBack focus suspends auto-dim.
 */
export function usePlayerChoreography({
  isPlaying,
  subtitleOverlayOpen,
  trayOpen,
  nudgeOpen,
  scrubbing
}: ChoreographyOptions) {
  const stageState = resolveStageState(isPlaying, subtitleOverlayOpen);
  const [hudAwake, setHudAwake] = useState(true);
  const [focusHeld, setFocusHeld] = useState(false);
  const dimTimerRef = useRef<number | null>(null);

  const clearDimTimer = useCallback(() => {
    if (dimTimerRef.current !== null) {
      window.clearTimeout(dimTimerRef.current);
      dimTimerRef.current = null;
    }
  }, []);

  const scheduleDim = useCallback(
    (delayMs: number) => {
      clearDimTimer();
      dimTimerRef.current = window.setTimeout(() => {
        setHudAwake(false);
      }, delayMs);
    },
    [clearDimTimer]
  );

  // Settle softly into calm dim 2.5s after play starts; wake immediately when paused or overlays open
  useEffect(() => {
    if (!isPlaying || trayOpen || nudgeOpen || scrubbing || focusHeld) {
      clearDimTimer();
      setHudAwake(true);
      return;
    }
    setHudAwake(true);
    scheduleDim(PLAY_INITIAL_DIM_MS);
    return clearDimTimer;
  }, [isPlaying, trayOpen, nudgeOpen, scrubbing, focusHeld, clearDimTimer, scheduleDim]);

  const wakeHud = useCallback(() => {
    setHudAwake(true);
    if (isPlaying && !trayOpen && !nudgeOpen && !scrubbing && !focusHeld) {
      scheduleDim(WAKE_REDIM_MS);
    }
  }, [isPlaying, trayOpen, nudgeOpen, scrubbing, focusHeld, scheduleDim]);

  const onFocusCapture = useCallback(
    (e: React.FocusEvent<HTMLElement>) => {
      // Only hold HUD awake for keyboard / assistive `:focus-visible` focus —
      // touch taps on Play leave DOM focus on the button and must clear any prior keyboard hold.
      const target = e.target as HTMLElement | null;
      let isFocusVisible = false;
      if (target && typeof target.matches === 'function') {
        try {
          isFocusVisible = target.matches(':focus-visible');
        } catch {
          isFocusVisible = false;
        }
      }
      if (!isFocusVisible) {
        setFocusHeld(false);
        return;
      }
      setFocusHeld(true);
      setHudAwake(true);
      clearDimTimer();
    },
    [clearDimTimer]
  );

  const onBlurCapture = useCallback((e: React.FocusEvent<HTMLElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
      setFocusHeld(false);
    }
  }, []);

  const isDimmed = isPlaying && !hudAwake && !trayOpen && !nudgeOpen && !scrubbing && !focusHeld;

  return {
    stageState,
    hudAwake,
    isDimmed,
    secondaryOpacity: isDimmed ? 0.58 : 1,
    dockOpacity: isDimmed ? 0.72 : 1,
    wakeHud,
    onFocusCapture,
    onBlurCapture
  };
}
