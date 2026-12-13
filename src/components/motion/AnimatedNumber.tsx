/**
 * AnimatedNumber.tsx: rolling-digit counter. Each digit is a 0-9 strip that slides to its value
 * (transform only, tabular figures so width never jitters). Digits are keyed from the right, so
 * a units digit stays the units digit when the number grows. Screen readers get the formatted
 * value once, not the strips. Reduced motion: digits change in place.
 */
import { useMemo } from 'react';

export interface AnimatedNumberProps {
  value: number;
  /** Intl.NumberFormat options, e.g. { style: 'percent' } or { minimumFractionDigits: 1 }. */
  format?: Intl.NumberFormatOptions;
  locale?: string;
  className?: string;
}

const DIGITS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'] as const;
const DIGIT_INDEX = new Map<string, number>(DIGITS.map((d, i) => [d, i]));
/** Each digit row is 1/10 of the strip height. */
const ROW_PERCENT = 100 / DIGITS.length;

export function AnimatedNumber({ value, format, locale, className }: AnimatedNumberProps) {
  if (!Number.isFinite(value)) throw new Error(`AnimatedNumber: value must be finite, got ${value}`);
  const formatter = useMemo(() => new Intl.NumberFormat(locale, format), [locale, format]);
  const text = formatter.format(value);
  const chars = [...text];

  return (
    <span className={`kit-number ${className ?? ''}`.trim()}>
      <span className="sr-only">{text}</span>
      <span className="kit-number__digits" aria-hidden="true">
        {chars.map((char, index) => {
          const key = chars.length - index;
          const digit = DIGIT_INDEX.get(char);
          if (digit === undefined) {
            return (
              <span key={`s${key}`} className="kit-number__symbol">
                {char}
              </span>
            );
          }
          return (
            <span key={`d${key}`} className="kit-number__column" data-digit={digit} data-testid="animated-number-digit">
              <span className="kit-number__strip" data-testid="animated-number-strip" style={{ transform: `translateY(${-digit * ROW_PERCENT}%)` }}>
                {DIGITS.map((d) => (
                  <span key={d}>{d}</span>
                ))}
              </span>
            </span>
          );
        })}
      </span>
    </span>
  );
}
