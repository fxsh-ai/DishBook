/**
 * useScrollEdgeFade.ts — marks a scroll container with `data-fade-top` / `data-fade-bottom` while more content
 * lies past that edge, and exposes a continuous `--scroll-top-fade` ratio (0..1 over 0..24px) so top-edge
 * fades ramp smoothly with scroll instead of popping in.
 */
import { useCallback, useRef } from 'react';

const EDGE_SLACK_PX = 2;
const SCROLL_TOP_FADE_VAR = '--scroll-top-fade';
const TOP_EDGE_SCROLL_RANGE_PX = 24;

/** Maps scrollTop to a 0..1 fade ratio over the first 24px of scroll. */
export function computeTopEdgeScrollOpacity(scrollTop: number): number {
  if (!Number.isFinite(scrollTop) || scrollTop <= 0) return 0;
  if (scrollTop >= TOP_EDGE_SCROLL_RANGE_PX) return 1;
  return scrollTop / TOP_EDGE_SCROLL_RANGE_PX;
}

export function useScrollEdgeFade(): (el: HTMLElement | null) => void {
  const dispose = useRef<(() => void) | null>(null);
  return useCallback((el: HTMLElement | null) => {
    dispose.current?.();
    dispose.current = null;
    if (!el) return;
    const update = () => {
      el.toggleAttribute('data-fade-top', el.scrollTop > EDGE_SLACK_PX);
      el.toggleAttribute('data-fade-bottom', el.scrollTop + el.clientHeight < el.scrollHeight - EDGE_SLACK_PX);
      el.style.setProperty(SCROLL_TOP_FADE_VAR, computeTopEdgeScrollOpacity(el.scrollTop).toFixed(4));
    };
    update();
    el.addEventListener('scroll', update, { passive: true });
    const resize = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
    resize?.observe(el);
    const mutate = typeof MutationObserver !== 'undefined' ? new MutationObserver(update) : null;
    mutate?.observe(el, { childList: true, subtree: true });
    dispose.current = () => {
      el.removeEventListener('scroll', update);
      resize?.disconnect();
      mutate?.disconnect();
    };
  }, []);
}
