/**
 * pageTransitionTokens.ts
 *
 * Page and surface transition tokens and motion constants.
 */

export const TRANSITION_TIMINGS = {
  ENTER_MS: 360,
  REDUCED_ENTER_MS: 180,
  EXIT_MS: 180,
  PAGE_CROSSFADE_MS: 360,
  /** Sequential page switch (UI-ENTER-4): leaving page fades to 0 in 120ms (80ms Lite/reduced), then new page enters. */
  PAGE_EXIT_MS: 120,
  PAGE_EXIT_REDUCED_MS: 80,
  PAGE_ENTER_DELAY_MS: 0,
  PAGE_ENTER_MS: 360,
  POPUP_ENTER_MS: 360,
  POPUP_EXIT_MS: 200,
  OVERLAY_ENTER_MS: 240,
  OVERLAY_EXIT_MS: 200,
  FAB_ENTER_MS: 360,
  STAGGER_MS: 90,
  SPRING_STIFFNESS: 300,
  SPRING_DAMPING: 26,
  STAGGER_DELAYS: {
    HEADER: 0,
    CONTROLS: 0.09,
    CONTENT: 0.18,
    DOCK: 0.27,
  },
  TRANSFORMS: {
    PAGE_ENTER_INITIAL: 'translate3d(0, 10px, 0)',
    PAGE_ENTER_MOBILE_INITIAL: 'translate3d(0, 10px, 0)',
    ELEMENT_ENTER_INITIAL: 'translate3d(0, 10px, 0)',
    ELEMENT_ENTER_MOBILE_INITIAL: 'translate3d(0, 10px, 0)',
    POPUP_ENTER_INITIAL: 'scale(0.97) translate3d(0, 24px, 0)',
    POPUP_ENTER_MOBILE_INITIAL: 'scale(0.97) translate3d(0, 24px, 0)',
    POPUP_EXIT: 'scale(0.95) translate3d(0, 24px, 0)',
    PAGE_EXIT: 'none',
  },
} as const;

/**
 * Shared transition motion constants:
 * - Content entrance: 10px rise, cubic-bezier(0.22, 1, 0.36, 1), 360ms, transform only (no opacity on glass ancestors).
 * - Outgoing view: 0px movement, opacity fade 100% -> 0%.
 * - Popup entrance: 24px rise + scale(0.97 -> 1.0), cubic-bezier(0.16, 1, 0.3, 1), 360ms.
 * - Popup exit: 24px drop + scale(1.0 -> 0.95), cubic-bezier(0.3, 0, 0.8, 0.15), 200ms.
 */
export const TRANSITION_MOTION = {
  SPRING_FAB: { stiffness: 260, damping: 22 },
  MS_PER_SECOND: 1000,
  MICRO_MS: {
    HINT: 140,
    RATIONALE: 180,
    ACCORDION: 200,
  },
  SCALE: {
    ENTER_FROM: 0.98,
    POPUP_ENTER_FROM: 0.96,
    POPUP_EXIT_TO: 0.96,
    PRESS_TO: 0.97,
    MAX: 1.04,
  },
  STAGGER_STEP_MS: 90,
  STAGGER_CAP: 3,
  TRANSFORM_ORIGIN: 'center center',
  ENTRANCE: {
    DURATION_MS: 360,
    DURATION_MS_MOBILE: 360,
    DISTANCE_PX: 10,
    DISTANCE_PX_MOBILE: 10,
    OVERSHOOT_PX: 0,
    SCALE_FROM: 1,
    SCALE_FROM_MOBILE: 1,
    BLUR_PX: 0,
    TRANSFORM_ORIGIN: 'center center',
    VARIANTS: {
      RISE: { DURATION_MS: 360, DURATION_MS_MOBILE: 360, DISTANCE_PX: 10, DISTANCE_PX_MOBILE: 10, SCALE_FROM: 1, SCALE_FROM_MOBILE: 1, BLUR_PX: 0 },
      CARD: { DURATION_MS: 360, DURATION_MS_MOBILE: 360, DISTANCE_PX: 10, DISTANCE_PX_MOBILE: 10, SCALE_FROM: 1, SCALE_FROM_MOBILE: 1, BLUR_PX: 0, STAGGER_MS: 90 },
      HERO: { DURATION_MS: 360, DURATION_MS_MOBILE: 360, DISTANCE_PX: 10, DISTANCE_PX_MOBILE: 10, SCALE_FROM: 1, SCALE_FROM_MOBILE: 1, BLUR_PX: 0 },
      POPUP: { DURATION_MS: 360, DURATION_MS_MOBILE: 360, DISTANCE_PX: 24, DISTANCE_PX_MOBILE: 24, SCALE_FROM: 0.97, SCALE_FROM_MOBILE: 0.97, BLUR_PX: 0 },
    },
  },
} as const;
