/**
 * Shared spring and duration presets.
 * Immutable `as const` maps rather than enums.
 */

export const SPRING_CONFIGS = {
  DEFAULT: { stiffness: 400, damping: 28, mass: 1 },
  BOUNCY: { stiffness: 420, damping: 26 },
  /** Floating-element spring (stiffness 260, damping 22): single owner for FAB motion. */
  FAB: { stiffness: 260, damping: 22 },
  WHEEL: { stiffness: 420, damping: 32 },
  GRID: { stiffness: 380, damping: 30, mass: 0.8 },
  ACTION_BUTTON: { stiffness: 450, damping: 26, mass: 0.8 },
  ROTATION: { stiffness: 340, damping: 24, mass: 0.6 },
  SNAPPY: { stiffness: 440, damping: 32, mass: 0.8 },
  /** Fluid entrance spring: tension 300, friction 26 with smooth deceleration and natural cushion. */
  ENTRANCE: { stiffness: 300, damping: 26, mass: 1 },
} as const;

export const ANIMATION_DURATIONS = {
  FAST: 0.18,
  STANDARD: 0.22,
  SMOOTH: 0.28,
  MODERATE: 0.3,
  ENTRANCE: 0.38,
} as const;
