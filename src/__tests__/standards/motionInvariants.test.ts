import { describe, it, expect } from 'vitest';
import ts from 'typescript';
import path from 'path';
import {
  getComponentAndPageFiles,
  walkAst,
  getLineNumber,
  formatViolation,
  parseSnippet,
  type ParsedSourceFile,
} from './astHelper';
import { readDir, readText } from './sourceIndex';

/**
 * PER-APP CONFIG: edit when forking the kit into an app.
 *  - CENTRALIZED_ANIMATION_MODULES: the only files allowed to hold raw stiffness/damping/mass/duration/delay numbers
 *    (suffix-matched against the repo-relative path). Add the app's own physics/config modules here.
 */
const CENTRALIZED_ANIMATION_MODULES = [
  'src/animations/pageTransitionTokens.ts',
  'src/lib/animationConfig.ts',
  'src/components/common/togglePhysics.ts',
];

/**
 * Validates that Framer Motion and custom transitions use named constants
 * from centralized animation modules rather than arbitrary inline numbers.
 */
export function findArbitraryAnimationTokens(
  sourceFile: ts.SourceFile,
  file: ParsedSourceFile | string
): string[] {
  const violations: string[] = [];
  const filePath = typeof file === 'string' ? file : file.relativePath;

  // Skip the centralized token definitions themselves
  if (CENTRALIZED_ANIMATION_MODULES.some((mod) => filePath.endsWith(mod))) {
    return violations;
  }

  walkAst(sourceFile, (node) => {
    // Check object property assignments for spring/animation parameters
    if (ts.isPropertyAssignment(node)) {
      const propName = node.name.getText(sourceFile).replace(/['"]/g, '');

      if (['stiffness', 'damping', 'mass', 'duration', 'delay'].includes(propName)) {
        if (ts.isNumericLiteral(node.initializer)) {
          const line = getLineNumber(sourceFile, node.initializer);
          violations.push(
            formatViolation(
              file,
              line,
              `Arbitrary inline animation number for "${propName}" (${node.initializer.text}). Must use named constants from centralized animation modules (e.g. TRANSITION_TIMINGS or animationConfig).`
            )
          );
        }
      }
    }
  });

  return violations;
}

const STYLES_ROOT = path.resolve(__dirname, '../../');
const ANIMATION_KEYWORDS = new Set([
  'linear', 'ease', 'ease-in', 'ease-out', 'ease-in-out', 'step-start', 'step-end', 'infinite',
  'normal', 'reverse', 'alternate', 'alternate-reverse', 'none', 'forwards', 'backwards', 'both',
  'running', 'paused', 'initial', 'inherit', 'unset',
]);

function listCssFiles(dir: string): string[] {
  return readDir(dir).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === '__tests__' || entry.name === 'node_modules' ? [] : listCssFiles(full);
    return entry.name.endsWith('.css') ? [full] : [];
  });
}

export function collectDefinedKeyframes(cssSources: string[]): Set<string> {
  const names = new Set<string>();
  for (const css of cssSources) {
    for (const [, name] of css.matchAll(/@(?:-webkit-)?keyframes\s+([A-Za-z0-9_-]+)/g)) names.add(name);
  }
  return names;
}

