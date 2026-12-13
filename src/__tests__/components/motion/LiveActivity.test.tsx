/**
 * LiveActivity.test.tsx: the pill expands from its row button, collapses on Escape, and its timer
 * counts down once a second and clears its interval on unmount.
 */
import { useState } from 'react';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ActivityProgress, ActivityTimer, LiveActivity } from '../../../components/motion/LiveActivity';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function Harness() {
  const [expanded, setExpanded] = useState(false);
  return (
    <LiveActivity label="Focus timer" expanded={expanded} onExpandedChange={setExpanded} leading="Focus" trailing="12:00">
      <p>Expanded details</p>
    </LiveActivity>
  );
}

describe('LiveActivity', () => {
  it('expands from the row button and collapses on Escape', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const row = screen.getByRole('button', { name: 'Focus timer' });
    expect(row).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('Expanded details')).not.toBeInTheDocument();

    await user.click(row);
    expect(row).toHaveAttribute('aria-expanded', 'true');
    const controlsId = row.getAttribute('aria-controls');
    expect(controlsId).toBeTruthy();
    // eslint-disable-next-line testing-library/no-node-access -- .kit-island__body is a non-accessible wrapper carrying aria-controls id
    expect(screen.getByText('Expanded details').closest('.kit-island__body')).toHaveAttribute('id', controlsId);

    await user.keyboard('{Escape}');
    expect(row).toHaveAttribute('aria-expanded', 'false');
  });

  it('reports progress as a percentage', () => {
    render(<ActivityProgress value={0.625} label="Session" />);
    expect(screen.getByRole('progressbar', { name: 'Session' })).toHaveAttribute('aria-valuenow', '63');
  });
});

describe('ActivityTimer', () => {
  it('counts down each second and never goes below zero', () => {
    vi.useFakeTimers();
    let clock = 0;
    const now = () => clock;
    render(<ActivityTimer endsAt={62_000} now={now} />);
    expect(screen.getByText('1:02')).toBeInTheDocument();
    clock = 3_000;
    act(() => vi.advanceTimersByTime(1_000));
    expect(screen.getByText('0:59')).toBeInTheDocument();
    clock = 90_000;
    act(() => vi.advanceTimersByTime(1_000));
    expect(screen.getByText('0:00')).toBeInTheDocument();
    // Done counting: the interval is gone, not ticking at 0:00 forever.
    expect(vi.getTimerCount()).toBe(0);
  });

  it('clears its interval on unmount', () => {
    vi.useFakeTimers();
    const clear = vi.spyOn(window, 'clearInterval');
    const { unmount } = render(<ActivityTimer endsAt={60_000} now={() => 0} />);
    expect(vi.getTimerCount()).toBe(1);
    unmount();
    expect(clear).toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});
