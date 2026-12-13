/// <reference types="node" />
/**
 * safeArea.test.ts: notch and home-indicator clearance comes from one token pair.
 *
 * 1. The theme defines --safe-top / --safe-bottom from env(safe-area-inset-*), the one place the device inset is read.
 * 2. A fixed or sticky element anchored with top/bottom in CSS or an inline style references those tokens
 *    (or env()) instead of a bare length, so it never renders under the notch or home indicator.
 *
 * Per-app edits: change only the CONFIG block below.
 */
import { describe, it, expect } from 'vitest';
import ts from 'typescript';
import path from 'path';
import { getAllSourceFiles, parseSnippet, walkAst, getLineNumber, formatViolation } from './astHelper';
import { readDir, readText } from './sourceIndex';

// ---------------------------------------------------------------- CONFIG (edit per app)
const STYLES_DIR = path.resolve(__dirname, '../../styles');
const THEME_CSS = path.join(STYLES_DIR, 'modules/base/theme.css');
/** Token -> the inset env() it must read. */
const SAFE_TOKENS: Record<string, string> = {
  '--safe-top': 'safe-area-inset-top',
  '--safe-bottom': 'safe-area-inset-bottom',
};
/** CSS selectors (exact selector-list text) allowed a bare top/bottom on a fixed/sticky element, with the reason. */
const CSS_EXEMPT: Record<string, string> = {};
/** Files (relative to the frontend root) allowed a bare inline top/bottom on a fixed/sticky element, with the reason. */
const INLINE_EXEMPT: Record<string, string> = {};
// ----------------------------------------------------------------

