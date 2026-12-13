/// <reference types="node" />
/**
 * buttonScaleParity.test.ts: button CSS stays on the shared scale (generalized from the PWA install-banner sizing rule).
 *
 * 1. VARIANT_PARITY: a variant class (an install button, a banner action) has its own rule and repeats its base
 *    button's padding and gap exactly, so it cannot drift off the button scale while still looking "close enough".
 * 2. Every button-like CSS rule that sets border-radius uses a radius token or circular geometry, never a bare length.
 * 3. A fixed-size (icon) button rule centres its content on both axes, so the glyph is not pinned to a corner.
 * 4. ICON_LOCKS: an icon inside a sized button has a locked width and height.
 *
 * Touch-target size itself is checked by touchTargets.test.ts. Per-app edits: change only the CONFIG block below.
 */
import { describe, it, expect } from 'vitest';
import path from 'path';
import { readDir, readText } from './sourceIndex';

// ---------------------------------------------------------------- CONFIG (edit per app)
const STYLES_DIR = path.resolve(__dirname, '../../styles');
/** Variant selector -> base selector whose padding and gap it must match. e.g. { '.pwa-install-btn': '.primary-btn' }. */
const VARIANT_PARITY: Record<string, string> = {};
/** Icon selector -> required px size. e.g. { '.pwa-install-btn svg': 16 }. */
const ICON_LOCKS: Record<string, number> = {};
/** A selector part is a button-like control when it matches this. */
const BUTTON_SELECTOR = /(^|[\s>+~])(button\b|\.[\w-]*(?:btn|button)[\w-]*)/i;
/** border-radius values that count as the shared shape. */
const RADIUS_TOKEN = /var\(--(r-|squircle-radius|universal-glass-radius)|^50%$|^inherit$|^0$|^9999px$|^999px$/;
/** Exact selector-list texts exempt from rules 2 and 3, with the reason. */
const EXEMPT: Record<string, string> = {};
// ----------------------------------------------------------------

const REM_PX = 16;

function strip(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

/** Declarations of every rule whose selector list starts with `selector` (scoped and pseudo variants excluded). */
export function getRuleBlock(css: string, selector: string): string | null {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`(?:^|[{};,])\\s*${escaped}\\s*(?:,[^{}]*)?\\{([^}]*)\\}`, 'g');
  const blocks = [...strip(css).matchAll(pattern)].map((m) => m[1] ?? '').filter(Boolean);
  return blocks.length > 0 ? blocks.join('\n') : null;
}

export function parseDeclarations(block: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const decl of block.split(';')) {
    const colon = decl.indexOf(':');
    if (colon === -1) continue;
    const prop = decl.slice(0, colon).trim().toLowerCase();
    if (prop) out[prop] = decl.slice(colon + 1).replace(/!important/g, '').trim();
  }
  return out;
}

export function pxToNumber(value: string | undefined): number | null {
  if (!value) return null;
  const px = value.match(/^(-?[\d.]+)\s*px$/);
  if (px?.[1]) return parseFloat(px[1]);
  const rem = value.match(/^(-?[\d.]+)\s*rem$/);
  if (rem?.[1]) return parseFloat(rem[1]) * REM_PX;
  return null;
}

export function checkVariantParity(css: string, variant: string, base: string): string[] {
  const vBlock = getRuleBlock(css, variant);
  const bBlock = getRuleBlock(css, base);
  if (!bBlock) return [`base ${base} has no rule`];
  if (!vBlock) return [`${variant} has no rule of its own`];
  const v = parseDeclarations(vBlock);
  const b = parseDeclarations(bBlock);
  const out: string[] = [];
  for (const prop of ['padding', 'gap']) {
    if (b[prop] === undefined) continue;
    if (v[prop] !== b[prop]) out.push(`${variant} ${prop} "${v[prop] ?? '(unset)'}" != ${base} "${b[prop]}"`);
  }
  return out;
}

export function checkIconLock(css: string, selector: string, px: number): string[] {
  const block = getRuleBlock(css, selector);
  if (!block) return [`${selector} has no rule`];
  const d = parseDeclarations(block);
  return (['width', 'height'] as const).filter((p) => pxToNumber(d[p]) !== px).map((p) => `${selector} ${p} "${d[p] ?? '(unset)'}" != ${px}px`);
}

