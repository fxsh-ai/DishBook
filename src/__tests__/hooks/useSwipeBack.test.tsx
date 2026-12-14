import { describe, it, expect, vi, afterEach } from 'vitest';
import { useRef, useState } from 'react';
import { act, render, fireEvent, screen } from '@testing-library/react';
import { useSwipeBack } from '../../hooks/useSwipeBack';
import { PageTransition } from '../../components/common/PageTransition';

const WIDTH = 400;

function touch(el: Element, type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel', x: number, y: number) {
  const point = { identifier: 3, clientX: x, clientY: y, target: el };
  const touches = type === 'touchEnd' || type === 'touchCancel' ? [] : [point];
  return fireEvent[type](el, { touches, changedTouches: [point], cancelable: true });
}

function Screen({ enabled = true, onBack, pageKey = 'detail', onPhase }: { enabled?: boolean; onBack: () => void; pageKey?: string; onPhase?: (fn: ReturnType<typeof useSwipeBack>['onPhaseChange']) => void }) {
  const surfaceRef = useRef<HTMLDivElement>(null);
  const { onPhaseChange } = useSwipeBack({ surfaceRef, enabled, onBack, pageKey });
  onPhase?.(onPhaseChange);
  return (
    <div ref={surfaceRef} data-testid="surface">
      <p data-testid="text">Detail</p>
      <div role="slider" aria-label="Amount" aria-valuenow={1} tabIndex={0} data-testid="slider" />
      <div data-testid="carousel" style={{ overflowX: 'auto' }}>
        <span data-testid="tile">Tile</span>
      </div>
    </div>
  );
}

