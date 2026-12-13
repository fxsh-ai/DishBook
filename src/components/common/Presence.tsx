/**
 * Presence.tsx — shared enter/exit motion for things that appear or disappear inside a screen
 * (banners, rows, empty states, toasts). Render them inside AnimatePresence with a stable key.
 *
 * Enter: a 12px pan over the entrance duration, staggered 40ms per index (capped).
 * Exit: 180ms, panning up 12px.
 *
 * Blur rule: an element that is glass, or that contains glass, never animates opacity
 * (an opacity layer becomes the backdrop root and the blur drops out). Those use
 * `kind="glass"`: pan only, with `collapse` closing the gap they leave behind.
 * On exit a `kind="glass"` wrapper fades its pieces instead (each glass element, and each branch with
 * no glass inside), so it eases out rather than vanishing at the end of the pan.
 * `kind="leaf"` (text, icons, flat rows) also fades, and `MotionGlassCard` / `MotionContainer`
 * fade the glass element itself, which is allowed.
 */
import { forwardRef, useCallback, useEffect, useRef, useState } from 'react';
import { motion, useIsPresent, type HTMLMotionProps, type TargetAndTransition, type Transition } from 'motion/react';
import { useReducedMotionSetting } from '../../animations/motion';
import { TRANSITION_TIMINGS, TRANSITION_MOTION } from '../../animations/pageTransitionTokens';
import { isPageEntranceActive } from '../../animations/pageEntranceCore';
import { useIsSheetEntering } from './sheetEnteringContext';
import { Container } from './Container';
import { GlassCard } from './GlassCard';

const MS = TRANSITION_MOTION.MS_PER_SECOND;
const ENTER_EASE = [0.22, 1, 0.36, 1] as const;
const EXIT_EASE = [0.4, 0, 1, 1] as const;
const COLLAPSE_EASE = [0, 0, 0.58, 1] as const;
const ELEMENT_DISTANCE = TRANSITION_MOTION.ENTRANCE.DISTANCE_PX;
const EXIT_DISTANCE = 12;

export type PresenceKind = 'leaf' | 'glass' | 'glass-self';

export interface PresenceMotion {
  initial: TargetAndTransition;
  animate: TargetAndTransition;
  exit: TargetAndTransition;
}

const enterTransition = (index: number, reduced: boolean, expand = false): Transition => {
  const duration = (reduced ? TRANSITION_TIMINGS.REDUCED_ENTER_MS : TRANSITION_TIMINGS.ENTER_MS) / MS;
  const delay = reduced ? 0 : (Math.min(Math.max(0, index), TRANSITION_MOTION.STAGGER_CAP) * TRANSITION_TIMINGS.STAGGER_MS) / MS;
  return {
    duration,
    ease: [...ENTER_EASE],
    delay,
    // Decelerating ease front-loads height in frame 1; standard ease keeps expanding rows smooth.
    ...(expand ? { height: { duration, ease: [...COLLAPSE_EASE], delay } } : {}),
  };
};

const exitTransition = (reduced: boolean, collapse = false): Transition => {
  const duration = (reduced ? TRANSITION_TIMINGS.REDUCED_ENTER_MS : TRANSITION_TIMINGS.EXIT_MS) / MS;
  return {
    duration,
    ease: [...EXIT_EASE],
    // Decelerating ease front-loads height in frame 1; standard ease keeps collapsing rows smooth.
    ...(collapse ? { height: { duration, ease: [...COLLAPSE_EASE] } } : {}),
  };
};

/** Fields that close the space an element occupied while it leaves. */
const COLLAPSED = { height: 0, marginTop: 0, marginBottom: 0, paddingTop: 0, paddingBottom: 0, overflow: 'hidden' } as const;

/** An element that grows from nothing on entry, so what is below it slides down instead of jumping. */
const GROWN = { height: 'auto', transitionEnd: { overflow: 'visible' } } as const;

export function presenceMotion(
  kind: PresenceKind,
  options: { index?: number; collapse?: boolean; expand?: boolean; reduced?: boolean; suppressEnterPan?: boolean } = {},
): PresenceMotion {
  const { index = 0, collapse = false, expand = false, reduced = false, suppressEnterPan = false } = options;
  const fades = kind !== 'glass';
  const pan = reduced || expand || suppressEnterPan ? 0 : ELEMENT_DISTANCE;
  const exitPan = reduced || (expand && collapse) ? 0 : -EXIT_DISTANCE;
  // Glass never fades in (pan only); suppress both pan and opacity fade while an enclosing page entrance owns mount motion.
  const fadesIn = (kind === 'leaf' || reduced) && !suppressEnterPan;
  return {
    initial: { y: pan, ...(fadesIn ? { opacity: 0 } : {}), ...(expand ? { height: 0, overflow: 'hidden' } : {}) },
    animate: { y: 0, ...(fadesIn ? { opacity: 1 } : {}), ...(expand ? GROWN : {}), transition: enterTransition(index, reduced, expand) },
    exit: { y: exitPan, ...(fades ? { opacity: 0 } : {}), ...(collapse ? COLLAPSED : {}), transition: exitTransition(reduced, collapse) },
  };
}

