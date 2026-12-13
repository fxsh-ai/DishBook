/// <reference types="node" />
/**
 * tabBarReuse.test.ts — Structural guard for UI-NAV-1.
 *
 * Enforces that no component or page file outside `components/navigation/Tabs*` renders
 * `role="tablist"` navigation markup, hand-rolled `<nav>` tab items, or a duplicate
 * sliding glass lens implementation.
 */
import { describe, it, expect } from 'vitest';
import ts from 'typescript';
import {
  getComponentAndPageFiles,
  walkAst,
  getLineNumber,
  formatViolation,
  parseSnippet,
  type ParsedSourceFile,
} from './astHelper';

const TAB_BAR_OWNER_RE = /(?:^|\/)components\/navigation\/Tabs[^/]*\.tsx$/;
const SEGMENTED_TOGGLE_OWNER_RE = /(?:^|\/)components\/common\/SegmentedToggle[^/]*\.tsx$/;

const DUPLICATE_LENS_MARKERS = ['kit-tabbar__lens', 'tab-bar-lens', 'UI.tabBar', 'data-ui="tab-bar"'];

function toRelativePath(file: ParsedSourceFile | string): string {
  return typeof file === 'string' ? file.replace(/\\/g, '/') : file.relativePath.replace(/\\/g, '/');
}

function getOpening(node: ts.JsxElement | ts.JsxSelfClosingElement): ts.JsxOpeningLikeElement {
  return ts.isJsxElement(node) ? node.openingElement : node;
}

function readStringAttr(node: ts.JsxElement | ts.JsxSelfClosingElement, name: string, sf: ts.SourceFile): string | undefined {
  for (const attr of getOpening(node).attributes.properties) {
    if (!ts.isJsxAttribute(attr) || attr.name.getText(sf) !== name || !attr.initializer) continue;
    if (ts.isStringLiteral(attr.initializer)) return attr.initializer.text;
    if (ts.isJsxExpression(attr.initializer) && attr.initializer.expression) {
      const expr = attr.initializer.expression;
      if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) return expr.text;
    }
  }
  return undefined;
}

