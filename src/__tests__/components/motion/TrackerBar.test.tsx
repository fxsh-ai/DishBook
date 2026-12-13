/**
 * TrackerBar.test.tsx: the day strip is one keyboard stop that reads each day aloud, so the status
 * never depends on color or hover.
 */
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TrackerBar, type TrackerDay } from '../../../components/motion/TrackerBar';

const DAYS: TrackerDay[] = [
  { id: 'd1', label: 'Mon', status: 'done' },
  { id: 'd2', label: 'Tue', status: 'missed' },
  { id: 'd3', label: 'Wed', status: 'partial' },
  { id: 'd4', label: 'Thu', status: 'done' },
];

describe('TrackerBar', () => {
  it('summarises the range until a day is focused', () => {
    render(<TrackerBar label="This week" days={DAYS} />);
    const slider = screen.getByRole('slider', { name: /This week/ });
    expect(slider).toHaveAttribute('aria-valuetext', '2 of 4 days done');
  });

  it('reads days with arrows, Home and End, and resets on Escape', async () => {
    const user = userEvent.setup();
    render(<TrackerBar label="This week" days={DAYS} />);
    const slider = screen.getByRole('slider');
    await user.tab();
    expect(slider).toHaveFocus();

    await user.keyboard('{ArrowLeft}');
    expect(slider).toHaveAttribute('aria-valuetext', 'Wed: Partly done');
    await user.keyboard('{Home}');
    expect(slider).toHaveAttribute('aria-valuetext', 'Mon: Done');
    expect(slider).toHaveAttribute('aria-valuenow', '0');
    await user.keyboard('{ArrowLeft}');
    expect(slider).toHaveAttribute('aria-valuenow', '0');
    await user.keyboard('{End}');
    expect(slider).toHaveAttribute('aria-valuetext', 'Thu: Done');
    await user.keyboard('{Escape}');
    expect(slider).toHaveAttribute('aria-valuetext', '2 of 4 days done');
  });

  it('clears the active day when focus leaves', async () => {
    const user = userEvent.setup();
    render(<TrackerBar label="This week" days={DAYS} />);
    await user.tab();
    await user.keyboard('{Home}');
    await user.tab();
    expect(screen.getByRole('slider')).toHaveAttribute('aria-valuetext', '2 of 4 days done');
  });

  it('names only the statuses that appear in the legend, in a fixed order', () => {
    render(<TrackerBar label="This week" days={DAYS.filter((d) => d.status !== 'partial')} />);
    const keys = screen.getAllByRole('listitem').map((item) => item.textContent);
    expect(keys).toEqual(['Done', 'Missed']);
  });
});
