import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  animateVelocityGlide,
  createVelocityTracker,
  SWIPE_PAGE_ATTR,
  useEdgeSwipeBack,
  useRestaurantHistory,
} from '../pages/navigationHooks';

describe('useRestaurantHistory', () => {
  afterEach(() => {
    window.history.replaceState(null, '');
  });

  it('pushes the open restaurant and returns to the list through history', async () => {
    const { result } = renderHook(() => useRestaurantHistory());

    act(() => result.current[1]('r1'));
    expect(result.current[0]).toBe('r1');
    expect(window.history.state).toEqual({ place: 'r1' });

    act(() => result.current[1](null));
    await waitFor(() => expect(result.current[0]).toBeNull());
  });

  it('ignores a stale popstate if another restaurant is opened before history.back settles', () => {
    const { result } = renderHook(() => useRestaurantHistory());

    act(() => result.current[1]('r1'));
    act(() => {
      result.current[1](null);
      result.current[1]('r2');
    });
    // Simulate the delayed popstate from history.back() arriving after r2 opened.
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
    });
    expect(result.current[0]).toBe('r2');
  });

  it('restores the open restaurant after a reload on a detail page', () => {
    window.history.replaceState({ place: 'r2' }, '');
    const { result } = renderHook(() => useRestaurantHistory());

    expect(result.current[0]).toBe('r2');
  });

  it('keeps the same navigate function across renders', () => {
    const { result, rerender } = renderHook(() => useRestaurantHistory());
    const first = result.current[1];
    rerender();

    expect(result.current[1]).toBe(first);
  });
});

describe('useEdgeSwipeBack', () => {
  /** A one-finger drag along y=300, one move per 16ms frame, so speed is real. */
  function swipe(target: EventTarget, xs: number[]) {
    const fire = (type: string, x: number, t: number) => {
      const e = new Event(type, { bubbles: true, cancelable: true }) as TouchEvent;
      const touch = { clientX: x, clientY: 300 } as Touch;
      Object.defineProperty(e, type === 'touchend' ? 'changedTouches' : 'touches', { value: [touch] });
      Object.defineProperty(e, 'timeStamp', { value: t });
      target.dispatchEvent(e);
    };
    fire('touchstart', xs[0]!, 0);
    xs.slice(1).forEach((x, i) => fire('touchmove', x, (i + 1) * 16));
    fire('touchend', xs[xs.length - 1]!, xs.length * 16);
  }

  function setup() {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query }));
    Object.defineProperty(window, 'innerWidth', { value: 390, configurable: true });
    const page = document.createElement('div');
    page.setAttribute(SWIPE_PAGE_ATTR, '');
    document.body.append(page);
    const onBack = vi.fn();
    renderHook(() => useEdgeSwipeBack(true, onBack));
    return { page, onBack };
  }

  afterEach(() => {
    document.body.innerHTML = '';
    vi.unstubAllGlobals();
  });

  it('drags the page with the finger and goes back after gliding off-screen past a quarter of the width', async () => {
    const { page, onBack } = setup();
    swipe(page, [60, 80, 120, 160, 200]);
    await waitFor(() => expect(onBack).toHaveBeenCalledTimes(1));
    expect(page).toHaveStyle({ transform: 'translate3d(390px, 0, 0)' });
  });

  it('follows the finger mid-drag and springs back from a short slow drag', () => {
    const { page, onBack } = setup();
    swipe(page, [60, 72, 84, 90]);
    expect(onBack).not.toHaveBeenCalled();
    expect(page).toHaveStyle({transform:'translateX(0)'});
  });

  it('goes back on a quick flick even when it is short', async () => {
    const { page, onBack } = setup();
    swipe(page, [100, 112, 140]);
    await waitFor(() => expect(onBack).toHaveBeenCalledTimes(1));
  });

  it('leaves the edge strip to the browser and chip rows alone', () => {
    const { page, onBack } = setup();
    swipe(page, [5, 60, 120, 200]);

    // iOS reports the text node under the finger; the chip row still owns the drag.
    const chips = document.createElement('div');
    chips.className = 'kit-chip-group';
    const text = document.createTextNode('Diana');
    chips.append(text);
    page.append(chips);
    swipe(text, [60, 80, 120, 200]);
    expect(onBack).not.toHaveBeenCalled();
  });
});

describe('velocity-matched gesture physics', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('smooths out zero-delta trailing iOS touchmove samples and zeroes velocity after a pause', () => {
    const tracker = createVelocityTracker(80);
    tracker.push(100, 1000);
    tracker.push(132, 1016);
    tracker.push(164, 1032);
    // Trailing 0px move right before touchend (common on iOS Safari) must not drop velocity to 0.
    tracker.push(164, 1040);
    expect(tracker.velocity(1042)).toBeCloseTo(64 / 42, 2);

    // Pausing finger > 90ms before release zeroes velocity so a deliberate hold does not flick.
    expect(tracker.velocity(1200)).toBe(0);
  });

  it('glides monotonically from release offset to target without snapping back or overshooting', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query }));
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    let nextFrame: FrameRequestCallback | null = null;
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      nextFrame = cb;
      return 1;
    });

    const positions: number[] = [];
    const onDone = vi.fn();
    animateVelocityGlide({
      from: 80,
      to: 820,
      velocity: 1.8,
      dismiss: true,
      onUpdate: (pos) => positions.push(pos),
      onDone,
    });

    for (let step = 0; step < 30 && nextFrame; step++) {
      now += 16;
      const cb: FrameRequestCallback = nextFrame;
      nextFrame = null;
      cb(now);
    }

    expect(onDone).toHaveBeenCalledTimes(1);
    expect(positions.length).toBeGreaterThan(5);
    expect(positions[positions.length - 1]).toBe(820);
    for (let i = 1; i < positions.length; i++) {
      expect(positions[i]!).toBeGreaterThanOrEqual(positions[i - 1]!);
    }
  });
});
