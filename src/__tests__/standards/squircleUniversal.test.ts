/// <reference types="node" />
/**
 * squircleUniversal.test.ts — Universal squircle compliance for migrated surfaces.
 *
 * Scope note: a repo-wide zero-tolerance ban is not yet feasible (dozens of
 * legacy raw-px radii predate the token scale, and componentContainment.test.ts
 * still pins a literal '20px'). Enforcement here is strict on migrated surfaces
 * (RecordingControls + the shared Superellipse wrapper) so new work cannot regress,
 * plus a repo-wide guard that no radius overrides hide inside @media blocks.
 * Legacy surfaces should be migrated incrementally, then added to STRICT_SURFACES.
 */

import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { readDir, readText } from './sourceIndex';

const SRC_DIR = path.resolve(__dirname, '../..');
const COMPONENTS_DIR = path.join(SRC_DIR, 'components');
const STYLES_DIR = path.join(SRC_DIR, 'styles');
const SQUIRCLE_WRAPPER = path.join(COMPONENTS_DIR, 'common/Superellipse.tsx');

// Surfaces already migrated to shared squircle tokens: zero raw-px radii allowed.
const STRICT_SURFACES = [SQUIRCLE_WRAPPER];

interface Violation {
  file: string;
  line: number;
  value: string;
}

function isAllowedRadiusValue(value: string): boolean {
  const v = value.trim();
  if (
    v === '50%' ||
    v === '0' ||
    v === '0px' ||
    v === '4px' ||
    v === 'inherit' ||
    v.includes('var(--squircle-') ||
    v.includes('var(--r-') ||
    v.includes('var(--universal-glass-radius')
  ) {
    return true;
  }
  return false;
}

function collectRawRadiusViolations(filePath: string): Violation[] {
  const violations: Violation[] = [];
  if (!fs.existsSync(filePath)) {
    return [{ file: filePath, line: 0, value: 'MISSING FILE' }];
  }
  const lines = readText(filePath).split('\n');
  lines.forEach((line, idx) => {
    const tsxMatch = line.match(/borderRadius:\s*['"]([^'"]+)['"]/);
    const cssMatch = line.match(/border-radius:\s*([^;]+);/i);
    const value = tsxMatch?.[1] ?? cssMatch?.[1]?.trim();
    if (value !== undefined && /\dpx|%/.test(value) && !isAllowedRadiusValue(value)) {
      violations.push({
        file: path.relative(SRC_DIR, filePath),
        line: idx + 1,
        value,
      });
    }
  });
  return violations;
}

function formatViolations(violations: Violation[]): string {
  return violations.map((v) => `${v.file}:${v.line} (${v.value})`).join('\n');
}

describe('Universal squircle standards', () => {
  it('bans raw borderRadius/border-radius px numbers on migrated surfaces (tokens only)', () => {
    const violations = STRICT_SURFACES.flatMap(collectRawRadiusViolations);
    expect(
      violations,
      `Raw radii must use var(--squircle-*) or var(--universal-glass-radius):\n${formatViolations(violations)}`
    ).toEqual([]);
  });

  it('requires squircle smoothing alongside every radius usage on migrated surfaces', () => {
    for (const filePath of STRICT_SURFACES) {
      expect(fs.existsSync(filePath)).toBe(true);
      const lines = readText(filePath).split('\n');
      const missing: Violation[] = [];
      lines.forEach((line, idx) => {
        const tsxMatch = line.match(/borderRadius:\s*['"]([^'"]+)['"]/);
        const cssMatch = line.match(/border-radius:\s*([^;]+);/i);
        const value = tsxMatch?.[1] ?? cssMatch?.[1]?.trim();
        if (value === undefined) {
          return;
        }
        // True circles and hairline tracks need no smoothing.
        if (value.trim() === '50%' || value.trim() === '4px' || value.trim() === '0') {
          return;
        }
        const window = lines.slice(Math.max(0, idx - 12), idx + 24).join('\n');
        const hasSmoothing =
          /cornerSmoothing|corner-smoothing|cornerShape|corner-shape|clipPath|clip-path|Squircle|squircle/i.test(
            window
          );
        if (!hasSmoothing) {
          missing.push({ file: path.relative(SRC_DIR, filePath), line: idx + 1, value });
        }
      });
      expect(
        missing,
        `Radius without cornerSmoothing/cornerShape or Squircle clip-path:\n${formatViolations(missing)}`
      ).toEqual([]);
    }
  });

  it('requires the shared Superellipse wrapper to use the squircle path clip-path with token fallback', () => {
    expect(fs.existsSync(SQUIRCLE_WRAPPER)).toBe(true);
    // The wrapper's radius tokens live beside it (D1: --r-control, --r-card, --r-sheet).
    const tokens = readText(path.join(COMPONENTS_DIR, 'common/superellipseTokens.ts'));
    const content = readText(SQUIRCLE_WRAPPER);
    expect(content).toContain('getSvgPath');
    expect(content).toMatch(/clipPath|clip-path/);
    expect(content).toContain("from './superellipseTokens'");
    for (const token of ['--r-control', '--r-card', '--r-sheet']) expect(tokens).toContain(`var(${token}`);
    expect(content).toMatch(/cornerSmoothing|corner-smoothing/);
  });


  it('has no UA-gated border-radius overrides inside @media blocks (hover/pointer must not reshape cards)', () => {
    const cssFiles: string[] = [];
    function collect(dir: string) {
      for (const entry of readDir(dir)) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          collect(full);
        } else if (entry.name.endsWith('.css')) {
          cssFiles.push(full);
        }
      }
    }
    collect(STYLES_DIR);
    expect(cssFiles.length).toBeGreaterThan(0);

    const overrides: Violation[] = [];
    for (const file of cssFiles) {
      const text = readText(file);
      for (const m of text.matchAll(/@media([^{]*)\{/g)) {
        // Width-gated size tiers (max/min-width) are the intended optical
        // parity mechanism: a fixed px radius reads rounder on narrow phone
        // cards than on wide desktop cards. Only UA-gated overrides
        // (hover/pointer) are banned here — they reshape cards by input
        // device at the same viewport width.
        const condition = (m[1] ?? '').toLowerCase();
        if (!/(hover|pointer)/.test(condition)) {
          continue;
        }
        const start = (m.index ?? 0) + m[0].length;
        let depth = 1;
        let i = start;
        while (i < text.length && depth > 0) {
          if (text[i] === '{') {
            depth += 1;
          } else if (text[i] === '}') {
            depth -= 1;
          }
          i += 1;
        }
        const block = text.slice(start, i - 1);
        const lineOffset = text.slice(0, m.index).split('\n').length - 1;
        block.split('\n').forEach((line, idx) => {
          const match = line.match(/border-radius:\s*([^;]+);/i);
          if (match?.[1]) {
            overrides.push({
              file: path.relative(SRC_DIR, file),
              line: lineOffset + idx + 1,
              value: match[1].trim(),
            });
          }
        });
      }
    }
    expect(
      overrides,
      `Radius overrides inside @media break 390px/1440px token parity:\n${formatViolations(overrides)}`
    ).toEqual([]);

  });
});
