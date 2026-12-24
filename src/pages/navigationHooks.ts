import { useCallback, useEffect, useRef, useState } from 'react';

/** In a browser tab, leave the first few pixels to the browser's own edge swipe. */
const BROWSER_EDGE_PX = 20;
/** A back swipe can start anywhere in the left part of the screen. */
const START_ZONE_FRACTION = 0.45;
/** Movement before the gesture decides between a sideways swipe and a scroll. */
const INTENT_PX = 8;
/** Release past this share of the width, or flick right faster than this, to go back. */
const COMMIT_FRACTION = 0.25;
const FLICK_PX_PER_MS = 0.42;
const SPRING_BACK_EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';
/** Things that own their own horizontal drag or text selection. */
const OWNS_GESTURE = '.kit-chip-group, .dl-photo-strip, input, textarea, [contenteditable="true"]';
/** The page the back swipe drags; set on the detail page's root. */
export const SWIPE_PAGE_ATTR = 'data-swipe-back-page';
/** Optional backdrop scrim synced 1:1 with the detail overlay during swipe-back. */
export const SWIPE_BACKDROP_ATTR = 'data-swipe-back-backdrop';

/** Rolling 60ms velocity tracker; smooths iOS Safari's zero-delta trailing touchmove and respects deceleration. */
export function createVelocityTracker(windowMs = 60) {
  const samples: Array<{ pos: number; t: number }> = [];
  return {
    push(pos: number, t: number) {
      samples.push({ pos, t });
      const cutoff = t - windowMs;
      while (samples.length > 2 && samples[0]!.t < cutoff) samples.shift();
    },
    velocity(now: number): number {
      const last = samples[samples.length - 1];
      if (!last || now - last.t > 90) return 0;
      const cutoff = now - windowMs;
      let first = samples[0]!;
      for (const s of samples) {
        if (s.t >= cutoff) {
          first = s;
          break;
        }
      }
      const dt = Math.max(now, last.t) - first.t;
      return dt > 0 ? (last.pos - first.pos) / dt : 0;
    },
    reset() {
      samples.length = 0;
    },
  };
}

export interface VelocityGlideOptions {
  from: number;
  to: number;
  velocity: number;
  minSpeed?: number;
  maxSpeed?: number;
  minMs?: number;
  maxMs?: number;
  dismiss?: boolean;
  onUpdate: (pos: number) => void;
  onDone: () => void;
}

/**
 * C1 velocity-matched cubic Hermite glide on requestAnimationFrame.
 * Matches the finger's release speed on frame 0 so flicking a short distance and dragging far feel
 * identically smooth, with zero velocity hitch, overshoot, or stalling at the screen edge.
 */
export function animateVelocityGlide({
  from,
  to,
  velocity,
  minSpeed = 1.35,
  maxSpeed = 3.2,
  minMs = 95,
  maxMs = 340,
  dismiss = true,
  onUpdate,
  onDone,
}: VelocityGlideOptions): () => void {
  const dist = to - from;
  if (Math.abs(dist) < 0.5 || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
    onUpdate(to);
    const raf = window.requestAnimationFrame(onDone);
    return () => window.cancelAnimationFrame(raf);
  }

  const dir = Math.sign(dist);
  const absDist = Math.abs(dist);
  const vAlong = Math.max(0, velocity * dir);
  const effSpeed = Math.min(maxSpeed, Math.max(minSpeed, vAlong));
  const durationMs = dismiss
    ? Math.min(maxMs, Math.max(minMs, absDist / effSpeed))
    : Math.min(280, Math.max(160, 150 + absDist * 0.38));

  // Start right at the finger's actual release velocity (never jumping to full speed on a gentle drag),
  // then smoothly accelerate off-screen for dismiss or decelerate cleanly to rest for spring-back.
  const rawM0 = vAlong * durationMs;
  const m0Mag = dismiss
    ? Math.min(1.5 * absDist, Math.max(0.25 * absDist, rawM0))
    : Math.min(1.4 * absDist, Math.max(0.35 * absDist, rawM0));
  const m1Mag = dismiss
    ? rawM0 < absDist
      ? 1.45 * absDist
      : Math.min(1.3 * absDist, Math.max(0.85 * absDist, rawM0 * 0.7))
    : 0;
  const m0 = dir * m0Mag;
  const m1 = dir * m1Mag;

  let rafId = 0;
  let cancelled = false;
  const startTime = performance.now();

  const tick = (now: number) => {
    if (cancelled) return;
    const u = Math.min(1, (now - startTime) / durationMs);
    const u2 = u * u;
    const u3 = u2 * u;
    const offset = dist * (3 * u2 - 2 * u3) + m0 * (u3 - 2 * u2 + u) + m1 * (u3 - u2);
    onUpdate(from + offset);
    if (u < 1) {
      rafId = window.requestAnimationFrame(tick);
    } else {
      onUpdate(to);
      onDone();
    }
  };

  rafId = window.requestAnimationFrame(tick);
  return () => {
    cancelled = true;
    window.cancelAnimationFrame(rafId);
  };
}

