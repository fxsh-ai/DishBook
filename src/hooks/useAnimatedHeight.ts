/**
 * useAnimatedHeight.ts: smoothly animates a frame's height whenever the content inside it resizes,
 * so a sheet grows or shrinks instead of jumping when something appears or disappears.
 * The frame keeps its natural (auto) height; each change plays a WAAPI height animation from the
 * old height to the new one, and a change mid-flight starts from wherever the frame is right now.
 */

import { useEffect, useRef } from 'react';

const RESIZE_MS = 260;
const RESIZE_EASE = 'cubic-bezier(0.32, 0.72, 0, 1)';
const MIN_DELTA_PX = 1;

export function useAnimatedHeight<F extends HTMLElement = HTMLDivElement, I extends HTMLElement = HTMLDivElement>(active: boolean) {
  const frameRef = useRef<F>(null);
  const innerRef = useRef<I>(null);

  useEffect(() => {
    const frame = frameRef.current;
    const inner = innerRef.current;
    if (!active || !frame || !inner || typeof ResizeObserver === 'undefined') return;
    if (typeof frame.animate !== 'function') return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;

    let natural = frame.getBoundingClientRect().height;
    let running: Animation | null = null;

    const observer = new ResizeObserver(() => {
      // While an animation runs, the rect is the animated height: that is where the next one starts.
      const from = frame.getBoundingClientRect().height;
      running?.cancel();
      const to = frame.getBoundingClientRect().height;
      const start = running ? from : natural;
      running = null;
      natural = to;
      if (start <= 0 || to <= 0 || Math.abs(to - start) < MIN_DELTA_PX) return;
      const anim = frame.animate([{ height: `${start}px` }, { height: `${to}px` }], { duration: RESIZE_MS, easing: RESIZE_EASE });
      running = anim;
      anim.onfinish = () => {
        if (running === anim) running = null;
      };
    });

    observer.observe(inner);
    return () => {
      observer.disconnect();
      running?.cancel();
    };
  }, [active]);

  return { frameRef, innerRef };
}
