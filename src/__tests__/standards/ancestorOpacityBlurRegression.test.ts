/// <reference types="node" />
/**
 * ancestorOpacityBlurRegression.test.ts: no opacity keyframe runs on an ancestor of glass.
 *
 * Opacity animated on an ancestor of a backdrop-filter element makes that ancestor the backdrop root, so the
 * descendant blur drops out for the whole animation. Fades must ride on the glass element itself (composites the
 * already-blurred result) or on inner leaf content. The detector is verified on synthetic CSS, then run over
 * every stylesheet in the app.
 *
 * Per-app edits: change only the CONFIG block below.
 */
import { describe, it, expect } from 'vitest';
import path from 'path';
import { readDir, readText } from './sourceIndex';

// ---------------------------------------------------------------- CONFIG (edit per app)
const STYLES_DIR = path.resolve(__dirname, '../../styles');
/**
 * Class names (no dot) known to wrap glass: page layers, crossfade layers, slide/scale transition wrappers.
 * Add every wrapper class the app animates that can hold a glass surface. Popup lifecycle classes are left out
 * on purpose when they land on the glass card itself (opacity on the filtered element is safe).
 */
export const ANCESTOR_GLASS_WRAPPERS = [
  'universal-page-enter',
  'universal-page-exit',
  'transition-anim-page-entering',
  'transition-anim-page-exiting',
  'transition-anim-slide-fade-entering',
  'transition-anim-slide-fade-exiting',
  'transition-anim-scale-fade-exiting',
  'page-transition-layer',
  'tab-crossfade-incoming',
  'tab-crossfade-outgoing',
  'tab-crossfade-layer',
];
/** A selector whose last compound matches this IS the glass element (or sits on it), so opacity there is safe. */
const GLASS_SUBJECT_REGEX = /\.(glass-card|glass-surface|glass-panel)\b/;
/** Subjects that provably hold no glass inside (so they cannot be a backdrop root over glass). */
const NO_GLASS_INSIDE_REGEXES = [/:not\(:has\((\*|[^)]*\.glass-card[^)]*)\)\)/, /^\[data-page-fade\]$/];
// ----------------------------------------------------------------

/** Extract `@keyframes <name> { ... }` body with balanced-brace matching. */
export function extractKeyframeBody(content: string, name: string): string | null {
  const idx = content.indexOf(`@keyframes ${name}`);
  if (idx === -1) return null;
  const braceStart = content.indexOf('{', idx);
  if (braceStart === -1) return null;
  let depth = 1;
  let i = braceStart + 1;
  while (i < content.length && depth > 0) {
    if (content[i] === '{') depth++;
    else if (content[i] === '}') depth--;
    i++;
  }
  return content.slice(braceStart, i);
}

/** Names of keyframes whose body animates `opacity:`. */
export function findOpacityKeyframes(content: string): Set<string> {
  const names = new Set<string>();
  for (const match of content.matchAll(/@keyframes\s+([\w-]+)/g)) {
    const name = match[1] ?? '';
    const body = extractKeyframeBody(content, name);
    if (body && /opacity\s*:/i.test(body)) names.add(name);
  }
  return names;
}

/**
 * Flags rules where an opacity-animating keyframe runs on a known ancestor of glass.
 * Safe: opacity targeting the glass element itself (`.page .glass-card`), its inner content (`.glass-card > *`),
 * or a subject proven to hold no glass.
 */
export function scanCssTextForAncestorOpacityOverGlass(content: string, fileName: string, wrappers: string[] = ANCESTOR_GLASS_WRAPPERS): string[] {
  const violations: string[] = [];
  const opacityKeyframes = findOpacityKeyframes(content);
  if (opacityKeyframes.size === 0) return violations;

  for (const match of content.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    const selector = (match[1] ?? '').trim();
    const body = match[2] ?? '';
    if (selector.startsWith('@')) continue;

    const animRefs = [...body.matchAll(/\banimation(?:-name)?\s*:\s*([^;]+)/gi)]
      .flatMap((m) => (m[1] ?? '').split(/[\s,]+/))
      .filter((token) => opacityKeyframes.has(token));
    if (animRefs.length === 0) continue;

    let safe = false;
    let wrapper = '';
    for (const part of selector.split(',')) {
      const trimmed = part.trim();
      const subject = trimmed.split(/[\s>+~]+/).filter(Boolean).pop() ?? '';
      if (NO_GLASS_INSIDE_REGEXES.some((re) => re.test(subject)) || GLASS_SUBJECT_REGEX.test(subject) || (GLASS_SUBJECT_REGEX.test(trimmed) && subject === '*')) {
        safe = true;
        break;
      }
      for (const w of wrappers) if (trimmed.includes(`.${w}`)) wrapper = `.${w}`;
    }
    if (safe || !wrapper) continue;
    violations.push(
      `${fileName}: "${selector.replace(/\s+/g, ' ')}" runs opacity keyframe(s) ${animRefs.join(', ')} on glass ancestor ${wrapper}. ` +
        'Opacity on an ancestor isolates the backdrop root and kills descendant blur; fade the glass element or its inner content instead.'
    );
  }
  return violations;
}