function readInlineStyleProps(node: ts.JsxElement | ts.JsxSelfClosingElement, sf: ts.SourceFile): Record<string, string> {
  const styles: Record<string, string> = {};
  for (const attr of getOpening(node).attributes.properties) {
    if (!ts.isJsxAttribute(attr) || attr.name.getText(sf) !== 'style') continue;
    const expr = attr.initializer && ts.isJsxExpression(attr.initializer) ? attr.initializer.expression : undefined;
    if (!expr || !ts.isObjectLiteralExpression(expr)) continue;
    for (const prop of expr.properties) {
      if (!ts.isPropertyAssignment(prop)) continue;
      const key = prop.name.getText(sf).replace(/['"]/g, '');
      const init = prop.initializer;
      styles[key] =
        ts.isStringLiteral(init) || ts.isNoSubstitutionTemplateLiteral(init) || ts.isNumericLiteral(init)
          ? init.text
          : init.getText(sf);
    }
  }
  return styles;
}

function hasNavAncestor(node: ts.Node, sf: ts.SourceFile): boolean {
  for (let p = node.parent; p; p = p.parent) {
    if (ts.isJsxElement(p)) {
      const tag = p.openingElement.tagName.getText(sf);
      if (tag === 'nav' || tag === 'motion.nav') return true;
    }
  }
  return false;
}

/**
 * Finds UI-NAV-1 violations in one source file:
 * 1. `role="tablist"` nav markup (or hand-rolled tablist outside canonical primitives).
 * 2. `<nav>` elements rendering direct tab items (`role="tab"`, `NavLink`).
 * 3. Duplicate sliding glass lens markup, classes, or inline animated capsule lenses.
 */
export function findTabBarReuseViolations(
  sourceFile: ts.SourceFile,
  file: ParsedSourceFile | string,
): string[] {
  const relPath = toRelativePath(file);
  if (TAB_BAR_OWNER_RE.test(relPath) || relPath.includes('__tests__')) {
    return [];
  }

  const isSegmentedToggle = SEGMENTED_TOGGLE_OWNER_RE.test(relPath);
  const violations: string[] = [];
  const text = sourceFile.text;

  for (const marker of DUPLICATE_LENS_MARKERS) {
    const idx = text.indexOf(marker);
    if (idx !== -1) {
      const line = sourceFile.getLineAndCharacterOfPosition(idx).line + 1;
      violations.push(
        formatViolation(
          file,
          line,
          `Duplicate tab indicator/identity markup ("${marker}") outside components/navigation/Tabs*. Compose <Tabs> instead (UI-NAV-1).`,
        ),
      );
    }
  }

  walkAst(sourceFile, (node) => {
    if (!ts.isJsxElement(node) && !ts.isJsxSelfClosingElement(node)) return;

    const tag = getOpening(node).tagName.getText(sourceFile);
    const role = readStringAttr(node, 'role', sourceFile);
    const inNav = tag === 'nav' || tag === 'motion.nav' || hasNavAncestor(node, sourceFile);

    // 1. role="tablist" inside nav markup, or anywhere outside Tabs / SegmentedToggle.
    if (role === 'tablist' && (inNav || !isSegmentedToggle)) {
      violations.push(
        formatViolation(
          file,
          getLineNumber(sourceFile, node),
          `Hand-rolled role="tablist" markup outside components/navigation/Tabs*. Use the shared <Tabs> component (UI-NAV-1).`,
        ),
      );
      return;
    }

    // 2. Hand-rolled tab items directly inside <nav> (e.g., <nav><button role="tab"> or <nav><NavLink>).
    if (inNav && (role === 'tab' || tag === 'NavLink')) {
      violations.push(
        formatViolation(
          file,
          getLineNumber(sourceFile, node),
          `Hand-rolled nav tab item (<${tag}>) inside <nav>. Render the shared <Tabs> component instead (UI-NAV-1).`,
        ),
      );
      return;
    }

    // 3. Duplicate inline sliding lens implementation outside Tabs / SegmentedToggle.
    if (!isSegmentedToggle) {
      const styles = readInlineStyleProps(node, sourceFile);
      const isAbsolute = styles.position === 'absolute';
      const hasTransition = Boolean(styles.transition);
      const hasPositionAnim = Boolean(styles.left || styles.right || styles.transform || styles.translateX);
      const hasCapsuleRadius = Boolean(
        styles.borderRadius &&
          (styles.borderRadius.includes('--r-capsule') ||
            styles.borderRadius.includes('9999px') ||
            styles.borderRadius.includes('999px') ||
            styles.borderRadius.includes('var(--squircle')),
      );

      if (isAbsolute && hasTransition && hasPositionAnim && hasCapsuleRadius) {
        violations.push(
          formatViolation(
            file,
            getLineNumber(sourceFile, node),
            `Duplicate sliding glass lens implementation detected. Use the shared <Tabs> component (UI-NAV-1).`,
          ),
        );
      }
    }
  });

  return violations;
}

describe('TabBar reuse standards (UI-NAV-1)', () => {
  it('enforces that no component or page outside components/navigation/Tabs* renders role="tablist" nav markup or a duplicate lens (UI-NAV-1)', () => {
    const files = getComponentAndPageFiles();
    const violations: string[] = [];

    for (const file of files) {
      violations.push(...findTabBarReuseViolations(file.sourceFile, file));
    }

    expect(
      violations,
      `Navigation tab bars must use the shared kit <Tabs> (UI-NAV-1):\n${violations.join('\n')}`,
    ).toEqual([]);
  });

  describe('detectors fail on bad input (test-the-tests)', () => {
    it('flags role="tablist" nav markup outside components/navigation/Tabs*', () => {
      const badNav = parseSnippet(
        `export function AppNav() {
          return (
            <nav role="tablist" aria-label="Main Navigation">
              <button role="tab" aria-selected={true}>Home</button>
            </nav>
          );
        }`,
        'src/components/layout/AppNav.tsx',
      );
      const violations = findTabBarReuseViolations(badNav, 'src/components/layout/AppNav.tsx');
      expect(violations.length).toBeGreaterThan(0);
      expect(violations[0]).toContain('UI-NAV-1');
    });

    it('flags hand-rolled NavLink tab bars inside <nav>', () => {
      const badLinks = parseSnippet(
        `export function BottomNav() {
          return (
            <nav aria-label="Main Navigation">
              <NavLink to="/">Today</NavLink>
              <NavLink to="/week">Week</NavLink>
            </nav>
          );
        }`,
        'src/components/layout/BottomNav.tsx',
      );
      const violations = findTabBarReuseViolations(badLinks, 'src/components/layout/BottomNav.tsx');
      expect(violations).toHaveLength(2);
      expect(violations[0]).toContain('Hand-rolled nav tab item');
    });

    it('flags duplicate sliding lens markup and inline capsule lenses', () => {
      const badLens = parseSnippet(
        `export function CustomLensNav() {
          return (
            <div className="custom-nav">
              <div style={{ position: 'absolute', left: '25%', transition: 'left 0.3s', borderRadius: 'var(--r-capsule)' }} />
            </div>
          );
        }`,
        'src/components/layout/CustomLensNav.tsx',
      );
      const violations = findTabBarReuseViolations(badLens, 'src/components/layout/CustomLensNav.tsx');
      expect(violations).toHaveLength(1);
      expect(violations[0]).toContain('Duplicate sliding glass lens');
    });

    it('passes a thin nav wrapper composing <Tabs> and allows components/navigation/Tabs.tsx itself', () => {
      const thinWrapper = parseSnippet(
        `export function FloatingNav({ tabs, activeId, onSelect }) {
          return (
            <nav className="bottom-nav-bar" aria-label="Main Navigation">
              <TabBar tabs={tabs} activeId={activeId} onSelect={onSelect} />
            </nav>
          );
        }`,
        'src/components/layout/FloatingNav.tsx',
      );
      expect(findTabBarReuseViolations(thinWrapper, 'src/components/layout/FloatingNav.tsx')).toEqual([]);

      const canonicalOwner = parseSnippet(
        `export function TabBar() {
          return <div role="tablist"><div className="kit-tabbar__lens" /></div>;
        }`,
        'src/components/navigation/Tabs.tsx',
      );
      expect(findTabBarReuseViolations(canonicalOwner, 'src/components/navigation/Tabs.tsx')).toEqual([]);
    });
  });
});
