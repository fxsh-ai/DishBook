import { useCallback, useEffect, useState } from 'react';

/** Near the top of the page the dock always shows. */
const DOCK_REVEAL_TOP_PX = 80;
/** Scroll jitter smaller than this does not flip the dock. */
const DOCK_SCROLL_SLOP_PX = 6;
/** A back swipe has to start this close to the left edge. */
const EDGE_START_PX = 24;
/** And travel this far to the right before release. */
const EDGE_COMMIT_PX = 80;

/** True while the user scrolls down the page; false on scroll up or near the top. */
export function useHideOnScrollDown(resetKey: string): boolean {
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    setHidden(false);
    let lastY = window.scrollY;
    let frame = 0;
    const onScroll = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        const y = window.scrollY;
        const delta = y - lastY;
        if (y < DOCK_REVEAL_TOP_PX) setHidden(false);
        else if (Math.abs(delta) >= DOCK_SCROLL_SLOP_PX) setHidden(delta > 0);
        else return;
        lastY = y;
      });
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [resetKey]);

  return hidden;
}

function placeInHistory(state: unknown): string | null {
  return state && typeof state === 'object' && 'place' in state && typeof state.place === 'string' ? state.place : null;
}

/**
 * Keeps the open restaurant in browser history, so the system back button, the browser's own
 * edge swipe and the in-app back button all land on the list.
 */
export function useRestaurantHistory(): [string | null, (id: string | null) => void] {
  // A reload on a detail page keeps its history entry, so start from it.
  const [activeId, setActiveId] = useState<string | null>(() => placeInHistory(window.history.state));

  useEffect(() => {
    const onPop = (e: PopStateEvent) => setActiveId(placeInHistory(e.state));
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // Stable, so callers can hand it to effects without re-subscribing every render.
  const navigate = useCallback((id: string | null) => {
    if (id) {
      window.history.pushState({ place: id }, '');
      setActiveId(id);
    } else if (placeInHistory(window.history.state)) {
      window.history.back();
    } else {
      setActiveId(null);
    }
  }, []);

  return [activeId, navigate];
}

/**
 * A home-screen app has no browser chrome, so iOS gives it no edge swipe. Add one there only;
 * in a browser tab the browser's own gesture already goes back through history.
 */
export function useEdgeSwipeBack(enabled: boolean, onBack: () => void) {
  useEffect(() => {
    if (!enabled || !window.matchMedia('(display-mode: standalone)').matches) return;
    let start: { x: number; y: number } | null = null;

    const onStart = (e: TouchEvent) => {
      const t = e.touches[0];
      // Swipe rows own their horizontal gesture, and nothing goes back behind an open sheet or dialog.
      const owned =
        (e.target instanceof Element && e.target.closest('.swipe-row')) ||
        document.querySelector('[role="dialog"], [role="alertdialog"]');
      start =
        t && !owned && e.touches.length === 1 && t.clientX <= EDGE_START_PX ? { x: t.clientX, y: t.clientY } : null;
    };
    const onEnd = (e: TouchEvent) => {
      const t = e.changedTouches[0];
      if (!start || !t) return;
      const dx = t.clientX - start.x;
      const dy = Math.abs(t.clientY - start.y);
      start = null;
      if (dx >= EDGE_COMMIT_PX && dy < dx) onBack();
    };

    window.addEventListener('touchstart', onStart, { passive: true });
    window.addEventListener('touchend', onEnd, { passive: true });
    return () => {
      window.removeEventListener('touchstart', onStart);
      window.removeEventListener('touchend', onEnd);
    };
  }, [enabled, onBack]);
}
