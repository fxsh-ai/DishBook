/// <reference types="node" />
/**
 * uiRulesCoverage.test.ts: verifies every rule ID registered in docs/ui-rules.md
 * is referenced by at least one test file under src/__tests__/ or e2e/.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { findRepoRoot, readDir, readText } from './sourceIndex';

const REPO_ROOT = findRepoRoot(import.meta.dirname);
const FRONTEND_ROOT = path.resolve(__dirname, '../../..');
const RULES_PATH = path.join(REPO_ROOT, 'docs/ui-rules.md');
const UNIT_TESTS_DIR = path.resolve(__dirname, '..');
const E2E_TESTS_DIR = path.join(FRONTEND_ROOT, 'e2e');
const SELF_FILE = path.resolve(__filename);

const RULE_LINE_RE = /^-\s+\*\*(UI-[A-Z0-9]+-\d+)\*\*\s+\S/gm;

/** Extracts every unique UI-<AREA>-<n> rule id listed in a rules markdown file. */
export function parseRuleIds(markdown: string): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const match of markdown.matchAll(RULE_LINE_RE)) {
    const id = match[1];
    if (id && !seen.has(id)) {
      seen.add(id);
      ids.push(id);
    }
  }
  return ids;
}

/** Returns rule ids that do not appear in any scanned test file. */
export function findUncoveredRuleIds(
  ruleIds: string[],
  testFiles: ReadonlyArray<{ label: string; content: string }>,
): string[] {
  return ruleIds.filter((id) => !testFiles.some((file) => file.content.includes(id)));
}

function collectTestFiles(dir: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  for (const entry of readDir(dir)) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === 'baselines' || entry.name === 'fixtures') continue;
      collectTestFiles(full, out);
    } else if (/\.(ts|tsx|js|mjs)$/.test(entry.name) && path.resolve(full) !== SELF_FILE) {
      out.push(full);
    }
  }
  return out;
}

describe('UI rules registry coverage (Section K)', () => {
  it('references every rule in docs/ui-rules.md from at least one test under src/__tests__/ or e2e/', () => {
    expect(fs.existsSync(RULES_PATH), `Missing rules registry at ${RULES_PATH}`).toBe(true);
    const ruleIds = parseRuleIds(readText(RULES_PATH));
    expect(ruleIds.length, 'docs/ui-rules.md must define at least one UI-<AREA>-<n> rule').toBeGreaterThan(0);

    const files = [...collectTestFiles(UNIT_TESTS_DIR), ...collectTestFiles(E2E_TESTS_DIR)].map((file) => ({
      label: path.relative(FRONTEND_ROOT, file),
      content: readText(file),
    }));

    const uncovered = findUncoveredRuleIds(ruleIds, files);
    expect(
      uncovered,
      `Uncovered UI rules (add a test under src/__tests__/ or e2e/ naming each rule id):\n${uncovered.join('\n')}`,
    ).toEqual([]);
  });

  describe('detectors fail on bad input (test-the-tests)', () => {
    it('parses UI-<AREA>-<n> rule ids and flags uncovered rules', () => {
      const sample = [
        '# Sample',
        '- **UI-DEMO-1** First rule statement.',
        '- **UI-DEMO-2** Second rule statement.',
        '- Not a rule line',
      ].join('\n');
      const ids = parseRuleIds(sample);
      expect(ids).toEqual(['UI-DEMO-1', 'UI-DEMO-2']);

      expect(
        findUncoveredRuleIds(ids, [{ label: 'a.test.ts', content: '// enforces UI-DEMO-1' }]),
      ).toEqual(['UI-DEMO-2']);

      expect(
        findUncoveredRuleIds(ids, [
          { label: 'a.test.ts', content: 'it("UI-DEMO-1 holds", () => {})' },
          { label: 'b.spec.ts', content: '// UI-DEMO-2' },
        ]),
      ).toEqual([]);
    });
  });
});
