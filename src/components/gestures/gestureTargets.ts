/**
 * Where a surface-wide drag (sheet dismiss, swipe back) may start. A touch that lands on a control with its own
 * drag, inside a sideways scroller, or on selected text belongs to that thing, never to the surface under it.
 */

/** Controls that own their own pointer drags; `data-swipe-ignore="true"` opts any element out. */
export const OWN_DRAG_SELECTOR =
  'input, textarea, select, option, [contenteditable="true"], [role="slider"], .kit-eslider, .slide-confirm, [data-ui="segmented-toggle"], .universal-segmented-toggle, .kit-tabbar, [data-swipe-ignore="true"]';

/** Elements that also own a sideways drag: swipe rows, drag handles. Checked by horizontal gestures only. */
const OWN_HORIZONTAL_DRAG_SELECTOR = '.swipe-row, [draggable="true"]';

export function ownsDrag(target: Element): boolean {
  return Boolean(target.closest(OWN_DRAG_SELECTOR));
}

/** True when `target` (up to `root`) sits in something that scrolls along `axis` and has room to. */
export function hasScrollableAncestor(target: Element, root: Element, axis: 'x' | 'y'): boolean {
  for (let node: Element | null = target; node && node !== root; node = node.parentElement) {
    const canScroll = axis === 'x' ? node.scrollWidth > node.clientWidth + 1 : node.scrollHeight > node.clientHeight + 1;
    if (canScroll) {
      const style = getComputedStyle(node);
      const overflow = axis === 'x' ? style.overflowX : style.overflowY;
      if (overflow === 'auto' || overflow === 'scroll') return true;
    }
  }
  return false;
}

/** True when the user has text selected inside `root`: a drag there adjusts the selection. */
export function hasSelectionWithin(root: Element): boolean {
  const selection = typeof window.getSelection === 'function' ? window.getSelection() : null;
  return Boolean(selection && !selection.isCollapsed && selection.anchorNode && root.contains(selection.anchorNode));
}

/** Whether a horizontal surface drag starting on `target` would steal a gesture from something inside `root`. */
export function ownsHorizontalDrag(target: Element, root: Element): boolean {
  return (
    ownsDrag(target) ||
    Boolean(target.closest(OWN_HORIZONTAL_DRAG_SELECTOR)) ||
    Boolean(target.closest('[role="dialog"], [aria-modal="true"]')) ||
    hasScrollableAncestor(target, root, 'x') ||
    hasSelectionWithin(root)
  );
}
