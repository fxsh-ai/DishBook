/**
 * changeTransition.ts
 *
 * Canonical change-transition spec for ALL entrance animations.
 *
 * Two modes only:
 *   • Page   — one short whole-page flight (fade + 12px pan-up, 300ms,
 *              shared ease) and nothing else moves. The outgoing page
 *              retires synchronously; settled leaves never replay. A single
 *              brief flight keeps the blur-compromised window short and
 *              compositing constant across the switch.
 *   • Element — any React-driven content change (page switch leaf content,
 *              tab swap, wizard step, list update, any new element):
 *              outgoing element fades out (opacity 1 → 0, no motion) while
 *              the incoming element fades in (opacity 0 → 1) with a small
 *              12px pan-up, simultaneously in a shared grid stack.
 *
 * Kinematics of the incoming pan (y offset in px, p ∈ [0,1] eased progress):
 *   Position:     x(t) = 12 · (1 − p(t))
 *   Speed:        v(t) = dx/dt = −12 · p′(t)
 *   Acceleration: a(t) = dv/dt = −12 · p″(t)
 *
 * No scale, no overshoot, no horizontal motion — fade + 12px rise, nothing else.
 */

export const CHANGE_TRANSITION = {
  /** Incoming element travel distance in px (matches x(t) amplitude). */
  ELEMENT_TRAVEL_PX: 12,
  /** Page layers never translate. */
  PAGE_TRAVEL_PX: 0,
  /** Outgoing elements never translate. */
  ELEMENT_EXIT_TRAVEL_PX: 0,
  /** Canonical easings: soft-launch enter, smooth zero-displacement exit. */
  EASE_ENTER: 'cubic-bezier(0.215, 0.61, 0.355, 1)',
  EASE_EXIT: 'cubic-bezier(0.25, 1, 0.5, 1)',
  /** Canonical durations (ms). Page exit overlaps the full entrance choreography. */
  PAGE_ENTER_MS: 480,
  PAGE_EXIT_MS: 380,
  ELEMENT_ENTER_MS: 500,
  ELEMENT_EXIT_MS: 300,
  CROSSFADE_MS: 560,
  /** Canonical keyframe / class names. */
  KEYFRAMES: {
    PAGE_ENTER: 'pageTransitionEnter',
    PAGE_EXIT: 'pageTransitionExit',
    ELEMENT_ENTER: 'elementTransitionEnter',
    ELEMENT_EXIT: 'elementTransitionExit',
    ENTRANCE_RISE: 'entrance-rise',
    TAB_INCOMING: 'tabCrossfadeIn',
    TAB_OUTGOING: 'tabCrossfadeOut',
    WIPE_IN: 'smoothFadeInUp',
    WIPE_OUT: 'smoothFadeOutDown',
  },
} as const;

/**
 * Eased progress p(t) is supplied by the CSS easing curve; these helpers
 * describe the resulting geometry for any caller-provided progress value.
 */

/** Vertical offset in px of the incoming element at progress p (0 → 12px, 1 → 0px). */
export function elementOffsetY(progress: number): number {
  const p = Math.min(1, Math.max(0, progress));
  return CHANGE_TRANSITION.ELEMENT_TRAVEL_PX * (1 - p);
}

/** First derivative wrt time: v(t) = −12 · p′(t). Caller supplies p′(t) (progress per ms). */
export function elementVelocity(progressRate: number): number {
  return -CHANGE_TRANSITION.ELEMENT_TRAVEL_PX * progressRate;
}

/** Second derivative wrt time: a(t) = −12 · p″(t). Caller supplies p″(t). */
export function elementAcceleration(progressAcceleration: number): number {
  return -CHANGE_TRANSITION.ELEMENT_TRAVEL_PX * progressAcceleration;
}

/** Page layers never move: offset is always 0. */
export function pageOffsetY(): number {
  return CHANGE_TRANSITION.PAGE_TRAVEL_PX;
}

/** Outgoing elements never move: offset is always 0. */
export function elementExitOffsetY(): number {
  return CHANGE_TRANSITION.ELEMENT_EXIT_TRAVEL_PX;
}
