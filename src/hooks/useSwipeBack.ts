/**
 * useSwipeBack.ts — interactive swipe-back for pushed screens.
 *
 * A rightward drag that starts anywhere in the left 40% of `surfaceRef` (not only at the screen edge) drags
 * the surface with the finger. Release past a third of the width, or a flick, slides it off and calls
 * `onBack`; otherwise it springs back. Under reduced motion the surface fades with the drag instead of moving.
 *
 * The drag never starts on a control with its own drag (sliders, segmented toggles, swipe rows, inputs),
 * inside a sideways scroller (carousels), in a dialog, or on selected text, and it gives way to a vertical
 * scroll. In a browser tab the outer edge stays with the browser's own back gesture.
 *
 * PageTransition: pass the returned `onPhaseChange` to the PageTransition inside the surface. The surface
 * stays off screen while the old page fades and resets once the new page is the visible one, so the old
 * page never flashes back into place. Keep the surface outside the page layers: PageTransition owns their style.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { ownsHorizontalDrag } from '../components/gestures/gestureTargets';
import { FLICK_VELOCITY, clearInlineMotion, lockAxis } from '../components/gestures/gesturePhysics';
import { createVelocityTracker } from '../components/gestures/sheetDetents';
import { PAGE_SWITCH_PHASE, markSwipeBackCommitted, type PageSwitchPhase } from '../animations/pageSwitchCore';

/** Share of the surface width, from its left side, where a back swipe may start. */
const START_ZONE_RATIO = 0.45;
/** In a browser tab, leave the left bezel strip to the browser's own edge-swipe so both never race. */
const BROWSER_EDGE_PX = 28;
/** A drag counts as horizontal only when it is this much wider than tall. */
const HORIZONTAL_INTENT = 1.5;
const COMMIT_RATIO = 0.28;
const FLICK_MIN_PX = 24;
const VELOCITY_WINDOW_MS = 60;
const STALE_VELOCITY_MS = 80;
/** Reduced motion: opacity left at a full-width drag. */
const REDUCED_MIN_OPACITY = 0.5;
/** Mirror --duration-base and --duration-spring. */
const SLIDE_OUT_MS = 200;
const SPRING_BACK_MS = 550;
/** If no page change reports back (navigation was blocked), the surface returns on its own. */
const SETTLE_FALLBACK_MS = 1200;

const prefersReducedMotion = () =>
  typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const isStandalone = () =>
  (typeof window.matchMedia === 'function' && window.matchMedia('(display-mode: standalone)').matches) ||
  Boolean((window.navigator as Navigator & { standalone?: boolean }).standalone);

export interface UseSwipeBackOptions {
  /** The element that moves with the finger and listens for the touch. */
  surfaceRef: RefObject<HTMLElement | null>;
  /** True only on a pushed screen with a previous in-app page; never on a tab root. */
  enabled: boolean;
  onBack: () => void;
  /** The page currently shown (the PageTransition `activePage`). */
  pageKey: string;
}

interface SwipeState {
  id: number;
  startX: number;
  startY: number;
  dragging: boolean;
  offset: number;
}

function clearTimer(timerRef: { current: number | null }) {
  if (timerRef.current !== null) {
    window.clearTimeout(timerRef.current);
    timerRef.current = null;
  }
}

