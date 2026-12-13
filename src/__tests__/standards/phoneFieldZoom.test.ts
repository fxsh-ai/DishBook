/// <reference types="node" />
/**
 * phoneFieldZoom.test.ts: phone form fields never trigger focus zoom, and compact icon buttons keep a 44px hit area.
 *
 * 1. With pinch zoom left on, iOS Safari zooms into any focused field whose font is under 16px. Either one
 *    phone-width rule lifts every input/textarea/select to 16px (!important, so it outranks the fields' own sizes), or
 *    no field declares a font under 16px in CSS or an inline style.
 * 2. A shared circular button rendered below 44px (`<IconButton size={32}>`) needs a `::after` hit area of
 *    `max(100%, 44px)` on both axes.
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
const MIN_FIELD_PX = 16;
const MIN_TOUCH_TARGET_PX = 44;
/** Phone media blocks are `@media (max-width: N)` with N at least this. */
const PHONE_MIN_BREAKPOINT_PX = 390;
const FIELD_TAGS = new Set(['input', 'textarea', 'select']);
/** Shared compact icon button and the CSS class whose ::after must carry the hit area. */
const COMPACT_BUTTON = { tag: 'IconButton', className: '.icon-btn' };
/** Files (relative path) whose inline field font may stay under 16px, with the reason. Ratchet: stale entries fail. */
const FIELD_FONT_EXEMPT: Record<string, string> = {};
// ----------------------------------------------------------------

const REM_PX = 16;

function toPx(value: string): number | null {
  const v = value.replace(/!important/g, '').trim();
  const m = v.match(/^([\d.]+)\s*(px|rem|em)$/);
  if (!m?.[1]) return null;
  return m[2] === 'px' ? parseFloat(m[1]) : parseFloat(m[1]) * REM_PX;
}

/** True when a phone-width media block sets input, textarea and select to >= 16px with !important. */
export function hasPhoneFieldRule(css: string): boolean {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const media of clean.matchAll(/@media[^{]*max-width:\s*(\d+)px[^{]*\{([\s\S]*?\})\s*\}/g)) {
    if (Number(media[1]) < PHONE_MIN_BREAKPOINT_PX) continue;
    for (const rule of (media[2] ?? '').matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const selector = rule[1] ?? '';
      if (![...FIELD_TAGS].every((t) => new RegExp(`\\b${t}\\b`).test(selector))) continue;
      const size = (rule[2] ?? '').match(/font-size:\s*([^;]+!important)/)?.[1];
      if (size && (toPx(size) ?? 0) >= MIN_FIELD_PX) return true;
    }
  }
  return false;
}

/** Inline `style={{ fontSize }}` under 16px on a native field. */
export function findSmallInlineFields(sf: ts.SourceFile, file: string): string[] {
  const out: string[] = [];
  walkAst(sf, (node) => {
    if (!ts.isJsxOpeningElement(node) && !ts.isJsxSelfClosingElement(node)) return;
    if (!FIELD_TAGS.has(node.tagName.getText(sf))) return;
    for (const attr of node.attributes.properties) {
      if (!ts.isJsxAttribute(attr) || attr.name.getText(sf) !== 'style') continue;
      const expr = attr.initializer && ts.isJsxExpression(attr.initializer) ? attr.initializer.expression : undefined;
      if (!expr || !ts.isObjectLiteralExpression(expr)) continue;
      for (const p of expr.properties) {
        if (!ts.isPropertyAssignment(p) || p.name.getText(sf) !== 'fontSize') continue;
        const init = p.initializer;
        const px = ts.isNumericLiteral(init) ? Number(init.text) : ts.isStringLiteral(init) ? toPx(init.text) : null;
        if (px !== null && px < MIN_FIELD_PX) out.push(formatViolation(file, getLineNumber(sf, node), `<${node.tagName.getText(sf)}> font ${init.getText(sf)} is under ${MIN_FIELD_PX}px (iOS focus zoom)`));
      }
    }
  });
  return out;
}

/** CSS rules targeting a native field with a font-size under 16px. */
export function findSmallCssFields(css: string): string[] {
  const out: string[] = [];
  for (const rule of css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}@]+)\{([^{}]*)\}/g)) {
    const selector = (rule[1] ?? '').trim();
    if (!selector.split(',').some((p) => /(^|[\s>+~(])(input|textarea|select)\b/.test(p.trim()))) continue;
    const size = (rule[2] ?? '').match(/font-size:\s*([^;]+)/)?.[1];
    const px = size ? toPx(size) : null;
    if (px !== null && px < MIN_FIELD_PX) out.push(`"${selector}" font-size ${size?.trim()} is under ${MIN_FIELD_PX}px`);
  }
  return out;
}

