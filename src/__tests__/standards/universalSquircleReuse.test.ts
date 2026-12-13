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
import {
  Superellipse as Squircle,
  SUPERELLIPSE_TOKEN_SM,
  SUPERELLIPSE_TOKEN_MD,
  SUPERELLIPSE_TOKEN_LG,
  resolveSuperellipseRadiusPx,
} from '../../components/common/Superellipse';
import { Container } from '../../components/common/Container';
import { Button } from '../../components/common/Button';
import { GlassCard } from '../../components/common/GlassCard';
import { Superellipse } from '../../components/common/Superellipse';
import { getContinuousSquirclePath, hasStraightParallelEdges } from '../../utils/superellipse';
import { getNestedSquircleRadius } from '../../utils/squircle';
import { readDir, readText } from './sourceIndex';

/**
 * PER-APP CONFIG: edit when forking the kit into an app.
 *  - CIRCULAR_BUTTON_COMPONENT: path (relative to src/) of the app's circular icon-button component.
 */
const CIRCULAR_BUTTON_COMPONENT = 'components/common/IconButton.tsx';

/**
 * Valid allowed borderRadius values:
 * 1. Design tokens (var(--r-control|card|sheet), var(--squircle-radius-*), var(--universal-glass-radius*))
 * 2. True mathematical circles (50%)
 * 3. (pill px values such as 9999px are BANNED, matching the designSystem rule: use 50% or a token)
 * 4. Hairline progress tracks / indicators (<= 4px)
 * 5. Natural sharp corners / resets (0, 0px, inherit)
 */
export function isAllowedSquircleRadius(radiusStr: string): boolean {
  const val = radiusStr.replace(/\s*!important/g, '').trim();
  if (
    val === '50%' ||
    val === '0' ||
    val === '0px' ||
    val === '1px' ||
    val === '2px' ||
    val === '3px' ||
    val === '4px' ||
    val === 'inherit' ||
    val.includes('var(--squircle-radius') ||
    val.includes('var(--universal-glass-radius') ||
    val.includes('var(--r-')
  ) {
    return true;
  }
  return false;
}

/**
 * AST detector scanning component files for ad-hoc raw borderRadius literals
 * that should be using the reusable squircle tokens or squircle components.
 */