/** Motion props for one presence item; reduced motion keeps the opacity change and drops the pan. */
export function usePresenceMotion(kind: PresenceKind, options: { index?: number; collapse?: boolean; expand?: boolean } = {}): PresenceMotion {
  const reduced = useReducedMotionSetting();
  const [suppressEnterPan] = useState(() => isPageEntranceActive());
  return presenceMotion(kind, { ...options, reduced, suppressEnterPan });
}

export interface PresenceProps extends Omit<HTMLMotionProps<'div'>, 'initial' | 'animate' | 'exit'> {
  kind?: 'leaf' | 'glass';
  index?: number;
  collapse?: boolean;
  /** Grows from zero height on entry (pairs with `collapse` on exit). */
  expand?: boolean;
}

/** A plain wrapper that animates its own presence. Place inside AnimatePresence with a stable key. */
export const Presence = forwardRef<HTMLDivElement, PresenceProps>(function Presence(
  { kind = 'leaf', index = 0, collapse = false, expand = false, ...rest },
  ref,
) {
  const node = useRef<HTMLDivElement | null>(null);
  const isPresent = useIsPresent();
  const reduced = useReducedMotionSetting();
  const setRef = useCallback(
    (el: HTMLDivElement | null) => {
      node.current = el;
      if (typeof ref === 'function') ref(el);
      else if (ref) ref.current = el;
    },
    [ref],
  );
  // Glass can't fade as a whole (the blur would drop), so on exit its pieces fade instead.
  useEffect(() => {
    if (kind !== 'glass' || isPresent || !node.current) return undefined;
    const fades = fadeTargets(node.current).flatMap((el) =>
      typeof el.animate === 'function'
        ? [el.animate([{ opacity: getComputedStyle(el).opacity }, { opacity: 0 }], { duration: reduced ? TRANSITION_TIMINGS.REDUCED_ENTER_MS : TRANSITION_TIMINGS.EXIT_MS, easing: EXIT_CSS_EASE, fill: 'forwards' })]
        : [],
    );
    return () => fades.forEach((a) => a.cancel());
  }, [kind, isPresent, reduced]);
  const isSheetEntering = useIsSheetEntering();
  const [suppressSheetEnter] = useState(() => isSheetEntering);
  const motionProps = usePresenceMotion(kind, { index, collapse, expand });
  return (
    <motion.div
      ref={setRef}
      data-presence=""
      {...motionProps}
      initial={suppressSheetEnter ? false : motionProps.initial}
      {...rest}
    />
  );
});

const EXIT_CSS_EASE = `cubic-bezier(${EXIT_EASE.join(', ')})`;
const BLUR_SCAN_LIMIT = 300;

function paintsBlur(el: Element): boolean {
  const style = getComputedStyle(el);
  const filter = style.backdropFilter || style.getPropertyValue('-webkit-backdrop-filter');
  return Boolean(filter) && filter !== 'none';
}

/** True when the element or anything inside it paints a backdrop blur (an opacity fade on it would drop the blur). */
export function subtreeBlurs(root: HTMLElement): boolean {
  return [root, ...Array.from(root.querySelectorAll('*')).slice(0, BLUR_SCAN_LIMIT)].some(paintsBlur);
}

/**
 * The elements that can fade so the whole subtree disappears without an opacity layer above any glass:
 * each glass element itself, and each largest branch with no glass inside.
 */
export function fadeTargets(root: HTMLElement): HTMLElement[] {
  const blurring = [root, ...Array.from(root.querySelectorAll<HTMLElement>('*')).slice(0, BLUR_SCAN_LIMIT)].filter(paintsBlur);
  const out: HTMLElement[] = [];
  const visit = (el: HTMLElement) => {
    if (blurring.includes(el) || !blurring.some((b) => el.contains(b))) {
      out.push(el);
      return;
    }
    Array.from(el.children).forEach((child) => visit(child as HTMLElement));
  };
  visit(root);
  return out;
}

/** GlassCard that animates its own presence (it fades itself on exit; fading the glass element is safe). */
export const MotionGlassCard = motion.create(GlassCard);

/** Container that animates its own presence. */
export const MotionContainer = motion.create(Container);
