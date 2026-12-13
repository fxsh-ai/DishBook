/// <reference types="node" />
/**
 * touchTargets.test.ts: every button-like control meets a 44px touch target, or is on an exemption list.
 *
 * Checks the sizes the app DECLARES: CSS rules for button/icon-button selectors, inline `style` sizes on
 * button elements in TSX, and the exported size tables of shared button components. A control that declares no
 * size is not judged here (its size comes from content). Exemption lists are ratchets: a stale entry fails,
 * so the list only shrinks.
 *
 * Per-app edits: change only the CONFIG block below.
 */
import { describe, it, expect } from 'vitest';
import ts from 'typescript';
import path from 'path';
import { getAllSourceFiles, parseSnippet, walkAst, getLineNumber, formatViolation } from './astHelper';
import { ICON_BUTTON_SIZES } from '../../components/common/IconButton';
import { BUTTON_SIZE_PADDINGS } from '../../components/common/buttonTheme';
import { readDir, readText } from './sourceIndex';

// ---------------------------------------------------------------- CONFIG (edit per app)
const STYLES_DIR = path.resolve(__dirname, '../../styles');
const MIN_TOUCH_TARGET_PX = 44;
const REM_BASE_PX = 16;
/** A CSS selector part is a button-like control when its last compound matches this. */
const BUTTON_SELECTOR = /(^|[\s>+~])(button\b|\.[\w-]*(?:btn|button)[\w-]*)/i;
/** CSS selectors (exact text of the selector part) allowed to declare a sub-44px size, with the reason. */
const CSS_EXEMPT: Record<string, string> = {};
/** JSX tags treated as buttons for inline-style sizes. */
const BUTTON_TAGS = new Set(['button', 'Button', 'IconButton', 'BackButton', 'motion.button']);
/** Files (relative to the frontend root) whose inline button sizes are exempt, with the reason. */
const INLINE_EXEMPT: Record<string, string> = {};
/**
 * Size-table keys of shared components allowed below 44px. These are dense variants for pointer UIs;
 * primary touch actions use the `touch`, `lg`, `icon` or `circle` sizes. Remove an entry when the size is fixed.
 */
const BUTTON_SIZE_EXEMPT = ['sm'];
// ----------------------------------------------------------------

export function getRuleBlock(css: string, selector: string): string | null {
  const uncommented = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`(?:^|[{};,])\\s*${escaped}\\s*(?:,[^{}]*)?\\{([^}]*)\\}`, 'g');
  const blocks = [...uncommented.matchAll(pattern)].map((m) => m[1] ?? '').filter(Boolean);
  return blocks.length > 0 ? blocks.join('\n') : null;
}

/** Declaration block to lowercase prop -> value map (last wins, !important stripped). */
export function parseDeclarations(block: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const decl of block.split(';')) {
    const colon = decl.indexOf(':');
    if (colon === -1) continue;
    const prop = decl.slice(0, colon).trim().toLowerCase();
    const value = decl.slice(colon + 1).replace(/!important/g, '').trim();
    if (prop) out[prop] = value;
  }
  return out;
}

/** px or rem length to px (16px root); null when unparseable. */
export function pxToNumber(value: string | undefined): number | null {
  if (!value) return null;
  const px = value.match(/^(-?[\d.]+)\s*px$/);
  if (px?.[1]) return parseFloat(px[1]);
  const rem = value.match(/^(-?[\d.]+)\s*rem$/);
  if (rem?.[1]) return parseFloat(rem[1]) * REM_BASE_PX;
  return null;
}

/** True when the declarations guarantee at least 44px on the axis. */
export function meetsTouchTarget(decls: Record<string, string>, axis: 'width' | 'height'): boolean {
  const props = axis === 'width' ? ['min-width', 'width'] : ['min-height', 'height'];
  for (const prop of props) {
    const px = pxToNumber(decls[prop]);
    if (px !== null && px >= MIN_TOUCH_TARGET_PX) return true;
  }
  // Vertical padding on both sides plus one ~20px line of text.
  if (axis === 'height' && decls['padding']) {
    const px = pxToNumber(decls['padding'].split(/\s+/)[0]);
    if (px !== null && px * 2 + 20 >= MIN_TOUCH_TARGET_PX) return true;
  }
  return false;
}

/** Declared sizes on an axis, in px, from min-* and plain props (only parseable ones). */
function declaredSizes(decls: Record<string, string>, axis: 'width' | 'height'): number[] {
  const props = axis === 'width' ? ['min-width', 'width'] : ['min-height', 'height'];
  // A 0 min is a reset (e.g. `min-width: 0` to let a flex child shrink), not a declared target size.
  return props.map((p) => pxToNumber(decls[p])).filter((n): n is number => n !== null && n > 0);
}

