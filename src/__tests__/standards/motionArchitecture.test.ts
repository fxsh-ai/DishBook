/// <reference types="node" />
/**
 * motionArchitecture.test.ts: motion tokens and animation stylesheet structure.
 *
 * Deliberately NOT here (enforced by the blur-preservation standard): opacity wrappers around glass,
 * `will-change: opacity`, and `backdrop-filter: none`.
 *
 * 1. GlassCard is never nested inside BlurCrossfade (the outgoing layer's opacity would become its backdrop root).
 * 2. Entrance/exit keyframes: the layer keyframes are transform-only, the exit keyframe fades 1 to 0.
 * 3. Every `-entered` settled class clears `will-change`, so no GPU layer leaks after an animation.
 * 4. Timing and easing tokens stay in a calm range (no bounce, no sluggish or jumpy durations).
 * 5. Every stylesheet that declares keyframes also honours prefers-reduced-motion.
 *
 * Per-app edits: change only the CONFIG block below.
 * Skipped as app-specific: dead-code deletions (scroll reveal, startup helpers), exact timing values,
 * and "no inline durations" (the kit's shared components legitimately carry their own transition strings).
 */
import { describe, it, expect } from 'vitest';
import ts from 'typescript';
import path from 'path';
import { getAllSourceFiles, getLineNumber, formatViolation, parseSnippet } from './astHelper';
import { TRANSITION_TIMINGS, TRANSITION_MOTION } from '../../animations/pageTransitionTokens';
import { readDir, readText } from './sourceIndex';

// ---------------------------------------------------------------- CONFIG (edit per app)
const SRC_DIR = path.resolve(__dirname, '../..');
const STYLES_DIR = path.join(SRC_DIR, 'styles');
/** The stylesheet that holds the transition keyframes and their settled-state classes. */
const TRANSITIONS_CSS = path.join(STYLES_DIR, 'modules/animations/pageTransitions.css');
/** Keyframes that move a layer: they may animate transform only (opacity on a layer flattens glass inside it). */
const TRANSFORM_ONLY_KEYFRAMES = ['pageTransitionEnter', 'pageTransitionExit'];
/** Keyframes that dismiss: they must fade opacity from 1 (0%) to 0 (100%). */
const FADE_OUT_KEYFRAMES: string[] = [];
/** Settled classes that must reset `will-change: auto`. */
const REQUIRED_CLEANUP_CLASSES = [
  'universal-page-entered',
];
/** Wrapper component names whose subtree must not contain the crossfaded surface. */
const CROSSFADE_TAG = 'BlurCrossfade';
const GLASS_TAG = 'GlassCard';
/** Token ranges (ms / px). Widen only with a design reason (UI-ENTER-3: 90ms group stagger). */
const ENTER_MS_RANGE = [200, 500] as const;
const EXIT_MS_RANGE = [100, 300] as const;
const MAX_STAGGER_MS = 90;
const ENTRANCE_DISTANCE_PX = { desktop: [6, 16], mobile: [6, 16] } as const;
/** Duration constant that BlurCrossfade must keep inside this range. */
const TAB_CROSSFADE_FILE = path.join(SRC_DIR, 'components/motion/BlurCrossfade.tsx');
const TAB_CROSSFADE_MS_RANGE = [200, 500] as const;
// ----------------------------------------------------------------

export function findGlassCardInsideCrossfade(sourceFile: ts.SourceFile, file: string, crossfade = CROSSFADE_TAG, glass = GLASS_TAG): string[] {
  const violations: string[] = [];
  const visit = (node: ts.Node, inside: boolean) => {
    let now = inside;
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = (ts.isJsxElement(node) ? node.openingElement.tagName : node.tagName).getText(sourceFile);
      if (tag === crossfade) now = true;
      else if (inside && tag === glass) {
        violations.push(formatViolation(file, getLineNumber(sourceFile, node), `${glass} inside ${crossfade}: keep the glass outside so crossfade opacity cannot isolate its blur`));
      }
    }
    ts.forEachChild(node, (child) => visit(child, now));
  };
  visit(sourceFile, false);
  return violations;
}

/** Body of `@keyframes name { ... }` (balanced braces), or null. */
export function keyframeBody(css: string, name: string): string | null {
  const start = css.indexOf(`@keyframes ${name}`);
  if (start === -1) return null;
  const open = css.indexOf('{', start);
  let depth = 1;
  let i = open + 1;
  while (i < css.length && depth > 0) {
    if (css[i] === '{') depth++;
    else if (css[i] === '}') depth--;
    i++;
  }
  return css.slice(open, i);
}

