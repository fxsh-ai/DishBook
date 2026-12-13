import { readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readText } from './sourceIndex';

const ROOT = join(__dirname, '../../components');
const ALLOWED_RADIUS_TOKENS = [
  'SUPERELLIPSE_TOKEN_SM',
  'SUPERELLIPSE_TOKEN_MD',
  'SUPERELLIPSE_TOKEN_LG',
  'SUPERELLIPSE_TOKEN_SHEET',
  'var(--r-control)',
  'var(--r-card)',
  'var(--r-sheet)',
  '50%',
];
// Pass-through props forward a token chosen by their caller; the caller is checked where it is written.
const PASS_THROUGH = ['token', 'radiusToken', 'FIELD_RADIUS'];

function tsxFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return tsxFiles(full);
    return name.endsWith('.tsx') ? [full] : [];
  });
}

describe('surface radius tokens', () => {
  it('every radiusToken prop on a superellipse surface is a shared radius token', () => {
    const violations: string[] = [];
    for (const file of tsxFiles(ROOT)) {
      const lines = readText(file).split('\n');
      lines.forEach((line, i) => {
        const match = line.match(/radiusToken=(?:"([^"]+)"|\{([^}]+)\})/);
        if (!match) return;
        const value = (match[1] ?? match[2]).trim();
        if (PASS_THROUGH.includes(value)) return;
        if (!ALLOWED_RADIUS_TOKENS.some((token) => value.includes(token))) {
          violations.push(`${relative(ROOT, file)}:${i + 1} radiusToken=${value}`);
        }
      });
    }
    expect(violations).toEqual([]);
  });
});
