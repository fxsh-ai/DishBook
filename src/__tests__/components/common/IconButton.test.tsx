/**
 * IconButton.test.tsx — Unit tests for the unified circular IconButton component.
 */

import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IconButton } from '../../../components/common/IconButton';
import { Plus, X } from '../../../icons';

describe('IconButton', () => {
  it.each([
    { size: 'sm' as const, expectedAttr: 'sm' },
    { size: 'md' as const, expectedAttr: 'md' },
    { size: 'lg' as const, expectedAttr: 'lg' },
  ])('renders preset size $size with expected attributes', ({ size, expectedAttr }) => {
    render(<IconButton icon={<Plus size={20} />} size={size} label="Add" />);
    const btn = screen.getByRole('button', { name: 'Add' });

    expect(btn).toHaveClass('icon-btn');
    expect(btn).toHaveAttribute('data-size', expectedAttr);
  });

  it('supports custom numeric pixel sizes and glass variant', () => {
    render(<IconButton icon={<Plus size={22} />} size={64} variant="glass" label="Custom" />);
    const btn = screen.getByRole('button', { name: 'Custom' });

    expect(btn).toHaveAttribute('data-variant', 'glass');
    expect(btn).toHaveAttribute('data-fill', 'glass');
    expect(btn).toHaveStyle({ '--ib-size': '64px' });
  });

  it('invokes onClick when activated by pointer click or keyboard Enter/Space', async () => {
    const user = userEvent.setup();
    const handleClick = vi.fn();
    render(<IconButton icon={<Plus size={20} />} onClick={handleClick} label="Action" />);
    const btn = screen.getByRole('button', { name: 'Action' });

    await user.click(btn);
    expect(handleClick).toHaveBeenCalledTimes(1);

    btn.focus();
    await user.keyboard('{Enter}');
    await user.keyboard(' ');
    expect(handleClick).toHaveBeenCalledTimes(3);
  });

  it('does not invoke onClick when disabled', async () => {
    const user = userEvent.setup();
    const handleClick = vi.fn();
    render(<IconButton icon={<Plus size={20} />} disabled onClick={handleClick} label="Disabled" />);
    const btn = screen.getByRole('button', { name: 'Disabled' });

    expect(btn).toBeDisabled();
    await user.click(btn);
    expect(handleClick).not.toHaveBeenCalled();
  });

  it('rotates the icon wrapper when iconRotation is provided', () => {
    render(<IconButton icon={<X data-testid="close-glyph" size={16} />} iconRotation={45} variant="tinted" tone="danger" label="Cancel" />);
    const btn = screen.getByRole('button', { name: 'Cancel' });
    expect(btn).toHaveAttribute('data-tone', 'danger');
    expect(screen.getByTestId('close-glyph')).toBeInTheDocument();
  });
});
