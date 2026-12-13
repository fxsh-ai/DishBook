/**
 * Motion tokens for Motion for React (`motion/react`). CSS mirrors live in src/styles/tokens.css
 * (--duration-*, --ease-out, --ease-spring). Page, popup and stagger choreography stays in
 * pageTransitionTokens.ts; this file is the base vocabulary new components pick from.
 *
 * Spatial transitions move things (x, y, scale, layout) and may bounce.
 * Effect transitions change how things look (opacity, color, blur) and never bounce: an
 * overshooting opacity or color reads as a flicker, not as physics.
 */
import { createElement, useContext, useSyncExternalStore, type ReactNode } from 'react';
import { MotionConfig, MotionConfigContext, type Transition } from 'motion/react';

interface SpringToken {
  type: 'spring';
  /** Seconds until the motion looks finished; bounce tail may run past it. */
  visualDuration: number;
  bounce: number;
}

const spring = (visualDuration: number, bounce: number): SpringToken => ({ type: 'spring', visualDuration, bounce });

export const springs = {
  snappy: spring(0.2, 0),
  default: spring(0.3, 0.15),
  gentle: spring(0.45, 0.1),
  bouncy: spring(0.4, 0.3),
} as const satisfies Record<string, Transition>;

export type SpringName = keyof typeof springs;

/** Position, size and scale. */
export const spatial = springs;

/** Opacity, color and filter: same pacing as the spatial springs with the bounce removed. */
export const effects = {
  snappy: spring(springs.snappy.visualDuration, 0),
  default: spring(springs.default.visualDuration, 0),
  gentle: spring(springs.gentle.visualDuration, 0),
  bouncy: spring(springs.bouncy.visualDuration, 0),
} as const satisfies Record<SpringName, Transition>;

/** Milliseconds; same values as --duration-fast/base/slow/slower. */
export const durations = { fast: 100, base: 200, slow: 300, slower: 500 } as const;

/** Same curve as --ease-out. */
export const easeOut = [0.2, 0.8, 0.2, 1] as const;

/** Reduced-motion jump: the value lands at once while opacity feedback keeps its own transition. */
export const instant: Transition = { duration: 0 };

/** App root wrapper: JS-driven motion honors the OS reduced-motion setting (transforms drop, opacity stays). */
export function MotionProvider({ children }: { children: ReactNode }) {
  return createElement(MotionConfig, { reducedMotion: 'user', transition: springs.default }, children);
}

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';
// jsdom and other non-browser hosts have no matchMedia; there is no OS setting to read there.
const reducedMotionQuery = () => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(REDUCED_MOTION_QUERY) : null);
const subscribeReducedMotion = (onChange: () => void) => {
  const query = reducedMotionQuery();
  query?.addEventListener('change', onChange);
  return () => query?.removeEventListener('change', onChange);
};
const osPrefersReducedMotion = () => reducedMotionQuery()?.matches ?? false;

/**
 * Reduced motion for hand-driven effects (blur, stretch, layout ids): the live OS setting, or an app forcing
 * it with <MotionConfig reducedMotion="always">. motion's useReducedMotion reads the OS once and never
 * updates; useReducedMotionConfig ignores the OS outside MotionProvider, since the default config is "never".
 * For the same reason an explicit reducedMotion="never" cannot be told apart from no provider, so it does
 * not override the OS here.
 */
export function useReducedMotionSetting(): boolean {
  const osReduced = useSyncExternalStore(subscribeReducedMotion, osPrefersReducedMotion, () => false);
  const { reducedMotion } = useContext(MotionConfigContext);
  return osReduced || reducedMotion === 'always';
}
