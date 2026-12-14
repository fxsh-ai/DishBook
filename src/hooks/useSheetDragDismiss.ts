/**
 * useSheetDragDismiss.ts — 1:1 vertical drag-to-dismiss for phone bottom sheets (UI-SHEET-4).
 *
 * Follows the finger 1:1 on translateY (opacity stays 1; never above its resting place, so the flat bottom
 * stays on the screen edge). Release past the
 * distance or velocity threshold writes `--sheet-drag-y` (the current offset) and dismisses; otherwise the
 * panel springs back to 0 (instantly under reduced motion).
 *
 * The drag starts from the grab zones (grabber, header) at any time, and from anywhere else in the panel
 * while the content under the finger is scrolled to the top. A drag that starts sideways, upward, on a
 * control with its own drag, or on selected text stays with that thing.
 *
 * Touch runs on native listeners with a non-passive touchmove that claims the drag before the browser pans.
 * Pointer events alone cannot: on a phone the browser starts its own pan a few pixels in and sends
 * pointercancel, so the sheet snapped back every time. Mouse and pen use the returned pointer handlers.
 */
import { useEffect, useRef } from 'react';
import type React from 'react';
import { hasScrollableAncestor, hasSelectionWithin, ownsDrag } from '../components/gestures/gestureTargets';
import { FLICK_VELOCITY, clearInlineMotion } from '../components/gestures/gesturePhysics';
import {
  createVelocityTracker,
  rubberBandDetent,
  snapSheetDetent,
  type SheetDetent,
  type SheetDetentSizes,
} from '../components/gestures/sheetDetents';

const DRAG_START_PX = 6;
const DISMISS_MAX_PX = 120;
const DISMISS_RATIO = 0.3;
const VELOCITY_WINDOW_MS = 60;
/** A release this long after the last move is a stop, not a flick. */
const STALE_VELOCITY_MS = 80;
/** Mirrors --duration-spring, which pairs with --ease-spring. */
const SNAP_BACK_MS = 550;
const SNAP_CLEANUP_SLACK_MS = 20;
const DEFAULT_EXPANDABLE_HEIGHT_FALLBACK_PX = 400;
const FALLBACK_DEFAULT_HEIGHT_RATIO = 0.5;

function fallbackDefaultHeight(fullH: number): number {
  return Math.round(fullH * FALLBACK_DEFAULT_HEIGHT_RATIO) || DEFAULT_EXPANDABLE_HEIGHT_FALLBACK_PX;
}

function measureNaturalDefaultHeight(panel: HTMLElement): number | null {
  const fullH = window.innerHeight || DEFAULT_EXPANDABLE_HEIGHT_FALLBACK_PX;
  const h = panel.getBoundingClientRect().height;
  return h > 0 && h < fullH ? h : null;
}

/** Drag-always grab zones; app sheets mark theirs with `data-sheet-grab-zone`. */
const GRAB_ZONE_SELECTOR = '.modal-sheet-grabber, .modal-header, .ov-sheet-header, [data-sheet-grab-zone]';

const prefersReducedMotion = () =>
  typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function hasScrolledAncestor(target: Element, panel: HTMLElement): boolean {
  for (let node: Element | null = target; node && node !== panel; node = node.parentElement) {
    if (node.scrollTop > 0) return true;
  }
  return panel.scrollTop > 0;
}

function clearSheetDetentInline(panel: HTMLElement) {
  clearInlineMotion(panel);
  panel.style.removeProperty('height');
  panel.style.removeProperty('max-height');
}

export interface UseSheetDragDismissOptions {
  enabled: boolean;
  panelRef: React.RefObject<HTMLElement | null>;
  onDismiss: () => void;
  /** Opt-in: lets the user drag up to expand to full screen and drag down to collapse then dismiss. */
  expandable?: boolean;
  /** Controlled detent when `expandable` is true ('default' | 'full'). */
  detent?: SheetDetent;
  /** Initial detent when `expandable` is true and uncontrolled (defaults to 'default'). */
  defaultDetent?: SheetDetent;
  /** Called when an expandable sheet settles at a different detent. */
  onDetentChange?: (detent: SheetDetent) => void;
}

interface DragState {
  source: 'touch' | 'pointer';
  id: number;
  target: Element;
  inGrabZone: boolean;
  canExpandUp: boolean;
  startX: number;
  startY: number;
  startHeight: number;
  sizes: SheetDetentSizes;
  dragging: boolean;
  currentDy: number;
  currentHeight: number;
  tracker: ReturnType<typeof createVelocityTracker>;
}

type MoveResult = 'pending' | 'drag' | 'release';