export function findNonTransformKeyframes(css: string, names: string[]): string[] {
  const out: string[] = [];
  for (const name of names) {
    const body = keyframeBody(css, name);
    if (body === null) out.push(`@keyframes ${name} is missing`);
    else if (/opacity|filter/.test(body)) out.push(`@keyframes ${name} animates opacity/filter; a moving layer must be transform-only`);
    else if (!/transform/.test(body)) out.push(`@keyframes ${name} has no transform`);
  }
  return out;
}

export function findBadFadeOutKeyframes(css: string, names: string[]): string[] {
  const out: string[] = [];
  for (const name of names) {
    const body = keyframeBody(css, name);
    if (body === null) out.push(`@keyframes ${name} is missing`);
    else if (!/(?:0%|from)\s*\{[^}]*opacity:\s*1/.test(body) || !/(?:100%|to)\s*\{[^}]*opacity:\s*0/.test(body)) {
      out.push(`@keyframes ${name} must fade opacity 1 to 0`);
    }
  }
  return out;
}

export function findMissingWillChangeCleanup(css: string, classes: string[]): string[] {
  const out: string[] = [];
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selector: m[1] ?? '', body: m[2] ?? '' }));
  for (const cls of classes) {
    const own = rules.filter((r) => new RegExp(`\\.${cls}(?![\\w-])`).test(r.selector));
    if (own.length === 0) out.push(`.${cls} has no rule; the animation leaves its GPU layer behind`);
    else if (!own.some((r) => /will-change\s*:\s*auto/.test(r.body))) out.push(`.${cls} must set will-change: auto`);
  }
  return out;
}

export function cubicBezierOutOfRange(curve: string): boolean {
  const nums = (curve.match(/cubic-bezier\(([^)]+)\)/)?.[1] ?? '').split(',').map((n) => parseFloat(n));
  if (nums.length !== 4 || nums.some(Number.isNaN)) return true;
  return nums.some((n) => n < 0 || n > 1);
}

export function lacksReducedMotion(css: string): boolean {
  return /@keyframes\s/.test(css) && !/prefers-reduced-motion/.test(css);
}

function walkCss(dir: string, out: string[] = []): string[] {
  for (const entry of readDir(dir)) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkCss(full, out);
    else if (entry.name.endsWith('.css')) out.push(full);
  }
  return out;
}

const inRange = (n: number, [lo, hi]: readonly [number, number] | readonly number[]) => n >= (lo ?? 0) && n <= (hi ?? 0);

describe('Motion architecture: structure', () => {
  it('GlassCard is never nested inside BlurCrossfade', () => {
    const violations = getAllSourceFiles().flatMap((f) => findGlassCardInsideCrossfade(f.sourceFile, f.relativePath));
    expect(violations).toEqual([]);
  });

  it('moving-layer keyframes are transform-only', () => {
    expect(findNonTransformKeyframes(readText(TRANSITIONS_CSS), TRANSFORM_ONLY_KEYFRAMES)).toEqual([]);
  });

  it('dismiss keyframes fade opacity from 1 to 0', () => {
    expect(findBadFadeOutKeyframes(readText(TRANSITIONS_CSS), FADE_OUT_KEYFRAMES)).toEqual([]);
  });

  it('every settled class clears will-change', () => {
    expect(findMissingWillChangeCleanup(readText(TRANSITIONS_CSS), REQUIRED_CLEANUP_CLASSES)).toEqual([]);
  });

  it('every stylesheet that declares keyframes honours prefers-reduced-motion', () => {
    const missing = walkCss(STYLES_DIR).filter((f) => lacksReducedMotion(readText(f))).map((f) => path.relative(SRC_DIR, f));
    expect(missing, 'add a prefers-reduced-motion block').toEqual([]);
  });
});