function setup(props: Partial<Parameters<typeof Screen>[0]> = {}) {
  const onBack = vi.fn();
  let phase: ReturnType<typeof useSwipeBack>['onPhaseChange'] = () => undefined;
  const view = render(<Screen onBack={onBack} onPhase={(fn) => (phase = fn)} {...props} />);
  const surface = screen.getByTestId('surface');
  surface.getBoundingClientRect = () => ({ width: WIDTH, height: 800, left: 0, top: 0, right: WIDTH, bottom: 800, x: 0, y: 0, toJSON: () => ({}) });
  Object.defineProperty(surface, 'clientWidth', { value: WIDTH, configurable: true });
  return { onBack, surface, view, phaseChange: (p: 'idle' | 'exiting' | 'entering', key: string) => phase(p, key) };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('useSwipeBack', () => {
  it('drags the page from the middle left, slides it off past the threshold, then goes back', () => {
    vi.useFakeTimers();
    const { onBack, surface, phaseChange } = setup();
    const text = screen.getByTestId('text');
    touch(text, 'touchStart', 120, 300);
    touch(text, 'touchMove', 135, 301);
    expect(touch(text, 'touchMove', 200, 302)).toBe(false);
    expect(surface).toHaveStyle({ transform: 'translate3d(80px, 0, 0)' });
    touch(text, 'touchMove', 300, 302);
    vi.advanceTimersByTime(200);
    touch(text, 'touchEnd', 300, 302);
    expect(surface).toHaveStyle({ transform: `translate3d(${WIDTH}px, 0, 0)` });
    expect(onBack).not.toHaveBeenCalled();
    vi.advanceTimersByTime(200);
    expect(onBack).toHaveBeenCalledTimes(1);

    // The old page fades off screen; the surface returns only once the new page shows.
    phaseChange('exiting', 'detail');
    expect(surface).toHaveStyle({ transform: `translate3d(${WIDTH}px, 0, 0)` });
    phaseChange('entering', 'list');
    expect(surface.style.getPropertyValue('transform')).toBe('');
  });

  it('springs back from a short slow drag', () => {
    vi.useFakeTimers();
    const { onBack, surface } = setup();
    const text = screen.getByTestId('text');
    touch(text, 'touchStart', 100, 300);
    touch(text, 'touchMove', 160, 300);
    vi.advanceTimersByTime(200);
    touch(text, 'touchEnd', 160, 300);
    expect(surface).toHaveStyle({ transform: 'none' });
    vi.advanceTimersByTime(1000);
    expect(onBack).not.toHaveBeenCalled();
    expect(surface.style.getPropertyValue('transform')).toBe('');
  });

  it('ignores starts in the right part, on own-drag controls, in sideways scrollers, and when disabled', () => {
    const { surface, view, onBack } = setup();
    const swipe = (el: Element, x: number) => {
      touch(el, 'touchStart', x, 300);
      const notPrevented = touch(el, 'touchMove', x + 120, 300);
      touch(el, 'touchEnd', x + 120, 300);
      return notPrevented;
    };
    expect(swipe(screen.getByTestId('text'), 250)).toBe(true);
    expect(swipe(screen.getByTestId('slider'), 100)).toBe(true);
    const carousel = screen.getByTestId('carousel');
    Object.defineProperty(carousel, 'scrollWidth', { value: 900, configurable: true });
    Object.defineProperty(carousel, 'clientWidth', { value: 300, configurable: true });
    expect(swipe(screen.getByTestId('tile'), 100)).toBe(true);
    expect(surface.style.getPropertyValue('transform')).toBe('');

    view.rerender(<Screen enabled={false} onBack={onBack} />);
    expect(swipe(screen.getByTestId('text'), 100)).toBe(true);
    expect(onBack).not.toHaveBeenCalled();
  });

  it('starts from partial-left (42%) even when the touch target is a #text node (iOS Safari)', () => {
    vi.useFakeTimers();
    const { onBack, surface } = setup();
    const textNode = document.createTextNode('Swipe me');
    screen.getByTestId('text').append(textNode);
    const startX = Math.round(WIDTH * 0.42);
    const pointStart = { identifier: 7, clientX: startX, clientY: 300, target: textNode };
    fireEvent.touchStart(textNode, { touches: [pointStart], changedTouches: [pointStart], cancelable: true });
    const pointMove = { identifier: 7, clientX: startX + 120, clientY: 302, target: textNode };
    fireEvent.touchMove(textNode, { touches: [pointMove], changedTouches: [pointMove], cancelable: true });
    expect(surface).toHaveStyle({ transform: 'translate3d(120px, 0, 0)' });
    vi.advanceTimersByTime(200);
    fireEvent.touchEnd(textNode, { touches: [], changedTouches: [pointMove], cancelable: true });
    vi.advanceTimersByTime(200);
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('gives way to a vertical scroll', () => {
    const { surface } = setup();
    const text = screen.getByTestId('text');
    touch(text, 'touchStart', 100, 300);
    touch(text, 'touchMove', 104, 330);
    expect(touch(text, 'touchMove', 200, 340)).toBe(true);
    expect(surface.style.getPropertyValue('transform')).toBe('');
  });

  it('a tap during the spring-back still lets it clean up', () => {
    vi.useFakeTimers();
    const { surface } = setup();
    const text = screen.getByTestId('text');
    touch(text, 'touchStart', 100, 300);
    touch(text, 'touchMove', 160, 300);
    vi.advanceTimersByTime(200);
    touch(text, 'touchEnd', 160, 300);
    touch(text, 'touchStart', 100, 300);
    touch(text, 'touchEnd', 100, 300);
    vi.advanceTimersByTime(1000);
    expect(surface.getAttribute('style') ?? '').not.toMatch(/transform|transition|will-change/);
  });

  it('a second finger mid-drag springs the page back', () => {
    vi.useFakeTimers();
    const { surface, onBack } = setup();
    const text = screen.getByTestId('text');
    touch(text, 'touchStart', 100, 300);
    touch(text, 'touchMove', 200, 300);
    const a = { identifier: 3, clientX: 200, clientY: 300, target: text };
    const b = { identifier: 4, clientX: 250, clientY: 400, target: text };
    fireEvent.touchStart(text, { touches: [a, b], changedTouches: [b] });
    expect(surface).toHaveStyle({ transform: 'none' });
    vi.advanceTimersByTime(1000);
    expect(surface.style.getPropertyValue('transform')).toBe('');
    expect(onBack).not.toHaveBeenCalled();
  });

  it('attaches no touch listeners while disabled, so tab roots scroll freely', () => {
    const add = vi.spyOn(HTMLElement.prototype, 'addEventListener');
    try {
      const { view, onBack, surface } = setup({ enabled: false });
      const onSurface = () => add.mock.calls.some(([type], i) => type === 'touchmove' && add.mock.contexts[i] === surface);
      expect(onSurface()).toBe(false);
      view.rerender(<Screen enabled onBack={onBack} />);
      expect(onSurface()).toBe(true);
    } finally {
      add.mockRestore();
    }
  });

  it('goes back on a short fast flick', () => {
    vi.useFakeTimers();
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    try {
      const { onBack } = setup();
      const text = screen.getByTestId('text');
      touch(text, 'touchStart', 100, 300);
      now += 10;
      touch(text, 'touchMove', 115, 300);
      now += 10;
      touch(text, 'touchMove', 160, 300);
      now += 10;
      touch(text, 'touchEnd', 160, 300);
      vi.advanceTimersByTime(200);
      expect(onBack).toHaveBeenCalledTimes(1);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('under reduced motion fades instead of moving and goes back without a slide', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce'), media: query, addEventListener: () => undefined, removeEventListener: () => undefined }));
    try {
      const { surface, onBack } = setup();
      const text = screen.getByTestId('text');
      touch(text, 'touchStart', 100, 300);
      touch(text, 'touchMove', 120, 300);
      touch(text, 'touchMove', 300, 300);
      expect(surface.style.getPropertyValue('transform')).toBe('');
      expect(Number(surface.style.opacity)).toBeLessThan(1);
      vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 500);
      touch(text, 'touchEnd', 300, 300);
      expect(onBack).toHaveBeenCalledTimes(1);
    } finally {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    }
  });

  it('renders the previous PageTransition route immediately after swipe-back with no blank exit hold', () => {
    vi.useFakeTimers();
    function RoutedApp() {
      const [page, setPage] = useState<'detail' | 'list'>('detail');
      const surfaceRef = useRef<HTMLElement>(null);
      const { onPhaseChange } = useSwipeBack({
        surfaceRef,
        enabled: page === 'detail',
        onBack: () => setPage('list'),
        pageKey: page,
      });
      return (
        <main ref={surfaceRef} data-testid="surface">
          <PageTransition activePage={page} animateInitial={false} onPhaseChange={onPhaseChange}>
            {page === 'detail' ? <div data-testid="text">Detail</div> : <div data-testid="prev">List</div>}
          </PageTransition>
        </main>
      );
    }
    render(<RoutedApp />);
    const surface = screen.getByTestId('surface');
    surface.getBoundingClientRect = () => ({ width: WIDTH, height: 800, left: 0, top: 0, right: WIDTH, bottom: 800, x: 0, y: 0, toJSON: () => ({}) });
    Object.defineProperty(surface, 'clientWidth', { value: WIDTH, configurable: true });

    const text = screen.getByTestId('text');
    touch(text, 'touchStart', 100, 300);
    touch(text, 'touchMove', 120, 300);
    touch(text, 'touchMove', 300, 300);
    vi.advanceTimersByTime(200);
    touch(text, 'touchEnd', 300, 300);
    act(() => {
      vi.advanceTimersByTime(200);
    });

    // Previous route must be immediately visible (not held hidden by an exit fade) and surface must be back on screen.
    const prevLayer = screen.getByTestId('page-layer-list');
    expect(prevLayer).not.toHaveAttribute('data-page-switch-holding');
    expect(prevLayer).not.toHaveStyle({ visibility: 'hidden' });
    expect(screen.getByTestId('prev')).toBeInTheDocument();
    expect(surface.style.getPropertyValue('transform')).toBe('');
  });

  it('cancels onBack and restores the surface if popstate fires during slide-out (prevents double-back reload)', () => {
    vi.useFakeTimers();
    const { onBack, surface } = setup();
    const text = screen.getByTestId('text');
    touch(text, 'touchStart', 100, 300);
    touch(text, 'touchMove', 120, 300);
    touch(text, 'touchMove', 300, 300);
    vi.advanceTimersByTime(200);
    touch(text, 'touchEnd', 300, 300);
    expect(surface).toHaveStyle({ transform: `translate3d(${WIDTH}px, 0, 0)` });

    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(surface.style.getPropertyValue('transform')).toBe('');
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(onBack).not.toHaveBeenCalled();
  });

  it('claims pending rightward touchmove and commits a flick despite a zero-delta trailing iOS touchmove', () => {
    vi.useFakeTimers();
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    try {
      const { onBack } = setup();
      const text = screen.getByTestId('text');
      touch(text, 'touchStart', 100, 300);
      now += 10;
      // Below the 8px axis lock: still claims rightward intent so iOS Safari does not start native nav or pull-to-refresh.
      expect(touch(text, 'touchMove', 104, 300)).toBe(false);
      now += 10;
      touch(text, 'touchMove', 120, 300);
      now += 10;
      touch(text, 'touchMove', 165, 300);
      now += 8;
      // Trailing zero-delta move emitted by iOS Safari right before touchend must not wipe velocity to 0.
      touch(text, 'touchMove', 165, 300);
      now += 4;
      touch(text, 'touchEnd', 165, 300);
      act(() => {
        vi.advanceTimersByTime(200);
      });
      expect(onBack).toHaveBeenCalledTimes(1);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('restores the surface immediately when pageKey changes even without an onPhaseChange callback', () => {
    vi.useFakeTimers();
    const { onBack, surface, view } = setup();
    const text = screen.getByTestId('text');
    touch(text, 'touchStart', 100, 300);
    touch(text, 'touchMove', 120, 300);
    touch(text, 'touchMove', 300, 300);
    vi.advanceTimersByTime(200);
    touch(text, 'touchEnd', 300, 300);
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(onBack).toHaveBeenCalledTimes(1);
    view.rerender(<Screen enabled={false} onBack={onBack} pageKey="list" />);
    expect(surface.style.getPropertyValue('transform')).toBe('');
  });
});
