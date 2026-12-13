import { describe, it, expect } from 'vitest';
import path from 'node:path';
import fs from 'node:fs';
import postcss from 'postcss';
import ts from 'typescript';
import { readDir, readText, parseFile } from './sourceIndex';
import { loadBaseline, ratchetProblems } from './baselines';

/**
 * Keyboard focus stays visible, transitions name what they animate, and pinch zoom stays on.
 *
 *   - CSS `outline: none|0` needs a `:focus-visible` rule for the same selector that draws an outline,
 *     box-shadow or border instead.
 *   - `transition: all` / `transition-property: all` (CSS, inline styles, Tailwind `transition-all`) animates
 *     layout and every future property by accident; list the properties.
 *   - index.html must not set `user-scalable=no` or `maximum-scale=1`. An app that locks zoom on purpose carries it
 *     in baselines/focusAndTransition.json as `{ "index.html::zoom-lock": <number of lock tokens> }` (may only shrink).
 *
 * Known limits: selectors are compared as text (`.a:focus` and `.a:focus-visible` share the base `.a`; a
 * replacement written as `.a:is(:focus-visible)`, `&:focus-visible` nesting or `:focus-within` is not
 * recognized); the base is the selector minus a trailing `:focus` / `:focus-visible`, so
 * `.a .b:focus` needs `.a .b:focus-visible`; rules in different @media blocks are pooled; `:where()` is not
 * unwrapped; only .css files, index.html and TS/TSX are read (no CSS in `<style>` or template strings).
 */

const ROOT = path.resolve(__dirname, '../../..');

const NO_OUTLINE = /^(none|0(px)?)(\s+none)?$/i;
const FOCUS_TAIL = /:focus(-visible)?$/;
const normalizeSelector = (s: string) => s.replace(/\s+/g, ' ').trim();

function isHiddenOutline(prop: string, value: string): boolean {
  const v = value.trim();
  if (prop === 'outline') return NO_OUTLINE.test(v);
  if (prop === 'outline-style') return /^none$/i.test(v);
  if (prop === 'outline-width') return /^0(px)?$/.test(v);
  return false;
}

/** Whether a declaration draws something in place of the outline. */
function isVisibleReplacement(prop: string, value: string): boolean {
  const v = value.trim();
  if (prop === 'outline') return !NO_OUTLINE.test(v);
  if (prop === 'box-shadow') return !/^(none|0(px)?)$/i.test(v) && v !== '';
  if (prop === 'border' || prop === 'border-color' || prop === 'border-width') return !/^(none|0(px)?|transparent)$/i.test(v);
  return false;
}

export interface CssFinding { line: number; selector: string; problem: string }

/** Outline removals without a focus-visible replacement, and `transition: all`, in one stylesheet. */
export function findCssFocusAndTransition(css: string): CssFinding[] {
  const root = postcss.parse(css);
  const replaced = new Set<string>();
  const removed: Array<{ line: number; selector: string; base: string }> = [];
  const findings: CssFinding[] = [];

  root.walkRules((rule) => {
    const selectors = rule.selectors.map(normalizeSelector);
    rule.walkDecls((decl) => {
      if (decl.parent !== rule) return;
      const prop = decl.prop.toLowerCase();
      for (const sel of selectors) {
        const base = sel.replace(FOCUS_TAIL, '');
        if (sel.endsWith(':focus-visible') && isVisibleReplacement(prop, decl.value)) replaced.add(base);
        if (isHiddenOutline(prop, decl.value)) removed.push({ line: decl.source?.start?.line ?? 0, selector: sel, base });
      }
      const value = decl.value;
      if ((prop === 'transition' && /(^|,)\s*all(\s|,|$)/i.test(value)) || (prop === 'transition-property' && /(^|,)\s*all\s*(,|$)/i.test(value))) {
        findings.push({ line: decl.source?.start?.line ?? 0, selector: rule.selector, problem: `${prop}: ${value} (list the properties)` });
      }
    });
  });

  for (const r of removed) {
    if (!replaced.has(r.base)) {
      findings.push({ line: r.line, selector: r.selector, problem: `outline removed with no "${r.base}:focus-visible" rule drawing an outline, box-shadow or border` });
    }
  }
  return findings.sort((a, b) => a.line - b.line);
}

