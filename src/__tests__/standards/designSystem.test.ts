/// <reference types="node" />
/**
 * designSystem.test.ts: design-system build invariants.
 *
 * 1. Stylesheet build: every @import in the stylesheet entry resolves to a populated file; no stylesheet reaches the line cap.
 * 2. Radius tokens: the theme defines the radius scale and its aliases with the expected px values.
 * 3. Corner hygiene: no pill px values and no sharp (<10px) radii in any stylesheet or inline TSX style.
 * 4. Core shells: the glass card sets corner smoothing/shape, and the segmented toggle clips with the shared superellipse hook.
 *
 * Per-app edits: change only the CONFIG block below.
 */
import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { readDir, readText } from './sourceIndex';

// ---------------------------------------------------------------- CONFIG (edit per app)
const SRC_DIR = path.resolve(__dirname, '../..');
const STYLES_DIR = path.join(SRC_DIR, 'styles');
/** Stylesheet entry that @imports every module. */
const INDEX_CSS = path.join(STYLES_DIR, 'index.css');
/** File that declares the radius tokens. */
const THEME_CSS = path.join(STYLES_DIR, 'modules/base/theme.css');
/** Radius scale: token -> px. Edit the values when the app's brand uses a different scale. */
const RADIUS_TOKENS_PX: Record<string, number> = {
  '--r-control': 14,
  '--r-tile': 20,
  '--r-card': 28,
  '--r-sheet': 32,
};
/** Older names that must alias a scale token: alias -> token it must be `var()` of. */
const RADIUS_ALIASES: Record<string, string> = {
  '--universal-glass-radius': '--r-card',
  '--squircle-radius-sm': '--r-control',
  '--squircle-radius-md': '--r-control',
  '--squircle-radius-lg': '--r-card',
  '--squircle-radius-xl': '--r-sheet',
};
/** Pill-style radii that fake a rounded rectangle; use a radius token instead. */
const BANNED_PILL_PX = ['9999px', '999px', '5000px', '50px', '40px', '30px', '25px', '21px'];
/** Radii below this are "sharp" and banned on squircle surfaces. */
const MIN_RADIUS_PX = 10;
/** Whole values allowed despite being under MIN_RADIUS_PX (thin tracks, circles, resets). */
const SHARP_RADIUS_ALLOWED = ['0', '0px', '4px', '4px !important', '50%', '50% !important'];
/** A CSS line containing one of these is a thin track (scrollbar, scrubber) and skips the sharp-radius ban. */
const SHARP_RADIUS_LINE_EXEMPT = ['scrollbar', 'scrubber'];
const MAX_CSS_LINES = 1000;
/** Files (relative to src/components) that must set squircle geometry; each must match SQUIRCLE_RADIUS_REGEX. */
const CORE_SHELL_FILES = ['common/GlassCard.tsx'];
const GLASS_CARD_FILE = 'common/GlassCard.tsx';
/** The glass card file must contain every one of these. */
const GLASS_CARD_REQUIRED = ['cornerSmoothing:', 'WebkitCornerSmoothing:', 'cornerShape:', 'WebkitCornerShape:'];
const SEGMENTED_TOGGLE_FILE = 'common/SegmentedToggle.tsx';
const SEGMENTED_TOGGLE_REQUIRED = ['KIT_LENS_CLASS', 'KIT_LENS_STYLE', 'GlassCard'];
// ----------------------------------------------------------------

const SQUIRCLE_RADIUS_REGEX =
  /border-?Radius:\s*['"]?(?:1[0-9]|[2-9]\d)px|var\(--squircle-radius|var\(--r-|SUPERELLIPSE_TOKEN|var\(--universal-glass-radius|50%['"]?|useMeasuredSuperellipseClip/i;

function walk(dir: string, exts: string[], out: string[] = []): string[] {
  for (const entry of readDir(dir)) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '__tests__' || entry.name === 'node_modules') continue;
      walk(full, exts, out);
    } else if (exts.some((e) => entry.name.endsWith(e)) && !entry.name.endsWith('.d.ts')) {
      out.push(full);
    }
  }
  return out;
}

