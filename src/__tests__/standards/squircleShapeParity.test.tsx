// @vitest-environment jsdom
/// <reference types="node" />
/**
 * squircleShapeParity.test.tsx: ONE shape source for every squircle surface.
 *
 * Regression coverage for two bugs: a card that is sharper on desktop than on a phone at the same viewport
 * width (a hover/pointer media query changed its radius), and a double-layer hover glow (a smaller or sharper
 * ring painted over the rounder base).
 *
 *  (a) UA parity: the cascade-winning border-radius of each card class is identical under a simulated desktop UA
 *      and a simulated mobile UA at the same width, and base radii stay on the token scale.
 *  (b) Single hover shape: :hover/:focus/:active (and the touch hold class) keep the base radius, add no outline
 *      layer, and (for the SVG-glow card) add no CSS border/box-shadow beside the SVG path.
 *  (c) SVG == CSS: the radius the clip-path uses equals the px of the CSS radius token, and the rendered shells
 *      carry that token.
 *
 * Per-app edits: change only the CONFIG block below.
 */
import { describe, it, expect } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import fs from 'fs';
import path from 'path';
import { getSquirclePath, getSquircleGeometry } from '../../utils/squircle';
import { SUPERELLIPSE_TOKEN_SM, SUPERELLIPSE_TOKEN_MD, SUPERELLIPSE_TOKEN_LG, resolveSuperellipseRadiusPx } from '../../components/common/Superellipse';
import { GlassCard, UNIVERSAL_GLASS_STYLE } from '../../components/common/GlassCard';

// ---------------------------------------------------------------- CONFIG (edit per app)
const STYLES_DIR = path.resolve(__dirname, '../../styles');
const THEME_CSS = path.join(STYLES_DIR, 'modules/base/theme.css');
/** Card surfaces covered by the single-shape contract (CSS class selectors). Add every card class the app styles. */
const CARD_CLASSES = ['.glass-card', '.hub-card', '.home-hub-card', '.pressable-card'];
/** The card whose hover/hold glow is drawn by an SVG path; CSS must not add a second glow. */
const SVG_GLOW_CARD = '.home-hub-card';
/** State classes that count as a hover/press state besides :hover/:focus/:active. */
const HOLD_CLASS = '.is-pressed-held';
/** Token name -> the radius token it must equal in px (rendered and CSS must agree). */
const THEME_RADIUS_TOKENS = { sm: '--squircle-radius-sm', md: '--squircle-radius-md', lg: '--universal-glass-radius' } as const;
// ----------------------------------------------------------------

interface MediaEnv {
  width: number;
  hover: 'hover' | 'none';
  pointer: 'fine' | 'coarse' | 'none';
}

const DESKTOP_ENV: MediaEnv = { width: 390, hover: 'hover', pointer: 'fine' };
const MOBILE_ENV: MediaEnv = { width: 390, hover: 'none', pointer: 'coarse' };

function readAllCss(): string {
  const parts: string[] = [];
  const collect = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) collect(full);
      else if (entry.name.endsWith('.css')) parts.push(fs.readFileSync(full, 'utf-8'));
    }
  };
  collect(STYLES_DIR);
  return parts.join('\n');
}

interface MediaBlock {
  condition: string;
  body: string;
}

/** Index just past the brace that closes the block opened at `open`. */
function endOfBlock(css: string, open: number): number {
  let depth = 1;
  let i = open + 1;
  while (i < css.length && depth > 0) {
    if (css[i] === '{') depth += 1;
    else if (css[i] === '}') depth -= 1;
    i += 1;
  }
  return i;
}

/** Brace-balanced extraction of every @media block. */
export function extractMediaBlocks(css: string): MediaBlock[] {
  const blocks: MediaBlock[] = [];
  const re = /@media([^{]*)\{/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(css)) !== null) {
    const open = m.index + m[0].length - 1;
    const end = endOfBlock(css, open);
    blocks.push({ condition: (m[1] ?? '').trim(), body: css.slice(open + 1, end - 1) });
  }
  return blocks;
}

/** The stylesheet with every @media block removed (base cascade only). */
export function stripMediaBlocks(css: string): string {
  let out = '';
  let i = 0;
  while (i < css.length) {
    const at = css.indexOf('@media', i);
    if (at === -1) {
      out += css.slice(i);
      break;
    }
    out += css.slice(i, at);
    const open = css.indexOf('{', at);
    if (open === -1) break;
    i = endOfBlock(css, open);
  }
  return out;
}

