import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
// @ts-expect-error plain .mjs script without type declarations
import { checkBudget, measure } from '../../../scripts/bundle-budget.mjs';

const SCRIPT = path.resolve(__dirname, '../../../scripts/bundle-budget.mjs');
let dist: string;

beforeEach(() => {
  dist = fs.mkdtempSync(path.join(os.tmpdir(), 'budget-'));
  fs.mkdirSync(path.join(dist, 'assets'));
});
afterEach(() => fs.rmSync(dist, { recursive: true, force: true }));

function randomBytes(n: number): Buffer {
  return Buffer.from(Array.from({ length: n }, (_, i) => (i * 2654435761) % 251));
}

describe('bundle budget', () => {
  it('passes when every type is under its limit', () => {
    fs.writeFileSync(path.join(dist, 'assets/app.js'), 'console.log(1);');
    fs.writeFileSync(path.join(dist, 'assets/app.css'), 'a{color:red}');
    const { failures, totals } = checkBudget(dist, { limits: { js: 1000, css: 1000 } });
    expect(failures).toEqual([]);
    expect(totals.js).toBeGreaterThan(0);
  });

  it('fails the type that exceeds its limit and names it', () => {
    fs.writeFileSync(path.join(dist, 'assets/big.js'), randomBytes(5000));
    fs.writeFileSync(path.join(dist, 'assets/app.css'), 'a{color:red}');
    const { failures } = checkBudget(dist, { limits: { js: 100, css: 1000 } });
    expect(failures.map((f: { type: string }) => f.type)).toEqual(['js']);
  });

  it('ignores source maps and counts unknown extensions as other', () => {
    fs.writeFileSync(path.join(dist, 'assets/app.js.map'), randomBytes(5000));
    fs.writeFileSync(path.join(dist, 'logo.png'), 'x');
    const totals = measure(dist);
    expect(totals.js).toBeUndefined();
    expect(totals.other).toBeGreaterThan(0);
  });

  it('CLI exits nonzero over budget and zero within it', () => {
    fs.writeFileSync(path.join(dist, 'assets/big.js'), randomBytes(5000));
    const budgetFile = path.join(dist, 'budget.json');
    fs.writeFileSync(budgetFile, JSON.stringify({ limits: { js: 100 } }));
    expect(() => execFileSync('node', [SCRIPT, dist, budgetFile], { stdio: 'pipe' })).toThrow();
    fs.writeFileSync(budgetFile, JSON.stringify({ limits: { js: 100000 } }));
    expect(() => execFileSync('node', [SCRIPT, dist, budgetFile], { stdio: 'pipe' })).not.toThrow();
  });
});
