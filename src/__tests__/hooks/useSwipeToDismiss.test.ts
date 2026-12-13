import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useSwipeToDismiss } from '../../hooks/useSwipeToDismiss';

function touch(el: HTMLElement, type: 'touchstart' | 'touchmove' | 'touchend' | 'touchcancel', x = 0) {
  const event = new Event(type) as Event & { touches: { clientX: number }[] };
  event.touches = [{ clientX: x }];
  el.dispatchEvent(event);
}

function swipe(el: HTMLElement, from: number, to: number) {
  touch(el, 'touchstart', from);
  touch(el, 'touchmove', to);
  touch(el, 'touchend');
}

describe('useSwipeToDismiss', () => {
  let el: HTMLDivElement;
  beforeEach(() => {
    vi.useFakeTimers();
    el = document.createElement('div');
    document.body.appendChild(el);
  });
  afterEach(() => {
    vi.useRealTimers();
    el.remove();
  });

  it('follows the finger only in the dismiss direction', () => {
    renderHook(() => useSwipeToDismiss({ current: el }, vi.fn(), 'left'));
    touch(el, 'touchstart', 200);
    touch(el, 'touchmove', 150);
    expect(el).toHaveStyle({ transform: 'translateX(-50px)' });
    el.style.transform = '';
    touch(el, 'touchmove', 260);
    expect(el).not.toHaveStyle({ transform: 'translateX(60px)' });
  });

  it('dismisses after the animation when the swipe passes the threshold', () => {
    const onDismiss = vi.fn();
    renderHook(() => useSwipeToDismiss({ current: el }, onDismiss, 'left', 80));
    swipe(el, 300, 100);
    expect(el).toHaveStyle({ opacity: '0' });
    expect(onDismiss).not.toHaveBeenCalled();
    vi.advanceTimersByTime(280);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('dismisses to the right when configured', () => {
    const onDismiss = vi.fn();
    renderHook(() => useSwipeToDismiss({ current: el }, onDismiss, 'right', 80));
    swipe(el, 100, 300);
    vi.advanceTimersByTime(280);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('springs back and does not dismiss below the threshold', () => {
    const onDismiss = vi.fn();
    renderHook(() => useSwipeToDismiss({ current: el }, onDismiss, 'left', 80));
    swipe(el, 200, 150);
    expect(el).not.toHaveStyle({ transform: 'translateX(-50px)' });
    vi.advanceTimersByTime(1000);
    expect(onDismiss).not.toHaveBeenCalled();
    expect(el).not.toHaveStyle({ transition: 'opacity 0.24s' });
  });

  it('ignores gestures while disabled', () => {
    const onDismiss = vi.fn();
    renderHook(() => useSwipeToDismiss({ current: el }, onDismiss, 'left', 80, false));
    swipe(el, 300, 100);
    vi.advanceTimersByTime(1000);
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it('does not call onDismiss after unmount (timer is cancelled)', () => {
    const onDismiss = vi.fn();
    const { unmount } = renderHook(() => useSwipeToDismiss({ current: el }, onDismiss, 'left', 80));
    swipe(el, 300, 100);
    unmount();
    vi.advanceTimersByTime(1000);
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it('resets transform and does not dismiss on touchcancel', () => {
    const onDismiss = vi.fn();
    renderHook(() => useSwipeToDismiss({ current: el }, onDismiss, 'left', 80));
    touch(el, 'touchstart', 300);
    touch(el, 'touchmove', 100);
    expect(el).toHaveStyle({ transform: 'translateX(-200px)' });
    touch(el, 'touchcancel');
    expect(el).not.toHaveStyle({ transform: 'translateX(-200px)' });
    vi.advanceTimersByTime(1000);
    expect(onDismiss).not.toHaveBeenCalled();
    // eslint-disable-next-line jest-dom/prefer-to-have-style -- toHaveStyle ignores an empty value and would always pass
    expect(el.style.transition).toBe('');
  });

  it('clears an active reset timer when a new swipe ends', () => {
    const onDismiss = vi.fn();
    renderHook(() => useSwipeToDismiss({ current: el }, onDismiss, 'left', 80));
    swipe(el, 200, 150);
    vi.advanceTimersByTime(200);
    // Second swipe commits dismiss before the first 350ms reset timer fires.
    swipe(el, 300, 100);
    vi.advanceTimersByTime(160);
    // Stale reset timer must not have wiped the dismiss transition.
    expect(el).toHaveStyle({
      transition: 'opacity 0.24s cubic-bezier(0.16, 1, 0.3, 1), transform 0.24s cubic-bezier(0.16, 1, 0.3, 1)',
    });
    vi.advanceTimersByTime(120);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('removes its touch listeners on unmount', () => {
    const remove = vi.spyOn(el, 'removeEventListener');
    const { unmount } = renderHook(() => useSwipeToDismiss({ current: el }, vi.fn()));
    unmount();
    expect(remove.mock.calls.map((c) => c[0]).sort()).toEqual(['touchcancel', 'touchend', 'touchmove', 'touchstart']);
  });
});