export function hitAreaCovers(body: string, min: number): boolean {
  return ['width', 'height'].every((axis) => new RegExp(`(?:^|[;\\s])${axis}:\\s*max\\(100%,\\s*${min}px\\)`).test(body));
}

function walkCss(dir: string, out: string[] = []): string[] {
  for (const entry of readDir(dir)) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkCss(full, out);
    else if (entry.name.endsWith('.css')) out.push(full);
  }
  return out;
}

describe('Phone fields: production source', () => {
  const css = walkCss(STYLES_DIR).map((f) => readText(f)).join('\n');
  const phoneRule = hasPhoneFieldRule(css);
  const inline = () => getAllSourceFiles().flatMap((f) => findSmallInlineFields(f.sourceFile, f.relativePath));

  it('no field declares a font that triggers focus zoom (unless a phone rule lifts all fields)', () => {
    if (phoneRule) return;
    expect(findSmallCssFields(css)).toEqual([]);
    expect(inline().filter((v) => !Object.keys(FIELD_FONT_EXEMPT).some((rel) => v.startsWith(`${rel}:`)))).toEqual([]);
  });

  it('no stale FIELD_FONT_EXEMPT entry', () => {
    const stale = phoneRule ? Object.keys(FIELD_FONT_EXEMPT) : Object.keys(FIELD_FONT_EXEMPT).filter((rel) => !inline().some((v) => v.startsWith(`${rel}:`)));
    expect(stale, 'remove these FIELD_FONT_EXEMPT entries').toEqual([]);
  });

  it(`a compact <${COMPACT_BUTTON.tag}> has a ${MIN_TOUCH_TARGET_PX}px ::after hit area`, () => {
    const compact = getAllSourceFiles().flatMap((f) =>
      [...f.content.matchAll(new RegExp(`<${COMPACT_BUTTON.tag}\\b[^>]*?\\bsize=\\{(\\d+)\\}`, 'g'))].map((m) => Number(m[1])).filter((px) => px < MIN_TOUCH_TARGET_PX),
    );
    const after = css.match(new RegExp(`${COMPACT_BUTTON.className.replace('.', '\\.')}::after\\s*\\{([^}]*)\\}`))?.[1] ?? '';
    expect(compact.length === 0 || hitAreaCovers(after, MIN_TOUCH_TARGET_PX)).toBe(true);
  });
});

describe('Phone fields: detectors fail on bad input (test-the-tests)', () => {
  it('finds the phone field rule only at phone width, with all three fields and !important', () => {
    const rule = ':is(input, textarea, select) { font-size: 16px !important; }';
    expect(hasPhoneFieldRule(`@media (max-width: 768px) { ${rule} }`)).toBe(true);
    expect(hasPhoneFieldRule(rule)).toBe(false);
    expect(hasPhoneFieldRule(`@media (max-width: 320px) { ${rule} }`)).toBe(false);
    expect(hasPhoneFieldRule('@media (max-width: 768px) { :is(input, textarea, select) { font-size: 16px; } }')).toBe(false);
    expect(hasPhoneFieldRule('@media (max-width: 768px) { :is(input, textarea) { font-size: 1rem !important; } }')).toBe(false);
  });

  it('flags small field fonts in CSS and inline styles, and passes 16px and non-fields', () => {
    expect(findSmallCssFields('.search input { font-size: 0.8rem; } textarea { font-size: 16px; } .label { font-size: 12px; }')).toHaveLength(1);
    const bad = parseSnippet(`export const A = () => <><input style={{ fontSize: '0.82rem' }} /><textarea style={{ fontSize: 14 }} /></>;`, 'A.tsx');
    expect(findSmallInlineFields(bad, 'A.tsx')).toHaveLength(2);
    const good = parseSnippet(`export const A = () => <><input style={{ fontSize: '1rem' }} /><span style={{ fontSize: 10 }} /></>;`, 'A.tsx');
    expect(findSmallInlineFields(good, 'A.tsx')).toEqual([]);
  });

  it('rejects a fixed or undersized hit area', () => {
    expect(hitAreaCovers('width: max(100%, 44px); height: max(100%, 44px);', 44)).toBe(true);
    expect(hitAreaCovers('width: 32px; height: 32px;', 44)).toBe(false);
    expect(hitAreaCovers('width: max(100%, 44px); height: 100%;', 44)).toBe(false);
  });
});
