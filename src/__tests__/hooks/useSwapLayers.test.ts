/**
 * useSwapLayers.test.ts — outgoing values stay mounted as exiting layers until their fade-out completes.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useSwapLayers, MAX_EXITING_LAYERS } from '../../hooks/useSwapLayers';
import { CHANGE_TRANSITION } from '../../animations/changeTransition';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const setup = (initial: string, onBeforeSwap?: () => void) =>
  renderHook(({ value }) => useSwapLayers(value, { onBeforeSwap }), { initialProps: { value: initial } });

describe('useSwapLayers', () => {
  it('starts with the value and nothing exiting', () => {
    const { result } = setup('a');
    expect(result.current.current).toBe('a');
    expect(result.current.exiting).toEqual([]);
  });

  it('keeps the previous value as an exiting layer in the same commit as the new one', () => {
    const { result, rerender } = setup('a');
    rerender({ value: 'b' });
    expect(result.current.current).toBe('b');
    expect(result.current.exiting.map((l) => l.value)).toEqual(['a']);
  });

  it('retires an exiting layer once its fade-out time has passed', () => {
    const { result, rerender } = setup('a');
    rerender({ value: 'b' });
    act(() => { vi.advanceTimersByTime(CHANGE_TRANSITION.ELEMENT_EXIT_MS - 1); });
    expect(result.current.exiting).toHaveLength(1);
    act(() => { vi.advanceTimersByTime(1); });
    expect(result.current.exiting).toEqual([]);
  });

  it('cancels the exit of a value that is swapped back in', () => {
    const { result, rerender } = setup('a');
    rerender({ value: 'b' });
    rerender({ value: 'a' });
    expect(result.current.current).toBe('a');
    expect(result.current.exiting.map((l) => l.value)).toEqual(['b']);
  });

  it('bounds the exiting layers and drops the oldest', () => {
    const { result, rerender } = setup('v0');
    for (let i = 1; i <= MAX_EXITING_LAYERS + 2; i++) rerender({ value: `v${i}` });
    const values = result.current.exiting.map((l) => l.value);
    expect(values).toHaveLength(MAX_EXITING_LAYERS);
    expect(values).not.toContain('v0');
    expect(values.at(-1)).toBe(`v${MAX_EXITING_LAYERS + 1}`);
  });

  it('gives every exiting layer a unique id and lets retire remove one early', () => {
    const { result, rerender } = setup('a');
    rerender({ value: 'b' });
    rerender({ value: 'c' });
    const [first, second] = result.current.exiting;
    expect(first.id).not.toBe(second.id);
    act(() => result.current.retire(first.id));
    expect(result.current.exiting.map((l) => l.value)).toEqual(['b']);
  });

  it('calls onBeforeSwap once per swap and never on mount or re-render with the same value', () => {
    const onBeforeSwap = vi.fn();
    const { rerender } = setup('a', onBeforeSwap);
    rerender({ value: 'a' });
    expect(onBeforeSwap).not.toHaveBeenCalled();
    rerender({ value: 'b' });
    expect(onBeforeSwap).toHaveBeenCalledTimes(1);
  });
});