/** A control "declares an undersized target" when it names a px size and none of its declared mins reach 44px. */
export function undersizedAxes(decls: Record<string, string>): ('width' | 'height')[] {
  const out: ('width' | 'height')[] = [];
  for (const axis of ['width', 'height'] as const) {
    const sizes = declaredSizes(decls, axis);
    if (sizes.length > 0 && !meetsTouchTarget(decls, axis)) out.push(axis);
  }
  return out;
}

export interface CssFinding {
  selector: string;
  axes: string[];
}

export function findUndersizedCssControls(css: string, exempt: Record<string, string> = CSS_EXEMPT): { findings: CssFinding[]; scanned: number } {
  const findings: CssFinding[] = [];
  let scanned = 0;
  const uncommented = css.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const rule of uncommented.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selectorList = (rule[1] ?? '').trim();
    if (selectorList.startsWith('@')) continue;
    const parts = selectorList.split(',').map((p) => p.trim());
    const buttonParts = parts.filter((p) => BUTTON_SELECTOR.test(p) && !/:(hover|focus|active|disabled)/.test(p));
    if (buttonParts.length === 0) continue;
    scanned += 1;
    const decls = parseDeclarations(rule[2] ?? '');
    const axes = undersizedAxes(decls);
    if (axes.length === 0) continue;
    for (const part of buttonParts) if (!(part in exempt)) findings.push({ selector: part, axes });
  }
  return { findings, scanned };
}

const SIZE_KEYS: Record<string, 'width' | 'height'> = { width: 'width', minWidth: 'width', height: 'height', minHeight: 'height' };

