/**
 * AnimatedNumber.test.tsx: the counter announces the formatted value once and positions each digit
 * strip at its digit. Digit columns are keyed from the right so the units column survives growth.
 */
import { describe, it, expect } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { AnimatedNumber } from '../../../components/motion/AnimatedNumber';

function digitColumns() {
  return screen.getAllByTestId('animated-number-digit');
}

describe('AnimatedNumber', () => {
  it('exposes the formatted value as one text node and a digit column per digit', () => {
    render(<AnimatedNumber value={1284} locale="en-US" />);
    expect(screen.getByText('1,284')).toHaveClass('sr-only');
    expect(digitColumns().map((c) => c.dataset.digit)).toEqual(['1', '2', '8', '4']);
    expect(screen.getByText(',')).toBeInTheDocument();
  });

  it('slides each strip to its digit', () => {
    render(<AnimatedNumber value={7} locale="en-US" />);
    const strip = within(digitColumns()[0]!).getByTestId('animated-number-strip');
    expect(strip).toHaveStyle({ transform: 'translateY(-70%)' });
  });

  it('updates the value and keeps the units column mounted when the number grows', () => {
    const { rerender } = render(<AnimatedNumber value={9} locale="en-US" />);
    const units = digitColumns().at(-1);
    rerender(<AnimatedNumber value={10} locale="en-US" />);
    expect(screen.getByText('10')).toBeInTheDocument();
    const columns = digitColumns();
    expect(columns.at(-1)).toBe(units);
    expect(columns.at(-1)?.dataset.digit).toBe('0');
  });

  it('formats with Intl options', () => {
    render(<AnimatedNumber value={0.642} locale="en-US" format={{ style: 'percent', maximumFractionDigits: 1 }} />);
    expect(screen.getByText('64.2%')).toBeInTheDocument();
  });

  it('refuses a non-finite value', () => {
    expect(() => render(<AnimatedNumber value={Number.NaN} />)).toThrow(/finite/);
  });
});