/** `transition: 'all ...'`, `transitionProperty: 'all'` and Tailwind `transition-all` in a TS or TSX source. */
export function findInlineTransitionAll(sf: ts.SourceFile): Array<{ line: number; text: string }> {
  const out: Array<{ line: number; text: string }> = [];
  const hit = (n: ts.Node, text: string) => out.push({ line: sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1, text });
  const stringOf = (e: ts.Expression): string | null =>
    ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e) ? e.text : ts.isTemplateExpression(e) ? e.head.text : null;
  const visit = (n: ts.Node) => {
    if (ts.isPropertyAssignment(n)) {
      const key = ts.isIdentifier(n.name) || ts.isStringLiteral(n.name) ? n.name.text : '';
      const value = stringOf(n.initializer);
      if (value !== null) {
        if (key === 'transition' && /(^|,)\s*all(\s|,|$)/i.test(value)) hit(n, `transition: ${value}`);
        else if (key === 'transitionProperty' && /(^|,)\s*all\s*(,|$)/i.test(value)) hit(n, `transitionProperty: ${value}`);
      }
    }
    if ((ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n) || ts.isJsxText(n)) && /(^|[\s"'`:])transition-all(?![\w-])/.test(n.text)) {
      hit(n, 'transition-all class');
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

/** Viewport settings in html that stop pinch zoom. */
export function findZoomLock(html: string): string[] {
  const out: string[] = [];
  for (const tag of html.match(/<meta\b[^>]*name\s*=\s*["']viewport["'][^>]*>/gi) ?? []) {
    const content = /content\s*=\s*["']([^"']*)["']/i.exec(tag)?.[1] ?? '';
    for (const part of content.split(/[,;]/).map((p) => p.trim().toLowerCase())) {
      if (/^user-scalable\s*=\s*(no|0)$/.test(part)) out.push(part);
      if (/^maximum-scale\s*=\s*1(\.0*)?$/.test(part)) out.push(part);
    }
  }
  return out;
}

function files(dir: string, pattern: RegExp): string[] {
  return readDir(dir).flatMap((e) => {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === 'node_modules' || e.name === '__tests__' ? [] : files(full, pattern);
    return pattern.test(e.name) && !/\.d\.ts$/.test(e.name) ? [full] : [];
  });
}

const parse = (code: string) => ts.createSourceFile('x.tsx', code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const problems = (css: string) => findCssFocusAndTransition(css).map((f) => f.problem);

describe('focus visibility and transitions', () => {
  it('flags outline removal that has no focus-visible replacement', () => {
    expect(problems('.a { outline: none; }')).toHaveLength(1);
    expect(problems('.a { outline: 0 !important; }')).toHaveLength(1);
    expect(problems('.a:focus { outline: none; }')).toHaveLength(1);
    expect(problems('.a { outline: none; } .a:focus-visible { outline: none; }')).toHaveLength(2);
    expect(problems('.a { outline: none; } .b:focus-visible { outline: 2px solid red; }')).toHaveLength(1);
    expect(problems('@media (min-width: 1px) { .a { outline-style: none; } }')).toHaveLength(1);
  });

  it('accepts outline removal with an outline, box-shadow or border replacement', () => {
    expect(problems('.a { outline: none; } .a:focus-visible { outline: 2px solid red; }')).toEqual([]);
    expect(problems('.a:focus { outline: none; } .a:focus-visible { box-shadow: 0 0 0 2px red; }')).toEqual([]);
    expect(problems('.a, .b { outline: 0; } .b:focus-visible { border-color: red; } .a:focus-visible { outline: 1px dotted; }')).toEqual([]);
    expect(problems('.a:focus-visible { outline: none; box-shadow: 0 0 0 2px red; }')).toEqual([]);
    expect(problems('.a { color: red; }')).toEqual([]);
  });

  it('flags transition: all in CSS and leaves named properties alone', () => {
    expect(problems('.a { transition: all 0.3s ease; }')).toHaveLength(1);
    expect(problems('.a { transition: opacity 1s, all 2s; }')).toHaveLength(1);
    expect(problems('.a { transition-property: all; }')).toHaveLength(1);
    expect(problems('.a { transition: opacity 0.3s, transform 0.3s; }')).toEqual([]);
    expect(problems('.a { transition-property: opacity, transform; }')).toEqual([]);
    expect(problems('.a { transition: none; }')).toEqual([]);
  });

  it('flags inline-style and Tailwind transition: all', () => {
    expect(findInlineTransitionAll(parse("const s = { transition: 'all 0.2s ease' };"))).toHaveLength(1);
    expect(findInlineTransitionAll(parse('const a = <i style={{ transition: `all ${d}ms` }} />;'))).toHaveLength(1);
    expect(findInlineTransitionAll(parse("const s = { transitionProperty: 'all' };"))).toHaveLength(1);
    expect(findInlineTransitionAll(parse('const a = <i className="p-2 transition-all duration-200" />;'))).toHaveLength(1);
    expect(findInlineTransitionAll(parse("const s = { transition: 'opacity 0.2s' }; const c = 'transition-opacity';"))).toEqual([]);
  });

  it('flags zoom-locking viewport settings', () => {
    expect(findZoomLock('<meta name="viewport" content="width=device-width, user-scalable=no">')).toHaveLength(1);
    expect(findZoomLock('<meta name="viewport" content="width=device-width, maximum-scale=1.0">')).toHaveLength(1);
    expect(findZoomLock('<meta content="initial-scale=1, user-scalable=0" name="viewport" />')).toHaveLength(1);
    expect(findZoomLock('<meta name="viewport" content="width=device-width, initial-scale=1">')).toEqual([]);
    expect(findZoomLock('<meta name="viewport" content="maximum-scale=5">')).toEqual([]);
  });

  it('kit CSS keeps focus visible and names its transitions', () => {
    const found = files(path.join(ROOT, 'src'), /\.css$/).flatMap((f) =>
      findCssFocusAndTransition(readText(f)).map((x) => `${path.relative(ROOT, f)}:${x.line} ${x.selector} ${x.problem}`),
    );
    expect(found).toEqual([]);
  });

  it('kit source has no inline transition: all', () => {
    const found = files(path.join(ROOT, 'src'), /\.tsx?$/)
      .filter((f) => !/\.(test|spec)\./.test(f))
      .flatMap((f) => findInlineTransitionAll(parseFile(f, f)).map((x) => `${path.relative(ROOT, f)}:${x.line} ${x.text}`));
    expect(found).toEqual([]);
  });

  it('index.html (when present) allows zoom', () => {
    const html = path.join(ROOT, 'index.html');
    if (!fs.existsSync(html)) return;
    const found = { 'index.html::zoom-lock': findZoomLock(readText(html)).length };
    const { grew, shrank } = ratchetProblems(found, loadBaseline('focusAndTransition'));
    expect(grew, 'Remove user-scalable=no / maximum-scale=1: pinch zoom is an accessibility need. The baseline only holds old debt.').toEqual([]);
    expect(shrank, 'The zoom lock is gone: delete it from baselines/focusAndTransition.json.').toEqual([]);
  });
});
