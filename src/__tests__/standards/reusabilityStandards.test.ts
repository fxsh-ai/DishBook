import { describe, it, expect } from 'vitest';
import ts from 'typescript';
import fs from 'fs';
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
 * Extracts inline style key-value pairs from a JSX element or opening element.
 */
function getStyleProperties(node: ts.Node, sourceFile: ts.SourceFile): Record<string, string> {
  let attributes: ts.NamedDeclaration['name'] extends unknown ? ts.NodeArray<ts.JsxAttributeLike> | undefined : undefined;

  if (ts.isJsxElement(node)) {
    attributes = node.openingElement.attributes.properties;
  } else if (ts.isJsxSelfClosingElement(node)) {
    attributes = node.attributes.properties;
  } else if (ts.isJsxOpeningElement(node)) {
    attributes = node.attributes.properties;
  }

  if (!attributes) return {};

  const styles: Record<string, string> = {};

  const extractFromObject = (obj: ts.ObjectLiteralExpression) => {
    for (const prop of obj.properties) {
      if (ts.isPropertyAssignment(prop)) {
        const key = prop.name.getText(sourceFile).replace(/['"]/g, '');
        const val = prop.initializer.getText(sourceFile).replace(/['"]/g, '').trim();
        styles[key] = val;
      }
    }
  };

  for (const attr of attributes) {
    if (ts.isJsxAttribute(attr) && attr.name.getText(sourceFile) === 'style') {
      if (attr.initializer && ts.isJsxExpression(attr.initializer) && attr.initializer.expression) {
        const expr = attr.initializer.expression;
        if (ts.isObjectLiteralExpression(expr)) {
          extractFromObject(expr);
        } else if (ts.isIdentifier(expr)) {
          const varName = expr.text;
          walkAst(sourceFile, (n) => {
            if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.name.text === varName) {
              if (n.initializer && ts.isObjectLiteralExpression(n.initializer)) {
                extractFromObject(n.initializer);
              }
            }
          });
        }
      }
    }
  }

  return styles;
}

/**
 * Extracts attribute string value if present on a JSX element.
 */
function getAttributeValue(node: ts.Node, attrName: string, sourceFile: ts.SourceFile): string | undefined {
  let attributes: ts.NodeArray<ts.JsxAttributeLike> | undefined;

  if (ts.isJsxElement(node)) {
    attributes = node.openingElement.attributes.properties;
  } else if (ts.isJsxSelfClosingElement(node)) {
    attributes = node.attributes.properties;
  } else if (ts.isJsxOpeningElement(node)) {
    attributes = node.attributes.properties;
  }

  if (!attributes) return undefined;

  for (const attr of attributes) {
    if (ts.isJsxAttribute(attr) && attr.name.getText(sourceFile) === attrName) {
      if (attr.initializer) {
        if (ts.isStringLiteral(attr.initializer)) {
          return attr.initializer.text;
        }
        return attr.initializer.getText(sourceFile).replace(/['"{}]/g, '').trim();
      }
      return '';
    }
  }

  return undefined;
}

/**
 * Normalizes file path to relative representation.
 */
function toPathStr(file: ParsedSourceFile | string): string {
  return (typeof file === 'string' ? file : file.relativePath).replace(/\\/g, '/');
}

function getBaseFileName(file: ParsedSourceFile | string): string {
  const p = toPathStr(file);
  return p.split('/').pop() || '';
}

// ============================================================================
// DETECTOR 1: Repetitive Hand-Rolled Button Elements
// ============================================================================

// ----------------------------------------------------------------------------
// PER-APP CONFIG: edit these constants when forking the kit into an app.
// ----------------------------------------------------------------------------

/**
 * Module button classes that exist only to be rendered by a shared component; putting one on a native element is
 * a hand-rolled button. Add the app's own module button classes (e.g. 'hub-action-btn', 'admin-btn').
 * Kit: 'back-button' belongs to <BackButton>.
 */
const AD_HOC_BUTTON_CLASSES = ['back-button'];
const AD_HOC_BUTTON_CLASS_REGEX = AD_HOC_BUTTON_CLASSES.length
  ? new RegExp(`\\b(${AD_HOC_BUTTON_CLASSES.join('|')})\\b`)
  : /(?!)/;

/**
 * Files (basenames) that implement the canonical shared primitives and so may use raw button / card / icon styling.
 * Add the app's own primitives (e.g. 'Modal.tsx', 'CircularCancelButton.tsx', 'ReadinessBadge.tsx').
 */
const CANONICAL_BUTTON_FILES = [
  'Button.tsx', 'IconButton.tsx', 'BackButton.tsx', 'CloseButton.tsx', 'SegmentedToggle.tsx', 'GlassCard.tsx', 'Container.tsx',
  'HoldToConfirm.tsx',
];
const CANONICAL_CARD_FILES = ['GlassCard.tsx', 'Container.tsx', 'Superellipse.tsx'];
const CANONICAL_CLOSE_FILES = ['IconButton.tsx', 'CloseButton.tsx'];
const CANONICAL_ICON_WRAPPER_FILES = ['Container.tsx'];
const CANONICAL_GLASS_STYLE_FILES = [
  'GlassCard.tsx', 'Button.tsx', 'IconButton.tsx', 'Container.tsx',
];
/** Capitalised JSX tags that are shared primitives (never flagged as hand-rolled). Add the app's primitives. */
const CANONICAL_PRIMITIVE_TAGS = ['GlassCard', 'Container', 'Button', 'IconButton', 'BackButton', 'CloseButton'];

/** Remedy strings quoted in failures; edit to name the app's own primitives. */
const REMEDY = {
  button: 'Use <Button> or <IconButton>',
  glass: 'Use <GlassCard>, <Button>, <Container> or UNIVERSAL_GLASS_STYLE',
  toggle: 'Use <SegmentedToggle>',
  card: 'Use <GlassCard> or <Container variant="card">',
  close: 'Use <CloseButton> or <IconButton>',
  icon: 'Use <Container variant="iconBox"> or <Container variant="badge">',
};

const SRC_DIR = path.resolve(__dirname, '../..');

/**
 * Every class that paints its own surface (a non-transparent background or a
 * drawn border) on its own, read from the real stylesheets. A hardcoded class
 * list only knows the offenders someone already found; resolving against CSS
 * catches the next invented `.foo-btn` too. Rules whose subject carries a
 * pseudo-class or attribute (`:hover`, `[aria-selected]`) are state overlays,
 * not the resting surface, and are skipped.
 */
export function collectSurfacePaintingClasses(rootDir: string = SRC_DIR): Set<string> {
  const classes = new Set<string>();
  const cssFiles = (dir: string): string[] =>
    readDir(dir).flatMap((entry) => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) return entry.name === '__tests__' ? [] : cssFiles(full);
      return entry.name.endsWith('.css') ? [full] : [];
    });

  for (const cssFile of cssFiles(rootDir)) {
    const css = readText(cssFile).replace(/\/\*[\s\S]*?\*\//g, '');
    for (const [, selectors, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const paintsBackground = /(^|[;\s])background(-color)?\s*:(?!\s*(transparent|none|inherit|initial|unset)\s*(;|!|$))/m.test(body);
      const paintsBorder = /(^|[;\s])border\s*:(?!\s*(none|0|transparent)\b)[^;]*\d+px/m.test(body);
      if (!paintsBackground && !paintsBorder) continue;
      for (const selector of selectors.split(',')) {
        const subject = selector.trim().split(/[\s>+~]+/).pop() ?? '';
        if (/[:[]/.test(subject)) continue;
        for (const cls of subject.match(/\.[a-zA-Z0-9_-]+/g) ?? []) classes.add(cls.slice(1));
      }
    }
  }
  return classes;
}

let cachedSurfacePaintingClasses: Set<string> | null = null;
function getSurfacePaintingClasses(): Set<string> {
  cachedSurfacePaintingClasses ??= collectSurfacePaintingClasses();
  return cachedSurfacePaintingClasses;
}

/**
 * Detects native <button> elements with inline background/border styling, ad-hoc
 * module button classes, or any class whose stylesheet paints a button surface,
 * all of which should use universal <Button> or <IconButton>. Borrowing
 * <Button>'s own classes (`primary-btn`) on a native element counts too: it copies
 * the look without the shared press, shape and glow behavior.
 */
export function findHandRolledButtonViolations(
  sourceFile: ts.SourceFile,
  file: ParsedSourceFile | string,
  surfacePaintingClasses: Set<string> = getSurfacePaintingClasses()
): string[] {
  const violations: string[] = [];
  const relPath = toPathStr(file);
  const baseName = getBaseFileName(file);

  // Exempt canonical button implementations and base modal
  if (CANONICAL_BUTTON_FILES.includes(baseName) || relPath.includes('__tests__')) {
    return violations;
  }

  walkAst(sourceFile, (node) => {
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
      const opening = ts.isJsxElement(node) ? node.openingElement : node;
      const tagName = opening.tagName.getText(sourceFile);
      if (CANONICAL_PRIMITIVE_TAGS.includes(tagName)) {
        return;
      }

      const role = getAttributeValue(node, 'role', sourceFile);
      const styles = getStyleProperties(node, sourceFile);
      const className = getAttributeValue(node, 'className', sourceFile) || '';
      const hasClick = Boolean(getAttributeValue(node, 'onClick', sourceFile)) || Boolean(getAttributeValue(node, 'onKeyDown', sourceFile));
      const isInteractiveClickable = hasClick && (styles.cursor === 'pointer' || getAttributeValue(node, 'tabIndex', sourceFile) !== undefined);
      const isNativeTag = tagName === 'button' || tagName === 'div' || tagName === 'span' || tagName === 'a';
      if (!isNativeTag) return;
      const isButton = tagName === 'button' || role === 'button' || (isInteractiveClickable && (role === 'button' || !role));

      if (isButton) {
        const hasCustomBackground =
          styles.background &&
          styles.background !== 'none' &&
          styles.background !== 'transparent' &&
          styles.background !== 'inherit';

        const hasCustomBgColor =
          styles.backgroundColor &&
          styles.backgroundColor !== 'none' &&
          styles.backgroundColor !== 'transparent' &&
          styles.backgroundColor !== 'inherit';

        const hasCustomBorder =
          styles.border &&
          styles.border !== 'none' &&
          styles.border !== '0' &&
          styles.border !== 'transparent';

        const hasCustomBorderColor =
          styles.borderColor &&
          styles.borderColor !== 'transparent';

        const hasRadiusOrPadding =
          Boolean(styles.borderRadius || styles.padding || styles.paddingTop || styles.paddingLeft || styles.paddingBlock || styles.paddingInline || styles.paddingBottom || styles.paddingRight);

        const hasInlineButtonStyle =
          (hasCustomBackground || hasCustomBgColor || hasCustomBorder || hasCustomBorderColor) &&
          (hasRadiusOrPadding || hasCustomBackground || hasCustomBorder);
        const hasAdHocButtonClass = AD_HOC_BUTTON_CLASS_REGEX.test(className);
        const paintingClasses = (className.match(/[a-zA-Z][a-zA-Z0-9_-]*/g) ?? []).filter((cls) =>
          surfacePaintingClasses.has(cls)
        );

        if (hasInlineButtonStyle || hasAdHocButtonClass || paintingClasses.length > 0) {
          const line = getLineNumber(sourceFile, node);
          const via = paintingClasses.length > 0 ? ` (stylesheet surface: .${paintingClasses.join(', .')})` : '';
          violations.push(
            formatViolation(
              file,
              line,
              `Hand-rolled ${tagName === 'button' ? '<button>' : `<${tagName} role="${role || 'button'}">`} element with custom inline or ad-hoc CSS styling detected${via}. ${REMEDY.button} instead of native button/role="button" with custom styling.`
            )
          );
        }
      }
    }
  });

  return violations;
}

// ============================================================================
// DETECTOR 2: Repetitive Segmented Controls & Tab Bars
// ============================================================================

/** Names bound to an equality test (`const isSelected = idx === activeIndex`): single-select state. */
function collectEqualityDerivedNames(sourceFile: ts.SourceFile): Set<string> {
  const names = new Set<string>();
  walkAst(sourceFile, (n) => {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && /[!=]==/.test(n.initializer.getText(sourceFile))) {
      names.add(n.name.text);
    }
  });
  return names;
}

/**
 * A single-select option: a native <button> or tab/radio/option role whose selected state
 * is decided by comparing against one current value (`===`, or a name bound to one), or by
 * aria-selected / aria-checked. Multi-select toggles (`selected.has(i)`) and clickable rows
 * are not toggles.
 */
function isSelectableOption(
  el: ts.JsxElement | ts.JsxSelfClosingElement,
  sourceFile: ts.SourceFile,
  equalityNames: Set<string>
): boolean {
  const opening = ts.isJsxElement(el) ? el.openingElement : el;
  const tag = opening.tagName.getText(sourceFile);
  const role = getAttributeValue(el, 'role', sourceFile) ?? '';
  if (tag !== 'button' && !/^(tab|radio|option|menuitemradio)$/.test(role)) return false;

  // Only expressions can carry state; string literals are static class names.
  const picksOne = (expr: ts.Expression) => {
    let found = false;
    walkAst(expr, (n) => {
      if (found) return;
      if (ts.isBinaryExpression(n) && /^[!=]==$/.test(n.operatorToken.getText(sourceFile))) found = true;
      else if (ts.isIdentifier(n) && equalityNames.has(n.text)) found = true;
    });
    return found;
  };
  for (const attr of opening.attributes.properties) {
    if (!ts.isJsxAttribute(attr) || !attr.initializer) continue;
    const name = attr.name.getText(sourceFile);
    if (name === 'aria-selected' || name === 'aria-checked') return true;
    const init = attr.initializer;
    if (!ts.isJsxExpression(init) || !init.expression) continue;
    if (['aria-pressed', 'className', 'style', 'data-active', 'data-selected'].includes(name) && picksOne(init.expression)) return true;
  }
  return false;
}

/** The JSX a `.map()` callback returns (its root elements only, not their descendants). */
function mappedRoots(call: ts.CallExpression): ts.Node[] {
  const callback = call.arguments[0];
  if (!callback || !(ts.isArrowFunction(callback) || ts.isFunctionExpression(callback))) return [];
  if (!ts.isBlock(callback.body)) return [callback.body];
  const roots: ts.Node[] = [];
  walkAst(callback.body, (n) => {
    if (ts.isReturnStatement(n) && n.expression) roots.push(n.expression);
  });
  return roots;
}

/**
 * Counts selectable options rendered together by a container's direct JSX children.
 * A `.map()` returning an option counts as 2; the two arms of a ternary are
 * alternatives, so only the larger arm counts.
 */
function countSelectableOptions(container: ts.JsxElement, sourceFile: ts.SourceFile, equalityNames: Set<string>): number {
  const countNode = (child: ts.Node): number => {
    if (ts.isJsxElement(child) || ts.isJsxSelfClosingElement(child)) {
      return isSelectableOption(child, sourceFile, equalityNames) ? 1 : 0;
    }
    if (ts.isJsxFragment(child)) return child.children.reduce((sum, c) => sum + countNode(c), 0);
    if (ts.isParenthesizedExpression(child)) return countNode(child.expression);
    if (ts.isJsxExpression(child)) return child.expression ? countNode(child.expression) : 0;
    if (ts.isCallExpression(child) && ts.isPropertyAccessExpression(child.expression) && child.expression.name.text === 'map') {
      return mappedRoots(child).some((root) => countNode(root) > 0) ? 2 : 0;
    }
    if (ts.isConditionalExpression(child)) return Math.max(countNode(child.whenTrue), countNode(child.whenFalse));
    if (ts.isBinaryExpression(child)) return countNode(child.right);
    return 0;
  };
  return container.children.reduce((sum, c) => sum + countNode(c), 0);
}

/**
 * Detects ad-hoc segmented controls, tab bars, and toggle lists that should
 * use universal <SegmentedToggle>.
 */
export function findAdHocSegmentedControlViolations(
  sourceFile: ts.SourceFile,
  file: ParsedSourceFile | string
): string[] {
  const violations: string[] = [];
  const relPath = toPathStr(file);
  const baseName = getBaseFileName(file);

  if (baseName === 'SegmentedToggle.tsx' || relPath.includes('__tests__')) {
    return violations;
  }
  const equalityNames = collectEqualityDerivedNames(sourceFile);

  walkAst(sourceFile, (node) => {
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
      const styles = getStyleProperties(node, sourceFile);
      const role = getAttributeValue(node, 'role', sourceFile);

      // (Pattern A, the hand-rolled sliding pill, is enforced by segmentedToggleReuse.test.ts.)

      // Pattern D: any group of 2+ selectable options, whatever its styling or class names.
      // A selectable option is a button/tab/radio whose selection is expressed through ARIA
      // state or a conditional class/style; a mapped option counts as many.
      if (ts.isJsxElement(node) && role !== 'tablist' && countSelectableOptions(node, sourceFile, equalityNames) >= 2) {
        violations.push(
          formatViolation(
            file,
            getLineNumber(sourceFile, node),
            `Hand-rolled single-select option group detected (2+ buttons carrying selected/active state). Use canonical <SegmentedToggle>, or the shared option component for that domain, instead of building selection from raw buttons.`
          )
        );
        return;
      }

      // Pattern B: Hand-rolled tablist / toggle list container
      if (role === 'tablist' || role === 'radiogroup') {
        const line = getLineNumber(sourceFile, node);
        violations.push(
          formatViolation(
            file,
            line,
            `Ad-hoc role="tablist" toggle group detected. Use canonical <SegmentedToggle> instead of hand-rolling custom tab bars.`
          )
        );
        return;
      }

      // Pattern C: Container with flex display mapping buttons with active-state toggling
      if (ts.isJsxElement(node)) {
        const isFlex = styles.display === 'flex' || styles.display === 'inline-flex';
        const nodeText = node.getText(sourceFile);

        if (
          isFlex &&
          styles.borderRadius &&
          (styles.background || styles.backgroundColor || styles.border) &&
          nodeText.includes('.map(') &&
          nodeText.includes('<button') &&
          (nodeText.includes('role="tab"') || nodeText.includes('aria-selected') || nodeText.includes('aria-pressed') || nodeText.includes('active') || nodeText.includes('selected'))
        ) {
          const line = getLineNumber(sourceFile, node);
          violations.push(
            formatViolation(
              file,
              line,
              `Ad-hoc segmented control / toggle list detected. Use canonical <SegmentedToggle> instead of mapping buttons inside styled toggle tracks.`
            )
          );
        }
      }
    }
  });

  return violations;
}

// ============================================================================
// DETECTOR 3: Repetitive Hand-Rolled Card Containers
// ============================================================================

/**
 * Detects hand-rolled card divs with repetitive paddings, borders, and glass
 * backgrounds that should use <GlassCard> or <Container variant="card">.
 */
export function findHandRolledCardContainerViolations(
  sourceFile: ts.SourceFile,
  file: ParsedSourceFile | string
): string[] {
  const violations: string[] = [];
  const relPath = toPathStr(file);
  const baseName = getBaseFileName(file);

  // Exempt canonical card primitives
  if (CANONICAL_CARD_FILES.includes(baseName) || relPath.includes('__tests__')) {
    return violations;
  }

  walkAst(sourceFile, (node) => {
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
      const opening = ts.isJsxElement(node) ? node.openingElement : node;
      const tagName = opening.tagName.getText(sourceFile);

      if (tagName === 'div' || tagName === 'section' || tagName === 'article' || tagName === 'aside' || tagName === 'li' || tagName === 'main') {
        const styles = getStyleProperties(node, sourceFile);

        const hasBg = Boolean(
          (styles.background && styles.background !== 'none' && styles.background !== 'transparent') ||
          (styles.backgroundColor && styles.backgroundColor !== 'none' && styles.backgroundColor !== 'transparent')
        );

        const hasBorder = Boolean(
          (styles.border && styles.border !== 'none') ||
          (styles.borderColor && styles.borderColor !== 'transparent') ||
          (styles.boxShadow && styles.boxShadow !== 'none') ||
          (styles.backdropFilter && styles.backdropFilter !== 'none') ||
          (styles.background && styles.background.includes('gradient'))
        );

        const radiusStr = styles.borderRadius || '';
        const radiusPx = parseInt(radiusStr, 10);
        const hasCardRadius =
          radiusPx >= 10 ||
          radiusStr.includes('var(--squircle-radius') ||
          radiusStr.includes('var(--universal-glass-radius') ||
          radiusStr.includes('rem');

        const paddingStr =
          styles.padding ||
          styles.paddingTop ||
          styles.paddingLeft ||
          styles.paddingBlock ||
          styles.paddingInline ||
          '';
        const hasCardPadding =
          paddingStr.includes('rem') ||
          parseInt(paddingStr, 10) >= 10 ||
          paddingStr.includes('1rem') ||
          paddingStr.includes('16px') ||
          paddingStr.includes('12px') ||
          paddingStr.includes('20px') ||
          paddingStr.includes('24px');

        if (hasBg && hasBorder && hasCardRadius && hasCardPadding) {
          const line = getLineNumber(sourceFile, node);
          violations.push(
            formatViolation(
              file,
              line,
              `Hand-rolled card container detected with custom background, border, radius, and padding. Use <GlassCard> or <Container variant="card"> instead of styling ad-hoc container divs.`
            )
          );
        }
      }
    }
  });

  return violations;
}

// ============================================================================
// DETECTOR 4: Repetitive Hand-Rolled Close Buttons
// ============================================================================

/**
 * Detects hand-rolled close buttons (e.g. <button><AppIcon name="x|times|close" />...</button>)
 * with inline styling that should use <CloseButton> or <IconButton> (see REMEDY.close).
 */
export function findHandRolledCloseButtonViolations(
  sourceFile: ts.SourceFile,
  file: ParsedSourceFile | string
): string[] {
  const violations: string[] = [];
  const relPath = toPathStr(file);
  const baseName = getBaseFileName(file);

  // Exempt canonical close button implementations
  if (CANONICAL_CLOSE_FILES.includes(baseName) || relPath.includes('__tests__')) {
    return violations;
  }

  walkAst(sourceFile, (node) => {
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
      const opening = ts.isJsxElement(node) ? node.openingElement : node;
      const tagName = opening.tagName.getText(sourceFile);
      const role = getAttributeValue(node, 'role', sourceFile);
      const styles = getStyleProperties(node, sourceFile);
      const hasClick = Boolean(getAttributeValue(node, 'onClick', sourceFile)) || Boolean(getAttributeValue(node, 'onKeyDown', sourceFile));
      const isClickable = hasClick && (styles.cursor === 'pointer' || tagName === 'button' || role === 'button');

      if (tagName === 'button' || role === 'button' || isClickable) {
        const nodeText = node.getText(sourceFile);
        const isDedicatedButton =
          (tagName === 'button' || role === 'button' || isClickable) &&
          (!nodeText.includes('quiz-option') && !nodeText.includes('<input'));
        const ariaLabel = getAttributeValue(node, 'aria-label', sourceFile) || '';
        const title = getAttributeValue(node, 'title', sourceFile) || '';

        const hasCloseIcon =
          isDedicatedButton &&
          // Apps still have legacy copies of AppIcon.
          ((nodeText.includes('AppIcon') &&
            (nodeText.includes('name="times"') ||
              nodeText.includes("name='times'") ||
              nodeText.includes('name="x"') ||
              nodeText.includes("name='x'") ||
              nodeText.includes('name="close"') ||
              nodeText.includes("name='close'"))) ||
          /\b(X|CircleX|SquareX|XCircle|Cross|CloseSquare)\b/.test(nodeText) ||
          (/<svg[^>]*>[\s\S]*?(line|path)[\s\S]*?<\/svg>/.test(nodeText) &&
            (nodeText.includes('x1') || nodeText.includes('x2') || /close/i.test(nodeText) || /M6\s+18L18\s+6|M18\s+6L6\s+18/i.test(nodeText))) ||
          /[×✕✖]/.test(nodeText));

        const hasCloseAria =
          /\b(close|dismiss|cancel)\b/i.test(ariaLabel) ||
          /\b(close|dismiss|cancel)\b/i.test(title) ||
          (/^exit\b/i.test(ariaLabel) && !/exit full screen/i.test(ariaLabel));

        if (hasCloseIcon || hasCloseAria) {
          const line = getLineNumber(sourceFile, node);
          violations.push(
            formatViolation(
              file,
              line,
              `Hand-rolled close button detected (${hasCloseIcon ? 'close icon' : ariaLabel || title}). ${REMEDY.close} instead of hand-rolling custom close buttons.`
            )
          );
        }
      }
    }
  });

  return violations;
}

// ============================================================================
// DETECTOR 5: Repetitive Ad-Hoc Icon Wrappers
// ============================================================================

/**
 * Detects ad-hoc styled icon containers that duplicate standard icon badge
 * patterns and should use <Container variant="iconBox"> or <Container variant="badge">.
 */
export function findAdHocIconWrapperViolations(
  sourceFile: ts.SourceFile,
  file: ParsedSourceFile | string
): string[] {
  const violations: string[] = [];
  const relPath = toPathStr(file);
  const baseName = getBaseFileName(file);

  // Exempt canonical icon wrapper and badge primitives
  if (CANONICAL_ICON_WRAPPER_FILES.includes(baseName) || relPath.includes('__tests__')) {
    return violations;
  }

  // Scan imports in file to catch any icon component imported from icon libraries
  const iconImports = new Set<string>();
  const iconNamespaces = new Set<string>();
  for (const statement of sourceFile.statements) {
    if (ts.isImportDeclaration(statement) && statement.moduleSpecifier && ts.isStringLiteral(statement.moduleSpecifier)) {
      const mod = statement.moduleSpecifier.text;
      if (mod.includes('phosphor-icons') || mod.includes('lucide') || mod.includes('icons')) {
        if (statement.importClause?.namedBindings) {
          if (ts.isNamedImports(statement.importClause.namedBindings)) {
            for (const el of statement.importClause.namedBindings.elements) {
              iconImports.add(el.name.text);
            }
          } else if (ts.isNamespaceImport(statement.importClause.namedBindings)) {
            iconNamespaces.add(statement.importClause.namedBindings.name.text);
          }
        }
      }
    }
  }

  function parseDimensionPx(val: string | undefined): number {
    if (!val) return 0;
    if (val.endsWith('rem') || val.endsWith('em')) return parseFloat(val) * 16;
    if (val.endsWith('px')) return parseFloat(val);
    const n = parseFloat(val);
    return isNaN(n) ? 0 : n;
  }

  walkAst(sourceFile, (node) => {
    if (ts.isJsxElement(node)) {
      const tagName = node.openingElement.tagName.getText(sourceFile);

      if (tagName === 'div' || tagName === 'span') {
        const nodeText = node.getText(sourceFile);

        let hasIconChild = nodeText.includes('<AppIcon') || nodeText.includes('<svg');
        if (!hasIconChild) {
          for (const importedIcon of iconImports) {
            if (nodeText.includes(`<${importedIcon}`)) {
              hasIconChild = true;
              break;
            }
          }
          if (!hasIconChild) {
            for (const ns of iconNamespaces) {
              if (nodeText.includes(`<${ns}.`)) {
                hasIconChild = true;
                break;
              }
            }
          }
        }

        if (hasIconChild) {
          const styles = getStyleProperties(node, sourceFile);

          let widthPx = parseDimensionPx(styles.width);
          let heightPx = parseDimensionPx(styles.height);
          if (widthPx > 0 && heightPx === 0 && (styles.aspectRatio === '1' || styles.aspectRatio === '1/1')) {
            heightPx = widthPx;
          }
          if (heightPx > 0 && widthPx === 0 && (styles.aspectRatio === '1' || styles.aspectRatio === '1/1')) {
            widthPx = heightPx;
          }

          const isFixedIconDimensions =
            widthPx >= 16 &&
            widthPx <= 64 &&
            heightPx >= 16 &&
            heightPx <= 64 &&
            Math.abs(widthPx - heightPx) <= 6;

          const hasBackgroundOrBorder = Boolean(
            (styles.background && styles.background !== 'transparent' && styles.background !== 'none') ||
            (styles.backgroundColor && styles.backgroundColor !== 'transparent' && styles.backgroundColor !== 'none') ||
            (styles.border && styles.border !== 'none') ||
            styles.borderColor
          );

          const hasRadius = Boolean(
            styles.borderRadius &&
            styles.borderRadius !== '0' &&
            styles.borderRadius !== '0px'
          );

          if (isFixedIconDimensions && hasBackgroundOrBorder && hasRadius) {
            const line = getLineNumber(sourceFile, node);
            violations.push(
              formatViolation(
                file,
                line,
                `Ad-hoc styled icon container detected (${styles.width}x${styles.height} box). Use canonical <Container variant="iconBox"> or <Container variant="badge"> instead of hand-rolling custom icon badges.`
              )
            );
          }
        }
      }
    }
  });

  return violations;
}

// ============================================================================
// DETECTOR 6: Repeated Inline Glass / Backdrop-Blur Style Objects
// ============================================================================

/**
 * Detects files that define inline style objects repeating backdropFilter
 * and WebkitBackdropFilter instead of reusing <GlassCard>, <Button>, <Container>,
 * or UNIVERSAL_GLASS_STYLE.
 */
export function findRepeatedInlineGlassStyleViolations(
  sourceFile: ts.SourceFile,
  file: ParsedSourceFile | string
): string[] {
  const violations: string[] = [];
  const relPath = toPathStr(file);
  const baseName = getBaseFileName(file);

  if (CANONICAL_GLASS_STYLE_FILES.includes(baseName) || relPath.includes('__tests__')) {
    return violations;
  }

  const inlineGlassNodes: ts.Node[] = [];

  walkAst(sourceFile, (node) => {
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
      const styles = getStyleProperties(node, sourceFile);
      if (styles.backdropFilter && styles.WebkitBackdropFilter) {
        inlineGlassNodes.push(node);
      }
    }
  });

  if (inlineGlassNodes.length >= 2) {
    for (const node of inlineGlassNodes) {
      const line = getLineNumber(sourceFile, node);
      violations.push(
        formatViolation(
          file,
          line,
          `Repeated inline glass style object (${inlineGlassNodes.length} instances in ${baseName}). Extract or reuse <GlassCard>, <Button>, <Container>, or UNIVERSAL_GLASS_STYLE.`
        )
      );
    }
  }

  return violations;
}

