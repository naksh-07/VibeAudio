import { useEffect, useRef } from 'react';
import { Haptics, ImpactStyle } from '@capacitor/haptics';

interface LongPressOptions {
  disabled?: boolean;
  delayMs?: number;
  moveSlopPx?: number;
  onTap: () => void;
  onHold: () => void;
}

/**
 * Reusable pointer + keyboard long-press handler with pointer capture, move-slop cancellation,
 * primary-button guard, and safe disabled re-check inside the timeout so button scale animations
 * (`active:scale-88`) or locking mid-press never cause ghost holds or dropped taps.
 */
export function useLongPress({
  disabled = false,
  delayMs = 480,
  moveSlopPx = 12,
  onTap,
  onHold
}: LongPressOptions) {
  const timerRef = useRef<number | null>(null);
  const firedRef = useRef(false);
  const activePointerIdRef = useRef<number | null>(null);
  const startRef = useRef<{ x: number; y: number } | null>(null);
  const callbacksRef = useRef({ onTap, onHold, disabled });
  callbacksRef.current = { onTap, onHold, disabled };

  const clearTimer = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  useEffect(() => clearTimer, []);

  const cancel = () => {
    activePointerIdRef.current = null;
    startRef.current = null;
    clearTimer();
  };

  return {
    onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
      if (callbacksRef.current.disabled || activePointerIdRef.current !== null) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      activePointerIdRef.current = e.pointerId;
      firedRef.current = false;
      startRef.current = { x: e.clientX, y: e.clientY };
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore synthetic events without active pointerId
      }
      clearTimer();
      timerRef.current = window.setTimeout(() => {
        if (activePointerIdRef.current === null || callbacksRef.current.disabled) return;
        firedRef.current = true;
        Haptics.impact({ style: ImpactStyle.Medium }).catch(() => {});
        callbacksRef.current.onHold();
      }, delayMs);
    },
    onPointerMove: (e: React.PointerEvent<HTMLButtonElement>) => {
      if (activePointerIdRef.current !== e.pointerId || !startRef.current) return;
      if (Math.hypot(e.clientX - startRef.current.x, e.clientY - startRef.current.y) > moveSlopPx) {
        cancel();
      }
    },
    onPointerUp: (e: React.PointerEvent<HTMLButtonElement>) => {
      if (activePointerIdRef.current !== e.pointerId) return;
      const didFire = firedRef.current;
      cancel();
      if (!didFire && !callbacksRef.current.disabled) {
        Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
        callbacksRef.current.onTap();
      }
    },
    onPointerCancel: (e: React.PointerEvent<HTMLButtonElement>) => {
      if (activePointerIdRef.current === e.pointerId) cancel();
    },
    onContextMenu: (e: React.MouseEvent<HTMLButtonElement>) => {
      e.preventDefault();
    },
    onKeyDown: (e: React.KeyboardEvent<HTMLButtonElement>) => {
      if (callbacksRef.current.disabled || e.repeat) return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        if (e.shiftKey) callbacksRef.current.onHold();
        else callbacksRef.current.onTap();
      }
    }
  };
}