function walkCss(dir: string, out: string[] = []): string[] {
  for (const entry of readDir(dir)) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkCss(full, out);
    else if (entry.name.endsWith('.css')) out.push(full);
  }
  return out;
}

describe('Ancestor opacity over glass: detector verification (synthetic CSS)', () => {
  it('flags an opacity keyframe on a glass ancestor wrapper', () => {
    const css = '@keyframes badWrapFade { 0% { opacity: 0; } 100% { opacity: 1; } } .universal-page-exit { animation: badWrapFade 220ms both; }';
    const v = scanCssTextForAncestorOpacityOverGlass(css, 'test.css');
    expect(v).toHaveLength(1);
    expect(v[0]).toContain('glass ancestor .universal-page-exit');
  });

  it('flags a crossfade layer fading over glass, via animation-name too', () => {
    const css = '@keyframes tabOut { 0% { opacity: 1; } 100% { opacity: 0; } } .tab-crossfade-outgoing { animation-name: tabOut; }';
    const v = scanCssTextForAncestorOpacityOverGlass(css, 'test.css');
    expect(v).toHaveLength(1);
    expect(v[0]).toContain('tabOut');
  });

  it('flags a wrapper listed among safe-looking selectors, and a configured custom wrapper', () => {
    const keyframes = '@keyframes f { 0% { opacity: 0; } 100% { opacity: 1; } }';
    expect(scanCssTextForAncestorOpacityOverGlass(`${keyframes} .universal-page-exit .btn, .universal-page-exit { animation: f 200ms both; }`, 't.css')).toHaveLength(1);
    expect(scanCssTextForAncestorOpacityOverGlass(`${keyframes} .my-wrapper { animation: f 1s both; }`, 't.css', ['my-wrapper'])).toHaveLength(1);
    expect(scanCssTextForAncestorOpacityOverGlass(`${keyframes} .my-wrapper { animation: f 1s both; }`, 't.css')).toEqual([]);
  });

  it('passes a fade on a subject guarded to hold no glass', () => {
    const css = '@keyframes f { 0% { opacity: 0; } 100% { opacity: 1; } } .universal-page-exit .btn:not(:has(.glass-card, .btn)), .universal-page-exit *:not(:has(*)) { animation: f 200ms both; }';
    expect(scanCssTextForAncestorOpacityOverGlass(css, 'test.css')).toEqual([]);
  });

  it('passes a fade on the glass element itself and on its inner content', () => {
    const keyframes = '@keyframes f { 0% { opacity: 0; } 100% { opacity: 1; } }';
    expect(scanCssTextForAncestorOpacityOverGlass(`${keyframes} .universal-page-enter .glass-card { animation: f 480ms backwards; }`, 't.css')).toEqual([]);
    expect(scanCssTextForAncestorOpacityOverGlass(`${keyframes} .tab-crossfade-layer .glass-card > * { animation: f 440ms backwards; }`, 't.css')).toEqual([]);
  });

  it('passes transform-only keyframes on glass ancestor wrappers', () => {
    const css = '@keyframes pan { 0% { transform: translate3d(0, 14px, 0); } 100% { transform: none; } } .universal-page-enter { animation: pan 480ms both; }';
    expect(scanCssTextForAncestorOpacityOverGlass(css, 'test.css')).toEqual([]);
  });

  it('extracts balanced keyframe bodies and lists opacity keyframes', () => {
    const css = '@keyframes a { 0% { opacity: 0; } 100% { opacity: 1; } } @keyframes b { to { transform: none; } }';
    expect(extractKeyframeBody(css, 'a')).toContain('opacity: 1');
    expect(extractKeyframeBody(css, 'a')).not.toContain('transform');
    expect(extractKeyframeBody(css, 'missing')).toBeNull();
    expect([...findOpacityKeyframes(css)]).toEqual(['a']);
  });
});

describe('Ancestor opacity over glass: production stylesheets', () => {
  it('no stylesheet runs an opacity keyframe on a configured glass ancestor wrapper', () => {
    const files = walkCss(STYLES_DIR);
    expect(files.length).toBeGreaterThan(0);
    const violations = files.flatMap((f) => scanCssTextForAncestorOpacityOverGlass(readText(f), path.relative(STYLES_DIR, f)));
    expect(violations, `Ancestor-opacity-over-glass violations:\n${violations.join('\n')}`).toEqual([]);
  });
});
