import { describe, it, expect, vi, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useEntranceSettled } from '../../hooks/useEntranceSettled';

describe('useEntranceSettled', () => {
  afterEach(() => vi.useRealTimers());

  it('settles after the entrance duration', () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useEntranceSettled());
    expect(result.current[0]).toBe(false);
    act(() => { vi.advanceTimersByTime(419); });
    expect(result.current[0]).toBe(false);
    act(() => { vi.advanceTimersByTime(1); });
    expect(result.current[0]).toBe(true);
  });

  it('settles immediately when told the animation ended', () => {
    const { result } = renderHook(() => useEntranceSettled());
    act(() => result.current[1]());
    expect(result.current[0]).toBe(true);
  });
});
