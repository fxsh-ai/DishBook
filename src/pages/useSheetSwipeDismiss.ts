import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { animateVelocityGlide, createVelocityTracker } from './navigationHooks';

const DRAG_START_PX = 8;
const DISMISS_SHARE = 0.18;
const DISMISS_MAX_PX = 110;
const DISMISS_FLICK_PX = 24;
const DISMISS_FLICK_VELOCITY = 0.38;
const SHEET_ENTER_MS = 440;
const SHEET_OFFSCREEN = 'translate3d(0, calc(100% + 80px), 0)';
const SHEET_ENTER_SPRING =
  'linear(0, 0.008 4%, 0.032 8%, 0.074 12.5%, 0.135 17%, 0.214 21.5%, 0.308 26%, 0.412 31%, 0.518 36%, 0.620 41.5%, 0.712 47%, 0.790 53%, 0.854 59%, 0.903 65.5%, 0.940 72%, 0.965 78.5%, 0.982 85%, 0.992 91.5%, 0.998 96.5%, 1)';
const SHEET_BACKDROP_EASE = 'cubic-bezier(0.32, 0.14, 0.2, 1)';

function hasScrolledAncestor(target: Element, root: HTMLElement): boolean {
  for (let node: Element | null = target; node && node !== root; node = node.parentElement) {
    if (node.scrollTop > 0) return true;
  }
  return root.scrollTop > 0;
}

/**
 * 1:1 vertical drag-to-dismiss for bottom sheets from anywhere in the sheet (header or middle)
 * when scrolled to top. Uses a non-passive touchmove so iOS Safari does not hijack the gesture,
 * and on release glides smoothly with velocity-matched Hermite physics so short flicks and full
 * drags behave identically.
 */
