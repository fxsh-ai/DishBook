/**
 * Pure detent math and rolling velocity tracking shared by expandable bottom sheets and swipe-back.
 * No DOM, no React: every release decision is unit-tested directly.
 */
import { FLICK_VELOCITY } from './gesturePhysics';

export type SheetDetent = 'default' | 'full';
export type SheetDetentState = SheetDetent | 'closed';
export type SheetDetentSizes = Record<SheetDetent, number>;

export const SHEET_DETENTS: readonly SheetDetent[] = ['default', 'full'];
const SHEET_STATES: readonly SheetDetentState[] = ['closed', 'default', 'full'];
/** How far ahead a released sheet drag is projected along its release velocity. */
const SHEET_PROJECT_MS = 200;
/** Pulling below this share of the default height dismisses the sheet. */
const SHEET_CLOSE_BELOW_DEFAULT_RATIO = 0.75;
const SHEET_DETENT_RUBBER_BAND = 0.25;

/** Rolling velocity tracker that smooths zero-delta trailing iOS touchmove samples and zeroes velocity after a pause. */
export function createVelocityTracker(windowMs = 60, staleMs = 80) {
  const samples: Array<{ pos: number; t: number }> = [];
  return {
    push(pos: number, t: number) {
      samples.push({ pos, t });
      const cutoff = t - windowMs;
      while (samples.length > 2) {
        const head = samples[0];
        if (!head || head.t >= cutoff) break;
        samples.shift();
      }
    },
    velocity(now: number): number {
      const last = samples[samples.length - 1];
      const head = samples[0];
      if (!last || !head || now - last.t > staleMs) return 0;
      const cutoff = now - windowMs;
      let first = head;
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

/** Steps one detent larger (dir 1) or smaller (dir -1), clamping at the ends; default steps down to closed. */
export function stepSheetDetent(current: SheetDetent, dir: 1 | -1): SheetDetentState {
  const next = SHEET_STATES.indexOf(current) + dir;
  return SHEET_STATES[Math.min(SHEET_STATES.length - 1, Math.max(0, next))] ?? current;
}

/** Keeps a live sheet height inside 0..full, rubber-banding overshoot past either end. */
export function rubberBandDetent(position: number, sizes: SheetDetentSizes): number {
  if (position > sizes.full) return sizes.full + (position - sizes.full) * SHEET_DETENT_RUBBER_BAND;
  if (position < 0) return -position * SHEET_DETENT_RUBBER_BAND;
  return position;
}

export interface SheetDetentSnapInput {
  sizes: SheetDetentSizes;
  current: SheetDetent;
  /** Sheet height at release (px). */
  position: number;
  /** Growth rate at release in px/ms; positive grows toward full. */
  velocity: number;
}

/** Resolves where an expandable sheet settles: one step on a flick, closed well below default, else nearest detent. */
export function snapSheetDetent({ sizes, current, position, velocity }: SheetDetentSnapInput): SheetDetentState {
  if (Math.abs(velocity) > FLICK_VELOCITY) return stepSheetDetent(current, velocity > 0 ? 1 : -1);
  if (position < sizes.default * SHEET_CLOSE_BELOW_DEFAULT_RATIO) return 'closed';
  const projected = Math.min(sizes.full, position + velocity * SHEET_PROJECT_MS);
  if (projected < sizes.default * SHEET_CLOSE_BELOW_DEFAULT_RATIO) return 'closed';
  return Math.abs(sizes.default - projected) <= Math.abs(sizes.full - projected) ? 'default' : 'full';
}
