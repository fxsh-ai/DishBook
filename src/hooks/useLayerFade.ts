/**
 * useLayerFade.ts — fades the parts of a swap layer that would otherwise appear or vanish at rest.
 *
 * The crossfade stylesheet (transitions.css) animates known content classes inside
 * `.tab-crossfade-layer` (`.entrance`, `.glass-card > *`, hub cards, list items). Content
 * outside those classes (plain text panels, forms, a lone glass slab) had no motion, so a swap
 * replaced it in a single frame.
 *
 * On a swap this hook walks the layer once and fades every block that is not already animating,
 * choosing the fading element so backdrop blur survives. Opacity below 1 on an ancestor makes it
 * the backdrop root of every glass surface inside it, and those surfaces then blur nothing:
 *   - a block that holds no glass fades as a whole;
 *   - a glass surface fades itself (opacity on the filtered element keeps its blur);
 *   - a block that holds glass is never faded; the walk descends into it instead.
 * A block that already animates (own animation, or opacity already below 1 such as a framer
 * `initial`) is left alone, and so is a block whose leaves animate when it holds no glass.
 */

import { useLayoutEffect, useRef } from 'react';
import type { RefObject } from 'react';

export type LayerFadeDirection = 'in' | 'out';

const FADE = {
  in: { duration: 340, delay: 80, easing: 'cubic-bezier(0.2, 0.6, 0.3, 1)', fill: 'backwards' as const },
  out: { duration: 260, delay: 0, easing: 'cubic-bezier(0.4, 0, 0.6, 1)', fill: 'forwards' as const },
};

function hasBlur(cs: CSSStyleDeclaration): boolean {
  const bf = cs.backdropFilter || cs.getPropertyValue('-webkit-backdrop-filter');
  return !!bf && bf !== 'none';
}

const VISIBILITY_PROPS = /^(opacity|transform|translate|scale|rotate)$/;

/** Only motion that shows or hides an element counts; a focus ring or color transition does not. */
function showsOrHides(animation: Animation): boolean {
  const property = (animation as Animation & { transitionProperty?: string }).transitionProperty;
  if (property) return VISIBILITY_PROPS.test(property);
  const effect = animation.effect as KeyframeEffect | null;
  if (!effect || typeof effect.getKeyframes !== 'function') return true;
  return effect.getKeyframes().some((frame) => Object.keys(frame).some((key) => VISIBILITY_PROPS.test(key)));
}

function animatesItself(el: Element, cs: CSSStyleDeclaration): boolean {
  if (parseFloat(cs.opacity) < 0.99) return true;
  return typeof el.getAnimations === 'function' && el.getAnimations().some(showsOrHides);
}

function subtreeAnimates(el: Element): boolean {
  return typeof el.getAnimations === 'function' && el.getAnimations({ subtree: true }).some(showsOrHides);
}

export function holdsGlass(el: Element): boolean {
  for (const d of Array.from(el.querySelectorAll('*'))) {
    if (hasBlur(getComputedStyle(d))) return true;
  }
  return false;
}

/** Collects the elements to fade inside `root`, following the blur-safe rules above. */
export function collectFadeTargets(root: Element): Element[] {
  const out: Element[] = [];
  const visit = (el: Element, isRoot: boolean) => {
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') return;
    if (!isRoot && animatesItself(el, cs)) return;
    if (!isRoot && hasBlur(cs)) {
      out.push(el);
      return;
    }
    if (!holdsGlass(el)) {
      if (!subtreeAnimates(el)) out.push(el);
      return;
    }
    for (const child of Array.from(el.children)) visit(child, false);
  };
  visit(root, true);
  return out;
}

const FADE_IN_DELAY_RATIO = 0.15;
const FADE_OUT_DURATION_RATIO = 0.65;

/** An explicit duration is the total budget: a fade-in waits 15% of it, a fade-out finishes in 65% of it. */
function explicitTiming(direction: LayerFadeDirection, durationMs: number): { delay: number; duration: number } {
  if (direction === 'out') return { delay: 0, duration: Math.max(1, Math.round(durationMs * FADE_OUT_DURATION_RATIO)) };
  const delay = Math.round(durationMs * FADE_IN_DELAY_RATIO);
  return { delay, duration: Math.max(1, durationMs - delay) };
}

/** Starts the fades and returns them, so a caller that keeps the layer mounted can cancel them. */
export function fadeLayer(root: Element, direction: LayerFadeDirection, durationMs?: number): Animation[] {
  if (typeof (root as HTMLElement).animate !== 'function') return [];
  const { easing, fill } = FADE[direction];
  const { delay, duration } =
    durationMs === undefined ? FADE[direction] : explicitTiming(direction, durationMs);
  const frames = direction === 'in' ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 1 }, { opacity: 0 }];
  return collectFadeTargets(root).map((el) => (el as HTMLElement).animate(frames, { duration, delay, easing, fill }));
}

/**
 * Runs `fadeLayer` on `ref` whenever `swapKey` changes after the first render (the first render
 * is a mount, not a swap) and `active` is true.
 */
export function useLayerFade(
  ref: RefObject<HTMLElement | null>,
  swapKey: unknown,
  direction: LayerFadeDirection,
  active = true,
): void {
  const first = useRef(true);
  // The fade reads the latest direction, but a direction change alone is not a swap.
  const directionRef = useRef(direction);
  useLayoutEffect(() => {
    directionRef.current = direction;
  });
  useLayoutEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (!active || !ref.current) return;
    const animations = fadeLayer(ref.current, directionRef.current);
    // Cancels on unmount and on the next swap; a new swap restarts opacity, so cutting the old fade is intended.
    return () => {
      for (const animation of animations) animation.cancel();
    };
    // swapKey (and active) decide when a swap happens; the direction is read from its ref on purpose.
  }, [swapKey, active, ref]);
}