export function useSwipeBack({ surfaceRef, enabled, onBack, pageKey }: UseSwipeBackOptions): {
  onPhaseChange: (phase: PageSwitchPhase, visibleKey: string) => void;
} {
  const latest = useRef({ enabled, onBack, pageKey });
  useEffect(() => {
    latest.current = { enabled, onBack, pageKey };
  });
  /** Page key the swipe left from; set from commit until the next page is visible. */
  const leavingKeyRef = useRef<string | null>(null);
  const timerRef = useRef<number | null>(null);
  const popGuardRef = useRef<(() => void) | null>(null);

  const detachPopGuard = useCallback(() => {
    if (popGuardRef.current) {
      window.removeEventListener('popstate', popGuardRef.current);
      popGuardRef.current = null;
    }
  }, []);

  const settle = useCallback(() => {
    const leaving = leavingKeyRef.current;
    leavingKeyRef.current = null;
    if (leaving !== null) markSwipeBackCommitted(null, leaving);
    detachPopGuard();
    clearTimer(timerRef);
    const surface = surfaceRef.current;
    if (surface) clearInlineMotion(surface);
  }, [detachPopGuard, surfaceRef]);

  /** Returns the surface to rest. Its timer outlives the listener effect; the unmount effect clears it. */
  const springBack = useCallback(
    (surface: HTMLElement) => {
      if (prefersReducedMotion()) {
        clearInlineMotion(surface);
        return;
      }
      void surface.offsetWidth;
      surface.style.transition = 'transform var(--duration-spring) var(--ease-spring)';
      surface.style.transform = 'none';
      clearTimer(timerRef);
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        clearInlineMotion(surface);
      }, SPRING_BACK_MS);
    },
    [],
  );

  /** Slides the surface off and goes back; the handoff keeps running if the listeners detach meanwhile. */
  const commit = useCallback(
    (surface: HTMLElement) => {
      const leavingKey = latest.current.pageKey;
      leavingKeyRef.current = leavingKey;
      markSwipeBackCommitted(leavingKey);
      const goBack = () => {
        detachPopGuard();
        // Another navigation landed during the slide-out: it already left this page, so restore surface and don't go back twice.
        if (!latest.current.enabled || latest.current.pageKey !== leavingKeyRef.current) {
          settle();
          return;
        }
        timerRef.current = window.setTimeout(settle, SETTLE_FALLBACK_MS);
        latest.current.onBack();
      };
      clearTimer(timerRef);
      detachPopGuard();
      if (prefersReducedMotion()) {
        goBack();
        return;
      }
      // If browser/OS back fires during slide-out, navigation already happened: cancel onBack so we never pop past the app root.
      popGuardRef.current = settle;
      window.addEventListener('popstate', settle);

      surface.style.pointerEvents = 'none';
      void surface.offsetWidth;
      surface.style.transition = 'transform var(--duration-base) var(--ease-out)';
      surface.style.transform = `translate3d(${surface.clientWidth}px, 0, 0)`;
      timerRef.current = window.setTimeout(goBack, SLIDE_OUT_MS);
    },
    [detachPopGuard, settle],
  );

  // Settle pre-paint when pageKey changes directly (including callers without PageTransition / onPhaseChange).
  useLayoutEffect(() => {
    const leaving = leavingKeyRef.current;
    if (leaving === null || pageKey === leaving) return;
    const surface = surfaceRef.current;
    if (surface?.querySelector('.universal-page-exit')) return;
    settle();
  }, [pageKey, settle, surfaceRef]);

  // Listeners only while enabled: a non-passive touchmove on a tab root would block compositor scrolling.
  useEffect(() => {
    const surface = surfaceRef.current;
    if (!surface || !enabled) return undefined;
    const tracker = createVelocityTracker(VELOCITY_WINDOW_MS, STALE_VELOCITY_MS);
    let state: SwipeState | null = null;

    const paint = (offset: number) => {
      if (prefersReducedMotion()) {
        const progress = Math.min(1, offset / surface.clientWidth);
        surface.style.opacity = String(1 - (1 - REDUCED_MIN_OPACITY) * progress);
      } else {
        surface.style.transform = offset > 0 ? `translate3d(${offset}px, 0, 0)` : 'none';
      }
    };

    const onTouchStart = (e: TouchEvent) => {
      // A second finger mid-drag ends the swipe; return the page rather than strand it off screen.
      if (state?.dragging) springBack(surface);
      state = null;
      const touch = e.touches.length === 1 ? e.touches[0] : undefined;
      if (!touch || !latest.current.enabled || leavingKeyRef.current !== null) return;
      const rect = surface.getBoundingClientRect();
      if (touch.clientX - rect.left > rect.width * START_ZONE_RATIO) return;
      if (touch.clientX < BROWSER_EDGE_PX && !isStandalone()) return;
      // iOS Safari often reports a #text node under the finger; resolve to its parent Element.
      const targetEl = e.target instanceof Element ? e.target : e.target instanceof Node ? e.target.parentElement : null;
      if (!targetEl || ownsHorizontalDrag(targetEl, surface)) return;
      tracker.reset();
      tracker.push(touch.clientX, performance.now());
      state = { id: touch.identifier, startX: touch.clientX, startY: touch.clientY, dragging: false, offset: 0 };
    };

    const onTouchMove = (e: TouchEvent) => {
      const s = state;
      const touch = s && Array.from(e.changedTouches).find((t) => t.identifier === s.id);
      if (!s || !touch) return;
      const dx = touch.clientX - s.startX;
      const dy = touch.clientY - s.startY;
      if (!s.dragging) {
        const axis = lockAxis(dx, dy);
        if (axis === null) {
          // Claim early rightward intent before iOS Safari turns the touch into native navigation or pull-to-refresh.
          if (dx > 0 && dx >= Math.abs(dy) && e.cancelable) e.preventDefault();
          return;
        }
        // Not cancelable: the browser already started scrolling, so the page can no longer take the gesture.
        if (axis === 'y' || dx <= 0 || dx < Math.abs(dy) * HORIZONTAL_INTENT || !e.cancelable) {
          state = null;
          return;
        }
        // Only a real drag takes over from a running spring-back; a tap leaves its cleanup alone.
        clearTimer(timerRef);
        s.dragging = true;
        surface.style.transition = 'none';
        surface.style.willChange = 'transform';
      }
      if (e.cancelable) e.preventDefault();
      tracker.push(touch.clientX, performance.now());
      s.offset = Math.max(0, dx);
      paint(s.offset);
    };

    const onTouchEnd = (e: TouchEvent) => {
      const s = state;
      if (!s || !Array.from(e.changedTouches).some((t) => t.identifier === s.id)) return;
      state = null;
      if (!s.dragging) return;
      const velocityX = tracker.velocity(performance.now());
      const flicked = velocityX >= FLICK_VELOCITY && s.offset >= FLICK_MIN_PX;
      const passed = s.offset >= surface.clientWidth * COMMIT_RATIO;
      if (e.type === 'touchend' && latest.current.enabled && (passed || flicked)) commit(surface);
      else springBack(surface);
    };

    surface.addEventListener('touchstart', onTouchStart, { passive: true });
    surface.addEventListener('touchmove', onTouchMove, { passive: false });
    surface.addEventListener('touchend', onTouchEnd);
    surface.addEventListener('touchcancel', onTouchEnd);
    return () => {
      surface.removeEventListener('touchstart', onTouchStart);
      surface.removeEventListener('touchmove', onTouchMove);
      surface.removeEventListener('touchend', onTouchEnd);
      surface.removeEventListener('touchcancel', onTouchEnd);
      // Disabled mid-drag: return the page. A committed swipe (state already null) keeps its handoff running.
      if (state?.dragging) springBack(surface);
    };
  }, [surfaceRef, enabled, springBack, commit]);

  // Declared after the listener effect so its unmount cleanup runs last and clears any timer that one set.
  useEffect(() => {
    const surface = surfaceRef.current;
    return () => {
      const leaving = leavingKeyRef.current;
      leavingKeyRef.current = null;
      if (leaving !== null) markSwipeBackCommitted(null, leaving);
      detachPopGuard();
      clearTimer(timerRef);
      if (surface) clearInlineMotion(surface);
    };
  }, [detachPopGuard, surfaceRef]);

  const onPhaseChange = useCallback(
    (phase: PageSwitchPhase, visibleKey: string) => {
      const leaving = leavingKeyRef.current;
      if (leaving !== null && phase !== PAGE_SWITCH_PHASE.EXITING && visibleKey !== leaving) settle();
    },
    [settle],
  );

  return { onPhaseChange };
}
