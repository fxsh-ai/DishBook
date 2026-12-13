/**
 * BackButton.test.tsx — the one back control: a labelled button that reports clicks.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BackButton } from '../../../components/common/BackButton';

describe('BackButton', () => {
  it('is a button named "Back" by default', () => {
    render(<BackButton onClick={() => {}} />);
    expect(screen.getByRole('button', { name: 'Back' })).toHaveAttribute('type', 'button');
  });

  it('takes a destination-specific accessible name', () => {
    render(<BackButton onClick={() => {}} ariaLabel="Back to all tests" />);
    expect(screen.getByRole('button', { name: 'Back to all tests' })).toBeInTheDocument();
  });

  it('calls onClick once per click, by mouse or keyboard', async () => {
    const onClick = vi.fn();
    render(<BackButton onClick={onClick} />);
    await userEvent.click(screen.getByRole('button'));
    expect(onClick).toHaveBeenCalledTimes(1);
    await userEvent.keyboard('{Enter}');
    expect(onClick).toHaveBeenCalledTimes(2);
  });

  it('stamps its shared-component identity and merges classes, id and test id', () => {
    render(<BackButton onClick={() => {}} className="extra" id="back" data-testid="go-back" />);
    const button = screen.getByTestId('go-back');
    expect(button).toHaveAttribute('data-ui', 'back-button');
    expect(button).toHaveAttribute('id', 'back');
    expect(button).toHaveClass('back-button', 'extra');
  });
});