function placeInHistory(state: unknown): string | null {
  return state && typeof state === 'object' && 'place' in state && typeof state.place === 'string' ? state.place : null;
}

/**
 * Keeps the open restaurant in browser history, so the system back button, the browser's own
 * edge swipe and the in-app back button all land on the list.
 */
export function useRestaurantHistory(): [
  string | null,
  (id: string | null) => void,
  (oldId: string, newId: string) => void,
] {
  // A reload on a detail page keeps its history entry, so start from it.
  const [activeId, setActiveId] = useState<string | null>(() => placeInHistory(window.history.state));
  const activeIdRef = useRef(activeId);
  const pendingBackRef = useRef(0);

  useEffect(() => {
    activeIdRef.current = activeId;
  }, [activeId]);

  useEffect(() => {
    const onPop = (e: PopStateEvent) => {
      if (pendingBackRef.current > 0) {
        pendingBackRef.current -= 1;
        // If another restaurant was opened before this async history.back() settled, keep it open.
        if (activeIdRef.current && placeInHistory(e.state) !== activeIdRef.current) {
          window.history.pushState({ place: activeIdRef.current }, '');
        }
        return;
      }
      const next = placeInHistory(e.state);
      activeIdRef.current = next;
      setActiveId(next);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // Stable, so callers can hand it to effects without re-subscribing every render.
  const navigate = useCallback((id: string | null) => {
    if (id) {
      activeIdRef.current = id;
      // Already on this place (a toast's View from its own page): no second history entry.
      if (placeInHistory(window.history.state) !== id) window.history.pushState({ place: id }, '');
      setActiveId(id);
    } else {
      activeIdRef.current = null;
      setActiveId(null);
      if (placeInHistory(window.history.state)) {
        pendingBackRef.current += 1;
        window.history.back();
      }
    }
  }, []);

  const replaceActiveId = useCallback((oldId: string, newId: string) => {
    if (!oldId || !newId || oldId === newId) return;
    if (activeIdRef.current !== oldId) return;
    activeIdRef.current = newId;
    if (placeInHistory(window.history.state) === oldId) {
      window.history.replaceState({ place: newId }, '');
    }
    setActiveId(newId);
  }, []);

  return [activeId, navigate, replaceActiveId];
}

/**
 * Scrolls to the top using the browser's native smooth scroll so iOS Safari coordinates its
 * collapsing/expanding URL bar natively instead of jumping at y=0 after a JS RAF loop.
 * Waits one frame so an active touch momentum scroll settles on the first tap.
 */
export function useSmoothScrollToTop() {
  const rafRef = useRef<number | null>(null);

  const stop = useCallback(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  useEffect(() => stop, [stop]);

  return useCallback(() => {
    stop();
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduce) {
      window.scrollTo({ top: 0, behavior: 'auto' });
      return;
    }
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null;
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }, [stop]);
}

/**
 * Swipe right from the left part of the screen to dismiss the detail overlay, revealing the live
 * home screen directly underneath. Finishes the velocity-matched glide off-screen with zero React
 * re-renders during flight, then calls onBack() once completely clear of the viewport.
 */
export function useEdgeSwipeBack(enabled: boolean, onBack: () => void) {
  useEffect(() => {
    if (!enabled) return;
    const minX = window.matchMedia('(display-mode: standalone)').matches ? 0 : BROWSER_EDGE_PX;
    const tracker = createVelocityTracker();
    type Drag = {
      page: HTMLElement;
      backdrop: HTMLElement | null;
      x: number;
      originX: number;
      y: number;
      currentDx: number;
      swiping: boolean;
    };
    let drag: Drag | null = null;
    let settleTimer: number | undefined;
    let cancelGlide: (() => void) | null = null;
    let dismissing = false;

    const clear = (page: HTMLElement, backdrop: HTMLElement | null) => {
      page.style.transition = '';
      page.style.transform = 'translate3d(0, 0, 0)';
      page.style.pointerEvents = '';
      page.removeAttribute('data-swipe-active');
      if (backdrop) {
        backdrop.style.transition = '';
        backdrop.style.opacity = '1';
      }
    };

    const springBack = (page: HTMLElement, backdrop: HTMLElement | null, fromX: number) => {
      window.clearTimeout(settleTimer);
      cancelGlide?.();
      cancelGlide = null;
      const ms = Math.round(Math.min(260, Math.max(160, 150 + fromX * 0.5)));
      void page.offsetWidth;
      page.style.transition = `transform ${ms}ms ${SPRING_BACK_EASE}`;
      page.style.transform = 'translateX(0)';
      if (backdrop) {
        backdrop.style.transition = `opacity ${ms}ms ${SPRING_BACK_EASE}`;
        backdrop.style.opacity = '1';
      }
      settleTimer = window.setTimeout(() => clear(page, backdrop), ms);
    };

    const onStart = (e: TouchEvent) => {
      if (dismissing) return;
      // A second finger mid-swipe cancels it rather than leaving the page offset.
      if (drag?.swiping) springBack(drag.page, drag.backdrop, drag.currentDx);
      drag = null;
      const t = e.touches[0];
      // iOS often reports the text node under the finger, so start from its element.
      const el = e.target instanceof Element ? e.target : e.target instanceof Node ? e.target.parentElement : null;
      // Nothing goes back behind an open sheet, dialog or menu.
      const owned =
        el?.closest(OWNS_GESTURE) || document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]');
      const page = document.querySelector<HTMLElement>(`[${SWIPE_PAGE_ATTR}]`);
      const inZone = t && t.clientX >= minX && t.clientX <= window.innerWidth * START_ZONE_FRACTION;
      if (!t || !page || !inZone || owned || e.touches.length !== 1) return;
      const backdrop = document.querySelector<HTMLElement>(`[${SWIPE_BACKDROP_ATTR}]`);
      window.clearTimeout(settleTimer);
      cancelGlide?.();
      cancelGlide = null;
      tracker.reset();
      tracker.push(t.clientX, e.timeStamp);
      drag = {
        page,
        backdrop,
        x: t.clientX,
        originX: t.clientX,
        y: t.clientY,
        currentDx: 0,
        swiping: false,
      };
    };

    const onMove = (e: TouchEvent) => {
      const t = e.touches[0];
      if (!drag || !t) return;
      const rawDx = t.clientX - drag.x;
      const dy = Math.abs(t.clientY - drag.y);
      if (!drag.swiping) {
        if (Math.max(Math.abs(rawDx), dy) < INTENT_PX) return;
        // Mostly sideways and to the right: a back swipe. Anything else is a scroll; let it go.
        if (rawDx <= 0 || dy * 2 >= rawDx) {
          drag = null;
          return;
        }
        drag.swiping = true;
        // Anchor at the threshold point so the overlay starts gliding from 0px without a jump.
        drag.originX = t.clientX;
        drag.page.setAttribute('data-swipe-active', 'true');
        drag.page.style.transition = 'none';
        if (drag.backdrop) drag.backdrop.style.transition = 'none';
      }
      e.preventDefault();
      tracker.push(t.clientX, e.timeStamp);
      drag.currentDx = Math.max(0, t.clientX - drag.originX);
      drag.page.style.transform = `translate3d(${drag.currentDx}px, 0, 0)`;
      if (drag.backdrop) {
        const ratio = Math.max(0, 1 - drag.currentDx / Math.max(1, window.innerWidth));
        drag.backdrop.style.opacity = String(ratio);
      }
    };

    const onEnd = (e: TouchEvent) => {
      const t = e.changedTouches[0];
      const current = drag;
      drag = null;
      if (!current?.swiping) return;
      // An OS-cancelled touch never commits.
      const totalDx = e.type === 'touchend' && t ? t.clientX - current.x : 0;
      const speed = e.type === 'touchend' ? tracker.velocity(e.timeStamp) : 0;
      if (totalDx > window.innerWidth * COMMIT_FRACTION || (totalDx > 0 && speed > FLICK_PX_PER_MS)) {
        dismissing = true;
        const page = current.page;
        const backdrop = current.backdrop;
        const width = Math.max(window.innerWidth, current.currentDx + 1);
        page.style.pointerEvents = 'none';
        if (backdrop) backdrop.style.pointerEvents = 'none';
        // Glide completely off-screen BEFORE calling onBack so zero React re-renders compete with the animation.
        cancelGlide = animateVelocityGlide({
          from: current.currentDx,
          to: width,
          velocity: speed,
          minSpeed: 1.4,
          maxSpeed: 3.4,
          minMs: 90,
          maxMs: 260,
          dismiss: true,
          onUpdate: (x) => {
            page.style.transform = `translate3d(${x}px, 0, 0)`;
            if (backdrop) backdrop.style.opacity = String(Math.max(0, 1 - x / width));
          },
          onDone: () => {
            cancelGlide = null;
            onBack();
          },
        });
      } else {
        springBack(current.page, current.backdrop, current.currentDx);
      }
    };

    window.addEventListener('touchstart', onStart, { passive: true, capture: true });
    window.addEventListener('touchmove', onMove, { passive: false, capture: true });
    window.addEventListener('touchend', onEnd, { passive: true, capture: true });
    window.addEventListener('touchcancel', onEnd, { passive: true, capture: true });
    return () => {
      window.clearTimeout(settleTimer);
      cancelGlide?.();
      if (drag?.swiping) clear(drag.page, drag.backdrop);
      window.removeEventListener('touchstart', onStart, { capture: true });
      window.removeEventListener('touchmove', onMove, { capture: true });
      window.removeEventListener('touchend', onEnd, { capture: true });
      window.removeEventListener('touchcancel', onEnd, { capture: true });
    };
  }, [enabled, onBack]);
}
