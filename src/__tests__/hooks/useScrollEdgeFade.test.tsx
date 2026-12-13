import { describe, it, expect } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useScrollEdgeFade } from '../../hooks/useScrollEdgeFade';

function scroller(metrics: { scrollTop: number; clientHeight: number; scrollHeight: number }) {
  const el = document.createElement('div');
  for (const [key, value] of Object.entries(metrics)) {
    Object.defineProperty(el, key, { value, configurable: true, writable: true });
  }
  return el;
}

describe('useScrollEdgeFade', () => {
  it('marks only the bottom edge at the top of a long list', () => {
    const el = scroller({ scrollTop: 0, clientHeight: 100, scrollHeight: 400 });
    renderHook(() => useScrollEdgeFade()).result.current(el);
    expect(el.hasAttribute('data-fade-top')).toBe(false);
    expect(el.hasAttribute('data-fade-bottom')).toBe(true);
  });

  it('marks both edges mid-scroll after a scroll event', () => {
    const el = scroller({ scrollTop: 0, clientHeight: 100, scrollHeight: 400 });
    renderHook(() => useScrollEdgeFade()).result.current(el);
    (el as unknown as { scrollTop: number }).scrollTop = 120;
    el.dispatchEvent(new Event('scroll'));
    expect(el.hasAttribute('data-fade-top')).toBe(true);
    expect(el.hasAttribute('data-fade-bottom')).toBe(true);
  });

  it('marks neither edge when content fits', () => {
    const el = scroller({ scrollTop: 0, clientHeight: 100, scrollHeight: 100 });
    renderHook(() => useScrollEdgeFade()).result.current(el);
    expect(el.hasAttribute('data-fade-top')).toBe(false);
    expect(el.hasAttribute('data-fade-bottom')).toBe(false);
  });

  it('stops listening once the element detaches', () => {
    const el = scroller({ scrollTop: 0, clientHeight: 100, scrollHeight: 400 });
    const ref = renderHook(() => useScrollEdgeFade()).result.current;
    ref(el);
    ref(null);
    (el as unknown as { scrollTop: number }).scrollTop = 150;
    el.dispatchEvent(new Event('scroll'));
    expect(el.hasAttribute('data-fade-top')).toBe(false);
  });
});
