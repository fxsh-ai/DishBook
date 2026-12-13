import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { useRestaurantHistory } from '../pages/navigationHooks';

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