export function useSheetDragDismiss({
  enabled,
  panelRef,
  onDismiss,
  expandable = false,
  detent: controlledDetent,
  defaultDetent = 'default',
  onDetentChange,
}: UseSheetDragDismissOptions): {
  onPointerDown: React.PointerEventHandler<HTMLElement>;
  onPointerMove: React.PointerEventHandler<HTMLElement>;
  onPointerUp: React.PointerEventHandler<HTMLElement>;
  onPointerCancel: React.PointerEventHandler<HTMLElement>;
} {
  const dragRef = useRef<DragState | null>(null);
  const snapTimerRef = useRef<number | null>(null);
  const enabledRef = useRef(enabled);
  const expandableRef = useRef(expandable);
  const onDismissRef = useRef(onDismiss);
  const onDetentChangeRef = useRef(onDetentChange);
  const controlledDetentRef = useRef(controlledDetent);
  const internalDetentRef = useRef<SheetDetent>(controlledDetent ?? defaultDetent);
  const defaultHeightRef = useRef<number | null>(null);

  useEffect(() => {
    enabledRef.current = enabled;
    expandableRef.current = expandable;
    onDismissRef.current = onDismiss;
    onDetentChangeRef.current = onDetentChange;
    controlledDetentRef.current = controlledDetent;
  });

  const clearSnapTimer = () => {
    if (snapTimerRef.current !== null) {
      window.clearTimeout(snapTimerRef.current);
      snapTimerRef.current = null;
    }
  };

  // One gesture core for touch and pointer input; refs only, so the native listeners never go stale.
  const coreRef = useRef({
    applyRestingDetent(panel: HTMLElement, next: SheetDetent, animate: boolean) {
      panel.setAttribute('data-sheet-detent', next);
      const fullH = window.innerHeight || DEFAULT_EXPANDABLE_HEIGHT_FALLBACK_PX;
      const defaultH = defaultHeightRef.current ?? fallbackDefaultHeight(fullH);

      const finishRest = () => {
        clearInlineMotion(panel);
        if (next === 'full') {
          panel.style.height = '100dvh';
          panel.style.maxHeight = '100dvh';
        } else {
          panel.style.removeProperty('height');
          panel.style.removeProperty('max-height');
        }
      };

      if (!animate || prefersReducedMotion()) {
        clearSnapTimer();
        finishRest();
        return;
      }

      void panel.offsetWidth;
      panel.style.transition = 'transform var(--duration-spring) var(--ease-spring), height var(--duration-spring) var(--ease-spring)';
      panel.style.transform = 'translate3d(0, 0, 0)';
      panel.style.height = `${Math.round(next === 'full' ? fullH : defaultH)}px`;
      panel.style.maxHeight = '100dvh';
      clearSnapTimer();
      snapTimerRef.current = window.setTimeout(() => {
        snapTimerRef.current = null;
        if (panel.isConnected) finishRest();
      }, SNAP_BACK_MS + SNAP_CLEANUP_SLACK_MS);
    },

    begin(source: DragState['source'], id: number, target: EventTarget | null, x: number, y: number): boolean {
      const panel = panelRef.current;
      // iOS Safari often reports a #text node under the finger; resolve to its parent Element.
      const targetEl = target instanceof Element ? target : target instanceof Node ? target.parentElement : null;
      if (!enabledRef.current || !panel || !targetEl) return false;
      if (ownsDrag(targetEl)) return false;
      const inGrabZone = Boolean(targetEl.closest(GRAB_ZONE_SELECTOR));
      if (!inGrabZone && (hasScrolledAncestor(targetEl, panel) || hasSelectionWithin(panel))) return false;

      const measuredH = panel.getBoundingClientRect().height || DEFAULT_EXPANDABLE_HEIGHT_FALLBACK_PX;
      const fullH = Math.max(measuredH, window.innerHeight || measuredH);
      const currentDetent = controlledDetentRef.current ?? internalDetentRef.current;
      if (expandableRef.current && currentDetent === 'default') defaultHeightRef.current = measuredH;
      const defaultH = Math.min(fullH, defaultHeightRef.current ?? (currentDetent === 'full' ? fallbackDefaultHeight(fullH) : measuredH));
      const startHeight = expandableRef.current ? (currentDetent === 'full' ? fullH : defaultH) : measuredH;
      const canExpandUp = expandableRef.current && currentDetent === 'default' && (inGrabZone || !hasScrollableAncestor(targetEl, panel, 'y'));
      const tracker = createVelocityTracker(VELOCITY_WINDOW_MS, STALE_VELOCITY_MS);
      tracker.push(expandableRef.current ? startHeight : y, performance.now());

      dragRef.current = {
        source, id, target: targetEl, inGrabZone, canExpandUp,
        startX: x, startY: y, startHeight, sizes: { default: defaultH, full: fullH },
        dragging: false, currentDy: 0, currentHeight: startHeight, tracker,
      };
      return true;
    },

    /** `canLock` is false once the browser has started its own scroll (a touchmove that is no longer cancelable). */
    move(x: number, y: number, canLock = true): MoveResult {
      const state = dragRef.current;
      const panel = panelRef.current;
      if (!state || !panel) return 'release';
      const dx = x - state.startX;
      const dy = y - state.startY;

      if (!state.dragging) {
        if (Math.abs(dx) > DRAG_START_PX && Math.abs(dx) >= Math.abs(dy)) { dragRef.current = null; return 'release'; }
        const goingUp = dy < -DRAG_START_PX;
        const goingDown = dy >= DRAG_START_PX;
        if (goingUp && !state.canExpandUp) { dragRef.current = null; return 'release'; }
        if (!goingDown && !goingUp) return 'pending';
        if (!canLock || (goingDown && !state.inGrabZone && hasScrolledAncestor(state.target, panel))) {
          dragRef.current = null;
          return 'release';
        }
        // Only a real drag takes over from a running spring-back; a tap (the close button) leaves its cleanup alone.
        clearSnapTimer();
        state.dragging = true;
        panel.style.animation = 'none';
        panel.style.transition = 'none';
      }

      const now = performance.now();
      if (expandableRef.current) {
        const rawHeight = state.startHeight - dy;
        state.currentHeight = rawHeight;
        state.tracker.push(rawHeight, now);
        if (rawHeight >= state.sizes.default) {
          state.currentDy = 0;
          panel.style.height = `${Math.round(rubberBandDetent(rawHeight, state.sizes))}px`;
          panel.style.maxHeight = '100dvh';
          panel.style.transform = 'translate3d(0, 0, 0)';
        } else {
          state.currentDy = Math.max(0, state.sizes.default - Math.max(0, rawHeight));
          panel.style.height = `${Math.round(state.sizes.default)}px`;
          panel.style.transform = `translate3d(0, ${Math.round(state.currentDy)}px, 0)`;
        }
        panel.style.opacity = '1';
        return 'drag';
      }

      state.tracker.push(y, now);
      state.currentDy = Math.max(0, dy);
      panel.style.transform = `translate3d(0, ${state.currentDy}px, 0)`;
      panel.style.opacity = '1';
      return 'drag';
    },

    finish(cancelled: boolean) {
      const state = dragRef.current;
      const panel = panelRef.current;
      dragRef.current = null;
      if (!state?.dragging || !panel) return;

      const now = performance.now();
      if (expandableRef.current) {
        const currentDetent = controlledDetentRef.current ?? internalDetentRef.current;
        if (cancelled) { coreRef.current.applyRestingDetent(panel, currentDetent, true); return; }
        const target = snapSheetDetent({
          sizes: state.sizes,
          current: currentDetent,
          position: state.currentHeight,
          velocity: state.tracker.velocity(now),
        });
        if (target === 'closed') {
          panel.style.setProperty('--sheet-drag-y', `${Math.round(state.currentDy)}px`);
          clearSheetDetentInline(panel);
          onDismissRef.current();
          return;
        }
        internalDetentRef.current = target;
        coreRef.current.applyRestingDetent(panel, target, true);
        if (target !== currentDetent) onDetentChangeRef.current?.(target);
        return;
      }

      const height = panel.getBoundingClientRect().height || 300;
      const threshold = Math.min(DISMISS_MAX_PX, height * DISMISS_RATIO);
      if (!cancelled && (state.currentDy >= threshold || state.tracker.velocity(now) >= FLICK_VELOCITY)) {
        panel.style.setProperty('--sheet-drag-y', `${Math.round(state.currentDy)}px`);
        clearInlineMotion(panel);
        onDismissRef.current();
        return;
      }

      if (prefersReducedMotion()) { clearInlineMotion(panel); return; }
      panel.style.transition = 'transform var(--duration-spring) var(--ease-spring)';
      panel.style.transform = 'translate3d(0, 0, 0)';
      clearSnapTimer();
      snapTimerRef.current = window.setTimeout(() => {
        snapTimerRef.current = null;
        if (panel.isConnected) clearInlineMotion(panel);
      }, SNAP_BACK_MS + SNAP_CLEANUP_SLACK_MS);
    },
  });

  // Keep controlled detent changes in sync with the panel's DOM state.
  useEffect(() => {
    const panel = panelRef.current;
    if (!panel || !enabled || !expandable || controlledDetent === undefined) return;
    const prevDetent = panel.getAttribute('data-sheet-detent');
    if (controlledDetent === 'full' && prevDetent === 'default') defaultHeightRef.current = measureNaturalDefaultHeight(panel) ?? defaultHeightRef.current;
    internalDetentRef.current = controlledDetent;
    if (prevDetent !== controlledDetent) {
      coreRef.current.applyRestingDetent(panel, controlledDetent, false);
    }
  }, [controlledDetent, enabled, expandable, panelRef]);

  useEffect(() => {
    const panel = panelRef.current;
    if (!panel || !enabled) return undefined;
    // A fresh sheet starts at rest. Cleared here, not on disable, so a dismissed sheet exits from the release point.
    panel.style.removeProperty('--sheet-drag-y');
    const core = coreRef.current;
    if (expandable) {
      const startDetent = controlledDetentRef.current ?? defaultDetent;
      internalDetentRef.current = startDetent;
      defaultHeightRef.current = measureNaturalDefaultHeight(panel);
      core.applyRestingDetent(panel, startDetent, false);
    }
    const touchFor = (e: TouchEvent) => {
      const state = dragRef.current;
      if (!state || state.source !== 'touch') return undefined;
      return Array.from(e.changedTouches).find((t) => t.identifier === state.id);
    };

    const onTouchStart = (e: TouchEvent) => {
      const touch = e.touches.length === 1 ? e.touches[0] : undefined;
      if (!touch) {
        if (dragRef.current?.source === 'touch') core.finish(true);
        return;
      }
      core.begin('touch', touch.identifier, e.target, touch.clientX, touch.clientY);
    };
    const onTouchMove = (e: TouchEvent) => {
      const touch = touchFor(e);
      if (!touch) return;
      const state = dragRef.current;
      const dx = touch.clientX - (state?.startX ?? 0);
      const dy = touch.clientY - (state?.startY ?? 0);
      const result = core.move(touch.clientX, touch.clientY, e.cancelable);
      // Claim a downward drag (or upward expand when allowed) before the browser turns it into a pan.
      // A sideways start is left alone so a carousel in the sheet can still scroll.
      const pendingVertical =
        result === 'pending' &&
        ((dy > 0 && dy >= Math.abs(dx)) || (Boolean(state?.canExpandUp) && dy < 0 && -dy >= Math.abs(dx)));
      const claim = result === 'drag' || pendingVertical;
      if (claim && e.cancelable) e.preventDefault();
    };
    const onTouchEnd = (e: TouchEvent) => {
      if (touchFor(e)) core.finish(e.type === 'touchcancel');
    };

    panel.addEventListener('touchstart', onTouchStart, { passive: true });
    panel.addEventListener('touchmove', onTouchMove, { passive: false });
    panel.addEventListener('touchend', onTouchEnd);
    panel.addEventListener('touchcancel', onTouchEnd);
    return () => {
      panel.removeEventListener('touchstart', onTouchStart);
      panel.removeEventListener('touchmove', onTouchMove);
      panel.removeEventListener('touchend', onTouchEnd);
      panel.removeEventListener('touchcancel', onTouchEnd);
      clearSnapTimer();
      dragRef.current = null;
      // Escape mid-drag or a breakpoint change: hand the panel back to its stylesheet (keeps --sheet-drag-y).
      if (expandable) {
        clearSheetDetentInline(panel);
        panel.removeAttribute('data-sheet-detent');
      } else {
        clearInlineMotion(panel);
      }
    };
  }, [enabled, expandable, defaultDetent, panelRef]);

  const onPointerDown: React.PointerEventHandler<HTMLElement> = (e) => {
    if (e.pointerType === 'touch' || (e.pointerType === 'mouse' && e.button !== 0)) return;
    coreRef.current.begin('pointer', e.pointerId, e.target, e.clientX, e.clientY);
  };

  const onPointerMove: React.PointerEventHandler<HTMLElement> = (e) => {
    const state = dragRef.current;
    if (!state || state.source !== 'pointer' || e.pointerId !== state.id) return;
    // A child that captured this pointer (a slider rail, a drag handle) owns the gesture: never steal it.
    if (!state.dragging && e.target !== e.currentTarget && (e.target as Element).hasPointerCapture?.(e.pointerId)) {
      dragRef.current = null;
      return;
    }
    const wasDragging = state.dragging;
    const result = coreRef.current.move(e.clientX, e.clientY);
    if (result === 'drag' && !wasDragging && e.isPrimary) e.currentTarget.setPointerCapture?.(e.pointerId);
  };

  const finishPointer = (e: React.PointerEvent<HTMLElement>, cancelled: boolean) => {
    const state = dragRef.current;
    if (!state || state.source !== 'pointer' || e.pointerId !== state.id) return;
    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    coreRef.current.finish(cancelled);
  };

  return {
    onPointerDown,
    onPointerMove,
    onPointerUp: (e) => finishPointer(e, false),
    onPointerCancel: (e) => finishPointer(e, true),
  };
}
