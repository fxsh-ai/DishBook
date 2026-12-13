/**
 * StatusMark.test.tsx: the outcome is announced by its label, not by color or the drawn mark.
 */
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { StatusMark } from '../../../components/motion/StatusMark';

describe('StatusMark', () => {
  it('announces the label for each state through a status region', () => {
    const { rerender } = render(<StatusMark state="loading" label="Saving" />);
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('Saving');
    expect(status).toHaveAttribute('data-state', 'loading');
    rerender(<StatusMark state="error" label="Could not save" />);
    expect(screen.getByRole('status')).toHaveTextContent('Could not save');
    expect(screen.getByRole('status')).toHaveAttribute('data-state', 'error');
  });
});
