/**
 * Pure threshold and resistance math shared by the gesture components. No DOM, no React:
 * every decision a gesture makes on release lives here so it can be tested on its own.
 */

/** iOS-style rubber band: travel past the edge keeps moving but each pixel costs more. */
export function rubberBand(overshoot: number, dimension: number, coefficient = 0.55): number {
  if (overshoot === 0 || dimension <= 0) return 0;
  const sign = Math.sign(overshoot);
  const x = Math.abs(overshoot);
  return sign * (1 - 1 / ((x * coefficient) / dimension + 1)) * dimension;
}

export const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** Pixels a finger travels before a gesture decides whether it is horizontal or vertical. */
export const AXIS_LOCK_PX = 8;

/** A mouse with no button down: its press ended somewhere this element never heard about. */
export const mouseReleased = (e: { pointerType: string; buttons: number }) => e.pointerType === 'mouse' && e.buttons === 0;

/** Which axis a drag belongs to, or null while it is still too short to tell. */
export function lockAxis(dx: number, dy: number): 'x' | 'y' | null {
  if (Math.hypot(dx, dy) < AXIS_LOCK_PX) return null;
  return Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
}

/** px/ms above which a flick counts even when the distance is short. */
export const FLICK_VELOCITY = 0.5;

/** Drops the inline motion a gesture painted, handing the element back to its stylesheet. */
export function clearInlineMotion(el: HTMLElement) {
  for (const prop of ['transform', 'transition', 'animation', 'opacity', 'will-change', 'pointer-events']) {
    el.style.removeProperty(prop);
  }
}

// ── Swipe row ───────────────────────────────────────────────────────────────

export type SwipeSide = 'leading' | 'trailing';
export type SwipeOutcome = { kind: 'closed' } | { kind: 'open'; side: SwipeSide } | { kind: 'commit'; side: SwipeSide };

/** Share of the row a drag must cover to run the full-swipe action. */
export const FULL_SWIPE_RATIO = 0.6;

export interface SwipeRowRelease {
  /** Row offset in px; positive reveals leading actions (drag right). */
  offset: number;
  /** px/ms at release, same sign convention. */
  velocity: number;
  rowWidth: number;
  leadingWidth: number;
  trailingWidth: number;
  /** Whether each side has a full-swipe action. */
  canCommitLeading: boolean;
  canCommitTrailing: boolean;
  /** Side already open before the drag started, so a small drag back closes it. */
  openSide: SwipeSide | null;
}

export function swipeSideFor(offset: number): SwipeSide | null {
  if (offset > 0) return 'leading';
  if (offset < 0) return 'trailing';
  return null;
}

/** Whether the current offset is far enough to commit the full-swipe action on that side. */
export function isPastFullSwipe(offset: number, rowWidth: number): boolean {
  return rowWidth > 0 && Math.abs(offset) >= rowWidth * FULL_SWIPE_RATIO;
}

/** Share of the actions a closed row must reveal to snap open. */
const OPEN_RATIO = 0.5;
/** Share of the actions an open row must keep revealed to stay open. */
const KEEP_OPEN_RATIO = 0.7;
/** Pull travel over which the rubber band reaches its limit, as a multiple of the trigger threshold. */
const PULL_STRETCH = 3;
/** Motion values report px/s; the release helpers take px/ms. */
export const MS_PER_S = 1000;

export function resolveSwipeRelease(r: SwipeRowRelease): SwipeOutcome {
  const side = swipeSideFor(r.offset);
  if (!side) return { kind: 'closed' };
  const actionsWidth = side === 'leading' ? r.leadingWidth : r.trailingWidth;
  if (actionsWidth <= 0) return { kind: 'closed' };
  const canCommit = side === 'leading' ? r.canCommitLeading : r.canCommitTrailing;
  if (canCommit && isPastFullSwipe(r.offset, r.rowWidth)) return { kind: 'commit', side };

  const distance = Math.abs(r.offset);
  const towardOpen = Math.sign(r.velocity) === Math.sign(r.offset);
  if (Math.abs(r.velocity) >= FLICK_VELOCITY) return towardOpen ? { kind: 'open', side } : { kind: 'closed' };
  // An open row closes once dragged back past most of its actions; a closed row opens past half.
  const openAt = actionsWidth * (r.openSide === side ? KEEP_OPEN_RATIO : OPEN_RATIO);
  return distance >= openAt ? { kind: 'open', side } : { kind: 'closed' };
}

