#!/usr/bin/env node
/**
 * Fails when gzip size per asset type in a build directory exceeds bundle-budget.json.
 * Usage: node scripts/bundle-budget.mjs [distDir] [budgetFile]
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const TYPE_BY_EXT = { '.js': 'js', '.mjs': 'js', '.css': 'css', '.html': 'html' };
const SKIP_EXT = new Set(['.map']);

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : [full];
  });
}

/** Total gzip bytes per asset type ("js", "css", "html", "other") under distDir. */
export function measure(distDir) {
  const totals = {};
  for (const file of walk(distDir)) {
    const ext = path.extname(file).toLowerCase();
    if (SKIP_EXT.has(ext)) continue;
    const type = TYPE_BY_EXT[ext] ?? 'other';
    totals[type] = (totals[type] ?? 0) + zlib.gzipSync(fs.readFileSync(file)).length;
  }
  return totals;
}

/** Returns { totals, failures } where failures lists every type over its limit. */
export function checkBudget(distDir, budget) {
  if (!fs.existsSync(distDir)) throw new Error(`build directory not found: ${distDir}`);
  const totals = measure(distDir);
  const failures = Object.entries(budget.limits)
    .filter(([type, limit]) => (totals[type] ?? 0) > limit)
    .map(([type, limit]) => ({ type, size: totals[type], limit }));
  return { totals, failures };
}

function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const distDir = path.resolve(process.argv[2] ?? path.join(root, 'dist'));
  const budgetFile = path.resolve(process.argv[3] ?? path.join(root, 'bundle-budget.json'));
  const budget = JSON.parse(fs.readFileSync(budgetFile, 'utf8'));
  let result;
  try {
    result = checkBudget(distDir, budget);
  } catch (error) {
    console.error(error.message);
    process.exit(2);
  }
  for (const [type, size] of Object.entries(result.totals)) {
    console.log(`${type}: ${size} B gzip (limit ${budget.limits[type] ?? 'none'})`);
  }
  for (const f of result.failures) console.error(`OVER BUDGET ${f.type}: ${f.size} > ${f.limit}`);
  process.exit(result.failures.length ? 1 : 0);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