/** Keyframe names referenced by an `animation` shorthand or `animation-name` value. */
export function animationNamesIn(value: string): string[] {
  let flat = value;
  // Strip nested groups (var(--x, cubic-bezier(...))) from the inside out.
  while (/\([^()]*\)/.test(flat) && !/^[^(]*\(\)[^(]*$/.test(flat)) {
    const next = flat.replace(/\([^()]*\)/g, '\u0000');
    if (next === flat) break;
    flat = next;
  }
  flat = flat.split(String.fromCharCode(0)).join('()');
  return flat.split(',').flatMap((layer) =>
    layer.trim().split(/\s+/).filter((token) =>
      token &&
      !ANIMATION_KEYWORDS.has(token) &&
      !/^[\d.]+m?s$/.test(token) &&
      !/^[\d.]+$/.test(token) &&
      !token.includes('()') &&
      !token.startsWith('$')
    )
  );
}

/**
 * Detects animations that name keyframes defined nowhere. Such an animation runs
 * nothing, yet as an inline or later declaration it still replaces the shared
 * transition (page fade, entrance) the element would otherwise get, so the element
 * pops in at full strength while its screen dissolves around it.
 */
export function findUndefinedAnimationNames(
  sourceFile: ts.SourceFile,
  file: ParsedSourceFile | string,
  defined: Set<string>
): string[] {
  const violations: string[] = [];
  walkAst(sourceFile, (node) => {
    if (!ts.isPropertyAssignment(node)) return;
    const key = node.name.getText(sourceFile).replace(/['"]/g, '');
    if (key !== 'animation' && key !== 'animationName') return;
    const init = node.initializer;
    const text = ts.isStringLiteral(init) || ts.isNoSubstitutionTemplateLiteral(init)
      ? init.text
      : ts.isTemplateExpression(init) ? init.head.text : '';
    for (const name of animationNamesIn(text)) {
      if (!defined.has(name)) {
        violations.push(formatViolation(file, getLineNumber(sourceFile, node), `"${key}" references @keyframes "${name}", which no stylesheet defines. It animates nothing and overrides the shared transition this element would otherwise get.`));
      }
    }
  });
  return violations;
}

export function findUndefinedCssAnimationNames(css: string, fileName: string, defined: Set<string>): string[] {
  const violations: string[] = [];
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const [, prop, value] of clean.matchAll(/(?:^|[;{\s])(animation(?:-name)?)\s*:\s*([^;}]+)/g)) {
    for (const name of animationNamesIn(value.replace(/!important/, ''))) {
      if (!defined.has(name)) violations.push(`${fileName}: "${prop}: ${value.trim()}" references undefined @keyframes "${name}"`);
    }
  }
  return violations;
}

describe('Motion Invariants & Animation Standards', () => {
  it('enforces animation token compliance: Framer Motion and custom transitions must use centralized constants', () => {
    const componentFiles = getComponentAndPageFiles();
    const violations: string[] = [];

    for (const file of componentFiles) {
      violations.push(...findArbitraryAnimationTokens(file.sourceFile, file));
    }

    expect(
      violations,
      `Animation parameters must use centralized tokens instead of arbitrary inline numbers:\n${violations.join('\n')}`
    ).toEqual([]);
  });

  it('spin keyframes (Button loading, AppIcon spin) are defined with a reduced-motion guard', () => {
    const css = listCssFiles(STYLES_ROOT).map((f) => readText(f)).join('\n');
    expect(collectDefinedKeyframes([css]).has('spin')).toBe(true);
    expect(css).toMatch(/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[^]*@keyframes\s+spin/);
  });

  describe('Adversarial & Unit Verification (Test-the-Tests)', () => {
    it('accurately catches arbitrary inline numbers in transition configs', () => {
      const badSnippet = `
        const buttonMotion = {
          transition: { type: 'spring', stiffness: 420, damping: 26, mass: 0.8, duration: 0.3 }
        };
      `;
      const sf = parseSnippet(badSnippet, 'src/components/TestMotion.tsx');
      const violations = findArbitraryAnimationTokens(sf, 'src/components/TestMotion.tsx');
      expect(violations.length).toBe(4);
      expect(violations.some((v) => v.includes('"stiffness" (420)'))).toBe(true);
      expect(violations.some((v) => v.includes('"damping" (26)'))).toBe(true);
      expect(violations.some((v) => v.includes('"mass" (0.8)'))).toBe(true);
      expect(violations.some((v) => v.includes('"duration" (0.3)'))).toBe(true);
    });

    it('passes when centralized animation tokens are used', () => {
      const goodSnippet = `
        import { TRANSITION_TIMINGS } from '../../animations/pageTransitionTokens';
        const buttonMotion = {
          transition: {
            type: 'spring',
            stiffness: TRANSITION_TIMINGS.SPRING_STIFFNESS,
            damping: TRANSITION_TIMINGS.SPRING_DAMPING
          }
        };
      `;
      const sf = parseSnippet(goodSnippet, 'src/components/TestMotion.tsx');
      const violations = findArbitraryAnimationTokens(sf, 'src/components/TestMotion.tsx');
      expect(violations).toEqual([]);
    });

  });
  describe('Animations reference defined keyframes', () => {
    const cssFiles = listCssFiles(STYLES_ROOT);
    const defined = collectDefinedKeyframes(cssFiles.map((f) => readText(f)));

    it('every inline animation in components and pages names an existing @keyframes', () => {
      const violations = getComponentAndPageFiles().flatMap((file) => findUndefinedAnimationNames(file.sourceFile, file, defined));
      expect(violations).toEqual([]);
    });

    it('every stylesheet animation names an existing @keyframes', () => {
      const violations = cssFiles.flatMap((f) => findUndefinedCssAnimationNames(readText(f), path.relative(STYLES_ROOT, f), defined));
      expect(violations).toEqual([]);
    });

    it('catches an inline animation naming missing keyframes and passes defined ones', () => {
      const sf = parseSnippet(`
        const a = { animation: 'fadeIn 0.25s ease-out' };
        const b = { animation: 'entrance-rise 440ms cubic-bezier(0.16, 1, 0.3, 1) both' };
        const c = { animationName: \`ghostPulse\` };
        const d = { animation: 'none' };
      `, 'src/components/Fixture.tsx');
      const violations = findUndefinedAnimationNames(sf, 'src/components/Fixture.tsx', new Set(['entrance-rise']));
      expect(violations).toHaveLength(2);
      expect(violations[0]).toContain('"fadeIn"');
      expect(violations[1]).toContain('"ghostPulse"');
    });

    it('reads names out of multi-layer CSS shorthands', () => {
      expect(animationNamesIn('spin 1s linear infinite, pulse 2s var(--ease) 100ms both')).toEqual(['spin', 'pulse']);
      expect(findUndefinedCssAnimationNames('.a { animation: spin 1s linear; } .b { animation-name: gone; }', 'x.css', new Set(['spin'])))
        .toEqual(['x.css: "animation-name: gone" references undefined @keyframes "gone"']);
    });

    it('catches the Button/AppIcon regression: inline spin with no @keyframes spin defined', () => {
      const sf = parseSnippet(`const s = { animation: 'spin 0.8s linear infinite' }; const t = { animation: 'fa-spin 1s infinite linear' };`, 'src/components/Fixture.tsx');
      expect(findUndefinedAnimationNames(sf, 'src/components/Fixture.tsx', new Set())).toHaveLength(2);
      expect(findUndefinedAnimationNames(sf, 'src/components/Fixture.tsx', new Set(['spin', 'fa-spin']))).toEqual([]);
    });

  });
});
