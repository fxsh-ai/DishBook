/**
 * useReducedMotionSetting: follows the OS setting live and honors <MotionConfig reducedMotion="always">.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { MotionConfig } from 'motion/react';
import type { ReactNode } from 'react';
import { useReducedMotionSetting } from '../../animations/motion';

function fakeOsSetting(initial: boolean) {
  const listeners = new Set<() => void>();
  const query = {
    matches: initial,
    addEventListener: (_: string, fn: () => void) => listeners.add(fn),
    removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
  };
  window.matchMedia = ((q: string) => {
    expect(q).toBe('(prefers-reduced-motion: reduce)');
    return query;
  }) as unknown as typeof window.matchMedia;
  return {
    listeners,
    set(value: boolean) {
      query.matches = value;
      listeners.forEach((fn) => fn());
    },
  };
}

afterEach(() => {
  Reflect.deleteProperty(window, 'matchMedia');
});

describe('useReducedMotionSetting', () => {
  it('re-renders when the OS setting changes and unsubscribes on unmount', () => {
    const os = fakeOsSetting(false);
    const { result, unmount } = renderHook(() => useReducedMotionSetting());
    expect(result.current).toBe(false);
    act(() => os.set(true));
    expect(result.current).toBe(true);
    act(() => os.set(false));
    expect(result.current).toBe(false);
    unmount();
    expect(os.listeners.size).toBe(0);
  });

  it('is forced on by MotionConfig reducedMotion="always" even when the OS allows motion', () => {
    fakeOsSetting(false);
    const wrapper = ({ children }: { children: ReactNode }) => <MotionConfig reducedMotion="always">{children}</MotionConfig>;
    expect(renderHook(() => useReducedMotionSetting(), { wrapper }).result.current).toBe(true);
  });

  it('follows the OS under MotionConfig reducedMotion="user"', () => {
    fakeOsSetting(true);
    const wrapper = ({ children }: { children: ReactNode }) => <MotionConfig reducedMotion="user">{children}</MotionConfig>;
    expect(renderHook(() => useReducedMotionSetting(), { wrapper }).result.current).toBe(true);
  });

  it('is false where the host has no matchMedia', () => {
    expect(renderHook(() => useReducedMotionSetting()).result.current).toBe(false);
  });
});
