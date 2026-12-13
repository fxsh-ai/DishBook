/**
 * StepDots.test.tsx — progress dots: completed steps jump back, the current step is a wide pill, the rest are muted.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StepDots } from '../../../components/common/StepDots';

const STEPS = [1, 2, 3, 4];

describe('StepDots', () => {
  it('exposes the dots as a labelled navigation', () => {
    render(<StepDots steps={STEPS} current={1} ariaLabel="Setup progress" />);
    expect(screen.getByRole('navigation', { name: 'Setup progress' })).toBeInTheDocument();
  });

  it('makes only completed steps buttons', () => {
    render(<StepDots steps={STEPS} current={3} />);
    expect(screen.getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['Go back to step 1', 'Go back to step 2']);
  });

  it('has no buttons on the first step', () => {
    render(<StepDots steps={STEPS} current={1} />);
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });

  it('reports the step a completed dot jumps back to', async () => {
    const onSelectStep = vi.fn();
    render(<StepDots steps={STEPS} current={3} onSelectStep={onSelectStep} />);
    await userEvent.click(screen.getByRole('button', { name: 'Go back to step 2' }));
    expect(onSelectStep).toHaveBeenCalledExactlyOnceWith(2);
  });

  it('marks the current step and widens it over upcoming dots', () => {
    render(<StepDots steps={STEPS} current={3} />);
    const current = screen.getByRole('img', { name: 'Step 3, current' });
    expect(current).toHaveAttribute('aria-current', 'step');
    expect(current).toHaveAttribute('data-state', 'current');
    const upcoming = screen.getByRole('img', { name: 'Step 4' });
    expect(upcoming).not.toHaveAttribute('aria-current');
    expect(upcoming).toHaveAttribute('data-state', 'upcoming');
  });

  it('moves the pill when the current step advances', () => {
    const { rerender } = render(<StepDots steps={STEPS} current={1} />);
    rerender(<StepDots steps={STEPS} current={2} />);
    expect(screen.getByRole('img', { name: 'Step 2, current' })).toHaveAttribute('data-state', 'current');
    expect(screen.queryByRole('img', { name: 'Step 1, current' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Go back to step 1' })).toBeInTheDocument();
  });
});
