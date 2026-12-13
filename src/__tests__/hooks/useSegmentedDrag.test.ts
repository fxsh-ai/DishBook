/**
 * useSegmentedDrag.test.ts — Modernized unit tests for useSegmentedDrag hook.
 */

import { describe, it, expect, vi } from 'vitest';
import type React from 'react';
import { act, renderHook } from '@testing-library/react';
import { useSegmentedDrag } from '../../components/common/useSegmentedDrag';

describe('useSegmentedDrag Hook', () => {
  const options = [
    { value: 'tab1', label: 'Tab 1' },
    { value: 'tab2', label: 'Tab 2' },
    { value: 'tab3', label: 'Tab 3' },
  ];

  it('initializes with correct clampedProgress based on value', () => {
    const handleChange = vi.fn();
    const { result } = renderHook(() =>
      useSegmentedDrag({
        options,
        value: 'tab2',
        onChange: handleChange,
      })
    );

    expect(result.current.clampedProgress).toBe(1);
    expect(result.current.isPressed).toBe(false);
    expect(result.current.isDragging).toBe(false);
  });

  const pressTrack = (result: { current: ReturnType<typeof useSegmentedDrag> }, track: HTMLElement) => {
    act(() => {
      result.current.handlePointerDown({
        button: 0, pointerType: 'touch', pointerId: 7, clientX: 10, clientY: 10,
        currentTarget: track, stopPropagation: () => undefined,
      } as unknown as React.PointerEvent<HTMLDivElement>);
    });
    expect(result.current.isPressed).toBe(true);
  };

  it('drops the press when the track loses pointer capture', () => {
    const { result } = renderHook(() => useSegmentedDrag({ options, value: 'tab1', onChange: vi.fn() }));
    const track = document.createElement('div');
    pressTrack(result, track);

    act(() => { track.dispatchEvent(new Event('lostpointercapture')); });
    expect(result.current.isPressed).toBe(false);
  });

  it('drops the press on a pointercancel outside the track', () => {
    const { result } = renderHook(() => useSegmentedDrag({ options, value: 'tab1', onChange: vi.fn() }));
    pressTrack(result, document.createElement('div'));

    act(() => { window.dispatchEvent(new Event('pointercancel')); });
    expect(result.current.isPressed).toBe(false);
  });
});