/** Offset the row rests at for an outcome. */
export function swipeRestOffset(outcome: SwipeOutcome, leadingWidth: number, trailingWidth: number, rowWidth: number): number {
  if (outcome.kind === 'closed') return 0;
  if (outcome.kind === 'commit') return outcome.side === 'leading' ? rowWidth : -rowWidth;
  return outcome.side === 'leading' ? leadingWidth : -trailingWidth;
}

/** Where a row starts: closed, or resting open on `side` (a demo row showing its actions at rest). */
export function initialSwipeState(side: SwipeSide | undefined, leadingWidth: number, trailingWidth: number): { offset: number; openSide: SwipeSide | null } {
  if (!side) return { offset: 0, openSide: null };
  return { offset: swipeRestOffset({ kind: 'open', side }, leadingWidth, trailingWidth, 0), openSide: side };
}

/** Drag offset with resistance past the revealed actions (or a hard wall on a side with no actions). */
export function resistSwipe(
  raw: number,
  leadingWidth: number,
  trailingWidth: number,
  rowWidth: number,
  canCommitLeading: boolean,
  canCommitTrailing: boolean,
  elastic = true,
): number {
  const limit = raw > 0 ? leadingWidth : trailingWidth;
  if (limit <= 0) return 0;
  const canCommit = raw > 0 ? canCommitLeading : canCommitTrailing;
  // A side with a full-swipe action tracks the finger 1:1 so the commit point is reachable.
  if (canCommit) return clamp(raw, -rowWidth, rowWidth);
  const over = Math.abs(raw) - limit;
  if (over <= 0) return raw;
  return Math.sign(raw) * (limit + (elastic ? rubberBand(over, rowWidth) : 0));
}

// ── Slide to confirm ────────────────────────────────────────────────────────

/** Progress (0..1) at release that confirms. */
export const SLIDE_CONFIRM_AT = 0.9;

export function slideProgress(thumbX: number, trackWidth: number, thumbWidth: number): number {
  const travel = trackWidth - thumbWidth;
  return travel <= 0 ? 0 : clamp(thumbX / travel, 0, 1);
}

export function slideConfirms(progress: number, velocity: number): boolean {
  return progress >= SLIDE_CONFIRM_AT || (progress >= 0.5 && velocity >= FLICK_VELOCITY * 2);
}

// ── Hold to confirm ─────────────────────────────────────────────────────────

export function holdProgress(elapsedMs: number, holdMs: number): number {
  return holdMs <= 0 ? 1 : clamp(elapsedMs / holdMs, 0, 1);
}

// ── Pull to refresh ─────────────────────────────────────────────────────────

/** Visual pull distance for a raw finger travel. Reduced motion pins the content (no rubber band). */
export function pullDistance(raw: number, threshold: number, reducedMotion: boolean): number {
  if (raw <= 0 || reducedMotion) return 0;
  return rubberBand(raw, threshold * PULL_STRETCH, 0.8);
}

/** Progress toward the refresh threshold, 0..1, from the raw finger travel. */
export function pullProgress(raw: number, threshold: number): number {
  return threshold <= 0 ? 0 : clamp(raw / threshold, 0, 1);
}

export function pullTriggers(raw: number, threshold: number): boolean {
  return raw >= threshold;
}

/** A light physical tick where the device supports it; visual feedback carries it everywhere else. */
export function hapticTick() {
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') navigator.vibrate(8);
}
