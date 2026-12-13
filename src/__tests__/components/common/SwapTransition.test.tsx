/**
 * SwapTransition.test.tsx: a key change remounts the layer with the new content and calls onBeforeSwap
 * once per swap; a re-render with the same key keeps the layer.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { SwapTransition } from '../../../components/common/SwapTransition';

describe('SwapTransition', () => {
  it('remounts the layer on a key change and calls onBeforeSwap once per swap', () => {
    const onBeforeSwap = vi.fn();
    const { rerender } = render(<SwapTransition swapKey="a" onBeforeSwap={onBeforeSwap}>One</SwapTransition>);
    const first = screen.getByTestId('swap-layer-incoming');

    rerender(<SwapTransition swapKey="a" onBeforeSwap={onBeforeSwap}>One again</SwapTransition>);
    expect(screen.getByTestId('swap-layer-incoming')).toBe(first);
    expect(onBeforeSwap).not.toHaveBeenCalled();

    rerender(<SwapTransition swapKey="b" onBeforeSwap={onBeforeSwap}>Two</SwapTransition>);
    const layer = screen.getByTestId('swap-layer-incoming');
    expect(layer).not.toBe(first);
    expect(layer).toHaveAttribute('data-swap-key', 'b');
    expect(layer).toHaveTextContent('Two');
    expect(onBeforeSwap).toHaveBeenCalledTimes(1);
  });
});
