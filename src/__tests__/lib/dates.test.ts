/**
 * dates.test.ts — local-midnight ISO date helpers and calendar day ranges.
 */
import { describe, it, expect } from 'vitest';
import { toISODate, parseISODate, addDaysISO, isoDateRange, daysUntilDate } from '../../lib/dates';

describe('toISODate / parseISODate', () => {
  it('zero-pads month and day from local fields', () => {
    expect(toISODate(new Date(2026, 0, 5))).toBe('2026-01-05');
    expect(toISODate(new Date(2026, 11, 31))).toBe('2026-12-31');
  });

  it('parses to local midnight of the same calendar day', () => {
    const d = parseISODate('2026-03-09');
    expect([d.getFullYear(), d.getMonth(), d.getDate(), d.getHours()]).toEqual([2026, 2, 9, 0]);
  });

  it('round-trips any date', () => {
    expect(toISODate(parseISODate('2024-02-29'))).toBe('2024-02-29');
  });
});

describe('addDaysISO', () => {
  it('rolls over month and year boundaries', () => {
    expect(addDaysISO('2026-01-31', 1)).toBe('2026-02-01');
    expect(addDaysISO('2026-12-31', 1)).toBe('2027-01-01');
  });

  it('respects leap years', () => {
    expect(addDaysISO('2024-02-28', 1)).toBe('2024-02-29');
    expect(addDaysISO('2026-02-28', 1)).toBe('2026-03-01');
  });

  it('subtracts with negative counts', () => {
    expect(addDaysISO('2026-03-01', -1)).toBe('2026-02-28');
  });
});

describe('isoDateRange', () => {
  it('lists every day from start through end inclusive', () => {
    expect(isoDateRange('2026-02-27', '2026-03-02')).toEqual(['2026-02-27', '2026-02-28', '2026-03-01', '2026-03-02']);
  });

  it('is a single day when start equals end', () => {
    expect(isoDateRange('2026-05-05', '2026-05-05')).toEqual(['2026-05-05']);
  });

  it('is empty when start is after end', () => {
    expect(isoDateRange('2026-05-06', '2026-05-05')).toEqual([]);
  });

  it('caps runaway ranges at 366 days', () => {
    expect(isoDateRange('2020-01-01', '2030-01-01')).toHaveLength(366);
  });
});

describe('daysUntilDate', () => {
  it('counts whole calendar days', () => {
    expect(daysUntilDate('2026-05-10', '2026-05-05')).toBe(5);
    expect(daysUntilDate('2026-05-05', '2026-05-05')).toBe(0);
    expect(daysUntilDate('2026-05-01', '2026-05-05')).toBe(-4);
  });

  it('stays whole across a daylight-saving change', () => {
    expect(daysUntilDate('2026-03-10', '2026-03-05')).toBe(5);
    expect(daysUntilDate('2026-11-05', '2026-10-30')).toBe(6);
  });

  it('returns null for input that is not a valid calendar ISO date', () => {
    expect(daysUntilDate('soon', '2026-05-05')).toBeNull();
    expect(daysUntilDate('2026-05-10', '05/05/2026')).toBeNull();
    expect(daysUntilDate('2026-02-30', '2026-02-01')).toBeNull();
    expect(daysUntilDate('2026-02-29', '2026-02-01')).toBeNull();
    expect(daysUntilDate('2026-13-01', '2026-02-01')).toBeNull();
    expect(daysUntilDate('2026-02-01', '2026-00-10')).toBeNull();
    expect(daysUntilDate('2024-02-29', '2024-02-28')).toBe(1);
  });
});
