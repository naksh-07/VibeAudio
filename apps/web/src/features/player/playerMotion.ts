import type { Transition } from 'framer-motion';

/**
 * M3 Expressive motion tokens for NowPlayingView.
 * Strictly GPU-composited (`transform` & `opacity` only — zero height/margin/blur animations).
 */
export const PLAYER_SURFACE_SPRING: Transition = {
  type: 'spring',
  stiffness: 310,
  damping: 32,
  mass: 0.9
};

export const STAGE_MORPH_SPRING: Transition = {
  type: 'spring',
  stiffness: 280,
  damping: 30,
  mass: 1
};

export const TRAY_SHEET_SPRING: Transition = {
  type: 'spring',
  stiffness: 380,
  damping: 34,
  mass: 0.85
};

export const EFFECT_WAKE: Transition = {
  duration: 0.18,
  ease: [0.2, 0, 0, 1]
};

export const EFFECT_CALM_DIM: Transition = {
  duration: 0.45,
  ease: [0.4, 0, 0.2, 1]
};

export const CUE_CROSSFADE: Transition = {
  duration: 0.22,
  ease: [0.2, 0, 0, 1]
};

export const INSTANT_TRANSITION: Transition = {
  duration: 0.01
};

export function pickMotion(preferred: Transition, reducedMotion: boolean | null): Transition {
  return reducedMotion ? INSTANT_TRANSITION : preferred;
}