function featureMatches(part: string, env: MediaEnv): boolean {
  const p = part.trim().toLowerCase();
  if (p === '' || p === 'screen' || p === 'all' || p === 'only screen') return true;
  if (p === 'print') return false;
  let m = p.match(/\(\s*(?:any-)?hover\s*:\s*(hover|none)\s*\)/);
  if (m) return env.hover === m[1];
  m = p.match(/\(\s*(?:any-)?pointer\s*:\s*(fine|coarse|none)\s*\)/);
  if (m) return env.pointer === m[1];
  m = p.match(/\(\s*max-width\s*:\s*([\d.]+)px\s*\)/);
  if (m) return env.width <= Number(m[1]);
  m = p.match(/\(\s*min-width\s*:\s*([\d.]+)px\s*\)/);
  if (m) return env.width >= Number(m[1]);
  // Unknown features apply to both simulated UAs alike, so they cannot break parity at a fixed width.
  return true;
}

/** True when a media condition applies in the given UA environment. */
export function mediaMatchesEnv(condition: string, env: MediaEnv): boolean {
  return condition.split(',').some((group) =>
    group
      .split(/\band\b/i)
      .map((s) => s.trim())
      .filter((s) => s.length > 0)
      .every((feature) => featureMatches(feature, env))
  );
}

function eachRule(chunk: string, visit: (selector: string, body: string) => void) {
  for (const m of chunk.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = (m[1] ?? '').trim();
    if (!selector.startsWith('@')) visit(selector, m[2] ?? '');
  }
}

/** True when one comma-separated selector part targets exactly the card class (not a pseudo-class or descendant). */
function partTargetsCard(part: string, cls: string): boolean {
  const p = part.trim();
  const idx = p.indexOf(cls);
  if (idx === -1) return false;
  const rest = p.slice(idx + cls.length);
  return rest === '' || rest.startsWith('.') || rest.startsWith('[') || rest.startsWith('#');
}

export function lastRadiusInBody(body: string): string | null {
  return body.match(/border-radius\s*:\s*([^;!]+)/i)?.[1]?.trim() ?? null;
}

/** Cascade-winning base border-radius for a card class (null = inherits). */
export function winningBaseRadius(chunk: string, cls: string): string | null {
  let winner: string | null = null;
  eachRule(chunk, (selector, body) => {
    if (selector.split(',').some((part) => partTargetsCard(part, cls))) {
      const radius = lastRadiusInBody(body);
      if (radius !== null) winner = radius;
    }
  });
  return winner;
}

/** Cascade-winning border-radius for a card class in a UA environment. */
export function resolveRadiusForEnv(allCss: string, cls: string, env: MediaEnv): string | null {
  let winner = winningBaseRadius(stripMediaBlocks(allCss), cls);
  for (const block of extractMediaBlocks(allCss)) {
    if (mediaMatchesEnv(block.condition, env)) {
      const radius = winningBaseRadius(block.body, cls);
      if (radius !== null) winner = radius;
    }
  }
  return winner;
}

/** State-rule bodies (:hover/:focus/:active/hold) targeting a card class. */
export function collectCardStateBodies(allCss: string, cls: string): string[] {
  const bodies: string[] = [];
  const chunks = [stripMediaBlocks(allCss), ...extractMediaBlocks(allCss).map((b) => b.body)];
  for (const chunk of chunks) {
    eachRule(chunk, (selector, body) => {
      const hit = selector.split(',').some((raw) => {
        const part = raw.trim();
        return part.includes(cls) && [':hover', ':focus-visible', ':focus', ':active', HOLD_CLASS].some((s) => part.includes(s));
      });
      if (hit) bodies.push(`${selector} { ${body} }`);
    });
  }
  return bodies;
}

/** Card-self state rules that stack a CSS border/box-shadow layer. Descendant rules (`.card:hover .pill`) are ignored. */
export function findStackedGlowRules(allCss: string, cls: string): string[] {
  const esc = cls.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const selfState = new RegExp(`^${esc}(:hover|:active|${HOLD_CLASS.replace('.', '\\.')})$`);
  return collectCardStateBodies(allCss, cls)
    .filter((rule) => rule.slice(0, rule.indexOf('{')).split(',').some((part) => selfState.test(part.trim())))
    .filter((rule) => /border-color\s*:/i.test(rule) || /(?<![-\w])border\s*:/i.test(rule) || /box-shadow\s*:/i.test(rule));
}

