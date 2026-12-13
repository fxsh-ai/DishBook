/// <reference types="node" />
/**
 * baselines.ts: per-app ratchet baselines for the standards tests.
 *
 * A baseline is old debt an app carries so a shared standards test can stay identical across apps. Each lives in
 * standards/baselines/<name>.json as `{ "<key>": <count> }` (non-negative integers). The folder is per-app and
 * ignored by kit sync (kit.json), so apps differ by editing JSON, never a shared test. A missing file means no debt.
 * Counts may only shrink: new debt is fixed in the code, never added here.
 */
import fs from 'node:fs';
import path from 'node:path';

const BASELINE_DIR = path.join(__dirname, 'baselines');

/** Returns the file's text, or null when it does not exist. */
export type BaselineReader = (file: string) => string | null;

const readFromDisk: BaselineReader = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf-8') : null);

/** Loads standards/baselines/<name>.json. Missing file = {}. Throws when the file is not an object of non-negative integers. */
export function loadBaseline(name: string, read: BaselineReader = readFromDisk): Record<string, number> {
  if (!/^[A-Za-z0-9_.-]+$/.test(name) || name.includes('..')) throw new Error(`Invalid baseline name "${name}"`);
  const file = path.join(BASELINE_DIR, `${name}.json`);
  const text = read(file);
  if (text === null) return {};
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (e) {
    throw new Error(`Baseline ${name}.json is not valid JSON: ${(e as Error).message}`, { cause: e });
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    throw new Error(`Baseline ${name}.json must be an object of { key: count }`);
  }
  for (const [key, value] of Object.entries(data)) {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
      throw new Error(`Baseline ${name}.json: "${key}" must be a non-negative integer, got ${JSON.stringify(value)}`);
    }
  }
  return data as Record<string, number>;
}

/**
 * Compares found counts with a baseline.
 * grew: keys whose count is above the baseline (a missing key counts as 0): fix the code.
 * shrank: keys whose baseline is above the count found: lower or delete the baseline entry.
 */
export function ratchetProblems(
  found: Record<string, number>,
  baseline: Record<string, number>,
): { grew: string[]; shrank: string[] } {
  const grew = Object.keys(found).filter((k) => found[k]! > (baseline[k] ?? 0)).sort();
  const shrank = Object.keys(baseline).filter((k) => baseline[k]! > (found[k] ?? 0)).sort();
  return { grew, shrank };
}
