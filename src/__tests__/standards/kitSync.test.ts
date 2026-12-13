/// <reference types="node" />
/**
 * kitSync.test.ts: tells whoever runs the suite (usually an agent, mid-run) when this app and app-kit have drifted.
 * Fails with the exact files and the next step. Not applicable when the checkout has no .kit-manifest.json (the kit
 * itself: a fixed property of the repo, written as a commented early return rather than a runner skip flag) or the kit
 * cannot be reached (offline, no clone). A manifest without tools/kit-sync.mjs is a broken install and fails. Fix by running `node tools/kit-sync.mjs pull | push | pin <path>`
 * after asking the user; never resolve drift silently.
 */
import { describe, it, expect } from 'vitest';
import { spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { findRepoRoot } from './sourceIndex';

const ROOT = findRepoRoot(import.meta.dirname);
const TOOL = path.join(ROOT, 'tools/kit-sync.mjs');
const MANIFEST = path.join(ROOT, '.kit-manifest.json');

const LABELS: Record<string, string> = {
  'kit-ahead': 'kit has newer versions (pull)',
  'app-ahead': 'this app improved kit files (push, or pin if intended)',
  conflict: 'changed in both places (needs the user)',
  'missing-in-app': 'missing here (pull, or pin if intended)',
  'removed-in-kit': 'removed from the kit',
};

describe('app-kit sync', () => {
  it('has no unreported drift from the kit', () => {
    // Guard: only an app synced from the kit carries .kit-manifest.json; the kit itself has none, so there is no
    // drift to compare. This is a property of the checkout, not of the environment, so it cannot hide a regression.
    if (!fs.existsSync(MANIFEST)) return;
    expect(fs.existsSync(TOOL), '.kit-manifest.json is present but tools/kit-sync.mjs is missing').toBe(true);
    const run = spawnSync('node', [TOOL, 'check', '--json', '--soft'], { cwd: ROOT, encoding: 'utf8', timeout: 60_000 });
    expect(run.error, `kit-sync failed to execute: ${run.error?.message ?? ''}`).toBeUndefined();
    if (run.status === 3) return; // kit unreachable (offline, no clone): nothing to compare against
    expect(run.status, `kit-sync exited with ${run.status}: ${run.stderr}`).toBe(0);
    const groups = JSON.parse(run.stdout || '{}') as Record<string, string[]>;
    const lines = Object.entries(groups).map(([kind, files]) => `${LABELS[kind] ?? kind}: ${files.join(', ')}`);
    expect(
      lines,
      `app-kit drift. Tell the user in one sentence and offer to sync with tools/kit-sync.mjs; do not pull, push or resolve without their yes.\n${lines.join('\n')}`,
    ).toEqual([]);
  });
});