function themeTokenPx(token: string): number {
  const theme = fs.readFileSync(THEME_CSS, 'utf-8');
  const def = theme.match(new RegExp(`${token}:\\s*([^;]+);`));
  expect(def, `theme.css must define ${token}`).not.toBeNull();
  const value = (def?.[1] ?? '').trim();
  const alias = value.match(/^var\((--[\w-]+)\)$/);
  return alias?.[1] ? themeTokenPx(alias[1]) : Number.parseFloat(value);
}

describe('squircle single-shape parity', () => {
  describe('(a) desktop UA and mobile UA resolve the same radius at the same width', () => {
    it('resolves identical border-radius for every card class', () => {
      const css = readAllCss();
      const mismatches = CARD_CLASSES.flatMap((cls) => {
        const desktop = resolveRadiusForEnv(css, cls, DESKTOP_ENV);
        const mobile = resolveRadiusForEnv(css, cls, MOBILE_ENV);
        return desktop === mobile ? [] : [`${cls}: desktop=${desktop ?? 'inherit'} mobile=${mobile ?? 'inherit'}`];
      });
      expect(mismatches, `card radius must not change between UAs at the same width:\n${mismatches.join('\n')}`).toEqual([]);
    });

    it('keeps base card radii on the token scale (no raw px)', () => {
      const base = stripMediaBlocks(readAllCss());
      const violations = CARD_CLASSES.flatMap((cls) => {
        const radius = winningBaseRadius(base, cls);
        return radius === null || radius === 'inherit' || radius.includes('var(') ? [] : [`${cls}: raw base radius ${radius}`];
      });
      expect(violations).toEqual([]);
    });
  });

  describe('(b) hover/focus never introduces a second radius or border shape', () => {
    it('keeps the base radius (or a token, or inherit) on every card state rule', () => {
      const css = readAllCss();
      const base = stripMediaBlocks(css);
      const violations = CARD_CLASSES.flatMap((cls) => {
        const baseRadius = winningBaseRadius(base, cls);
        return collectCardStateBodies(css, cls).flatMap((rule) => {
          const radius = lastRadiusInBody(rule.slice(rule.indexOf('{') + 1));
          const ok = radius === null || radius === 'inherit' || radius.includes('var(') || radius === baseRadius;
          return ok ? [] : [`${cls}: second radius ${radius} in ${rule.slice(0, 90)}`];
        });
      });
      expect(violations).toEqual([]);
    });

    it('adds no outline layer with its own shape on card state rules', () => {
      const css = readAllCss();
      const violations = CARD_CLASSES.flatMap((cls) =>
        collectCardStateBodies(css, cls).flatMap((rule) => {
          const outline = rule.match(/outline\s*:\s*([^;!]+)/i)?.[1]?.trim();
          return outline !== undefined && outline !== 'none' ? [`${cls}: outline layer ${outline} in ${rule.slice(0, 90)}`] : [];
        })
      );
      expect(violations).toEqual([]);
    });

    it('paints the SVG-glow card hover/hold glow only through the SVG squircle path', () => {
      expect(findStackedGlowRules(readAllCss(), SVG_GLOW_CARD)).toEqual([]);
    });
  });

  describe('(c) SVG clip-path radius equals the CSS token radius', () => {
    it('resolves every squircle token to the px of its theme variable', () => {
      expect(resolveSuperellipseRadiusPx(SUPERELLIPSE_TOKEN_SM)).toBe(themeTokenPx(THEME_RADIUS_TOKENS.sm));
      expect(resolveSuperellipseRadiusPx(SUPERELLIPSE_TOKEN_MD)).toBe(themeTokenPx(THEME_RADIUS_TOKENS.md));
      expect(resolveSuperellipseRadiusPx(SUPERELLIPSE_TOKEN_LG)).toBe(themeTokenPx(THEME_RADIUS_TOKENS.lg));
    });

    it('uses the shared glass token as the single radius source', () => {
      expect(UNIVERSAL_GLASS_STYLE.borderRadius).toBe(SUPERELLIPSE_TOKEN_LG);
    });

    it('renders a glass card with the shared glass token radius', () => {
      render(<GlassCard data-testid="parity-glass">content</GlassCard>);
      expect(screen.getByTestId('parity-glass')).toHaveStyle({ borderRadius: SUPERELLIPSE_TOKEN_LG });
    });

    it('generates the SVG path from the token radius', () => {
      const startX = (px: number) => Math.round((200 - getSquircleGeometry(200, 100, px).extent) * 10000) / 10000;
      for (const token of [SUPERELLIPSE_TOKEN_LG, SUPERELLIPSE_TOKEN_MD]) {
        const px = resolveSuperellipseRadiusPx(token);
        expect(getSquirclePath(200, 100, px, 0.6).startsWith(`M ${startX(px)} 0`)).toBe(true);
      }
    });
  });

  describe('adversarial verification (test-the-tests)', () => {
    const TOKEN = 'var(--universal-glass-radius)';

    it('detects a hover-gated radius override as a UA parity break', () => {
      const css = `.exam-item-card { border-radius: ${TOKEN}; }\n@media (hover: hover) { .exam-item-card { border-radius: 8px; } }`;
      expect(resolveRadiusForEnv(css, '.exam-item-card', DESKTOP_ENV)).toBe('8px');
      expect(resolveRadiusForEnv(css, '.exam-item-card', MOBILE_ENV)).toBe(TOKEN);
    });

    it('detects pointer-gated radius overrides at the same width', () => {
      const css = `.hub-card { border-radius: ${TOKEN}; }\n@media (pointer: coarse) { .hub-card { border-radius: 12px; } }`;
      expect(resolveRadiusForEnv(css, '.hub-card', MOBILE_ENV)).toBe('12px');
      expect(resolveRadiusForEnv(css, '.hub-card', DESKTOP_ENV)).toBe(TOKEN);
    });

    it('ignores width gates that match both UAs at the same viewport width', () => {
      const css = `.hub-card { border-radius: ${TOKEN}; }\n@media (max-width: 768px) { .hub-card { color: red; } }`;
      expect(resolveRadiusForEnv(css, '.hub-card', DESKTOP_ENV)).toBe(TOKEN);
      expect(resolveRadiusForEnv(css, '.hub-card', MOBILE_ENV)).toBe(TOKEN);
    });

    it('applies width gates by simulated width, and treats comma lists as OR', () => {
      expect(mediaMatchesEnv('(max-width: 480px)', { ...MOBILE_ENV, width: 390 })).toBe(true);
      expect(mediaMatchesEnv('(max-width: 480px)', { ...MOBILE_ENV, width: 1024 })).toBe(false);
      expect(mediaMatchesEnv('(min-width: 600px) and (hover: hover), (pointer: coarse)', MOBILE_ENV)).toBe(true);
      expect(mediaMatchesEnv('print', DESKTOP_ENV)).toBe(false);
    });

    it('flags state rules that add a second radius or outline layer', () => {
      const css = `.exam-item-card { border-radius: ${TOKEN}; }\n@media (hover: hover) { .exam-item-card:hover { border-radius: 8px; outline: 2px solid red; } }`;
      const bodies = collectCardStateBodies(css, '.exam-item-card');
      expect(bodies).toHaveLength(1);
      expect(lastRadiusInBody(bodies[0] ?? '')).toBe('8px');
      expect(bodies[0]).toMatch(/outline\s*:/i);
    });

    it('flags a CSS glow stacked over the SVG path, but not a descendant rule or a base-radius hover', () => {
      const css = `.home-hub-card:hover { border-color: rgba(255, 255, 255, 0.24); }\n.home-hub-card:hover .hub-bubble { border-color: rgba(255, 255, 255, 0.28); }`;
      expect(findStackedGlowRules(css, '.home-hub-card')).toHaveLength(1);
      expect(findStackedGlowRules('.home-hub-card:hover .hub-bubble { box-shadow: none; }', '.home-hub-card')).toEqual([]);
      expect(findStackedGlowRules('.home-hub-card.is-pressed-held { box-shadow: 0 0 8px red; }', '.home-hub-card')).toHaveLength(1);
    });

    it('does not mistake a descendant or pseudo-class selector for the card base rule', () => {
      const css = `.hub-card:hover { border-radius: 4px; }\n.hub-card .inner { border-radius: 4px; }`;
      expect(winningBaseRadius(css, '.hub-card')).toBeNull();
    });
  });
});
