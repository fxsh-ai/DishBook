/**
 * gesturePhysics.test.ts: the release decisions every gesture makes (commit, open, close, confirm, refresh).
 */
import { describe, it, expect } from 'vitest';
import {
  FULL_SWIPE_RATIO,
  holdProgress,
  lockAxis,
  pullDistance,
  pullProgress,
  pullTriggers,
  resistSwipe,
  resolveSwipeRelease,
  rubberBand,
  slideConfirms,
  slideProgress,
  swipeRestOffset,
  type SwipeRowRelease,
} from '../../../components/gestures/gesturePhysics';
import {
  createVelocityTracker,
  rubberBandDetent,
  snapSheetDetent,
  stepSheetDetent,
  type SheetDetentSizes,
} from '../../../components/gestures/sheetDetents';

const row = (over: Partial<SwipeRowRelease>): SwipeRowRelease => ({
  offset: 0,
  velocity: 0,
  rowWidth: 400,
  leadingWidth: 76,
  trailingWidth: 152,
  canCommitLeading: true,
  canCommitTrailing: true,
  openSide: null,
  ...over,
});

describe('rubberBand', () => {
  it('moves less than the finger and never passes the dimension', () => {
    expect(rubberBand(100, 400)).toBeLessThan(100);
    expect(rubberBand(100, 400)).toBeGreaterThan(0);
    expect(rubberBand(1e6, 400)).toBeLessThan(400);
    expect(rubberBand(-100, 400)).toBe(-rubberBand(100, 400));
  });
});

describe('lockAxis', () => {
  it('waits until the drag is long enough, then picks the dominant axis', () => {
    expect(lockAxis(3, 2)).toBeNull();
    expect(lockAxis(20, 5)).toBe('x');
    expect(lockAxis(5, 20)).toBe('y');
  });
});

describe('resolveSwipeRelease', () => {
  it('commits past the full-swipe point only on a side with a commit action', () => {
    const past = 400 * FULL_SWIPE_RATIO + 1;
    expect(resolveSwipeRelease(row({ offset: -past }))).toEqual({ kind: 'commit', side: 'trailing' });
    expect(resolveSwipeRelease(row({ offset: -past, canCommitTrailing: false }))).toEqual({ kind: 'open', side: 'trailing' });
  });

  it('opens past half the actions and closes short of it', () => {
    expect(resolveSwipeRelease(row({ offset: 40 }))).toEqual({ kind: 'open', side: 'leading' });
    expect(resolveSwipeRelease(row({ offset: 30 }))).toEqual({ kind: 'closed' });
  });

  it('a flick decides by direction regardless of distance', () => {
    expect(resolveSwipeRelease(row({ offset: -10, velocity: -1 }))).toEqual({ kind: 'open', side: 'trailing' });
    expect(resolveSwipeRelease(row({ offset: -100, velocity: 1, openSide: 'trailing' }))).toEqual({ kind: 'closed' });
  });

  it('an open row closes once dragged back past most of its actions', () => {
    expect(resolveSwipeRelease(row({ offset: -100, openSide: 'trailing' }))).toEqual({ kind: 'closed' });
    expect(resolveSwipeRelease(row({ offset: -120, openSide: 'trailing' }))).toEqual({ kind: 'open', side: 'trailing' });
  });

  it('rest offsets match each outcome', () => {
    expect(swipeRestOffset({ kind: 'closed' }, 76, 152, 400)).toBe(0);
    expect(swipeRestOffset({ kind: 'open', side: 'trailing' }, 76, 152, 400)).toBe(-152);
    expect(swipeRestOffset({ kind: 'commit', side: 'leading' }, 76, 152, 400)).toBe(400);
  });
});

describe('resistSwipe', () => {
  it('walls off a side with no actions', () => {
    expect(resistSwipe(50, 0, 152, 400, false, true)).toBe(0);
  });

  it('rubber-bands past the actions on a side without a commit, and stops dead when not elastic', () => {
    const elastic = resistSwipe(150, 76, 152, 400, false, true);
    expect(elastic).toBeGreaterThan(76);
    expect(elastic).toBeLessThan(150);
    expect(resistSwipe(150, 76, 152, 400, false, true, false)).toBe(76);
  });

  it('tracks the finger 1:1 toward a commit, clamped to the row', () => {
    expect(resistSwipe(-300, 76, 152, 400, true, true)).toBe(-300);
    expect(resistSwipe(-900, 76, 152, 400, true, true)).toBe(-400);
  });
});

describe('slide to confirm', () => {
  it('maps thumb travel to 0..1 and confirms near the end or on a fast flick past half', () => {
    expect(slideProgress(150, 352, 52)).toBe(0.5);
    expect(slideProgress(999, 352, 52)).toBe(1);
    expect(slideConfirms(0.95, 0)).toBe(true);
    expect(slideConfirms(0.6, 0)).toBe(false);
    expect(slideConfirms(0.6, 2)).toBe(true);
    expect(slideConfirms(0.3, 5)).toBe(false);
  });
});

describe('hold and pull', () => {
  it('hold progress is clamped elapsed over duration', () => {
    expect(holdProgress(600, 1200)).toBe(0.5);
    expect(holdProgress(5000, 1200)).toBe(1);
  });

  it('pull triggers at the threshold; reduced motion pins the content but keeps progress', () => {
    expect(pullTriggers(95, 96)).toBe(false);
    expect(pullTriggers(96, 96)).toBe(true);
    expect(pullDistance(120, 96, false)).toBeGreaterThan(0);
    expect(pullDistance(120, 96, false)).toBeLessThan(120);
    expect(pullDistance(120, 96, true)).toBe(0);
    expect(pullProgress(48, 96)).toBe(0.5);
  });
});

describe('expandable sheet detents and velocity tracker', () => {
  const sizes: SheetDetentSizes = { default: 400, full: 800 };

  it('walks full -> default -> closed and snaps on flick or distance', () => {
    expect(stepSheetDetent('full', -1)).toBe('default');
    expect(stepSheetDetent('default', -1)).toBe('closed');
    expect(stepSheetDetent('default', 1)).toBe('full');
    expect(stepSheetDetent('full', 1)).toBe('full');

    expect(snapSheetDetent({ sizes, current: 'default', position: 450, velocity: 0 })).toBe('default');
    expect(snapSheetDetent({ sizes, current: 'default', position: 700, velocity: 0 })).toBe('full');
    expect(snapSheetDetent({ sizes, current: 'default', position: 100, velocity: 0 })).toBe('closed');
    expect(snapSheetDetent({ sizes, current: 'default', position: 410, velocity: 0.8 })).toBe('full');
    expect(snapSheetDetent({ sizes, current: 'full', position: 790, velocity: -2 })).toBe('default');
    expect(rubberBandDetent(900, sizes)).toBeGreaterThan(800);
    expect(rubberBandDetent(900, sizes)).toBeLessThan(900);
  });

  it('smooths zero-delta trailing moves and zeroes velocity after a pause', () => {
    const tracker = createVelocityTracker(60, 80);
    tracker.push(100, 1000);
    tracker.push(132, 1016);
    tracker.push(164, 1032);
    tracker.push(164, 1040);
    expect(tracker.velocity(1042)).toBeCloseTo(64 / 42, 2);
    expect(tracker.velocity(1200)).toBe(0);
  });
});
