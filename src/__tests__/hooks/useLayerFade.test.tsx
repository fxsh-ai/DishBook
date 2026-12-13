/**
 * useLayerFade.test.tsx — fades a swap layer's content when the swap key changes (Element.animate mocked).
 */
import { useRef } from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { useLayerFade, fadeLayer, collectFadeTargets, type LayerFadeDirection } from '../../hooks/useLayerFade';

const cancel = vi.fn();
const animate = vi.fn((_frames: Keyframe[], _options: KeyframeAnimationOptions) => ({ cancel }) as unknown as Animation);

beforeEach(() => {
  animate.mockClear();
  cancel.mockClear();
  Object.defineProperty(HTMLElement.prototype, 'animate', { value: animate, configurable: true, writable: true });
});

afterEach(() => {
  Reflect.deleteProperty(HTMLElement.prototype, 'animate');
});

function Layer({ swapKey, direction = 'in', active = true }: { swapKey: string; direction?: LayerFadeDirection; active?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayerFade(ref, swapKey, direction, active);
  return <div ref={ref} data-testid="layer">{swapKey}</div>;
}

describe('useLayerFade', () => {
  it('does not animate on the first render (a mount is not a swap)', () => {
    render(<Layer swapKey="a" />);
    expect(animate).not.toHaveBeenCalled();
  });

  it('fades in from transparent when the key changes', () => {
    const { rerender } = render(<Layer swapKey="a" />);
    rerender(<Layer swapKey="b" />);
    expect(animate).toHaveBeenCalledTimes(1);
    expect(animate.mock.calls[0][0]).toEqual([{ opacity: 0 }, { opacity: 1 }]);
    expect(animate.mock.calls[0][1]).toMatchObject({ duration: 340, delay: 80, fill: 'backwards' });
  });

  it('fades out to transparent for the out direction', () => {
    const { rerender } = render(<Layer swapKey="a" direction="out" />);
    rerender(<Layer swapKey="b" direction="out" />);
    expect(animate.mock.calls[0][0]).toEqual([{ opacity: 1 }, { opacity: 0 }]);
    expect(animate.mock.calls[0][1]).toMatchObject({ duration: 260, delay: 0, fill: 'forwards' });
  });

  it('does nothing while inactive', () => {
    const { rerender } = render(<Layer swapKey="a" active={false} />);
    rerender(<Layer swapKey="b" active={false} />);
    expect(animate).not.toHaveBeenCalled();
  });

  it('does nothing when the key is unchanged', () => {
    const { rerender } = render(<Layer swapKey="a" />);
    rerender(<Layer swapKey="a" direction="out" />);
    expect(animate).not.toHaveBeenCalled();
  });

  it('cancels started animations on unmount', () => {
    const { rerender, unmount } = render(<Layer swapKey="a" />);
    rerender(<Layer swapKey="b" />);
    expect(cancel).not.toHaveBeenCalled();
    unmount();
    expect(cancel).toHaveBeenCalledTimes(1);
  });
});

describe('fadeLayer / collectFadeTargets', () => {
  it('fades a block holding no glass as a whole', () => {
    render(<div data-testid="plain"><p>text</p></div>);
    const plain = screen.getByTestId('plain');
    expect(collectFadeTargets(plain)).toEqual([plain]);
  });

  it('skips hidden layers', () => {
    render(<div data-testid="hidden" style={{ display: 'none' }}>text</div>);
    expect(collectFadeTargets(screen.getByTestId('hidden'))).toEqual([]);
  });

  it('honours an explicit duration', () => {
    render(<div data-testid="plain">text</div>);
    const started = fadeLayer(screen.getByTestId('plain'), 'in', 120);
    expect(started).toHaveLength(1);
    expect(animate.mock.calls[0][1]).toMatchObject({ delay: 18, duration: 102 });
  });

  it('returns nothing where Element.animate is unsupported', () => {
    Reflect.deleteProperty(HTMLElement.prototype, 'animate');
    render(<div data-testid="plain">text</div>);
    expect(fadeLayer(screen.getByTestId('plain'), 'in')).toEqual([]);
  });
});