/** Declarations `border-radius: <value>;` as { line, value }, one per line. */
function radiusDeclarations(css: string): { line: number; value: string; text: string }[] {
  const out: { line: number; value: string; text: string }[] = [];
  css.split('\n').forEach((text, idx) => {
    const m = text.match(/border-radius:\s*([^;]+);/i);
    if (m) out.push({ line: idx + 1, value: (m[1] ?? '').trim(), text });
  });
  return out;
}

export function findCssPillRadii(css: string, banned: string[] = BANNED_PILL_PX): string[] {
  return radiusDeclarations(css)
    .filter((d) => banned.some((b) => d.value.includes(b)))
    .map((d) => `line ${d.line}: border-radius ${d.value}`);
}

export function findCssSharpRadii(css: string): string[] {
  const out: string[] = [];
  for (const d of radiusDeclarations(css)) {
    if (SHARP_RADIUS_ALLOWED.includes(d.value) || d.value.includes('inherit') || d.value.includes('var(')) continue;
    if (SHARP_RADIUS_LINE_EXEMPT.some((w) => d.text.includes(w))) continue;
    const px = d.value.match(/^(\d+(?:\.\d+)?)px/);
    const n = px ? parseFloat(px[1] ?? '') : NaN;
    if (n > 0 && n < MIN_RADIUS_PX) out.push(`line ${d.line}: border-radius ${d.value}`);
  }
  return out;
}

export function findInlinePillRadii(source: string, banned: string[] = BANNED_PILL_PX): string[] {
  const re = new RegExp(`borderRadius:\\s*['"](${banned.map((b) => b.replace('.', '\\.')).join('|')})['"]`, 'i');
  const out: string[] = [];
  source.split('\n').forEach((text, idx) => {
    if (re.test(text)) out.push(`line ${idx + 1}: ${text.trim()}`);
  });
  return out;
}

