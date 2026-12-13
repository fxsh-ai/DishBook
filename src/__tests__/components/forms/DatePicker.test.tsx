/**
 * DatePicker.test.tsx: the trigger opens the month grid, a picked day closes it and shows the date in the
 * locale, the year appears only outside this year, and Escape closes without picking.
 */
import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DatePicker } from '../../../components/forms/DatePicker';
import { Field } from '../../../components/forms/Field';

const trigger = () => screen.getByRole('button', { name: /Select a date|Date/ });
const dayCell = (grid: HTMLElement, day: number) =>
  within(grid).getAllByRole('button').find((b) => b.textContent === String(day) && !b.hasAttribute('data-outside-month'));

describe('DatePicker', () => {
  it('opens the grid, picks a day this year without showing the year, and closes', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<DatePicker label="Date" onChange={onChange} />);
    expect(trigger()).toHaveTextContent('Select a date');

    await user.click(trigger());
    const grid = await screen.findByRole('grid');
    const cell = dayCell(grid, 15);
    expect(cell).toBeDefined();
    await user.click(cell!);

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('grid')).not.toBeInTheDocument();
    const text = trigger().textContent ?? '';
    expect(text).toContain('15');
    expect(text).not.toContain(String(new Date().getFullYear()));
  });

  it('shows the year for a date outside this year', async () => {
    const user = userEvent.setup();
    render(<DatePicker label="Date" />);
    await user.click(trigger());
    for (let i = 0; i < 12; i++) await user.click(screen.getByRole('button', { name: 'Previous month' }));
    await user.click(dayCell(screen.getByRole('grid'), 15)!);
    expect(trigger()).toHaveTextContent(String(new Date().getFullYear() - 1));
  });

  it('Escape closes the grid without picking', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<DatePicker label="Date" onChange={onChange} />);
    await user.click(trigger());
    await screen.findByRole('grid');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('grid')).not.toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
    expect(trigger()).toHaveTextContent('Select a date');
  });

  it('refuses to sit inside a kit Field, which would duplicate its label and error', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => render(<Field label="Date"><DatePicker label="Date" /></Field>)).toThrow(/outside <Field>/);
    vi.restoreAllMocks();
  });
});
