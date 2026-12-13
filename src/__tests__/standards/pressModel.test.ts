/// <reference types="node" />
/**
 * pressModel.test.ts: structural guard for the single press model.
 * Press is a scale to 0.97 defined once in styles/modules/core/press.css.
 * No border glow, no translateY on press, no JS press scale.
 */
import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { readDir, readText } from './sourceIndex';

const SRC_DIR = path.resolve(__dirname, '../..');
const STYLES_DIR = path.join(SRC_DIR, 'styles');
const PRESS_CSS = path.join(STYLES_DIR, 'modules/core/press.css');

function walk(dir: string, exts: string[], out: string[] = []): string[] {
  for (const entry of readDir(dir)) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '__tests__') continue;
      walk(full, exts, out);
    } else if (exts.some((e) => entry.name.endsWith(e))) out.push(full);
  }
  return out;
}

const stripComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '');

/** Flat rule list (selector, body) with at-rule wrappers unwrapped. */
export function collectRules(css: string): { selector: string; body: string }[] {
  const rules: { selector: string; body: string }[] = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m: RegExpExecArray | null;
  const clean = stripComments(css);
  while ((m = re.exec(clean))) {
    const selector = m[1].trim().replace(/^@[^{]*\{\s*/, '');
    rules.push({ selector, body: m[2] });
  }
  return rules;
}

/** Rules whose selector contains :active and whose body moves the element vertically. */
export function findActiveTranslateViolations(css: string): string[] {
  return collectRules(css)
    .filter((r) => /:active/.test(r.selector))
    .filter((r) => /translate(?:Y|3d)?\s*\(/i.test(r.body) || /\btranslate\s*:/i.test(r.body))
    .map((r) => r.selector);
}

const cssFiles = () => walk(STYLES_DIR, ['.css']);

describe('single press model', () => {
  it('has no glow-burst / glow-orbit anywhere in CSS, TSX or TS source', () => {
    const offenders = walk(SRC_DIR, ['.css', '.ts', '.tsx'])
      .filter((f) => !f.includes('__tests__'))
      .filter((f) => /glow-burst|glow-orbit|isButtonGlowEnabled|btn-glow|glowTier/.test(readText(f)))
      .map((f) => path.relative(SRC_DIR, f));
    expect(offenders).toEqual([]);
  });

  it('has no translate inside any :active rule', () => {
    const offenders = cssFiles().flatMap((f) =>
      findActiveTranslateViolations(readText(f)).map((s) => `${path.relative(SRC_DIR, f)}: ${s}`),
    );
    expect(offenders).toEqual([]);
  });

  it('defines the press once: scale 0.97, 90ms down, 200ms overshoot release', () => {
    const css = stripComments(readText(PRESS_CSS));
    expect(css).toMatch(/--press-scale-value:\s*0\.97/);
    expect(css).toMatch(/--press-down-transition:\s*transform 90ms cubic-bezier\(0\.25,\s*1,\s*0\.5,\s*1\)/);
    expect(css).toMatch(/--press-up-transition:\s*transform 200ms cubic-bezier\(0\.34,\s*1\.36,\s*0\.64,\s*1\)/);
    const active = collectRules(css).filter((r) => /:active/.test(r.selector) && /scale\(var\(--press-scale-value\)\)/.test(r.body));
    expect(active.length).toBeGreaterThan(0);
  });

  it('gates hover to fine hover pointers and disables press on disabled controls', () => {
    const css = stripComments(readText(PRESS_CSS));
    const hoverBlock = css.slice(css.indexOf('@media (hover: hover) and (pointer: fine)'));
    expect(hoverBlock).toContain('var(--universal-glass-bg-hover)');
    expect(css).toMatch(/:disabled[\s\S]*opacity:\s*0\.45/);
    expect(css).toMatch(/prefers-reduced-motion: reduce[\s\S]*transform:\s*none\s*!important/);
  });

  it('keeps press timing out of other stylesheets and inline styles', () => {
    const redefiners = cssFiles()
      .filter((f) => f !== PRESS_CSS)
      .filter((f) => /--press-(down|up)-transition\s*:|--press-scale-value\s*:/.test(readText(f)))
      .map((f) => path.relative(SRC_DIR, f));
    expect(redefiners).toEqual([]);
    const jsPress = ['components', 'pages']
      .map((d) => path.join(SRC_DIR, d))
      .filter((d) => fs.existsSync(d))
      .flatMap((d) => walk(d, ['.tsx']))
      .filter((f) => /whileTap\s*=\s*\{\{[^}]*scale/.test(readText(f)))
      .map((f) => path.relative(SRC_DIR, f));
    expect(jsPress).toEqual([]);
  });

  describe('detector', () => {
    it('flags translateY inside :active and ignores resting rules', () => {
      expect(findActiveTranslateViolations('.a:active{transform:translateY(1px)}')).toEqual(['.a:active']);
      expect(findActiveTranslateViolations('.a:active{transform:scale(.97)} .b{transform:translateY(2px)}')).toEqual([]);
    });
  });
});