export function findRawBorderRadiusViolations(
  sourceFile: ts.SourceFile,
  file: ParsedSourceFile | string
): string[] {
  const violations: string[] = [];

  walkAst(sourceFile, (node) => {
    if (ts.isPropertyAssignment(node)) {
      const propName = node.name.getText(sourceFile).replace(/['"]/g, '');
      if (propName === 'borderRadius') {
        const init = node.initializer;
        if (ts.isStringLiteral(init) || ts.isNoSubstitutionTemplateLiteral(init)) {
          const rawVal = init.text;
          if (!isAllowedSquircleRadius(rawVal)) {
            const line = getLineNumber(sourceFile, node);
            violations.push(
              formatViolation(
                file,
                line,
                `Ad-hoc raw borderRadius: "${rawVal}". Elements must use reusable squircle tokens (var(--squircle-radius-*), var(--universal-glass-radius)) or reusable squircle primitives (<Squircle>, <Container>, <Button>, <GlassCard>).`
              )
            );
          }
        }
      }
    }
  });

  return violations;
}

/** Rule 2 (Text Alignment Rule): a button with readable text must not be styled as a 50% circle. */
export function findTextCircleButtons(
  sourceFile: ts.SourceFile,
  file: ParsedSourceFile | string
): string[] {
  const out: string[] = [];
  walkAst(sourceFile, (node) => {
    if (!ts.isJsxElement(node)) return;
    const tagName = node.openingElement.tagName.getText(sourceFile);
    if (tagName !== 'button' && tagName !== 'Button') return;
    const isCircle = node.openingElement.attributes.properties.some((attr) => {
      if (!ts.isJsxAttribute(attr) || attr.name.getText(sourceFile) !== 'style') return false;
      const styleTxt = attr.initializer?.getText(sourceFile) || '';
      return styleTxt.includes("'50%'") || styleTxt.includes('"50%"');
    });
    if (!isCircle) return;
    const hasReadableText = node.children.some(
      (child) => ts.isJsxText(child) && child.text.trim().length > 1
    );
    if (hasReadableText) {
      out.push(
        formatViolation(
          file,
          getLineNumber(sourceFile, node),
          'Rule 2 (Text Alignment Rule) violated: Text button is styled as circle (50%). Text buttons must be squircle or capsule.'
        )
      );
    }
  });
  return out;
}

describe('Universal Squircle Reuse & Superellipse Standards', () => {
  describe('Canonical Reusable Squircle Primitives', () => {
    it('exports all canonical reusable squircle components', () => {
      expect(['function', 'object']).toContain(typeof Squircle);
      expect(['function', 'object']).toContain(typeof Container);
      expect(['function', 'object']).toContain(typeof Button);
      expect(['function', 'object']).toContain(typeof GlassCard);
      expect(['function', 'object']).toContain(typeof Superellipse);
    });

    it('resolves standard squircle radius tokens to consistent pixel fallbacks', () => {
      expect(resolveSuperellipseRadiusPx(SUPERELLIPSE_TOKEN_SM)).toBe(14);
      expect(resolveSuperellipseRadiusPx(SUPERELLIPSE_TOKEN_MD)).toBe(14);
      expect(resolveSuperellipseRadiusPx(SUPERELLIPSE_TOKEN_LG)).toBe(28);
    });

    it('generates G2 continuous squircle paths with straight parallel edges', () => {
      const path1 = getContinuousSquirclePath(200, 80, 14, 0, 0, 0.6);
      expect(path1.startsWith('M')).toBe(true);
      expect(path1.endsWith('Z')).toBe(true);
      expect(hasStraightParallelEdges(path1)).toBe(true);
      expect(path1).toContain('L ');
    });

    it('calculates concentric nested squircle radii for borders and inner surfaces', () => {
      const outerR = 14;
      const strokeWidth = 1.5;
      const innerR = getNestedSquircleRadius(outerR, strokeWidth / 2);
      expect(innerR).toBe(13.25);
    });
  });

  describe('AST Conformance: Reusable Tokens & Squircle Components', () => {
    it('enforces that components and pages do not use raw ad-hoc borderRadius literals', () => {
      const strictViolations = getComponentAndPageFiles().flatMap((file) =>
        findRawBorderRadiusViolations(file.sourceFile, file)
      );

      expect(
        strictViolations,
        `Surfaces must use reusable squircle tokens or squircle components:\n${strictViolations.join('\n')}`
      ).toEqual([]);
    });

    it('enforces Rule 1 & Rule 2: Interactive text buttons must be squircle/capsule, never circles (50%)', () => {
      const textButtonsAsCircles = getComponentAndPageFiles().flatMap((file) =>
        findTextCircleButtons(file.sourceFile, file)
      );
      expect(textButtonsAsCircles).toEqual([]);
    });

    it('enforces Rule 3 (Hierarchy & Focus Rule): Circular action buttons and utility icons use true 50% circle geometry', () => {
      const circularBtnPath = path.resolve(__dirname, '../..', CIRCULAR_BUTTON_COMPONENT);
      const content = readText(circularBtnPath);
      expect(content).toContain('icon-btn');
      const controlsCss = readText(path.resolve(__dirname, '../../styles/modules/controls.css'));
      expect(controlsCss).toMatch(/\.icon-btn\s*\{[^}]*border-radius:\s*50%/);
    });

    it('enforces CSS stylesheets use squircle tokens or valid circles instead of raw pixel numbers', () => {
      const cssDir = path.resolve(__dirname, '../../styles/modules');
      const rawCssRadii: string[] = [];

      function walkCss(dir: string) {
        const entries = readDir(dir);
        for (const entry of entries) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            walkCss(full);
          } else if (entry.name.endsWith('.css') && !entry.name.includes('animations')) {
            const css = readText(full);
            const lines = css.split('\n');
            lines.forEach((l, idx) => {
              if (l.includes('border-radius:')) {
                const match = l.match(/border-radius:\s*([^;]+);/);
                if (match) {
                  const val = match[1].trim();
                  if (!isAllowedSquircleRadius(val)) {
                    rawCssRadii.push(`${path.relative(process.cwd(), full)}:${idx + 1}: border-radius: ${val}`);
                  }
                }
              }
            });
          }
        }
      }

      walkCss(cssDir);

      expect(
        rawCssRadii,
        `CSS stylesheets must use squircle tokens (--squircle-radius-*, --universal-glass-radius) or 50%:\n${rawCssRadii.join('\n')}`
      ).toEqual([]);
    });
  });

  describe('Adversarial & Unit Verification (Test-the-Tests)', () => {
    it('catches pill px radii (9999px) as ad-hoc violations', () => {
      const source = parseSnippet(`export const P = () => <div style={{ borderRadius: '9999px' }}>Pill</div>;`);
      const violations = findRawBorderRadiusViolations(source, 'Pill.tsx');
      expect(violations.length).toBe(1);
      expect(violations[0]).toContain('9999px');
    });

    it('catches a text Button styled as a 50% circle', () => {
      const source = parseSnippet(`export const C = () => <Button style={{ borderRadius: '50%' }}>Save changes</Button>;`);
      expect(findTextCircleButtons(source, 'C.tsx').length).toBe(1);
      const ok = parseSnippet(`export const C = () => <Button style={{ borderRadius: '50%' }}><Icon /></Button>;`);
      expect(findTextCircleButtons(ok, 'C.tsx')).toEqual([]);
    });

    it('accurately catches ad-hoc raw borderRadius literals', () => {
      const badSnippet = `
        export function BadCard() {
          return <div style={{ borderRadius: '16px', background: 'rgba(255,255,255,0.05)' }}>Bad Card</div>;
        }
      `;
      const source = parseSnippet(badSnippet);
      const violations = findRawBorderRadiusViolations(source, 'BadCard.tsx');
      expect(violations.length).toBe(1);
      expect(violations[0]).toContain('Ad-hoc raw borderRadius: "16px"');
    });

    it('passes cleanly when reusable squircle tokens or valid circles are used', () => {
      const goodSnippet = `
        export function GoodCard() {
          return (
            <div style={{ borderRadius: 'var(--squircle-radius-sm, 10px)' }}>
              <span style={{ borderRadius: '50%' }}>Circle</span>
              <div style={{ borderRadius: 'var(--universal-glass-radius, 20px)' }}>Glass</div>
            </div>
          );
        }
      `;
      const source = parseSnippet(goodSnippet);
      const violations = findRawBorderRadiusViolations(source, 'GoodCard.tsx');
      expect(violations).toEqual([]);
    });

    it('validates allowed squircle radius values correctly', () => {
      expect(isAllowedSquircleRadius('var(--squircle-radius-sm, 10px)')).toBe(true);
      expect(isAllowedSquircleRadius('var(--universal-glass-radius, 20px)')).toBe(true);
      expect(isAllowedSquircleRadius('50%')).toBe(true);
      expect(isAllowedSquircleRadius('9999px')).toBe(false);
      expect(isAllowedSquircleRadius('999px')).toBe(false);
      expect(isAllowedSquircleRadius('0')).toBe(true);
      expect(isAllowedSquircleRadius('14px')).toBe(false);
      expect(isAllowedSquircleRadius('22px')).toBe(false);
    });
  });
});