export function useSheetSwipeDismiss(innerRef: RefObject<HTMLElement | null>, open: boolean, close: () => void) {
  const closeRef = useRef(close);
  useEffect(() => {
    closeRef.current = close;
  }, [close]);

  // Pre-rasterize the newly opened sheet off-screen below the Safari URL bar for two frames before
  // starting the GPU spring transition so iOS Safari never drops early frames or shows it half-open.
  useLayoutEffect(() => {
    if (!open) return undefined;
    const sheet = innerRef.current?.closest<HTMLElement>('.ov-sheet');
    if (!sheet) return undefined;
    const portal = sheet.parentElement?.parentElement;
    const backdrop = portal?.querySelector<HTMLElement>('.ov-backdrop') ?? null;

    sheet.removeAttribute('data-swipe-closing');
    backdrop?.removeAttribute('data-swipe-closing');

    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduce) {
      sheet.style.removeProperty('transition');
      sheet.style.removeProperty('transform');
      if (backdrop) {
        backdrop.style.removeProperty('transition');
        backdrop.style.removeProperty('opacity');
      }
      return undefined;
    }

    sheet.style.transition = 'none';
    sheet.style.transform = SHEET_OFFSCREEN;
    if (backdrop) {
      backdrop.style.transition = 'none';
      backdrop.style.opacity = '0';
    }

    let raf2 = 0;
    let settleTimer = 0;
    const raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        if (!sheet.isConnected) return;
        const easing = CSS.supports?.('transition-timing-function', SHEET_ENTER_SPRING)
          ? SHEET_ENTER_SPRING
          : SHEET_BACKDROP_EASE;
        sheet.style.transition = `transform ${SHEET_ENTER_MS}ms ${easing}`;
        sheet.style.transform = 'translate3d(0, 0, 0)';
        if (backdrop) {
          backdrop.style.transition = `opacity ${SHEET_ENTER_MS}ms ${SHEET_BACKDROP_EASE}`;
          backdrop.style.opacity = '1';
        }
        settleTimer = window.setTimeout(() => {
          if (!sheet.isConnected || sheet.getAttribute('data-swipe-closing') === 'true') return;
          sheet.style.removeProperty('transition');
          sheet.style.removeProperty('transform');
          if (backdrop) {
            backdrop.style.removeProperty('transition');
            backdrop.style.removeProperty('opacity');
          }
        }, SHEET_ENTER_MS + 30);
      });
    });

    return () => {
      window.cancelAnimationFrame(raf1);
      window.cancelAnimationFrame(raf2);
      window.clearTimeout(settleTimer);
    };
  }, [innerRef, open]);

  useEffect(() => {
    if (!open) return;
    const tracker = createVelocityTracker();
    let drag: {
      sheet: HTMLElement;
      backdrop: HTMLElement | null;
      startX: number;
      startY: number;
      originY: number;
      dragging: boolean;
      currentDy: number;
      height: number;
    } | null = null;
    let cancelGlide: (() => void) | null = null;

    const stopGlide = () => {
      cancelGlide?.();
      cancelGlide = null;
    };

    const resetStyles = (sheet: HTMLElement, backdrop: HTMLElement | null) => {
      sheet.style.removeProperty('transition');
      sheet.style.removeProperty('transform');
      if (backdrop) {
        backdrop.style.removeProperty('transition');
        backdrop.style.removeProperty('opacity');
      }
    };

    const applyOffset = (sheet: HTMLElement, backdrop: HTMLElement | null, y: number, height: number) => {
      sheet.style.transform = `translate3d(0, ${y}px, 0)`;
      if (backdrop) {
        backdrop.style.opacity = String(Math.max(0, Math.min(1, 1 - y / Math.max(1, height))));
      }
    };

    const findSheet = (target: EventTarget | null) => {
      const el = target instanceof Element ? target : target instanceof Node ? target.parentElement : null;
      const sheet = el?.closest<HTMLElement>('.ov-sheet');
      if (!sheet || !innerRef.current || !sheet.contains(innerRef.current)) return null;
      const portal = sheet.parentElement?.parentElement;
      const backdrop = portal?.querySelector<HTMLElement>('.ov-backdrop') ?? null;
      return { sheet, backdrop, el };
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) {
        drag = null;
        return;
      }
      const hit = findSheet(e.target);
      const touch = e.touches[0];
      if (!hit || !touch) {
        drag = null;
        return;
      }
      const inHeader = Boolean(hit.el?.closest('.ov-sheet-header'));
      if (!inHeader && hit.el?.closest('input, textarea, select')) {
        drag = null;
        return;
      }
      if (!inHeader && hit.el && hasScrolledAncestor(hit.el, hit.sheet)) {
        drag = null;
        return;
      }
      stopGlide();
      // Keep Base UI's own touch-swipe listener on DrawerViewport from racing our 1:1 drag.
      e.stopPropagation();
      tracker.reset();
      tracker.push(touch.clientY, e.timeStamp || performance.now());
      drag = {
        sheet: hit.sheet,
        backdrop: hit.backdrop,
        startX: touch.clientX,
        startY: touch.clientY,
        originY: touch.clientY,
        dragging: false,
        currentDy: 0,
        height: hit.sheet.getBoundingClientRect().height || window.innerHeight,
      };
    };

    const onTouchMove = (e: TouchEvent) => {
      if (!drag || e.touches.length !== 1) return;
      const touch = e.touches[0];
      if (!touch) return;
      const dx = touch.clientX - drag.startX;
      const rawDy = touch.clientY - drag.startY;
      const now = e.timeStamp || performance.now();

      if (!drag.dragging) {
        if ((Math.abs(dx) > DRAG_START_PX && Math.abs(dx) >= rawDy) || rawDy < -DRAG_START_PX) {
          drag = null;
          return;
        }
        if (rawDy < DRAG_START_PX) {
          if (rawDy > 0 && rawDy >= Math.abs(dx) && e.cancelable) e.preventDefault();
          return;
        }
        drag.dragging = true;
        // Anchor at the threshold point so the sheet starts gliding from 0px without an 8px jump.
        drag.originY = touch.clientY;
        drag.sheet.style.transition = 'none';
        if (drag.backdrop) drag.backdrop.style.transition = 'none';
      }

      if (e.cancelable) e.preventDefault();
      // Keep Base UI's internal swipe from also moving --drawer-swipe-movement-y.
      e.stopPropagation();

      tracker.push(touch.clientY, now);
      drag.currentDy = Math.max(0, touch.clientY - drag.originY);
      applyOffset(drag.sheet, drag.backdrop, drag.currentDy, drag.height);
    };

    const blockPointerWhileDragging = (e: PointerEvent) => {
      if (drag?.dragging) e.stopPropagation();
    };

    const finishDrag = (e: TouchEvent, cancelled: boolean) => {
      if (!drag) return;
      const active = drag;
      drag = null;
      if (!active.dragging) return;
      e.stopPropagation();

      const now = e.timeStamp || performance.now();
      const velocityY = tracker.velocity(now);
      const height = active.height || 400;
      const threshold = Math.min(DISMISS_MAX_PX, height * DISMISS_SHARE);
      const passedDistance = active.currentDy >= threshold;
      const passedFlick = active.currentDy >= DISMISS_FLICK_PX && velocityY >= DISMISS_FLICK_VELOCITY;

      stopGlide();
      if (!cancelled && (passedDistance || passedFlick)) {
        const targetY = Math.ceil(height + 80);
        cancelGlide = animateVelocityGlide({
          from: active.currentDy,
          to: targetY,
          velocity: velocityY,
          minSpeed: 1.35,
          maxSpeed: 3.2,
          minMs: 90,
          maxMs: 340,
          dismiss: true,
          onUpdate: (y) => applyOffset(active.sheet, active.backdrop, y, height),
          onDone: () => {
            cancelGlide = null;
            // Pin off-screen while Base UI runs its unmount cleanup so it can never flash back up.
            active.sheet.setAttribute('data-swipe-closing', 'true');
            active.backdrop?.setAttribute('data-swipe-closing', 'true');
            closeRef.current();
          },
        });
        return;
      }

      cancelGlide = animateVelocityGlide({
        from: active.currentDy,
        to: 0,
        velocity: velocityY,
        dismiss: false,
        onUpdate: (y) => applyOffset(active.sheet, active.backdrop, Math.max(0, y), height),
        onDone: () => {
          cancelGlide = null;
          if (active.sheet.isConnected) resetStyles(active.sheet, active.backdrop);
        },
      });
    };

    const onTouchEnd = (e: TouchEvent) => finishDrag(e, false);
    const onTouchCancel = (e: TouchEvent) => finishDrag(e, true);

    document.addEventListener('touchstart', onTouchStart, { passive: true, capture: true });
    document.addEventListener('touchmove', onTouchMove, { passive: false, capture: true });
    document.addEventListener('touchend', onTouchEnd, { capture: true });
    document.addEventListener('touchcancel', onTouchCancel, { capture: true });
    document.addEventListener('pointermove', blockPointerWhileDragging, { capture: true });
    document.addEventListener('pointerup', blockPointerWhileDragging, { capture: true });
    return () => {
      document.removeEventListener('touchstart', onTouchStart, { capture: true });
      document.removeEventListener('touchmove', onTouchMove, { capture: true });
      document.removeEventListener('touchend', onTouchEnd, { capture: true });
      document.removeEventListener('touchcancel', onTouchCancel, { capture: true });
      document.removeEventListener('pointermove', blockPointerWhileDragging, { capture: true });
      document.removeEventListener('pointerup', blockPointerWhileDragging, { capture: true });
      stopGlide();
      if (drag) resetStyles(drag.sheet, drag.backdrop);
      drag = null;
    };
  }, [innerRef, open]);
}
