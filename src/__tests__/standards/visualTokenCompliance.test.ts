/// <reference types="node" />
/**
 * visualTokenCompliance.test.ts: colours and glass surfaces come from tokens.
 *
 * 1. No rogue/neon colour literal in TS/TSX string literals or in any stylesheet.
 * 2. No maskImage on a surface (a mask isolates the compositing layer and cancels backdrop-filter blur).
 * 3. Stylesheets use the glass variables instead of hardcoded gradients or !important overrides on glass surfaces.
 * 4. The glass style export and the theme expose the universal glass variables.
 *
 * Per-app edits: change only the CONFIG block below.
 */
import { describe, it, expect } from 'vitest';
import ts from 'typescript';
import path from 'path';
import { getAllSourceFiles, walkAst, getLineNumber, formatViolation, parseSnippet } from './astHelper';
import { UNIVERSAL_GLASS_STYLE } from '../../components/common/GlassCard';
import { readDir, readText } from './sourceIndex';

// ---------------------------------------------------------------- CONFIG (edit per app)
const SRC_DIR = path.resolve(__dirname, '../..');
const STYLES_DIR = path.join(SRC_DIR, 'styles');
const THEME_CSS = path.join(STYLES_DIR, 'modules/base/theme.css');
/** Colours that are never allowed as literals (neon, framework defaults). Add the app's own banned hues. */
const FORBIDDEN_COLOR_PATTERNS: RegExp[] = [
  /#00ff/i,
  /#39ff/i,
  /#00e6/i,
  /#10b981/i, // tailwind emerald
  /#22c55e/i, // tailwind green
  /#16a34a/i, // tailwind dark green
  /#ff00ff/i, // garish magenta
  /rgba?\(\s*0\s*,\s*255/i,
];
/** Source files (relative to src, forward slashes) that define the palette and may hold any literal. */
const PALETTE_FILES = ['styles/colors.ts'];
/** CSS selectors for glass surfaces: a hardcoded gradient on one of these must use the glass variable. */
const GLASS_SURFACE_SELECTORS = ['.glass-card', '.glass-panel', '.modal-card'];
/** Surface selectors that must never take a !important background/border-radius. */
const NO_IMPORTANT_SELECTORS = ['.glass-card', '.glass-panel', '.modal-card'];
/** Variables the theme must declare for glass. */
const THEME_GLASS_VARS = ['--universal-glass-bg', '--universal-glass-blur', '--universal-glass-radius', '--universal-corner-smoothing'];
/** What the shared glass style object must reference: style key -> required substring. */
const GLASS_STYLE_EXPECTED: Record<string, string> = {
  background: 'var(--universal-glass-bg)',
  backdropFilter: 'var(--universal-glass-blur)',
  borderRadius: 'var(--r-',
};
// ----------------------------------------------------------------

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function findRogueColorTokens(sourceFile: ts.SourceFile, file: string, patterns: RegExp[] = FORBIDDEN_COLOR_PATTERNS): string[] {
  const violations: string[] = [];
  if (PALETTE_FILES.some((p) => file.endsWith(p))) return violations;
  walkAst(sourceFile, (node) => {
    if (!ts.isStringLiteral(node) && !ts.isNoSubstitutionTemplateLiteral(node)) return;
    const hit = patterns.find((p) => p.test(node.text));
    if (hit) violations.push(formatViolation(file, getLineNumber(sourceFile, node), `rogue colour literal "${node.text}" matches ${hit}; use a palette token`));
  });
  return violations;
}

export function findRogueColorsInCss(css: string, fileName: string, patterns: RegExp[] = FORBIDDEN_COLOR_PATTERNS): string[] {
  const out: string[] = [];
  css.split('\n').forEach((line, i) => {
    const hit = patterns.find((p) => p.test(line));
    if (hit) out.push(`${fileName}:${i + 1} - rogue colour matches ${hit}; use a palette token`);
  });
  return out;
}

export function findMaskImageViolations(sourceFile: ts.SourceFile, file: string): string[] {
  const violations: string[] = [];
  walkAst(sourceFile, (node) => {
    if (!ts.isPropertyAssignment(node)) return;
    const name = node.name.getText(sourceFile).replace(/['"]/g, '');
    if (name === 'maskImage' || name === 'WebkitMaskImage') {
      violations.push(formatViolation(file, getLineNumber(sourceFile, node), `"${name}" isolates the compositing layer and disables backdrop-filter blur`));
    }
  });
  return violations;
}

export function scanCssForGlassHardcodedOverrides(
  css: string,
  fileName: string,
  glass: string[] = GLASS_SURFACE_SELECTORS,
  noImportant: string[] = NO_IMPORTANT_SELECTORS
): string[] {
  const violations: string[] = [];
  const gradient = new RegExp(`(${glass.map(escape).join('|')})\\s*\\{[^}]*background:\\s*linear-gradient`, 'i');
  const important = new RegExp(`(${noImportant.map(escape).join('|')})\\s*\\{[^}]*(background|border-radius):\\s*[^;]+!important`, 'i');
  css.split('\n').forEach((line, i) => {
    if (gradient.test(line)) violations.push(`${fileName}:${i + 1} - hardcoded linear-gradient on a glass surface; use var(--universal-glass-bg)`);
    if (important.test(line)) violations.push(`${fileName}:${i + 1} - !important override breaks the universal glass surface`);
  });
  return violations;
}

function walk(dir: string, ext: string, out: string[] = []): string[] {
  for (const entry of readDir(dir)) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, ext, out);
    else if (entry.name.endsWith(ext)) out.push(full);
  }
  return out;
}

const cssFiles = walk(STYLES_DIR, '.css');

describe('Visual tokens: colours', () => {
  it('no rogue or neon colour literal in any TS/TSX string', () => {
    const violations = getAllSourceFiles().flatMap((f) => findRogueColorTokens(f.sourceFile, f.relativePath.replace(/^src\//, '')));
    expect(violations).toEqual([]);
  });

  it('no rogue or neon colour literal in any stylesheet', () => {
    expect(cssFiles.length).toBeGreaterThan(0);
    const violations = cssFiles.flatMap((f) => findRogueColorsInCss(readText(f), path.relative(SRC_DIR, f)));
    expect(violations).toEqual([]);
  });
});

describe('Visual tokens: glass surfaces', () => {
  it('no source file sets maskImage or WebkitMaskImage', () => {
    const violations = getAllSourceFiles().flatMap((f) => findMaskImageViolations(f.sourceFile, f.relativePath));
    expect(violations).toEqual([]);
  });

  it('stylesheets use var(--universal-glass-bg), with no hardcoded gradient or !important on glass surfaces', () => {
    const violations = cssFiles.flatMap((f) => scanCssForGlassHardcodedOverrides(readText(f), path.relative(SRC_DIR, f)));
    expect(violations).toEqual([]);
  });

  it.each(THEME_GLASS_VARS)('theme.css declares %s', (cssVar) => {
    expect(readText(THEME_CSS)).toContain(`${cssVar}:`);
  });

  it.each(Object.entries(GLASS_STYLE_EXPECTED))('the shared glass style routes %s through its token', (key, needle) => {
    const value = (UNIVERSAL_GLASS_STYLE as Record<string, unknown>)[key];
    expect(String(value)).toContain(needle);
  });
});

describe('Visual tokens: detectors fail on bad input (test-the-tests)', () => {
  it('catches rogue colours in code and CSS, and passes tokens', () => {
    const bad = parseSnippet(`export const B = () => <div style={{ backgroundColor: '#10b981', color: '#ff00ff' }} />;`, 'src/components/B.tsx');
    expect(findRogueColorTokens(bad, 'src/components/B.tsx')).toHaveLength(2);
    const good = parseSnippet(`export const G = () => <div style={{ color: 'var(--ui-accent)' }} />;`, 'src/components/G.tsx');
    expect(findRogueColorTokens(good, 'src/components/G.tsx')).toEqual([]);
    expect(findRogueColorsInCss('.a { color: #00ff88; }\n.b { color: rgb(0, 255, 0); }', 'x.css')).toHaveLength(2);
    expect(findRogueColorsInCss('.a { color: var(--ui-text); }', 'x.css')).toEqual([]);
  });

  it('exempts palette files from the colour scan', () => {
    const sf = parseSnippet(`export const P = { GREEN: '#22c55e' };`, 'src/styles/colors.ts');
    expect(findRogueColorTokens(sf, 'styles/colors.ts')).toEqual([]);
  });

  it('catches maskImage in style objects', () => {
    const bad = parseSnippet(`export const M = () => <div style={{ maskImage: 'linear-gradient(black, transparent)' }} />;`, 'src/M.tsx');
    expect(findMaskImageViolations(bad, 'src/M.tsx')).toHaveLength(1);
    const bad2 = parseSnippet(`export const M = () => <div style={{ WebkitMaskImage: 'none' }} />;`, 'src/M.tsx');
    expect(findMaskImageViolations(bad2, 'src/M.tsx')).toHaveLength(1);
    const good = parseSnippet(`export const M = () => <div style={{ backdropFilter: 'blur(10px)' }} />;`, 'src/M.tsx');
    expect(findMaskImageViolations(good, 'src/M.tsx')).toEqual([]);
  });

  it('catches hardcoded gradients and !important on glass surfaces', () => {
    expect(scanCssForGlassHardcodedOverrides('.glass-card { background: linear-gradient(red, blue); }', 'x.css')).toHaveLength(1);
    expect(scanCssForGlassHardcodedOverrides('.glass-panel { border-radius: 8px !important; }', 'x.css')).toHaveLength(1);
    expect(scanCssForGlassHardcodedOverrides('.glass-card { background: var(--universal-glass-bg); }', 'x.css')).toEqual([]);
    expect(scanCssForGlassHardcodedOverrides('.other { background: linear-gradient(red, blue); }', 'x.css')).toEqual([]);
  });
});