const ANCHORS = ['top', 'bottom'] as const;
const SAFE_REFERENCE = /var\(--safe-(?:top|bottom)|env\(\s*safe-area-inset/;

/** A bare anchor is a plain length (0, px, rem) with no safe-area reference; %, auto, calc(var()) etc. are not bare. */
export function isBareLength(value: string): boolean {
  const v = value.replace(/!important/g, '').trim();
  if (SAFE_REFERENCE.test(v)) return false;
  return /^-?[\d.]+(px|rem|em|vh)?$/.test(v);
}

export function findBareAnchorsInCss(css: string, exempt: Record<string, string> = CSS_EXEMPT): string[] {
  const out: string[] = [];
  const uncommented = css.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const rule of uncommented.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = (rule[1] ?? '').trim();
    if (selector.startsWith('@') || selector in exempt) continue;
    const body = rule[2] ?? '';
    if (!/position\s*:\s*(fixed|sticky)/.test(body)) continue;
    for (const anchor of ANCHORS) {
      const m = body.match(new RegExp(`(?:^|[;\\s])${anchor}\\s*:\\s*([^;]+)`));
      if (m && isBareLength(m[1] ?? '')) out.push(`"${selector}" is fixed/sticky with bare ${anchor}: ${(m[1] ?? '').trim()}`);
    }
  }
  return out;
}

export function findBareAnchorsInline(sourceFile: ts.SourceFile, file: string): string[] {
  const out: string[] = [];
  walkAst(sourceFile, (node) => {
    if (!ts.isObjectLiteralExpression(node)) return;
    const props = new Map<string, ts.Expression>();
    for (const p of node.properties) if (ts.isPropertyAssignment(p)) props.set(p.name.getText(sourceFile).replace(/['"]/g, ''), p.initializer);
    const position = props.get('position');
    if (!position || !ts.isStringLiteral(position) || !['fixed', 'sticky'].includes(position.text)) return;
    for (const anchor of ANCHORS) {
      const init = props.get(anchor);
      if (!init) continue;
      const value = ts.isNumericLiteral(init) ? init.text : ts.isStringLiteral(init) || ts.isNoSubstitutionTemplateLiteral(init) ? init.text : null;
      if (value !== null && isBareLength(value)) out.push(formatViolation(file, getLineNumber(sourceFile, node), `fixed/sticky element with bare ${anchor}: ${value}`));
    }
  });
  return out;
}

function walkCss(dir: string, out: string[] = []): string[] {
  for (const entry of readDir(dir)) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkCss(full, out);
    else if (entry.name.endsWith('.css')) out.push(full);
  }
  return out;
}

describe('Safe area: tokens', () => {
  const theme = readText(THEME_CSS);

  it.each(Object.entries(SAFE_TOKENS))('theme defines %s from env(%s)', (token, inset) => {
    expect(theme).toMatch(new RegExp(`${token}:\\s*env\\(\\s*${inset}`));
  });
});

describe('Safe area: fixed and sticky elements', () => {
  it('no stylesheet anchors a fixed/sticky element with a bare top or bottom', () => {
    const violations = walkCss(STYLES_DIR).flatMap((f) => findBareAnchorsInCss(readText(f)).map((v) => `${path.basename(f)}: ${v}`));
    expect(violations, 'use var(--safe-top) / var(--safe-bottom), e.g. max(1rem, var(--safe-top))').toEqual([]);
  });

  it('no inline style anchors a fixed/sticky element with a bare top or bottom', () => {
    const violations = getAllSourceFiles()
      .filter((f) => !(f.relativePath in INLINE_EXEMPT))
      .flatMap((f) => findBareAnchorsInline(f.sourceFile, f.relativePath));
    expect(violations).toEqual([]);
  });

  it('no stale exemption entries', () => {
    // Per file: joined text would glue a selector onto a previous file's trailing @import and skip it.
    const unexempted = walkCss(STYLES_DIR).flatMap((f) => findBareAnchorsInCss(readText(f), {}));
    const staleCss = Object.keys(CSS_EXEMPT).filter((sel) => unexempted.every((v) => !v.startsWith(`"${sel}"`)));
    const staleInline = Object.keys(INLINE_EXEMPT).filter((rel) => {
      const file = getAllSourceFiles().find((f) => f.relativePath === rel);
      return !file || findBareAnchorsInline(file.sourceFile, rel).length === 0;
    });
    expect([...staleCss, ...staleInline], 'remove these exemptions').toEqual([]);
  });
});

describe('Safe area: detectors fail on bad input (test-the-tests)', () => {
  it('classifies bare lengths vs safe references', () => {
    for (const bare of ['0', '0px', '1rem', '12px', '-4px']) expect(isBareLength(bare)).toBe(true);
    for (const safe of ['var(--safe-top)', 'max(1rem, var(--safe-top))', 'calc(var(--safe-bottom) + 6px)', 'env(safe-area-inset-top, 0px)', '50%', 'auto']) {
      expect(isBareLength(safe)).toBe(false);
    }
  });

  it('flags a fixed/sticky CSS rule with a bare anchor and passes safe ones', () => {
    expect(findBareAnchorsInCss('.hdr { position: fixed; top: 0; left: 0; }')).toHaveLength(1);
    expect(findBareAnchorsInCss('.bar { position: sticky; bottom: 8px; }')).toHaveLength(1);
    expect(findBareAnchorsInCss('.hdr { position: fixed; top: 0; bottom: 0; }')).toHaveLength(2);
    expect(findBareAnchorsInCss('.hdr { position: fixed; top: max(1rem, var(--safe-top)); }')).toEqual([]);
    expect(findBareAnchorsInCss('.rel { position: relative; top: 0; }')).toEqual([]);
    expect(findBareAnchorsInCss('.hdr { position: fixed; top: 0; }', { '.hdr': 'covered by a parent inset' })).toEqual([]);
  });

  it('flags a fixed/sticky inline style with a bare anchor and passes safe ones', () => {
    const bad = parseSnippet(`export const A = () => <div style={{ position: 'fixed', top: 0 }} />;`, 'A.tsx');
    expect(findBareAnchorsInline(bad, 'A.tsx')).toHaveLength(1);
    const bad2 = parseSnippet(`export const A = () => <div style={{ position: 'sticky', bottom: '12px' }} />;`, 'A.tsx');
    expect(findBareAnchorsInline(bad2, 'A.tsx')).toHaveLength(1);
    const good = parseSnippet(`export const A = () => <div style={{ position: 'fixed', top: 'calc(var(--safe-top) + 8px)', left: 0 }} />;`, 'A.tsx');
    expect(findBareAnchorsInline(good, 'A.tsx')).toEqual([]);
    const notFixed = parseSnippet(`export const A = () => <div style={{ position: 'absolute', top: 0 }} />;`, 'A.tsx');
    expect(findBareAnchorsInline(notFixed, 'A.tsx')).toEqual([]);
  });
});