export function findCssImports(css: string): string[] {
  return [...css.matchAll(/@import\s+(?:url\()?['"]([^'"]+)['"]/g)].map((m) => m[1] ?? '');
}

function tokenValue(css: string, name: string): string | null {
  const m = css.match(new RegExp(`${name}\\s*:\\s*([^;]+);`));
  return m ? (m[1] ?? '').trim() : null;
}

const cssFiles = walk(STYLES_DIR, ['.css']);
const sourceFiles = walk(SRC_DIR, ['.ts', '.tsx']);
const rel = (file: string) => path.relative(SRC_DIR, file);

describe('Design system: stylesheet build', () => {
  it('every @import in the stylesheet entry resolves to a populated file', () => {
    const imports = findCssImports(readText(INDEX_CSS));
    expect(imports.length).toBeGreaterThan(0);
    const bad = imports.filter((imp) => {
      const file = path.resolve(path.dirname(INDEX_CSS), imp);
      return !fs.existsSync(file) || fs.statSync(file).size <= 50;
    });
    expect(bad, `missing or empty stylesheet imports: ${bad.join(', ')}`).toEqual([]);
  });

  it(`no stylesheet reaches ${MAX_CSS_LINES} lines`, () => {
    expect(cssFiles.length).toBeGreaterThan(0);
    const long = cssFiles
      .map((f) => ({ f: rel(f), n: readText(f).split('\n').length }))
      .filter((x) => x.n >= MAX_CSS_LINES);
    expect(long, 'split the stylesheet into modules').toEqual([]);
  });
});

describe('Design system: radius tokens', () => {
  const theme = readText(THEME_CSS);

  it.each(Object.entries(RADIUS_TOKENS_PX))('theme defines %s as %ipx', (token, px) => {
    expect(tokenValue(theme, token)).toBe(`${px}px`);
  });

  it('the scale is ordered control < tile < card < sheet', () => {
    const px = (t: string) => RADIUS_TOKENS_PX[t] ?? NaN;
    expect(px('--r-control')).toBeLessThan(px('--r-tile'));
    expect(px('--r-tile')).toBeLessThan(px('--r-card'));
    expect(px('--r-card')).toBeLessThan(px('--r-sheet'));
  });

  it.each(Object.entries(RADIUS_ALIASES))('theme aliases %s to var(%s)', (alias, token) => {
    expect(tokenValue(theme, alias)).toBe(`var(${token})`);
  });

  it('defines full corner smoothing', () => {
    expect(tokenValue(theme, '--universal-corner-smoothing')).toBe('100%');
  });
});

describe('Design system: corner hygiene', () => {
  it('no stylesheet uses a pill px radius', () => {
    const violations = cssFiles.flatMap((f) => findCssPillRadii(readText(f)).map((v) => `${rel(f)} ${v}`));
    expect(violations, 'use a radius token').toEqual([]);
  });

  it('no TS/TSX inline style uses a pill px radius', () => {
    const violations = sourceFiles.flatMap((f) => findInlinePillRadii(readText(f)).map((v) => `${rel(f)} ${v}`));
    expect(violations, 'use a radius token').toEqual([]);
  });

  it(`no stylesheet uses a sharp (<${MIN_RADIUS_PX}px) radius`, () => {
    const violations = cssFiles.flatMap((f) => findCssSharpRadii(readText(f)).map((v) => `${rel(f)} ${v}`));
    expect(violations, 'use a radius token').toEqual([]);
  });
});

describe('Design system: core squircle shells', () => {
  const componentsDir = path.join(SRC_DIR, 'components');

  it.each(CORE_SHELL_FILES)('%s declares squircle geometry, not a pill', (relPath) => {
    const file = path.join(componentsDir, relPath);
    expect(fs.existsSync(file), `${relPath} must exist`).toBe(true);
    expect(SQUIRCLE_RADIUS_REGEX.test(readText(file))).toBe(true);
  });

  it('the glass card sets continuous corner smoothing and corner shape', () => {
    const content = readText(path.join(componentsDir, GLASS_CARD_FILE));
    for (const needle of GLASS_CARD_REQUIRED) expect(content).toContain(needle);
  });

  it('the segmented toggle clips with the shared superellipse hook', () => {
    const content = readText(path.join(componentsDir, SEGMENTED_TOGGLE_FILE));
    for (const needle of SEGMENTED_TOGGLE_REQUIRED) expect(content).toContain(needle);
  });
});

describe('Design system: detectors fail on bad input (test-the-tests)', () => {
  it('flags pill radii in CSS and inline TSX', () => {
    expect(findCssPillRadii('.a { border-radius: 9999px; }\n.b { border-radius: 40px 40px 0 0; }')).toHaveLength(2);
    expect(findCssPillRadii('.a { border-radius: var(--r-card); }\n.b { border-radius: 50%; }')).toEqual([]);
    expect(findInlinePillRadii(`<div style={{ borderRadius: '999px' }} />`)).toHaveLength(1);
    expect(findInlinePillRadii(`<div style={{ borderRadius: 'var(--r-card)' }} />`)).toEqual([]);
  });

  it('flags sharp radii but allows tokens, circles, zero and thin tracks', () => {
    expect(findCssSharpRadii('.a { border-radius: 6px; }\n.b { border-radius: 9.5px; }')).toHaveLength(2);
    const ok = ['0', '4px', '50%', 'inherit', 'var(--r-control)', '14px'].map((v) => `.x { border-radius: ${v}; }`).join('\n');
    expect(findCssSharpRadii(ok)).toEqual([]);
    expect(findCssSharpRadii('.scrollbar-thumb { border-radius: 3px; }')).toEqual([]);
  });

  it('parses stylesheet imports and token values', () => {
    expect(findCssImports(`@import './a.css';\n@import "b/c.css";`)).toEqual(['./a.css', 'b/c.css']);
    expect(tokenValue(':root { --r-card: 28px; }', '--r-card')).toBe('28px');
    expect(tokenValue(':root { --r-card: 30px; }', '--r-card')).not.toBe('28px');
    expect(tokenValue(':root {}', '--r-card')).toBeNull();
  });
});
