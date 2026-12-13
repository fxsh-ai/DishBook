import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { spring } from 'motion';
import { durations, easeOut, effects, springs } from '../../animations/motion';

const TOKENS_CSS = readFileSync(path.resolve(__dirname, '../../styles/tokens.css'), 'utf8');
const cssVar = (name: string) => TOKENS_CSS.match(new RegExp(`${name}:\\s*([^;]+);`))?.[1]?.trim();

describe('motion tokens', () => {
  it('effect transitions never bounce and keep the spatial pacing', () => {
    const names = Object.keys(springs) as (keyof typeof springs)[];
    expect(names.length).toBe(4);
    for (const name of names) {
      expect(effects[name].bounce).toBe(0);
      expect(effects[name].visualDuration).toBe(springs[name].visualDuration);
    }
  });

  it('CSS --ease-spring and --duration-spring are sampled from the default spring', () => {
    const sampled = String(spring({ keyframes: [0, 1], ...springs.default }));
    const [duration, easing] = sampled.split(/ (?=linear)/);
    expect(cssVar('--ease-spring')).toBe(easing);
    expect(cssVar('--duration-spring')).toBe(duration);
  });

  it('CSS durations and --ease-out match the JS values', () => {
    expect(cssVar('--duration-fast')).toBe(`${durations.fast}ms`);
    expect(cssVar('--duration-base')).toBe(`${durations.base}ms`);
    expect(cssVar('--duration-slow')).toBe(`${durations.slow}ms`);
    expect(cssVar('--duration-slower')).toBe(`${durations.slower}ms`);
    expect(cssVar('--ease-out')).toBe(`cubic-bezier(${easeOut.join(', ')})`);
  });
});
