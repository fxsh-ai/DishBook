/** Shared placement for anchored popups: gap from the trigger and the minimum gap to the viewport edge. */
export const SIDE_OFFSET_PX = 8;
export const COLLISION_PADDING_PX = 16;

/** Distance from a kit Field label's top to the trigger's top, or 0 when no label sits above the trigger. */
function labelClearance(trigger: Element | null): number {
  const label = trigger?.closest('.kit-field')?.querySelector(':scope > .kit-field-label');
  if (!trigger || !label) return 0;
  const labelRect = label.getBoundingClientRect();
  // A hidden label has an empty box at the viewport origin; measuring it would push the list off screen.
  if (labelRect.width === 0 && labelRect.height === 0) return 0;
  return Math.max(0, trigger.getBoundingClientRect().top - labelRect.top);
}

/** Side offset for a list anchored to a field: flipped above, it clears the field's label instead of covering it. */
export function fieldSideOffset({ side }: { side: string }, trigger: Element | null): number {
  return side === 'top' ? SIDE_OFFSET_PX + labelClearance(trigger) : SIDE_OFFSET_PX;
}