describe('Motion architecture: tokens', () => {
  it('enter, exit and stagger durations stay calm', () => {
    expect(inRange(TRANSITION_TIMINGS.ENTER_MS, ENTER_MS_RANGE)).toBe(true);
    expect(inRange(TRANSITION_TIMINGS.POPUP_ENTER_MS, ENTER_MS_RANGE)).toBe(true);
    expect(inRange(TRANSITION_TIMINGS.EXIT_MS, EXIT_MS_RANGE)).toBe(true);
    expect(TRANSITION_TIMINGS.EXIT_MS).toBeLessThan(TRANSITION_TIMINGS.ENTER_MS);
    expect(TRANSITION_TIMINGS.STAGGER_MS).toBeLessThanOrEqual(MAX_STAGGER_MS);
  });

  it('every easing curve decelerates without overshoot', () => {
    const curves = readText(TRANSITIONS_CSS).match(/cubic-bezier\([^)]+\)/g) ?? [];
    expect(curves.length).toBeGreaterThan(0);
    const bad = curves.filter((curve) => cubicBezierOutOfRange(curve));
    expect(bad, 'control points outside [0,1] make the motion bounce').toEqual([]);
  });

  it('entrance travel is compact and never overshoots', () => {
    expect(inRange(TRANSITION_MOTION.ENTRANCE.DISTANCE_PX, ENTRANCE_DISTANCE_PX.desktop)).toBe(true);
    expect(inRange(TRANSITION_MOTION.ENTRANCE.DISTANCE_PX_MOBILE, ENTRANCE_DISTANCE_PX.mobile)).toBe(true);
    expect(TRANSITION_MOTION.ENTRANCE.OVERSHOOT_PX).toBe(0);
  });

  it('BlurCrossfade keeps a calibrated duration constant', () => {
    const ms = Number(readText(TAB_CROSSFADE_FILE).match(/CROSSFADE_DURATION_MS\s*=\s*(\d+)/)?.[1]);
    expect(inRange(ms, TAB_CROSSFADE_MS_RANGE)).toBe(true);
  });
});

describe('Motion architecture: detectors fail on bad input (test-the-tests)', () => {
  it('flags a GlassCard nested in BlurCrossfade, not one beside it', () => {
    const bad = parseSnippet(`export const A = () => <BlurCrossfade><div><GlassCard /></div></BlurCrossfade>;`, 'A.tsx');
    expect(findGlassCardInsideCrossfade(bad, 'A.tsx')).toHaveLength(1);
    const good = parseSnippet(`export const A = () => <GlassCard><BlurCrossfade><p>x</p></BlurCrossfade></GlassCard>;`, 'A.tsx');
    expect(findGlassCardInsideCrossfade(good, 'A.tsx')).toEqual([]);
  });

  it('flags opacity or a missing transform in a moving-layer keyframe, and a missing keyframe', () => {
    const css = '@keyframes a { 0% { opacity: 0; transform: none; } 100% { transform: none; } } @keyframes b { 0% { color: red; } }';
    expect(findNonTransformKeyframes(css, ['a', 'b', 'c'])).toHaveLength(3);
    expect(findNonTransformKeyframes('@keyframes a { 0% { transform: scale(0.9); } 100% { transform: none; } }', ['a'])).toEqual([]);
  });

  it('flags a dismiss keyframe that does not fade 1 to 0', () => {
    expect(findBadFadeOutKeyframes('@keyframes x { 0% { opacity: 0; } 100% { opacity: 1; } }', ['x'])).toHaveLength(1);
    expect(findBadFadeOutKeyframes('@keyframes x { 0% { opacity: 1; } 100% { opacity: 0; } }', ['x'])).toEqual([]);
    expect(findBadFadeOutKeyframes('', ['x'])).toHaveLength(1);
  });

  it('flags a settled class without a will-change reset', () => {
    expect(findMissingWillChangeCleanup('.a-entered { transform: none; }', ['a-entered'])).toHaveLength(1);
    expect(findMissingWillChangeCleanup('', ['a-entered'])).toHaveLength(1);
    expect(findMissingWillChangeCleanup('.a-entered { will-change: auto; }', ['a-entered'])).toEqual([]);
  });

  it('flags bouncy curves and stylesheets without reduced-motion', () => {
    expect(cubicBezierOutOfRange('cubic-bezier(0.34, 1.56, 0.64, 1)')).toBe(true);
    expect(cubicBezierOutOfRange('cubic-bezier(0.22, 1, 0.36, 1)')).toBe(false);
    expect(lacksReducedMotion('@keyframes a { to { opacity: 1; } }')).toBe(true);
    expect(lacksReducedMotion('@keyframes a { to { opacity: 1; } } @media (prefers-reduced-motion: reduce) { }')).toBe(false);
    expect(lacksReducedMotion('.a { color: red; }')).toBe(false);
  });
});