// ============================================================================
// TEST SUITE
// ============================================================================

/**
 * No allowlists and no per-file ceilings: an allowance cannot tell legacy debt
 * from new code (a brand-new modal was once added to the toggle allowlist), so
 * every element that should reuse a shared component is reported until it does.
 */

const REUSE_AUDITS = [
  ['hand-rolled buttons', REMEDY.button, findHandRolledButtonViolations],
  ['repeated inline glass styles', REMEDY.glass, findRepeatedInlineGlassStyleViolations],
  ['ad-hoc toggles and tab bars', REMEDY.toggle, findAdHocSegmentedControlViolations],
  ['hand-rolled card containers', REMEDY.card, findHandRolledCardContainerViolations],
  ['hand-rolled close buttons', REMEDY.close, findHandRolledCloseButtonViolations],
  ['ad-hoc icon wrappers', REMEDY.icon, findAdHocIconWrapperViolations],
] as const;

describe('Frontend Reusability Standards', () => {
  const allFiles = getComponentAndPageFiles();

  describe('Shared component reuse audit (components and pages)', () => {
    it.each(REUSE_AUDITS)('finds zero %s', (_label, remedy, finder) => {
      const violations = allFiles.flatMap((file) => finder(file.sourceFile, file));
      expect(violations, `${remedy}:\n${violations.join('\n')}`).toEqual([]);
    });
  });

  // ──────────────────────────────────────────────────────────────────────────
  // UNIT & ADVERSARIAL VERIFICATION (TEST-THE-TESTS)
  // ──────────────────────────────────────────────────────────────────────────
  describe('Unit & Adversarial Verification (Test-the-Tests)', () => {
    describe('Hand-Rolled Button Detector', () => {
      it('accurately catches native <button> with custom inline background and border styles', () => {
        const badSnippet = `
          export function CustomButton() {
            return (
              <button style={{ background: '#2563eb', border: '1px solid #60a5fa', borderRadius: '12px', padding: '0.5rem 1rem' }}>
                Submit Action
              </button>
            );
          }
        `;
        const source = parseSnippet(badSnippet, 'CustomButton.tsx');
        const violations = findHandRolledButtonViolations(source, 'CustomButton.tsx');
        expect(violations.length).toBe(1);
        expect(violations[0]).toContain('Hand-rolled <button> element with custom inline or ad-hoc CSS styling detected');
      });

      it('accurately catches role="button" elements with hand-rolled button styles', () => {
        const badSnippet = `
          export function DivButton() {
            return (
              <div role="button" tabIndex={0} style={{ background: '#2563eb', borderRadius: '10px', padding: '8px 16px' }}>
                Fake Button
              </div>
            );
          }
        `;
        const source = parseSnippet(badSnippet, 'DivButton.tsx');
        const violations = findHandRolledButtonViolations(source, 'DivButton.tsx');
        expect(violations.length).toBe(1);
        expect(violations[0]).toContain('Hand-rolled <div role="button"> element with custom inline or ad-hoc CSS styling detected');
      });

      it('accurately catches native <button> carrying a configured module button class (AD_HOC_BUTTON_CLASSES)', () => {
        const badSnippet = `
          export function CustomClassButtons() {
            return (
              <div>
                <button type="button" className="press back-button">Back</button>
                <button type="button" className="press back-button">Back again</button>
              </div>
            );
          }
        `;
        const source = parseSnippet(badSnippet, 'CustomClassButtons.tsx');
        const violations = findHandRolledButtonViolations(source, 'CustomClassButtons.tsx');
        expect(violations.length).toBe(2);
      });

      it('catches a native <button> whose newly invented class paints a surface in CSS (no hardcoded class list)', () => {
        const source = parseSnippet(`
          export function Invented() {
            return (
              <div>
                <button type="button" className="press brand-new-tile" onClick={go}>Go</button>
                <button type="button" className={\`secondary-btn \${active ? 'is-on' : ''}\`}>Borrowed</button>
              </div>
            );
          }
        `, 'Invented.tsx');
        const violations = findHandRolledButtonViolations(source, 'Invented.tsx', new Set(['brand-new-tile', 'secondary-btn']));
        expect(violations).toHaveLength(2);
        expect(violations[0]).toContain('stylesheet surface: .brand-new-tile');
        expect(violations[1]).toContain('stylesheet surface: .secondary-btn');
      });

      it('passes a native <button> whose classes only animate or lay out', () => {
        const source = parseSnippet(`
          export function Plain() {
            return <button type="button" className="press row-layout" onClick={go}>Go</button>;
          }
        `, 'Plain.tsx');
        expect(findHandRolledButtonViolations(source, 'Plain.tsx', new Set(['brand-new-tile']))).toEqual([]);
      });

      it('indexes surface-painting classes from real CSS and skips state-only rules', () => {
        const dir = fs.mkdtempSync(path.join(SRC_DIR, '..', 'node_modules', '.surface-css-'));
        try {
          fs.writeFileSync(path.join(dir, 'a.css'), `
            .tile { background: rgba(255,255,255,0.05); }
            .edge { border: 1px solid rgba(255,255,255,0.1); }
            .ghost { background: transparent; border: none; }
            .press:hover { background: red; }
            .row { display: flex; }
          `);
          const classes = collectSurfacePaintingClasses(dir);
          expect([...classes].sort()).toEqual(['edge', 'tile']);
        } finally {
          fs.rmSync(dir, { recursive: true, force: true });
        }
      });

      it('accurately catches repeated inline glass style objects in a single file', () => {
        const badSnippet = `
          export function RepeatedInlineGlass() {
            return (
              <div>
                <div style={{ background: 'rgba(255,255,255,0.06)', backdropFilter: 'var(--universal-glass-blur)', WebkitBackdropFilter: 'var(--universal-glass-blur)' }}>One</div>
                <div style={{ background: 'rgba(255,255,255,0.06)', backdropFilter: 'var(--universal-glass-blur)', WebkitBackdropFilter: 'var(--universal-glass-blur)' }}>Two</div>
              </div>
            );
          }
        `;
        const source = parseSnippet(badSnippet, 'RepeatedInlineGlass.tsx');
        const violations = findRepeatedInlineGlassStyleViolations(source, 'RepeatedInlineGlass.tsx');
        expect(violations.length).toBe(2);
        expect(violations[0]).toContain('Repeated inline glass style object');
      });

      it('passes cleanly when canonical reusable <Button> is used', () => {
        const goodSnippet = `
          import { Button } from '../common/Button';
          export function CleanButton() {
            return (
              <Button variant="primary" size="md">
                Submit Action
              </Button>
            );
          }
        `;
        const source = parseSnippet(goodSnippet, 'CleanButton.tsx');
        const violations = findHandRolledButtonViolations(source, 'CleanButton.tsx');
        expect(violations).toEqual([]);
      });

      it('passes cleanly when canonical <IconButton> is used', () => {
        const goodSnippet = `
          import { IconButton } from '../common/IconButton';
          import { Plus } from '../../icons';
          export function CleanFab() {
            return <IconButton icon={<Plus size={20} />} size="md" label="Add Note" />;
          }
        `;
        const source = parseSnippet(goodSnippet, 'CleanFab.tsx');
        const violations = findHandRolledButtonViolations(source, 'CleanFab.tsx');
        expect(violations).toEqual([]);
      });
    });

    describe('Ad-Hoc Segmented Control Detector', () => {
      it('accurately catches hand-rolled role="tablist" toggle groups', () => {
        const badSnippet = `
          export function CustomTabBar({ tabs, current, setTab }) {
            return (
              <div role="tablist" style={{ display: 'flex', background: 'rgba(0,0,0,0.2)' }}>
                {tabs.map((tab) => (
                  <button key={tab} role="tab" aria-selected={current === tab} onClick={() => setTab(tab)}>
                    {tab}
                  </button>
                ))}
              </div>
            );
          }
        `;
        const source = parseSnippet(badSnippet, 'CustomTabBar.tsx');
        const violations = findAdHocSegmentedControlViolations(source, 'CustomTabBar.tsx');
        expect(violations.length).toBe(1);
        expect(violations[0]).toContain('Ad-hoc role="tablist" toggle group detected');
      });

      it('catches a CSS-styled pill toggle made of two literal buttons (no inline styles, no ARIA)', () => {
        const source = parseSnippet(`
          export function ScopePills({ scope, setScope }) {
            return (
              <div className="scope-pills">
                <button type="button" className={scope === 'global' ? 'pill is-active' : 'pill'} onClick={() => setScope('global')}>All</button>
                <button type="button" className={\`pill \${scope === 'mine' ? 'is-active' : ''}\`} onClick={() => setScope('mine')}>Mine</button>
              </div>
            );
          }
        `, 'ScopePills.tsx');
        const violations = findAdHocSegmentedControlViolations(source, 'ScopePills.tsx');
        expect(violations).toHaveLength(1);
        expect(violations[0]).toContain('single-select option group');
      });

      it('catches mapped option buttons whose state comes from a name bound to an equality test', () => {
        const source = parseSnippet(`
          export function Presets({ presets, total, setTotal }) {
            return (
              <div className="row">
                {presets.map((p) => {
                  const active = total === p;
                  return <button key={p} aria-pressed={active} onClick={() => setTotal(p)}>{p}</button>;
                })}
              </div>
            );
          }
        `, 'Presets.tsx');
        expect(findAdHocSegmentedControlViolations(source, 'Presets.tsx')).toHaveLength(1);
      });

      it('ignores multi-select toggles, clickable rows, ternary alternatives, and component-built options', () => {
        const source = parseSnippet(`
          export function NotToggles({ items, selected, current, isAlert, levels, level, setLevel }) {
            return (
              <div>
                <div className="sentences">
                  {items.map((s, i) => <button key={i} aria-pressed={selected.has(i)} className={selected.has(i) ? 'active' : ''}>{s}</button>)}
                </div>
                <div className="rows">
                  {items.map((s) => <div key={s} className={s === current ? 'active' : ''} onClick={() => open(s)}>{s}</div>)}
                </div>
                <div className="footer">
                  {isAlert ? <button className={isAlert === true ? 'primary-btn' : ''}>OK</button> : <button>Cancel</button>}
                </div>
                <div className="levels">
                  {levels.map((l) => <GlassCard as="button" key={l} style={{ opacity: l === level ? 1 : 0.6 }} onClick={() => setLevel(l)} />)}
                </div>
              </div>
            );
          }
        `, 'NotToggles.tsx');
        expect(findAdHocSegmentedControlViolations(source, 'NotToggles.tsx')).toEqual([]);
      });

      it('passes cleanly when universal <SegmentedToggle> is used', () => {
        const goodSnippet = `
          import { SegmentedToggle } from '../common/SegmentedToggle';
          export function CleanTabBar({ mode, setMode }) {
            return (
              <SegmentedToggle
                options={['Grid', 'Radar']}
                value={mode}
                onChange={setMode}
              />
            );
          }
        `;
        const source = parseSnippet(goodSnippet, 'CleanTabBar.tsx');
        const violations = findAdHocSegmentedControlViolations(source, 'CleanTabBar.tsx');
        expect(violations).toEqual([]);
      });
    });

    describe('Hand-Rolled Card Container Detector', () => {
      it('accurately catches hand-rolled card container divs', () => {
        const badSnippet = `
          export function CustomCard() {
            return (
              <div style={{
                background: 'rgba(255, 255, 255, 0.05)',
                border: '1px solid rgba(255, 255, 255, 0.12)',
                borderRadius: '16px',
                padding: '1.25rem',
              }}>
                <h3>Card Content</h3>
              </div>
            );
          }
        `;
        const source = parseSnippet(badSnippet, 'CustomCard.tsx');
        const violations = findHandRolledCardContainerViolations(source, 'CustomCard.tsx');
        expect(violations.length).toBe(1);
        expect(violations[0]).toContain('Hand-rolled card container detected with custom background, border, radius, and padding');
      });

      it('accurately catches card containers with directional padding and boxShadow', () => {
        const badSnippet = `
          export function CustomShadowCard() {
            return (
              <div style={{
                background: 'linear-gradient(135deg, rgba(0, 122, 255, 0.12) 0%, rgba(255, 255, 255, 0.03) 100%)',
                boxShadow: '0 8px 24px rgba(0, 0, 0, 0.25)',
                borderRadius: 'var(--squircle-radius-lg, 20px)',
                paddingTop: '1rem',
                paddingLeft: '1.25rem',
              }}>
                <h3>Card Content</h3>
              </div>
            );
          }
        `;
        const source = parseSnippet(badSnippet, 'CustomShadowCard.tsx');
        const violations = findHandRolledCardContainerViolations(source, 'CustomShadowCard.tsx');
        expect(violations.length).toBe(1);
      });

      it('passes cleanly when reusable <GlassCard> is used', () => {
        const goodSnippet = `
          import { GlassCard } from '../common/GlassCard';
          export function CleanCard() {
            return (
              <GlassCard>
                <h3>Card Content</h3>
              </GlassCard>
            );
          }
        `;
        const source = parseSnippet(goodSnippet, 'CleanCard.tsx');
        const violations = findHandRolledCardContainerViolations(source, 'CleanCard.tsx');
        expect(violations).toEqual([]);
      });

      it('passes cleanly when reusable <Container variant="card"> is used', () => {
        const goodSnippet = `
          import { Container } from '../common/Container';
          export function CleanContainer() {
            return (
              <Container variant="card">
                <h3>Card Content</h3>
              </Container>
            );
          }
        `;
        const source = parseSnippet(goodSnippet, 'CleanContainer.tsx');
        const violations = findHandRolledCardContainerViolations(source, 'CleanContainer.tsx');
        expect(violations).toEqual([]);
      });
    });

    describe('Hand-Rolled Close Button Detector', () => {
      it('accurately catches hand-rolled close button with <AppIcon name="times" />', () => {
        const badSnippet = `
          import { AppIcon } from '../common/AppIcon';
          export function CustomClose({ onClose }) {
            return (
              <button type="button" onClick={onClose} style={{ background: 'transparent', border: 'none', cursor: 'pointer' }}>
                <AppIcon name="times" size={16} />
              </button>
            );
          }
        `;
        const source = parseSnippet(badSnippet, 'CustomClose.tsx');
        const violations = findHandRolledCloseButtonViolations(source, 'CustomClose.tsx');
        expect(violations.length).toBe(1);
        expect(violations[0]).toContain('Hand-rolled close button detected');
      });

      it('accurately catches hand-rolled close button with Phosphor <X size={16} />', () => {
        const badSnippet = `
          import { X } from '@phosphor-icons/react';
          export function CustomClose({ onClose }) {
            return (
              <button type="button" onClick={onClose} aria-label="Dismiss notice" style={{ background: 'transparent' }}>
                <X size={16} />
              </button>
            );
          }
        `;
        const source = parseSnippet(badSnippet, 'CustomClose.tsx');
        const violations = findHandRolledCloseButtonViolations(source, 'CustomClose.tsx');
        expect(violations.length).toBe(1);
        expect(violations[0]).toContain('Hand-rolled close button detected');
      });

      it('accurately catches hand-rolled close button without aria-label but with X icon', () => {
        const badSnippet = `
          import { X } from '@phosphor-icons/react';
          export function CustomClose({ onClose }) {
            return (
              <button type="button" onClick={onClose}>
                <X size={16} />
              </button>
            );
          }
        `;
        const source = parseSnippet(badSnippet, 'CustomClose.tsx');
        const violations = findHandRolledCloseButtonViolations(source, 'CustomClose.tsx');
        expect(violations.length).toBe(1);
        expect(violations[0]).toContain('Hand-rolled close button detected');
      });

      it('passes cleanly when canonical cancel <Button variant="icon"> is used', () => {
        const goodSnippet = `
          import { Button } from '../common/Button';
          export function CleanClose({ onClose }) {
            return <Button variant="icon" subVariant="cancel" icon="plus" onClick={onClose} aria-label="Cancel operation" />;
          }
        `;
        const source = parseSnippet(goodSnippet, 'CleanClose.tsx');
        const violations = findHandRolledCloseButtonViolations(source, 'CleanClose.tsx');
        expect(violations).toEqual([]);
      });

      it('passes cleanly when canonical <IconButton> is used', () => {
        const goodSnippet = `
          import { IconButton } from '../common/IconButton';
          import { Plus } from '../../icons';
          export function CleanClose({ onClose }) {
            return <IconButton variant="tinted" tone="danger" icon={<Plus size={18} />} iconRotation={45} label="Cancel" onClick={onClose} />;
          }
        `;
        const source = parseSnippet(goodSnippet, 'CleanClose.tsx');
        const violations = findHandRolledCloseButtonViolations(source, 'CleanClose.tsx');
        expect(violations).toEqual([]);
      });
    });

    describe('Ad-Hoc Icon Wrapper Detector', () => {
      it('accurately catches ad-hoc styled icon containers with AppIcon', () => {
        const badSnippet = `
          import { AppIcon } from '../common/AppIcon';
          export function CustomIconBadge() {
            return (
              <div style={{
                width: '36px',
                height: '36px',
                borderRadius: '10px',
                background: 'rgba(255, 255, 255, 0.08)',
                border: '1px solid rgba(255, 255, 255, 0.15)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}>
                <AppIcon name="gear" size={18} />
              </div>
            );
          }
        `;
        const source = parseSnippet(badSnippet, 'CustomIconBadge.tsx');
        const violations = findAdHocIconWrapperViolations(source, 'CustomIconBadge.tsx');
        expect(violations.length).toBe(1);
        expect(violations[0]).toContain('Ad-hoc styled icon container detected');
      });

      it('accurately catches ad-hoc styled icon containers with Phosphor icons (<GraduationCap>)', () => {
        const badSnippet = `
          import { GraduationCap } from '@phosphor-icons/react';
          export function CustomTutorialBadge() {
            return (
              <div style={{
                width: '32px',
                height: '32px',
                borderRadius: '10px',
                background: 'rgba(0, 122, 255, 0.25)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}>
                <GraduationCap size={18} weight="bold" />
              </div>
            );
          }
        `;
        const source = parseSnippet(badSnippet, 'CustomTutorialBadge.tsx');
        const violations = findAdHocIconWrapperViolations(source, 'CustomTutorialBadge.tsx');
        expect(violations.length).toBe(1);
        expect(violations[0]).toContain('Ad-hoc styled icon container detected (32pxx32px box)');
      });

      it('passes cleanly when canonical <Container variant="iconBox"> is used', () => {
        const goodSnippet = `
          import { Container } from '../common/Container';
          import { AppIcon } from '../common/AppIcon';
          export function CleanIconBox() {
            return (
              <Container variant="iconBox">
                <AppIcon name="gear" size={18} />
              </Container>
            );
          }
        `;
        const source = parseSnippet(goodSnippet, 'CleanIconBox.tsx');
        const violations = findAdHocIconWrapperViolations(source, 'CleanIconBox.tsx');
        expect(violations).toEqual([]);
      });

      it('passes cleanly when canonical <Container variant="badge"> is used', () => {
        const goodSnippet = `
          import { Container } from '../common/Container';
          export function CleanBadge({ label }) {
            return <Container variant="badge">{label}</Container>;
          }
        `;
        const source = parseSnippet(goodSnippet, 'CleanBadge.tsx');
        const violations = findAdHocIconWrapperViolations(source, 'CleanBadge.tsx');
        expect(violations).toEqual([]);
      });
    });

    // ========================================================================
    // Red Team Adversarial Bypass Scenarios
    // ========================================================================
    describe('Red Team Adversarial Bypass Resistance', () => {
      it('catches tricky button disguised as clickable div with inline styles', () => {
        const snippet = `
          export function TrickyClickableDiv({ onClick }) {
            return (
              <div
                tabIndex={0}
                onClick={onClick}
                style={{
                  background: '#2563eb',
                  padding: '8px 16px',
                  borderRadius: '8px',
                  color: '#ffffff',
                  cursor: 'pointer'
                }}
              >
                Click Me
              </div>
            );
          }
        `;
        const source = parseSnippet(snippet, 'TrickyClickableDiv.tsx');
        const violations = findHandRolledButtonViolations(source, 'TrickyClickableDiv.tsx');
        expect(violations.length).toBeGreaterThan(0);
      });

      it('catches tricky button disguised with paddingBlock and paddingInline', () => {
        const snippet = `
          export function TrickySpanPaddingBlock({ onClick }) {
            return (
              <span
                role="button"
                onClick={onClick}
                style={{
                  backgroundColor: '#2563eb',
                  paddingBlock: '8px',
                  paddingInline: '16px',
                  color: '#ffffff'
                }}
              >
                Click Me
              </span>
            );
          }
        `;
        const source = parseSnippet(snippet, 'TrickySpanPaddingBlock.tsx');
        const violations = findHandRolledButtonViolations(source, 'TrickySpanPaddingBlock.tsx');
        expect(violations.length).toBeGreaterThan(0);
      });

      it('catches hand-rolled button using extracted style constant identifier', () => {
        const snippet = `
          const btnStyle = {
            background: '#2563eb',
            padding: '8px 16px',
            borderRadius: '8px',
          };
          export function ExtractedStyleBtn({ onClick }) {
            return <button onClick={onClick} style={btnStyle}>Click</button>;
          }
        `;
        const source = parseSnippet(snippet, 'ExtractedStyleBtn.tsx');
        const violations = findHandRolledButtonViolations(source, 'ExtractedStyleBtn.tsx');
        expect(violations.length).toBeGreaterThan(0);
      });

      it('catches close button using Lucide CircleX and exit aria label', () => {
        const snippet = `
          import { CircleX } from 'lucide-react';
          export function CircleXCloseButton({ onClose }) {
            return (
              <button onClick={onClose} aria-label="Exit window" style={{ background: 'none', border: 'none' }}>
                <CircleX size={18} />
              </button>
            );
          }
        `;
        const source = parseSnippet(snippet, 'CircleXCloseButton.tsx');
        const violations = findHandRolledCloseButtonViolations(source, 'CircleXCloseButton.tsx');
        expect(violations.length).toBeGreaterThan(0);
      });

      it('catches close button using custom cross SVG path without explicit aria', () => {
        const snippet = `
          export function SvgPathCloseButton({ onExit }) {
            return (
              <button onClick={onExit} style={{ background: 'none', border: 'none' }}>
                <svg viewBox="0 0 24 24" width="16" height="16">
                  <path d="M6 18L18 6M6 6l12 12" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                </svg>
              </button>
            );
          }
        `;
        const source = parseSnippet(snippet, 'SvgPathCloseButton.tsx');
        const violations = findHandRolledCloseButtonViolations(source, 'SvgPathCloseButton.tsx');
        expect(violations.length).toBeGreaterThan(0);
      });

      it('catches close button disguised as clickable div', () => {
        const snippet = `
          import { X } from 'lucide-react';
          export function DivCloseButton({ onClose }) {
            return (
              <div onClick={onClose} aria-label="Close" style={{ cursor: 'pointer' }}>
                <X size={16} />
              </div>
            );
          }
        `;
        const source = parseSnippet(snippet, 'DivCloseButton.tsx');
        const violations = findHandRolledCloseButtonViolations(source, 'DivCloseButton.tsx');
        expect(violations.length).toBeGreaterThan(0);
      });

      it('catches icon box using aspectRatio: "1" without explicit height', () => {
        const snippet = `
          import { Star } from 'lucide-react';
          export function AspectRatioIconBox() {
            return (
              <div style={{ width: '32px', aspectRatio: '1', background: 'rgba(255,255,255,0.1)', borderRadius: '8px' }}>
                <Star size={16} />
              </div>
            );
          }
        `;
        const source = parseSnippet(snippet, 'AspectRatioIconBox.tsx');
        const violations = findAdHocIconWrapperViolations(source, 'AspectRatioIconBox.tsx');
        expect(violations.length).toBeGreaterThan(0);
      });

      it('catches icon box using namespace import `import * as Phosphor`', () => {
        const snippet = `
          import * as Phosphor from '@phosphor-icons/react';
          export function NamespaceIconBox() {
            return (
              <div style={{ width: '32px', height: '32px', background: 'rgba(255,255,255,0.1)', borderRadius: '8px' }}>
                <Phosphor.Sparkle size={18} />
              </div>
            );
          }
        `;
        const source = parseSnippet(snippet, 'NamespaceIconBox.tsx');
        const violations = findAdHocIconWrapperViolations(source, 'NamespaceIconBox.tsx');
        expect(violations.length).toBeGreaterThan(0);
      });

      it('catches icon box using em units (2em x 2em)', () => {
        const snippet = `
          import { Sparkle } from '@phosphor-icons/react';
          export function EmIconBox() {
            return (
              <div style={{ width: '2em', height: '2em', background: 'rgba(255,255,255,0.1)', borderRadius: '8px' }}>
                <Sparkle size={18} />
              </div>
            );
          }
        `;
        const source = parseSnippet(snippet, 'EmIconBox.tsx');
        const violations = findAdHocIconWrapperViolations(source, 'EmIconBox.tsx');
        expect(violations.length).toBeGreaterThan(0);
      });

      it('catches borderless gradient card container without explicit border or shadow', () => {
        const snippet = `
          export function BorderlessGradientCard() {
            return (
              <div style={{
                background: 'linear-gradient(135deg, rgba(255,255,255,0.08), rgba(255,255,255,0.02))',
                borderRadius: '16px',
                padding: '20px'
              }}>
                Borderless Card Content
              </div>
            );
          }
        `;
        const source = parseSnippet(snippet, 'BorderlessGradientCard.tsx');
        const violations = findHandRolledCardContainerViolations(source, 'BorderlessGradientCard.tsx');
        expect(violations.length).toBeGreaterThan(0);
      });

      it('catches card container using paddingInline and paddingBlock', () => {
        const snippet = `
          export function LogicalPaddingCard() {
            return (
              <div style={{
                background: 'linear-gradient(135deg, #1f2937, #111827)',
                boxShadow: '0 4px 20px rgba(0,0,0,0.3)',
                borderRadius: '16px',
                paddingInline: '24px',
                paddingBlock: '20px'
              }}>
                Logical Padding Card
              </div>
            );
          }
        `;
        const source = parseSnippet(snippet, 'LogicalPaddingCard.tsx');
        const violations = findHandRolledCardContainerViolations(source, 'LogicalPaddingCard.tsx');
        expect(violations.length).toBeGreaterThan(0);
      });

      it('catches card container disguised inside <aside> or <li> element', () => {
        const snippet = `
          export function AsideCard() {
            return (
              <aside style={{
                background: 'rgba(255,255,255,0.05)',
                border: '1px solid rgba(255,255,255,0.1)',
                borderRadius: '16px',
                padding: '20px'
              }}>
                Aside Card
              </aside>
            );
          }
        `;
        const source = parseSnippet(snippet, 'AsideCard.tsx');
        const violations = findHandRolledCardContainerViolations(source, 'AsideCard.tsx');
        expect(violations.length).toBeGreaterThan(0);
      });

    });
  });
});
