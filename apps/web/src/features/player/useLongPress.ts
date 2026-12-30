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
 * Reusable pointer + keyboard long-press handler with move-slop cancellation
 * so scrolling/swiping never fires an accidental hold or tap action.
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
  const activeRef = useRef(false);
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
    activeRef.current = false;
    startRef.current = null;
    clearTimer();
  };

  return {
    onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
      if (callbacksRef.current.disabled) return;
      activeRef.current = true;
      firedRef.current = false;
      startRef.current = { x: e.clientX, y: e.clientY };
      clearTimer();
      timerRef.current = window.setTimeout(() => {
        if (!activeRef.current) return;
        firedRef.current = true;
        Haptics.impact({ style: ImpactStyle.Medium }).catch(() => {});
        callbacksRef.current.onHold();
      }, delayMs);
    },
    onPointerMove: (e: React.PointerEvent<HTMLButtonElement>) => {
      if (!activeRef.current || !startRef.current) return;
      if (Math.hypot(e.clientX - startRef.current.x, e.clientY - startRef.current.y) > moveSlopPx) {
        cancel();
      }
    },
    onPointerUp: () => {
      const wasActive = activeRef.current;
      const didFire = firedRef.current;
      cancel();
      if (wasActive && !didFire && !callbacksRef.current.disabled) {
        Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
        callbacksRef.current.onTap();
      }
    },
    onPointerCancel: cancel,
    onPointerLeave: cancel,
    onKeyDown: (e: React.KeyboardEvent<HTMLButtonElement>) => {
      if (callbacksRef.current.disabled || e.repeat) return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        callbacksRef.current.onTap();
      }
    }
  };
}