/** Rules 2 and 3 over one stylesheet. */
export function findButtonShapeViolations(css: string, exempt: Record<string, string> = EXEMPT): string[] {
  const out: string[] = [];
  for (const rule of strip(css).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = (rule[1] ?? '').trim();
    if (selector.startsWith('@') || selector in exempt) continue;
    if (!selector.split(',').some((p) => BUTTON_SELECTOR.test(p.trim()))) continue;
    const d = parseDeclarations(rule[2] ?? '');
    const radius = d['border-radius'];
    if (radius !== undefined && !radius.split(/\s+/).every((part) => RADIUS_TOKEN.test(part)) && !RADIUS_TOKEN.test(radius)) {
      out.push(`"${selector}" border-radius "${radius}" is not a radius token or circle`);
    }
    const fixed = pxToNumber(d['width']) !== null && pxToNumber(d['height']) !== null;
    if (fixed && /flex|grid/.test(d['display'] ?? '')) {
      const centred = (d['align-items'] === 'center' && d['justify-content'] === 'center') || d['place-items'] === 'center' || d['place-content'] === 'center';
      if (!centred) out.push(`"${selector}" is a fixed-size button whose content is not centred`);
    }
  }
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

describe('Button scale parity: production stylesheets', () => {
  const files = walkCss(STYLES_DIR);
  const css = files.map((f) => readText(f)).join('\n');

  it('every configured variant matches its base padding and gap', () => {
    expect(Object.entries(VARIANT_PARITY).flatMap(([v, b]) => checkVariantParity(css, v, b))).toEqual([]);
  });

  it('every configured icon lock holds', () => {
    expect(Object.entries(ICON_LOCKS).flatMap(([s, px]) => checkIconLock(css, s, px))).toEqual([]);
  });

  it('button rules use radius tokens and centre fixed-size content', () => {
    expect(files.flatMap((f) => findButtonShapeViolations(readText(f)).map((v) => `${path.basename(f)}: ${v}`))).toEqual([]);
  });

  it('no stale EXEMPT entry', () => {
    const stale = Object.keys(EXEMPT).filter((sel) => !findButtonShapeViolations(css, {}).some((v) => v.startsWith(`"${sel}"`)));
    expect(stale, 'remove these EXEMPT entries').toEqual([]);
  });
});

describe('Button scale parity: detectors fail on bad input (test-the-tests)', () => {
  const base = '.primary-btn, .secondary-btn { padding: 0.85rem 1.75rem; gap: 0.5rem; } .modal .primary-btn { padding: 0 1rem; }';

  it('flags a variant with no rule, or off-scale padding or gap, and passes a matching one', () => {
    expect(checkVariantParity(base, '.install-btn', '.primary-btn')).toEqual(['.install-btn has no rule of its own']);
    expect(checkVariantParity(`${base} .install-btn { padding: 0.5rem 1rem; gap: 4px; }`, '.install-btn', '.primary-btn')).toHaveLength(2);
    expect(checkVariantParity(`${base} .install-btn { padding: 0.85rem 1.75rem; gap: 0.5rem; min-height: 44px; }`, '.install-btn', '.primary-btn')).toEqual([]);
  });

  it('flags an unlocked or wrong icon size', () => {
    expect(checkIconLock('.x svg { width: 16px; }', '.x svg', 16)).toEqual(['.x svg height "(unset)" != 16px']);
    expect(checkIconLock('.x svg { width: 1rem; height: 16px; }', '.x svg', 16)).toEqual([]);
  });

  it('flags a bare radius and an uncentred fixed-size button, and passes tokens and circles', () => {
    expect(findButtonShapeViolations('.dismiss-btn { border-radius: 12px; }')).toHaveLength(1);
    expect(findButtonShapeViolations('.dismiss-btn { display: flex; width: 44px; height: 44px; }')).toEqual([expect.stringContaining('not centred')]);
    expect(findButtonShapeViolations('.dismiss-btn { display: inline-flex; width: 44px; height: 44px; align-items: center; justify-content: center; border-radius: 50%; }')).toEqual([]);
    expect(findButtonShapeViolations('.primary-btn { border-radius: var(--r-control); } .card { border-radius: 7px; }')).toEqual([]);
    expect(findButtonShapeViolations('.dismiss-btn { border-radius: 12px; }', { '.dismiss-btn': 'legacy' })).toEqual([]);
  });

  it('parses px/rem and last-wins declarations', () => {
    expect(pxToNumber('1.75rem')).toBe(28);
    expect(pxToNumber('auto')).toBeNull();
    expect(parseDeclarations('gap: 1px; gap: 2px !important')['gap']).toBe('2px');
  });
});
