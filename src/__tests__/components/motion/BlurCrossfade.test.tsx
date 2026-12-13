/**
 * BlurCrossfade.test.tsx: swapping the key replaces the content, the height observer is disconnected
 * on unmount, and reduced motion keeps the opacity fade without the blur.
 */
import { afterEach, describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor, waitForElementToBeRemoved } from '@testing-library/react';
import { MotionConfig } from 'motion/react';
import { BlurCrossfade } from '../../../components/motion/BlurCrossfade';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('BlurCrossfade', () => {
  it('swaps to the new content when the key changes', async () => {
    const { rerender } = render(<BlurCrossfade swapKey="a">First</BlurCrossfade>);
    rerender(<BlurCrossfade swapKey="b">Second</BlurCrossfade>);
    expect(screen.getByText('Second')).toBeInTheDocument();
    await waitForElementToBeRemoved(() => screen.queryByText('First'));
  });

  it('drops the filter once the entering layer settles, so it is not left a backdrop root', async () => {
    const { rerender } = render(<MotionConfig reducedMotion="never"><BlurCrossfade swapKey="a">First</BlurCrossfade></MotionConfig>);
    rerender(<MotionConfig reducedMotion="never"><BlurCrossfade swapKey="b">Second</BlurCrossfade></MotionConfig>);
    await waitFor(() => expect(screen.getByText('Second')).toHaveStyle({ filter: 'none' }));
  });

  it('observes its content height and disconnects on unmount', () => {
    const observe = vi.fn();
    const disconnect = vi.fn();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe = observe;
        unobserve = vi.fn();
        disconnect = disconnect;
      },
    );
    const { unmount } = render(<BlurCrossfade swapKey="a">Body</BlurCrossfade>);
    expect(observe).toHaveBeenCalledTimes(1);
    unmount();
    expect(disconnect).toHaveBeenCalledTimes(1);
  });

  it('blurs the entering layer normally and only fades it when MotionConfig forces reduced motion', () => {
    const at = (key: string, text: string, reduced: 'never' | 'always') => (
      <MotionConfig reducedMotion={reduced}><BlurCrossfade swapKey={key}>{text}</BlurCrossfade></MotionConfig>
    );
    const { rerender } = render(at('a', 'One', 'never'));
    rerender(at('b', 'Two', 'never'));
    expect(screen.getByText('Two').style.filter).toContain('blur');

    rerender(at('c', 'Three', 'always'));
    const layer = screen.getByText('Three');
    expect(Number(layer.style.opacity)).toBeLessThan(0.1);
    // eslint-disable-next-line jest-dom/prefer-to-have-style -- asserting unset inline style (toHaveStyle checks computed style)
    expect(layer.style.filter).toBe('');
  });
});