export function findUndersizedInlineControls(sourceFile: ts.SourceFile, file: string): string[] {
  const out: string[] = [];
  walkAst(sourceFile, (node) => {
    if (!ts.isJsxOpeningElement(node) && !ts.isJsxSelfClosingElement(node)) return;
    if (!BUTTON_TAGS.has(node.tagName.getText(sourceFile))) return;
    for (const attr of node.attributes.properties) {
      if (!ts.isJsxAttribute(attr) || attr.name.getText(sourceFile) !== 'style') continue;
      const expr = attr.initializer && ts.isJsxExpression(attr.initializer) ? attr.initializer.expression : undefined;
      if (!expr || !ts.isObjectLiteralExpression(expr)) continue;
      const decls: Record<string, string> = {};
      for (const prop of expr.properties) {
        if (!ts.isPropertyAssignment(prop)) continue;
        const key = SIZE_KEYS[prop.name.getText(sourceFile)];
        if (!key) continue;
        const init = prop.initializer;
        const value = ts.isNumericLiteral(init) ? `${init.text}px` : ts.isStringLiteral(init) ? init.text : '';
        decls[prop.name.getText(sourceFile).replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)] = value;
      }
      const axes = undersizedAxes(decls);
      if (axes.length > 0) out.push(formatViolation(file, getLineNumber(sourceFile, node), `button declares a sub-${MIN_TOUCH_TARGET_PX}px ${axes.join('/')}`));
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

describe('Touch targets: kit controls', () => {
  it('every button-like CSS rule that declares a size reaches 44px (or is exempt)', () => {
    let scanned = 0;
    const findings: string[] = [];
    for (const file of walkCss(STYLES_DIR)) {
      const result = findUndersizedCssControls(readText(file));
      scanned += result.scanned;
      findings.push(...result.findings.map((f) => `${path.basename(file)}: ${f.selector} (${f.axes.join('/')})`));
    }
    expect(scanned, 'no button selectors found; BUTTON_SELECTOR is out of date').toBeGreaterThan(0);
    expect(findings, 'size it to 44px or add a documented CSS_EXEMPT entry').toEqual([]);
  });

  it('no stale CSS_EXEMPT entry', () => {
    const css = walkCss(STYLES_DIR).map((f) => readText(f)).join('\n');
    const stale = Object.keys(CSS_EXEMPT).filter((sel) => findUndersizedCssControls(css, {}).findings.every((f) => f.selector !== sel));
    expect(stale, 'remove these CSS_EXEMPT entries').toEqual([]);
  });

  it('no inline button style declares a sub-44px size (or is exempt)', () => {
    const violations = getAllSourceFiles()
      .filter((f) => !(f.relativePath in INLINE_EXEMPT))
      .flatMap((f) => findUndersizedInlineControls(f.sourceFile, f.relativePath));
    expect(violations).toEqual([]);
  });

  it('no stale INLINE_EXEMPT entry', () => {
    const stale = Object.keys(INLINE_EXEMPT).filter((rel) => {
      const file = getAllSourceFiles().find((f) => f.relativePath === rel);
      return !file || findUndersizedInlineControls(file.sourceFile, rel).length === 0;
    });
    expect(stale, 'remove these INLINE_EXEMPT entries').toEqual([]);
  });

  it('the icon button preset sizes all reach 44px', () => {
    for (const [name, px] of Object.entries(ICON_BUTTON_SIZES)) {
      expect(px, `ICON_BUTTON_SIZES.${name}`).toBeGreaterThanOrEqual(MIN_TOUCH_TARGET_PX);
    }
  });

  it('shared Button size table: only exempt sizes fall below 44px, and no exemption is stale', () => {
    const under = Object.entries(BUTTON_SIZE_PADDINGS)
      .filter(([, style]) => undersizedAxes({ 'min-height': String(style.minHeight ?? ''), 'min-width': String(style.minWidth ?? '') }).length > 0)
      .map(([size]) => size);
    expect(under.filter((s) => !BUTTON_SIZE_EXEMPT.includes(s)), 'size it to 44px or exempt it with a reason').toEqual([]);
    expect(BUTTON_SIZE_EXEMPT.filter((s) => !under.includes(s)), 'remove these BUTTON_SIZE_EXEMPT entries').toEqual([]);
  });
});

describe('Touch targets: helpers and detectors fail on bad input (test-the-tests)', () => {
  it('parses declarations with last-wins and strips !important', () => {
    const decls = parseDeclarations('min-height: 30px; min-height: 44px !important; gap: 0.5rem;');
    expect(decls['min-height']).toBe('44px');
    expect(decls['gap']).toBe('0.5rem');
  });

  it('converts px and rem to px', () => {
    expect(pxToNumber('44px')).toBe(44);
    expect(pxToNumber('1.75rem')).toBe(28);
    expect(pxToNumber('auto')).toBeNull();
    expect(pxToNumber(undefined)).toBeNull();
  });

  it('rejects undersized targets and accepts compliant ones', () => {
    expect(meetsTouchTarget({ 'min-height': '30px' }, 'height')).toBe(false);
    expect(meetsTouchTarget({ 'min-height': '44px' }, 'height')).toBe(true);
    expect(meetsTouchTarget({ padding: '0.85rem 1.75rem' }, 'height')).toBe(true);
    expect(meetsTouchTarget({ padding: '0.2rem 0.5rem' }, 'height')).toBe(false);
    expect(meetsTouchTarget({ width: '2rem' }, 'width')).toBe(false);
  });

  it('getRuleBlock resolves the base rule, not scoped or pseudo variants', () => {
    const css = '.btn, .x { gap: 8px; } .modal .btn { height: 42px; } .btn:hover { color: red; }';
    expect(parseDeclarations(getRuleBlock(css, '.btn') as string)['gap']).toBe('8px');
    expect(parseDeclarations(getRuleBlock(css, '.btn') as string)['height']).toBeUndefined();
  });

  it('flags a button rule with an undersized declared size, and honours exemptions', () => {
    const css = '.icon-btn { width: 32px; height: 32px; } .primary-btn { min-height: 44px; } .card { height: 10px; }';
    const { findings, scanned } = findUndersizedCssControls(css);
    expect(scanned).toBe(2);
    expect(findings).toEqual([{ selector: '.icon-btn', axes: ['width', 'height'] }]);
    expect(findUndersizedCssControls(css, { '.icon-btn': 'dense toolbar' }).findings).toEqual([]);
    expect(findUndersizedCssControls('button { height: 2rem; }').findings).toHaveLength(1);
  });

  it('flags an undersized inline button style, and passes 44px and unsized buttons', () => {
    const bad = parseSnippet(`export const A = () => <button style={{ width: 30, height: '2rem' }}>x</button>;`, 'A.tsx');
    expect(findUndersizedInlineControls(bad, 'A.tsx')).toHaveLength(1);
    const good = parseSnippet(`export const A = () => <><button style={{ width: 44, minHeight: '44px' }}>x</button><button>y</button><div style={{ width: 10 }} /></>;`, 'A.tsx');
    expect(findUndersizedInlineControls(good, 'A.tsx')).toEqual([]);
    const reset = parseSnippet(`export const A = () => <button style={{ flex: 1, minWidth: 0 }}>x</button>;`, 'A.tsx');
    expect(findUndersizedInlineControls(reset, 'A.tsx')).toEqual([]);
  });
});
