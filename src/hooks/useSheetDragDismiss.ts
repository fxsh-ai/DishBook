/**
 * useSheetDragDismiss.ts — 1:1 vertical drag-to-dismiss for phone bottom sheets (UI-SHEET-4).
 *
 * Follows the pointer 1:1 on translateY while keeping opacity at 1.
 * Release past the distance/velocity threshold writes `--sheet-drag-y` (the current offset)
 * and dismisses; otherwise eases back to 0.
 */
import { useEffect, useRef } from 'react';
import type React from 'react';

const DRAG_START_PX = 6;
const DISMISS_MAX_PX = 120;
const DISMISS_RATIO = 0.3;
const DISMISS_VELOCITY_PX_MS = 0.5;
const SNAP_BACK_MS = 240;
const SNAP_CLEANUP_SLACK_MS = 20;

const INTERACTIVE_SELECTOR =
  'input, textarea, select, option, [contenteditable="true"], [role="slider"], .kit-eslider, [data-ui="segmented-toggle"], .universal-segmented-toggle, .kit-tabbar, [data-swipe-ignore="true"]';

/** Drag-always grab zones; app sheets mark theirs with `data-sheet-grab-zone`. */
const GRAB_ZONE_SELECTOR = '.modal-sheet-grabber, .modal-header, [data-sheet-grab-zone]';

function hasScrolledAncestor(target: HTMLElement | null, panel: HTMLElement): boolean {
  let node = target;
  while (node && node !== panel) {
    if (node.scrollTop > 0) return true;
    node = node.parentElement;
  }
  return panel.scrollTop > 0;
}

export interface UseSheetDragDismissOptions {
  enabled: boolean;
  panelRef: React.RefObject<HTMLElement | null>;
  onDismiss: () => void;
}

export function useSheetDragDismiss({
  enabled,
  panelRef,
  onDismiss,
}: UseSheetDragDismissOptions): {
  onPointerDown: React.PointerEventHandler<HTMLElement>;
  onPointerMove: React.PointerEventHandler<HTMLElement>;
  onPointerUp: React.PointerEventHandler<HTMLElement>;
  onPointerCancel: React.PointerEventHandler<HTMLElement>;
} {
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    lastY: number;
    lastTime: number;
    velocityY: number;
    dragging: boolean;
    currentDy: number;
  } | null>(null);
  const snapTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const panel = panelRef.current;
    if (!enabled && panel) {
      panel.style.removeProperty('--sheet-drag-y');
    }
    return () => {
      if (snapTimerRef.current !== null) {
        window.clearTimeout(snapTimerRef.current);
        snapTimerRef.current = null;
      }
      dragRef.current = null;
    };
  }, [enabled, panelRef]);

  const clearSnapTimer = () => {
    if (snapTimerRef.current !== null) {
      window.clearTimeout(snapTimerRef.current);
      snapTimerRef.current = null;
    }
  };

  const onPointerDown: React.PointerEventHandler<HTMLElement> = (e) => {
    if (!enabled) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const panel = panelRef.current;
    if (!panel) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest(INTERACTIVE_SELECTOR)) return;
    const inGrabZone = Boolean(target?.closest(GRAB_ZONE_SELECTOR));
    if (!inGrabZone && hasScrolledAncestor(target, panel)) return;

    clearSnapTimer();
    const now = performance.now();
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      lastY: e.clientY,
      lastTime: now,
      velocityY: 0,
      dragging: false,
      currentDy: 0,
    };
  };

  const onPointerMove: React.PointerEventHandler<HTMLElement> = (e) => {
    const state = dragRef.current;
    const panel = panelRef.current;
    if (!enabled || !state || !panel || e.pointerId !== state.pointerId) return;

    const dx = e.clientX - state.startX;
    const dy = e.clientY - state.startY;

    if (!state.dragging) {
      // A child that captured this pointer (a slider rail, a drag handle) owns the gesture: never steal it.
      const target = e.target as Element;
      if (target !== e.currentTarget && target.hasPointerCapture?.(e.pointerId)) {
        dragRef.current = null;
        return;
      }
      if (Math.abs(dx) > DRAG_START_PX && Math.abs(dx) >= dy) {
        dragRef.current = null;
        return;
      }
      if (dy < DRAG_START_PX) return;
      state.dragging = true;
      panel.style.animation = 'none';
      panel.style.transition = 'none';
      if (e.isPrimary) {
        e.currentTarget.setPointerCapture?.(e.pointerId);
      }
    }

    const now = performance.now();
    const dt = now - state.lastTime;
    if (dt > 0) {
      state.velocityY = (e.clientY - state.lastY) / dt;
    }
    state.lastY = e.clientY;
    state.lastTime = now;

    const clampedDy = Math.max(0, dy);
    state.currentDy = clampedDy;
    panel.style.transform = `translate3d(0, ${clampedDy}px, 0)`;
    panel.style.opacity = '1';
  };

  const finishDrag = (e: React.PointerEvent<HTMLElement>, cancelled: boolean) => {
    const state = dragRef.current;
    const panel = panelRef.current;
    if (!state || e.pointerId !== state.pointerId) return;
    dragRef.current = null;

    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (!state.dragging || !panel) return;

    const height = panel.getBoundingClientRect().height || 300;
    const threshold = Math.min(DISMISS_MAX_PX, height * DISMISS_RATIO);
    const shouldDismiss = !cancelled && (state.currentDy >= threshold || state.velocityY >= DISMISS_VELOCITY_PX_MS);

    if (shouldDismiss) {
      panel.style.setProperty('--sheet-drag-y', `${Math.round(state.currentDy)}px`);
      panel.style.removeProperty('transform');
      panel.style.removeProperty('transition');
      panel.style.removeProperty('animation');
      panel.style.removeProperty('opacity');
      onDismiss();
      return;
    }

    panel.style.transition = `transform ${SNAP_BACK_MS}ms var(--transition-ease-overlay-enter, cubic-bezier(0, 0, 0.2, 1))`;
    panel.style.transform = 'translate3d(0, 0, 0)';
    clearSnapTimer();
    snapTimerRef.current = window.setTimeout(() => {
      snapTimerRef.current = null;
      if (!panel.isConnected) return;
      panel.style.removeProperty('transform');
      panel.style.removeProperty('transition');
      panel.style.removeProperty('animation');
      panel.style.removeProperty('opacity');
    }, SNAP_BACK_MS + SNAP_CLEANUP_SLACK_MS);
  };

  return {
    onPointerDown,
    onPointerMove,
    onPointerUp: (e) => finishDrag(e, false),
    onPointerCancel: (e) => finishDrag(e, true),
  };
}
