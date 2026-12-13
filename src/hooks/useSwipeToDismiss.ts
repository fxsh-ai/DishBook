import { useEffect, type RefObject } from 'react';

const DISMISS_ANIMATION_MS = 280;
const RESET_ANIMATION_MS = 350;
const DISMISS_TRANSITION = 'opacity 0.24s cubic-bezier(0.16, 1, 0.3, 1), transform 0.24s cubic-bezier(0.16, 1, 0.3, 1)';
const RESET_TRANSITION = 'transform 0.35s cubic-bezier(0.34, 1.56, 0.64, 1), opacity 0.35s cubic-bezier(0.34, 1.56, 0.64, 1)';

/**
 * Horizontal swipe-to-dismiss for a touch surface. Follows the finger in the dismiss direction, then either
 * commits (fade + shrink, then `onDismiss`) past `threshold` px or springs back. Every timer and frame it
 * starts is cancelled when the element, options or component change, so nothing fires after unmount.
 */
export function useSwipeToDismiss(
  elementRef: RefObject<HTMLElement | null>,
  onDismiss: () => void,
  direction: 'left' | 'right' = 'left',
  threshold: number = 80,
  enabled: boolean = true,
) {
  useEffect(() => {
    const element = elementRef.current;
    if (!element || !enabled) return;

    let startX = 0;
    let currentX = 0;
    let isCommitted = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let frame: number | undefined;

    const restoreCommittedState = () => {
      element.style.transition = '';
      element.style.opacity = '';
      element.style.transform = '';
      isCommitted = false;
    };

    const handleDismissComplete = () => {
      element.style.transition = 'none';
      element.style.opacity = '';
      element.style.transform = '';
      onDismiss();
      frame = requestAnimationFrame(restoreCommittedState);
    };

    const reset = () => {
      clearTimeout(timer);
      element.style.transition = RESET_TRANSITION;
      element.style.transform = '';
      element.style.opacity = '';
      timer = setTimeout(() => {
        element.style.transition = '';
      }, RESET_ANIMATION_MS);
    };

    const onTouchStart = (e: TouchEvent) => {
      if (isCommitted) return;
      clearTimeout(timer);
      startX = e.touches[0]?.clientX ?? 0;
      currentX = startX;
      element.style.transition = 'none';
    };

    const onTouchMove = (e: TouchEvent) => {
      if (isCommitted) return;
      currentX = e.touches[0]?.clientX ?? currentX;
      const diff = currentX - startX;
      if ((direction === 'right' && diff > 0) || (direction === 'left' && diff < 0)) {
        element.style.transform = `translateX(${diff}px)`;
      }
    };

    const onTouchEnd = () => {
      if (isCommitted) return;
      clearTimeout(timer);
      const diff = currentX - startX;
      const shouldDismiss = (direction === 'right' && diff > threshold) || (direction === 'left' && diff < -threshold);

      if (shouldDismiss) {
        isCommitted = true;
        element.style.transition = DISMISS_TRANSITION;
        element.style.opacity = '0';
        element.style.transform = 'scale(0.96)';
        timer = setTimeout(handleDismissComplete, DISMISS_ANIMATION_MS);
      } else {
        reset();
      }
    };

    const onTouchCancel = () => {
      if (isCommitted) return;
      reset();
    };

    element.addEventListener('touchstart', onTouchStart, { passive: true });
    element.addEventListener('touchmove', onTouchMove, { passive: true });
    element.addEventListener('touchend', onTouchEnd, { passive: true });
    element.addEventListener('touchcancel', onTouchCancel, { passive: true });

    return () => {
      clearTimeout(timer);
      if (frame !== undefined) cancelAnimationFrame(frame);
      element.removeEventListener('touchstart', onTouchStart);
      element.removeEventListener('touchmove', onTouchMove);
      element.removeEventListener('touchend', onTouchEnd);
      element.removeEventListener('touchcancel', onTouchCancel);
    };
  }, [elementRef, onDismiss, direction, threshold, enabled]);
}
