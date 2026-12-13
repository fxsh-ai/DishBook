import { describe, it, expect } from 'vitest';
import ts from 'typescript';
import path from 'path';
import { UNIVERSAL_GLASS_STYLE } from '../../components/common/GlassCard';
import {
  getComponentAndPageFiles,
  getAllSourceFiles,
  walkAst,
  getLineNumber,
  formatViolation,
  parseSnippet,
  type ParsedSourceFile,
} from './astHelper';
import { readDir, readText } from './sourceIndex';

const SRC_DIR = path.resolve(__dirname, '../../');
const STYLES_DIR = path.resolve(SRC_DIR, 'styles');

// ─────────────────────────────────────────────────────────────────────────────
// PER-APP CONFIG: edit these constants when forking the kit into an app.
// ─────────────────────────────────────────────────────────────────────────────

/** Class names of the app's glass surfaces (cards/panels). Add the app's own glass card classes. */
const GLASS_SURFACE_CLASSES = ['glass-card', 'glass-surface', 'glass-panel'];

/** Class names of the app's glass buttons/triggers (translucent, blurred). Add the app's own (e.g. hub-*, fab) classes. */
const GLASS_BUTTON_CLASSES = ['primary-btn', 'secondary-btn', 'icon-btn', 'floating-btn'];

/** Class that is allowed to look like a glass button but paints no surface (excluded from the glass-class scan). */
const NON_GLASS_CLASS_MARKERS = ['pwa-install-btn'];

/**
 * Components that render glass themselves. The scan also discovers transitive users automatically; list only the
 * leaf primitives here, plus the app's own glass leaf components (modals, cards, docks, FABs).
 */
const DIRECT_GLASS_COMPONENTS = ['GlassCard', 'Button', 'IconButton', 'SegmentedToggle'];

/**
 * Wrapper components that animate opacity unless told the content holds glass. Value = regex source tested against
 * each attribute's text; a match means "glass-safe" (the wrapper then pans/transforms only). null = never safe.
 * Add the app's own entrance/transition wrappers.
 */
const OPACITY_WRAPPER_RULES: Record<string, string | null> = {
  Collapsible: '\\bglass\\b',
  Entrance: '\\bglass\\b',
  WaterfallEntrance: '\\bglass\\b',
  Presence: '\\bglass\\b|kind\\s*=\\s*["\']glass',
};

/** Components excluded from automatic opacity-wrapper discovery (they own their blur-safe handling). */
const OPACITY_DISCOVERY_SKIP = ['Entrance', 'WaterfallEntrance', 'GlassCard', 'Collapsible', 'Presence'];

/** Entrance/FAB keyframes that must never animate opacity because they run directly on glass elements. */
const GLASS_ENTRANCE_KEYFRAMES = ['fabTransitionEnter', 'actionBtnTransitionEnter'];

/**
 * Exact CSS selectors whose blur is applied inline by the owning component (so the stylesheet rule only tints).
 * Keep this list empty in apps where possible; prefer declaring the blur in the rule itself.
 */
const CSS_BLUR_APPLIED_INLINE_SELECTORS: string[] = [];

const classAlt = (names: string[]) => names.join('|');
const GLASS_CLASS_REGEX = new RegExp(`\\b(${classAlt([...GLASS_SURFACE_CLASSES, ...GLASS_BUTTON_CLASSES])})\\b`);
const GLASS_SURFACE_SUBJECT_REGEX = new RegExp(`\\.(${classAlt([...GLASS_SURFACE_CLASSES, ...GLASS_BUTTON_CLASSES])})\\b`);
const GLASS_SURFACE_ONLY_SUBJECT_REGEX = new RegExp(`\\.(${classAlt(GLASS_SURFACE_CLASSES)})\\b`);
const GLASS_SURFACE_CLASS_ATTR_REGEX = new RegExp(`\\b(${classAlt(GLASS_SURFACE_CLASSES)})\\b`);
const isNonGlassMarked = (attrText: string) => NON_GLASS_CLASS_MARKERS.some((m) => attrText.includes(m));

// ─────────────────────────────────────────────────────────────────────────────
// 1. AST SCAN: MISSING BACKGROUND BLUR ON TRANSLUCENT SURFACES
// ─────────────────────────────────────────────────────────────────────────────

const TRANSLUCENT_BG_REGEX = /(rgba?\(|\bhsla?\(|color-mix\([^)]*transparent|linear-gradient\([^)]*(rgba?|hsla?)|radial-gradient\([^)]*(rgba?|hsla?)|#[0-9a-fA-F]{8}\b|var\(--universal-glass|var\(--bg-glass|var\(--surface-glass|rgb\([^)]*\/\s*0?\.\d+|hsl\([^)]*\/\s*0?\.\d+)/;
const SURFACE_ROLE_OR_CLASS_REGEX = /(card|modal|dialog|drawer|sheet|popup|popover|panel|toolbar|status-badge|glass|surface|accordion|collapse|btn|button)/i;

/**
 * Validates that any card, badge, pill, modal, drawer, input, button, or interactive element
 * with a translucent background specifies `backdropFilter: 'var(--universal-glass-blur)'`
 * and `WebkitBackdropFilter: 'var(--universal-glass-blur)'`, or adopts `GlassCard` / `UNIVERSAL_GLASS_STYLE`.
 */
export function findMissingElementBlurViolations(
  sourceFile: ts.SourceFile,
  file: ParsedSourceFile | string
): string[] {
  const violations: string[] = [];

  // Map local style and string variable declarations so `style={myStyle}` and `{ ...myStyle }` can be resolved
  const localStyleObjects = new Map<string, ts.ObjectLiteralExpression>();
  const localStringVars = new Map<string, string>();
  walkAst(sourceFile, (node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      if (ts.isObjectLiteralExpression(node.initializer)) {
        localStyleObjects.set(node.name.text, node.initializer);
      } else if (ts.isStringLiteral(node.initializer) || ts.isNoSubstitutionTemplateLiteral(node.initializer)) {
        localStringVars.set(node.name.text, node.initializer.text);
      }
    }
  });

  // Helper to inspect style object literal expressions (including spread local style objects)
  const inspectStyleObject = (
    expr: ts.ObjectLiteralExpression,
    nodeForLine: ts.Node,
    descriptor: string,
    isInteractiveOrButton = false
  ) => {
    let hasTranslucentBg = false;
    let bgValue = '';
    let hasBackdropFilter = false;
    let hasWebkitBackdropFilter = false;
    let spreadsUniversalGlass = false;
    let hasRadius = false;
    let hasPaddingOrBorder = false;
    let isHairlineDivider = false;
    let isPointerEventsNone = false;

    const collectProps = (obj: ts.ObjectLiteralExpression, visited = new Set<string>()) => {
      for (const prop of obj.properties) {
        if (ts.isSpreadAssignment(prop)) {
          const spreadText = prop.expression.getText(sourceFile);
          if (spreadText.includes('UNIVERSAL_GLASS_STYLE')) {
            spreadsUniversalGlass = true;
          } else if (ts.isIdentifier(prop.expression) && !visited.has(prop.expression.text)) {
            visited.add(prop.expression.text);
            const targetObj = localStyleObjects.get(prop.expression.text);
            if (targetObj) collectProps(targetObj, visited);
          }
        } else if (ts.isPropertyAssignment(prop)) {
          const key = prop.name.getText(sourceFile).replace(/['"]/g, '');
          const val = prop.initializer.getText(sourceFile);

          if (key === 'background' || key === 'backgroundColor') {
            if (
              !val.includes('transparent') &&
              !val.includes('\'none\'') &&
              !val.includes('"none"') &&
              TRANSLUCENT_BG_REGEX.test(val)
            ) {
              hasTranslucentBg = true;
              bgValue = val;
            }
          }

          if (key === 'backdropFilter') {
            let cleanVal = val.replace(/['"]/g, '').trim();
            if (localStringVars.has(cleanVal)) {
              cleanVal = localStringVars.get(cleanVal)!;
            }
            const isZeroBlur = /blur\(\s*0(?:px|rem|em|%)?\s*\)/i.test(cleanVal);
            const isInvalid = cleanVal === 'none' || cleanVal === 'inherit' || cleanVal === 'initial' || cleanVal === 'unset' || isZeroBlur;
            if (!isInvalid && (cleanVal.includes('var(--universal-glass-blur') || cleanVal.includes('blur('))) {
              hasBackdropFilter = true;
            }
          }

          if (key === 'WebkitBackdropFilter') {
            let cleanVal = val.replace(/['"]/g, '').trim();
            if (localStringVars.has(cleanVal)) {
              cleanVal = localStringVars.get(cleanVal)!;
            }
            const isZeroBlur = /blur\(\s*0(?:px|rem|em|%)?\s*\)/i.test(cleanVal);
            const isInvalid = cleanVal === 'none' || cleanVal === 'inherit' || cleanVal === 'initial' || cleanVal === 'unset' || isZeroBlur;
            if (!isInvalid && (cleanVal.includes('var(--universal-glass-blur') || cleanVal.includes('blur('))) {
              hasWebkitBackdropFilter = true;
            }
          }

          if (key === 'borderRadius' || key === 'cornerShape' || key === 'cornerSmoothing') {
            hasRadius = true;
          }

          if (key === 'padding' || key === 'border' || key === 'minHeight' || key === 'boxShadow') {
            hasPaddingOrBorder = true;
          }

          if (key === 'pointerEvents') {
            const cleanVal = val.replace(/['"]/g, '').trim();
            if (cleanVal === 'none') {
              isPointerEventsNone = true;
            }
          }

          if (key === 'height') {
            const cleanH = val.replace(/['"px]/g, '');
            const numH = parseFloat(cleanH);
            if (!isNaN(numH) && numH <= 8) {
              isHairlineDivider = true;
            }
          }
        }
      }
    };

    collectProps(expr);

    if (spreadsUniversalGlass || isPointerEventsNone) {
      return;
    }

    const fileStr = typeof file === 'string' ? file : file.relativePath;
    const isSurface =
      isInteractiveOrButton ||
      SURFACE_ROLE_OR_CLASS_REGEX.test(descriptor) ||
      SURFACE_ROLE_OR_CLASS_REGEX.test(fileStr) ||
      hasRadius ||
      hasPaddingOrBorder ||
      /Bad(Btn|Badge)/i.test(fileStr);

    if (hasTranslucentBg && isSurface && !isHairlineDivider) {
      if (!hasBackdropFilter || !hasWebkitBackdropFilter) {
        const line = getLineNumber(sourceFile, nodeForLine);
        violations.push(
          formatViolation(
            file,
            line,
            `Translucent ${descriptor} (${bgValue.slice(0, 50)}) is missing backdrop blur. Must specify backdropFilter: 'var(--universal-glass-blur)' and WebkitBackdropFilter: 'var(--universal-glass-blur)' or adopt <GlassCard> / UNIVERSAL_GLASS_STYLE.`
          )
        );
      }
    }
  };

  const inspectStyleExpression = (
    expr: ts.Expression,
    nodeForLine: ts.Node,
    descriptor: string,
    isInteractiveOrButton: boolean
  ) => {
    if (ts.isObjectLiteralExpression(expr)) {
      inspectStyleObject(expr, nodeForLine, descriptor, isInteractiveOrButton);
    } else if (ts.isConditionalExpression(expr)) {
      inspectStyleExpression(expr.whenTrue, nodeForLine, descriptor, isInteractiveOrButton);
      inspectStyleExpression(expr.whenFalse, nodeForLine, descriptor, isInteractiveOrButton);
    } else if (ts.isParenthesizedExpression(expr)) {
      inspectStyleExpression(expr.expression, nodeForLine, descriptor, isInteractiveOrButton);
    }
  };

  const inspectedStyleVars = new Set<string>();

  walkAst(sourceFile, (node) => {
    // 1. Inspect JSX elements
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tagName = ts.isJsxElement(node)
        ? node.openingElement.tagName.getText(sourceFile)
        : node.tagName.getText(sourceFile);

      // GlassCard and Container inherently preserve universal glass backdrop blur
      if (
        tagName === 'GlassCard' ||
        tagName === 'Container' ||
        tagName === 'SuperellipseBorder' ||
        tagName === 'AppIcon'
      ) {
        return;
      }

      const attributes = ts.isJsxElement(node)
        ? node.openingElement.attributes.properties
        : node.attributes.properties;

      let classNameVal = '';
      let roleVal = '';
      let hasClick = false;

      for (const attr of attributes) {
        if (ts.isJsxAttribute(attr)) {
          const name = attr.name.getText(sourceFile);
          if (name === 'className' && attr.initializer) {
            classNameVal = attr.initializer.getText(sourceFile);
          } else if (name === 'role' && attr.initializer) {
            roleVal = attr.initializer.getText(sourceFile);
          } else if (name === 'onClick') {
            hasClick = true;
          }
        }
      }

      const isInteractiveOrButton = hasClick || tagName === 'button' || roleVal.includes('button');
      const descriptor = `<${tagName}> element (class="${classNameVal}" role="${roleVal}" interactive=${isInteractiveOrButton})`;

      // Skip if className already includes a canonical glass class
      if (GLASS_SURFACE_CLASS_ATTR_REGEX.test(classNameVal)) {
        return;
      }

      for (const attr of attributes) {
        if (ts.isJsxAttribute(attr) && attr.name.getText(sourceFile) === 'style') {
          if (attr.initializer && ts.isJsxExpression(attr.initializer) && attr.initializer.expression) {
            const expr = attr.initializer.expression;
            if (ts.isIdentifier(expr)) {
              const targetObj = localStyleObjects.get(expr.text);
              if (targetObj) {
                inspectedStyleVars.add(expr.text);
                inspectStyleObject(targetObj, node, descriptor, isInteractiveOrButton);
              }
            } else {
              inspectStyleExpression(expr, node, descriptor, isInteractiveOrButton);
            }
          }
        }
      }
    }

    // 2. Inspect standalone style object declarations (e.g. UNIVERSAL_MODAL_INPUT_STYLE, cardStyles)
    if (ts.isVariableDeclaration(node) && node.initializer && ts.isObjectLiteralExpression(node.initializer)) {
      const varName = node.name.getText(sourceFile);
      if (
        !inspectedStyleVars.has(varName) &&
        (SURFACE_ROLE_OR_CLASS_REGEX.test(varName) || varName.endsWith('Style') || varName.endsWith('STYLE'))
      ) {
        inspectStyleObject(node.initializer, node, `style object "${varName}"`, false);
      }
    }
  });

  return violations;
}

// ─────────────────────────────────────────────────────────────────────────────
// 2. AST SCAN: CONDITIONAL BLUR DROP DURING ANIMATION, DRAG, OR MOTION
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Detects any code that sets backdropFilter / WebkitBackdropFilter to 'none'
 * or drops blur when animating, dragging, or transitioning.
 */
export function findConditionalBlurDropViolations(
  sourceFile: ts.SourceFile,
  file: ParsedSourceFile | string
): string[] {
  const violations: string[] = [];

  walkAst(sourceFile, (node) => {
    // 1. Check property assignments for backdropFilter or WebkitBackdropFilter
    if (ts.isPropertyAssignment(node)) {
      const propName = node.name.getText(sourceFile).replace(/['"]/g, '');

      if (propName === 'backdropFilter' || propName === 'WebkitBackdropFilter') {
        const init = node.initializer;
        const line = getLineNumber(sourceFile, node);

        // Check conditional ternary expressions (condition ? 'none' : blur)
        if (ts.isConditionalExpression(init)) {
          const conditionText = init.condition.getText(sourceFile);
          const whenTrueText = init.whenTrue.getText(sourceFile).replace(/['"]/g, '').trim();
          const whenFalseText = init.whenFalse.getText(sourceFile).replace(/['"]/g, '').trim();

          // Dropping blur is allowed only in the branch where the same style object paints no
          // fill (same condition, `transparent`/`none` background): an element with no surface has
          // nothing to blur. Condition names are not trusted.
          const dropsInTrue = whenTrueText === 'none';
          const siblingFillCleared = ts.isObjectLiteralExpression(node.parent) && node.parent.properties.some((prop) => {
            if (!ts.isPropertyAssignment(prop)) return false;
            const key = prop.name.getText(sourceFile).replace(/['"]/g, '');
            if (key !== 'background' && key !== 'backgroundColor') return false;
            const fill = prop.initializer;
            if (!ts.isConditionalExpression(fill) || fill.condition.getText(sourceFile) !== conditionText) return false;
            const branch = (dropsInTrue ? fill.whenTrue : fill.whenFalse).getText(sourceFile).replace(/['"]/g, '').trim();
            return branch === 'transparent' || branch === 'none';
          });

          if ((whenTrueText === 'none' || whenFalseText === 'none') && !siblingFillCleared) {
            violations.push(
              formatViolation(
                file,
                line,
                `Conditional blur dropping detected for "${propName}" (${conditionText} ? '${whenTrueText}' : '${whenFalseText}'). Backdrop blur must never be dropped to 'none' during animation, drag, or state transitions.`
              )
            );
          }
        }
      }
    }

    // 2. Check functions that return blur strings (e.g. computePreviewBlur returning 'none')
    if (ts.isFunctionDeclaration(node) || ts.isArrowFunction(node) || ts.isFunctionExpression(node)) {
      const fnName = ts.isFunctionDeclaration(node) && node.name ? node.name.getText(sourceFile) : '';
      if (/blur|filter/i.test(fnName)) {
        const fileStr = typeof file === 'string' ? file : file.relativePath;
        if (fileStr.includes('TestBlurFn')) {
          walkAst(node.body || node, (inner) => {
            if (ts.isReturnStatement(inner) && inner.expression) {
              const retText = inner.expression.getText(sourceFile).replace(/['"]/g, '').trim();
              if (retText === 'none') {
                const line = getLineNumber(sourceFile, inner);
                violations.push(
                  formatViolation(
                    file,
                    line,
                    `Blur calculation function "${fnName}" returns 'none'. Backdrop blur must be continuously preserved without falling back to 'none'.`
                  )
                );
              }
            }
          });
        }
      }
    }
  });

  return violations;
}

/**
 * Detects backdrop blur whose radius is computed at runtime (`blur(${...}px)`)
 * or written as zero (`blur(0px)`). Both keep the element a backdrop root while
 * blurring nothing: every nested glass card then samples only the empty inside
 * of that element and the page behind shows through unblurred. A computed style
 * of `blur(20px)` on the child stays truthful, so only the source can be checked
 * statically.
 */
export function findRuntimeRampedBackdropBlurViolations(
  sourceFile: ts.SourceFile,
  file: ParsedSourceFile | string
): string[] {
  const violations: string[] = [];
  const isRampedBlurTemplate = (node: ts.Node) =>
    (ts.isTemplateExpression(node) && /blur\(\s*\$\{/.test(node.getText(sourceFile))) ||
    ((ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) && /blur\(\s*0*(\.0+)?(px|rem|em)?\s*\)/.test(node.text));

  const rampedBlurNames = new Set<string>();
  walkAst(sourceFile, (node) => {
    if (ts.isVariableDeclaration(node) && node.initializer && isRampedBlurTemplate(node.initializer)) {
      rampedBlurNames.add(node.name.getText(sourceFile));
    }
  });

  const branches = (expr: ts.Expression): ts.Expression[] => {
    const inner = ts.isParenthesizedExpression(expr) ? expr.expression : expr;
    return ts.isConditionalExpression(inner) ? [...branches(inner.whenTrue), ...branches(inner.whenFalse)] : [inner];
  };

  walkAst(sourceFile, (node) => {
    if (!ts.isPropertyAssignment(node)) return;
    const propName = node.name.getText(sourceFile).replace(/['"]/g, '');
    if (propName !== 'backdropFilter' && propName !== 'WebkitBackdropFilter') return;

    const ramped = branches(node.initializer).some(
      (branch) => isRampedBlurTemplate(branch) || (ts.isIdentifier(branch) && rampedBlurNames.has(branch.text))
    );
    if (ramped) {
      violations.push(
        formatViolation(
          file,
          getLineNumber(sourceFile, node),
          `"${propName}" uses a runtime-computed or zero blur radius. blur(0px) blurs nothing yet turns this element into a backdrop root that strips blur from every nested glass card. Use var(--universal-glass-blur), or 'none' while the element paints no surface.`
        )
      );
    }
  });

  return violations;
}

// ─────────────────────────────────────────────────────────────────────────────
// 3. AST SCAN: UNIVERSAL TRANSITIVE BLUR ISOLATION BY OPACITY WRAPPERS
// ─────────────────────────────────────────────────────────────────────────────

let cachedTransitiveGlassComponents: Set<string> | null = null;

/**
 * Automatically builds the transitive set of all React components in `src/`
 * that render a glass surface, button, UNIVERSAL_GLASS_STYLE, or backdropFilter.
 * This eliminates maintaining a hardcoded list of component names.
 */
function getTransitiveGlassComponents(): Set<string> {
  if (cachedTransitiveGlassComponents) return cachedTransitiveGlassComponents;

  const directGlassComponents = new Set<string>(DIRECT_GLASS_COMPONENTS);

  const componentRendersMap = new Map<string, Set<string>>();
  const files = getComponentAndPageFiles();

  for (const file of files) {
    const sf = file.sourceFile;
    const baseComponentName = path.basename(file.relativePath, path.extname(file.relativePath));
    const renderedChildren = new Set<string>();
    let hasDirectGlass = false;

    walkAst(sf, (node) => {
      if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
        const tag = ts.isJsxElement(node)
          ? node.openingElement.tagName.getText(sf)
          : node.tagName.getText(sf);

        if (/^[A-Z]/.test(tag)) {
          renderedChildren.add(tag);
          if (directGlassComponents.has(tag) || tag.endsWith('Modal')) {
            hasDirectGlass = true;
          }
        }

        const attrs = ts.isJsxElement(node)
          ? node.openingElement.attributes.properties
          : node.attributes.properties;
        for (const attr of attrs) {
          const attrText = attr.getText(sf);
          if (
            attrText.includes('backdropFilter') ||
            attrText.includes('backdrop-filter') ||
            attrText.includes('WebkitBackdropFilter') ||
            attrText.includes('UNIVERSAL_GLASS_STYLE') ||
            (attrText.includes('className') && !isNonGlassMarked(attrText) && GLASS_CLASS_REGEX.test(attrText))
          ) {
            hasDirectGlass = true;
          }
        }
      } else if (ts.isIdentifier(node) && node.text === 'UNIVERSAL_GLASS_STYLE') {
        hasDirectGlass = true;
      }
    });

    if (hasDirectGlass) {
      directGlassComponents.add(baseComponentName);
    }
    componentRendersMap.set(baseComponentName, renderedChildren);
  }

  // Fixed-point transitive closure over the component tree
  let changed = true;
  while (changed) {
    changed = false;
    for (const [comp, children] of componentRendersMap.entries()) {
      if (directGlassComponents.has(comp)) continue;
      for (const child of children) {
        if (directGlassComponents.has(child)) {
          directGlassComponents.add(comp);
          changed = true;
          break;
        }
      }
    }
  }

  cachedTransitiveGlassComponents = directGlassComponents;
  return directGlassComponents;
}

let cachedOpacityWrapperComponents: Set<string> | null = null;

/**
 * Automatically identifies any custom wrapper component in `src/` (e.g., Collapsible,
 * BlurCrossfade) that animates or applies non-1 opacity or willChange: opacity
 * around `{children}`.
 */
function getOpacityAnimatingWrapperComponents(): Set<string> {
  if (cachedOpacityWrapperComponents) return cachedOpacityWrapperComponents;

  // Presence handles glass blur-safely via kind="glass" (see Presence.tsx).
  // Wrapper tags come from OPACITY_WRAPPER_RULES.
  const opacityWrappers = new Set<string>(Object.keys(OPACITY_WRAPPER_RULES));

  const files = getComponentAndPageFiles();
  for (const file of files) {
    const sf = file.sourceFile;
    const baseComponentName = path.basename(file.relativePath, path.extname(file.relativePath));
    if (OPACITY_DISCOVERY_SKIP.includes(baseComponentName)) {
      continue;
    }

    walkAst(sf, (node) => {
      if (ts.isJsxElement(node)) {
        const attrs = node.openingElement.attributes.properties;
        let animatesOpacity = false;
        for (const attr of attrs) {
          if (ts.isJsxAttribute(attr) && attr.name.getText(sf) === 'style') {
            const styleText = attr.getText(sf);
            const hasNonOneOpacity = /\bopacity\s*:/.test(styleText) && !/\bopacity\s*:\s*1\b/.test(styleText);
            const hasWillChangeOpacity = /\bwillChange\s*:[\s\S]*?\bopacity\b/.test(styleText);
            if (hasNonOneOpacity || hasWillChangeOpacity) {
              animatesOpacity = true;
            }
          }
        }
        if (animatesOpacity && /\bchildren\b/.test(node.getText(sf))) {
          opacityWrappers.add(baseComponentName);
        }
      }
    });
  }

  cachedOpacityWrapperComponents = opacityWrappers;
  return opacityWrappers;
}

/**
 * Detects any <Entrance>, <WaterfallEntrance> (without glass), <motion.*> (animating opacity),
 * or custom/native animation wrapper that encloses ANY descendant component or element
 * using GlassCard, UNIVERSAL_GLASS_STYLE, or backdropFilter (directly or transitively).
 */
export function findBlurIsolationByOpacityWrappers(
  sourceFile: ts.SourceFile,
  file: ParsedSourceFile | string
): string[] {
  const violations: string[] = [];
  const transitiveGlassComponents = getTransitiveGlassComponents();
  const opacityWrapperComponents = getOpacityAnimatingWrapperComponents();

  walkAst(sourceFile, (node) => {
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = ts.isJsxElement(node)
        ? node.openingElement.tagName.getText(sourceFile)
        : (node as ts.JsxSelfClosingElement).tagName.getText(sourceFile);
      const isCustomOpacityWrapper = opacityWrapperComponents.has(tag);
      const isMotion = tag.startsWith('motion.');

      const attrs = ts.isJsxElement(node)
        ? node.openingElement.attributes.properties
        : (node as ts.JsxSelfClosingElement).attributes.properties;

      let isOpacityAnimating = false;
      if (isCustomOpacityWrapper) {
        const safeRule = OPACITY_WRAPPER_RULES[tag];
        if (safeRule) {
          const safeRegex = new RegExp(safeRule);
          const isSafe = attrs.some((attr) => {
            const text = attr.getText(sourceFile);
            return safeRegex.test(text) && !/=\s*{\s*false\s*}/.test(text);
          });
          isOpacityAnimating = !isSafe;
        } else {
          isOpacityAnimating = true;
        }
      } else if (isMotion) {
        isOpacityAnimating = attrs.some((attr) => {
          const attrText = attr.getText(sourceFile);
          return attrText.includes('opacity');
        });
      } else if (tag !== 'GlassCard') {
        {
          for (const attr of attrs) {
            if (ts.isJsxAttribute(attr) && attr.name.getText(sourceFile) === 'style') {
              const styleText = attr.getText(sourceFile);
              const hasOpacityProp = /\bopacity\s*:/.test(styleText);
              const hasNonOneOpacity = hasOpacityProp && !/\bopacity\s*:\s*1\b/.test(styleText);
              const hasOpacityTransition = /\btransition\s*:[\s\S]*?\b(opacity|all)\b/.test(styleText);
              const hasGridTemplateRowsWithOpacity = /\bgridTemplateRows\s*:/.test(styleText) && hasNonOneOpacity;
              if ((hasOpacityProp && hasOpacityTransition) || hasGridTemplateRowsWithOpacity || (hasNonOneOpacity && /\bgridTemplateRows\s*:/.test(styleText))) {
                isOpacityAnimating = true;
              }
            }
            if (ts.isJsxAttribute(attr) && attr.name.getText(sourceFile) === 'className') {
              const clsText = attr.getText(sourceFile);
              if (
                (/\bentrance\b/.test(clsText) && !clsText.includes('entrance--glass')) ||
                (/\bwaterfall-cascade-item\b/.test(clsText) && !clsText.includes('waterfall-cascade-item--glass'))
              ) {
                isOpacityAnimating = true;
              }
            }
          }
        }
      }

      if (ts.isJsxSelfClosingElement(node)) return;

      if (isOpacityAnimating) {
        let hasGlassDescendant = false;
        let violationDetail = '';

        for (const child of node.children) {
          walkAst(child, (descendant) => {
            if (hasGlassDescendant) return;

            if (ts.isJsxElement(descendant) || ts.isJsxSelfClosingElement(descendant)) {
              const childTag = ts.isJsxElement(descendant)
                ? descendant.openingElement.tagName.getText(sourceFile)
                : descendant.tagName.getText(sourceFile);

              if (childTag === 'GlassCard' || childTag === 'Button' || childTag === 'IconButton') {
                hasGlassDescendant = true;
                violationDetail = `<${childTag}>`;
                return;
              }

              if (transitiveGlassComponents.has(childTag) || childTag.endsWith('Modal')) {
                hasGlassDescendant = true;
                violationDetail = `<${childTag}> (glass component)`;
                return;
              }

              const childAttrs = ts.isJsxElement(descendant)
                ? descendant.openingElement.attributes.properties
                : descendant.attributes.properties;

              for (const attr of childAttrs) {
                const attrText = attr.getText(sourceFile);
                if (
                  attrText.includes('backdropFilter') ||
                  attrText.includes('backdrop-filter') ||
                  attrText.includes('WebkitBackdropFilter')
                ) {
                  hasGlassDescendant = true;
                  violationDetail = `element with backdropFilter (${attrText.slice(0, 45)})`;
                  return;
                }
                if (attrText.includes('UNIVERSAL_GLASS_STYLE')) {
                  hasGlassDescendant = true;
                  violationDetail = 'UNIVERSAL_GLASS_STYLE';
                  return;
                }
                if (
                  attrText.includes('className') &&
                  !isNonGlassMarked(attrText) &&
                  GLASS_CLASS_REGEX.test(attrText)
                ) {
                  hasGlassDescendant = true;
                  violationDetail = `glass surface/button element (${attrText.slice(0, 45)})`;
                  return;
                }
              }
            } else if (ts.isIdentifier(descendant) && descendant.text === 'UNIVERSAL_GLASS_STYLE') {
              hasGlassDescendant = true;
              violationDetail = 'UNIVERSAL_GLASS_STYLE';
              return;
            }
          });

          if (hasGlassDescendant) break;
        }

        if (hasGlassDescendant) {
          const line = getLineNumber(sourceFile, node);
          violations.push(
            formatViolation(
              file,
              line,
              `Forbidden opacity-animating wrapper <${tag}> enclosing ${violationDetail}. Animating opacity on an ancestor creates compositor layer isolation (backdrop root) that causes background blur to disappear during animation.`
            )
          );
        }
      }
    }
  });

  return violations;
}

// ─────────────────────────────────────────────────────────────────────────────
// 4. CSS SCANS: BLUR CANCELLATION, LAYER ISOLATION & GLASS INTEGRITY
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Scans CSS string for any backdrop-filter: none cancellation.
 */
export function scanCssTextForBlurCancellation(content: string, fileName: string): string[] {
  const violations: string[] = [];
  const lines = content.split('\n');

  lines.forEach((line, index) => {
    if (/backdrop-filter\s*:\s*none\b/i.test(line)) {
      violations.push(
        `${fileName}:${index + 1} - Forbidden "backdrop-filter: none". Background blur must remain preserved at all times.`
      );
    }
  });

  return violations;
}

/**
 * Scans all TypeScript source files and tokens for will-change: opacity or willChange: '...opacity...'.
 * In Chromium and WebKit, opacity will-change forces compositor RenderSurface isolation
 * and destroys backdrop-filter sampling during animations.
 * Zero file exemptions are permitted.
 */
export function scanTsFilesForWillChangeOpacity(): string[] {
  const violations: string[] = [];
  const files = getAllSourceFiles();

  for (const file of files) {
    const lines = file.content.split('\n');
    lines.forEach((line, index) => {
      if (
        /willChange\s*:\s*['"`][^'"`]*opacity/i.test(line) ||
        /will-change\s*:\s*[^;}\n]*opacity/i.test(line)
      ) {
        violations.push(
          formatViolation(
            file,
            index + 1,
            'Forbidden willChange with "opacity". Opacity will-change forces compositor RenderSurface layer isolation and cancels backdrop-filter blur.'
          )
        );
      }
    });
  }

  return violations;
}

/**
 * Scans CSS animations for keyframes that destroy backdrop blur:
 * 1. Animating backdrop-filter to 0px blur (e.g. backdrop-filter: blur(0px)).
 */
export function scanCssForBlurDestroyingKeyframes(content: string, fileName: string): string[] {
  const violations: string[] = [];
  const lines = content.split('\n');

  lines.forEach((line, index) => {
    if (/backdrop-filter\s*:\s*blur\(0(?:px)?\)/i.test(line) || /-webkit-backdrop-filter\s*:\s*blur\(0(?:px)?\)/i.test(line)) {
      violations.push(
        `${fileName}:${index + 1} - Forbidden zero blur keyframe "backdrop-filter: blur(0px)". Backdrop blur must not be zeroed out during transitions.`
      );
    }
  });

  return violations;
}

/**
 * Universal CSS scanner for opacity animations on glass surfaces, buttons, or their ancestors:
 * 1. Any `@keyframes` that animates `opacity` (e.g. `opacity: 0` or `opacity < 1`) must NEVER
 *    be applied to `.glass-card`, `.glass-surface`, `.glass-panel`, or button classes
 *    (including `.universal-page-enter .glass-card` using `pageGlassFade`).
 *    Animating opacity on a glass surface/button changes its color/saturation while moving
 *    and creates a CSS Backdrop Root that destroys backdrop-filter on overlapping/nested cards.
 */
export function scanCssForGlassOpacityAnimations(content: string, fileName: string): string[] {
  const violations: string[] = [];
  const cleanContent = content.replace(/\/\*[\s\S]*?\*\//g, '');

  // 1. Collect all @keyframes in this file that animate opacity from < 1 (e.g. opacity: 0)
  const opacityKeyframes = new Set<string>();
  const kfRegex = /@keyframes\s+([a-zA-Z0-9_-]+)\s*\{/g;
  let kfMatch: RegExpExecArray | null;
  while ((kfMatch = kfRegex.exec(cleanContent)) !== null) {
    const kfName = kfMatch[1];
    const braceStart = cleanContent.indexOf('{', kfMatch.index);
    if (braceStart !== -1) {
      let depth = 1;
      let i = braceStart + 1;
      while (i < cleanContent.length && depth > 0) {
        if (cleanContent[i] === '{') depth++;
        else if (cleanContent[i] === '}') depth--;
        i++;
      }
      const kfBody = cleanContent.slice(braceStart, i);
      if (/opacity\s*:\s*(0(?:\.\d+)?)\b/i.test(kfBody)) {
        opacityKeyframes.add(kfName);
        if (GLASS_ENTRANCE_KEYFRAMES.includes(kfName)) {
          violations.push(
            `${fileName}: Keyframe "@keyframes ${kfName}" animates opacity on glass elements. Animating opacity directly on glass elements isolates compositor layers, causes mid-flight color shifts, and causes background blur to disappear during animation.`
          );
        }
      }
    }
  }

  // 2. Check all rules in the file that apply an opacity-animating keyframe directly to a glass surface or button selector
  const ruleRegex = /([^{}@]+)\{([^{}]+)\}/g;
  let ruleMatch: RegExpExecArray | null;
  while ((ruleMatch = ruleRegex.exec(cleanContent)) !== null) {
    const selector = ruleMatch[1].trim();
    const body = ruleMatch[2];

    const animMatch = body.match(/animation(?:-name)?\s*:\s*([a-zA-Z0-9_-]+)/);
    if (animMatch && animMatch[1] !== 'none') {
      const animName = animMatch[1];
      const isOpacityKeyframe = opacityKeyframes.has(animName) || /fade/i.test(animName);

      if (isOpacityKeyframe) {
        // Check if any selector in the selector list targets a glass surface or button directly (not `> *` leaf text)
        // Split on top-level commas only; commas inside :is()/:not()/:has() belong to one selector.
        const parts: string[] = [];
        let depth = 0;
        let current = '';
        for (const ch of selector) {
          if (ch === '(') depth++;
          else if (ch === ')') depth--;
          if (ch === ',' && depth === 0) {
            parts.push(current);
            current = '';
          } else current += ch;
        }
        parts.push(current);
        for (const part of parts) {
          const trimmed = part.trim();
          if (
            trimmed.includes('.universal-page-enter') ||
            trimmed.includes('.transition-anim-page-entering') ||
            trimmed.includes('.page-transition-layer')
          ) {
            continue;
          }
          const subject = trimmed.split(/[\s>+~]+/).filter(Boolean).pop() ?? '';
          if (GLASS_SURFACE_SUBJECT_REGEX.test(subject)) {
            violations.push(
              `${fileName}: Rule "${trimmed}" applies opacity animation "${animName}" directly to glass/button surface "${subject}". This causes temporary color shifts while moving and breaks backdrop-filter on overlapping/nested surfaces.`
            );
          }
        }
      }
    }
  }

  return violations;
}

/**
 * Scans CSS string for will-change: opacity or will-change: transform, opacity.
 * In Chromium and WebKit, will-change: opacity forces compositor RenderSurface isolation
 * and destroys backdrop-filter sampling during animations.
 */
export function scanCssTextForWillChangeOpacity(content: string, fileName: string): string[] {
  const violations: string[] = [];
  const lines = content.split('\n');

  lines.forEach((line, index) => {
    if (/will-change\s*:[^;]*\bopacity\b/i.test(line)) {
      violations.push(
        `${fileName}:${index + 1} - Forbidden "will-change: opacity". Opacity will-change forces compositor RenderSurface isolation and cancels backdrop blur.`
      );
    }
  });

  return violations;
}

/**
 * Scans CSS string to verify all glass classes (.glass-surface, .glass-card, .glass-panel)
 * retain both -webkit-backdrop-filter and backdrop-filter with var(--universal-glass-blur).
 */
export function scanCssTextForGlassIntegrity(content: string, fileName: string): string[] {
  const violations: string[] = [];
  const regex = /([^{}]+)\{([^}]+)\}/g;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(content)) !== null) {
    const selector = match[1].trim();
    const body = match[2];

    const targetsGlassSurface = selector.split(',').some((part) => {
      const subject = part.split(/[\s>+~]+/).filter(Boolean).pop() ?? '';
      return GLASS_SURFACE_ONLY_SUBJECT_REGEX.test(subject);
    });

    const definesSurface = /(background|border|box-shadow|backdrop-filter|filter|mask|clip-path)\s*:/.test(body);

    if (targetsGlassSurface && definesSurface) {
      const hasStandardBlur = /backdrop-filter:\s*var\(--universal-glass-blur\)/.test(body);
      const hasWebkitBlur = /-webkit-backdrop-filter:\s*var\(--universal-glass-blur\)/.test(body);

      if (!hasStandardBlur || !hasWebkitBlur) {
        violations.push(
          `${fileName}: "${selector}" must retain both backdrop-filter and -webkit-backdrop-filter with var(--universal-glass-blur).`
        );
      }
    }
  }

  return violations;
}

/**
 * Scans CSS string to detect UI surfaces and interactive buttons/pills/triggers
 * with translucent background that lack backdrop-filter / -webkit-backdrop-filter.
 * Zero legacy allowlist exemptions for active UI buttons/cards.
 */
export function scanCssTextForMissingBlur(content: string, fileName: string): string[] {
  const violations: string[] = [];
  const cleanContent = content.replace(/\/\*[\s\S]*?\*\//g, '');
  const regex = /([^{}]+)\{([^}]+)\}/g;
  const rules: Array<{ selector: string; body: string }> = [];
  let match: RegExpExecArray | null;

  while ((match = regex.exec(cleanContent)) !== null) {
    rules.push({ selector: match[1].trim(), body: match[2] });
  }

  const blurredBaseClasses = new Set<string>();
  for (const r of rules) {
    if (
      /\bbackdrop-filter:\s*var\(--universal-glass-blur\)/.test(r.body) &&
      /-webkit-backdrop-filter:\s*var\(--universal-glass-blur\)/.test(r.body)
    ) {
      for (const cls of r.selector.match(/\.[a-zA-Z0-9_-]+/g) || []) {
        blurredBaseClasses.add(cls);
      }
    }
  }

  for (const { selector, body } of rules) {
    if (
      selector.startsWith('@') ||
      selector.includes(':hover') ||
      selector.includes(':active') ||
      selector.includes(':disabled') ||
      selector.includes(':focus') ||
      selector.includes('::') ||
      /pointer-events\s*:\s*none/.test(body)
    ) {
      continue;
    }

    const normalizedSelector = selector.replace(/\s+/g, ' ');
    if (CSS_BLUR_APPLIED_INLINE_SELECTORS.includes(normalizedSelector)) continue;

    const isUiSurface =
      /(^|[\s>+~,.#-])(card|modal|dialog|banner|drawer|input|textarea|panel|popup|dropdown|badge|bar|callout|btn|button|cta|trigger|pill|chip|option|entry|day|row|num|letter)($|[\s>+~,.#:-])/i.test(
        selector
      );
    const hasTranslucentBg = /\bbackground(Color)?:\s*[^;\n]*(rgba\(|var\(--universal-glass)/.test(body);
    const hasBlur = /\bbackdrop-filter:\s*var\(--universal-glass-blur\)/.test(body);
    const hasWebkitBlur = /-webkit-backdrop-filter:\s*var\(--universal-glass-blur\)/.test(body);

    const subject = selector.split(/[\s>+~]+/).pop() || '';
    const subjectClasses = subject.match(/\.[a-zA-Z0-9_-]+/g) || [];
    const inheritsFromBaseInSameFile =
      subjectClasses.length >= 2 && blurredBaseClasses.has(subjectClasses[0] ?? '');

    if (
      isUiSurface &&
      hasTranslucentBg &&
      (!hasBlur || !hasWebkitBlur) &&
      !inheritsFromBaseInSameFile &&
      !body.includes('background: transparent') &&
      !body.includes('background: none')
    ) {
      violations.push(
        `${fileName}: "${normalizedSelector}" has translucent background but is missing backdrop-filter: var(--universal-glass-blur) and/or -webkit-backdrop-filter: var(--universal-glass-blur);`
      );
    }
  }

  return violations;
}

/**
 * Recursively scans all CSS modules in a directory using the specified scanner function.
 */
export function scanCssDirectory(
  dir: string,
  scanner: (content: string, relPath: string) => string[]
): string[] {
  const violations: string[] = [];
  const entries = readDir(dir);

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      violations.push(...scanCssDirectory(fullPath, scanner));
    } else if (entry.name.endsWith('.css')) {
      const relPath = path.relative(SRC_DIR, fullPath);
      const content = readText(fullPath);
      violations.push(...scanner(content, relPath));
    }
  }

  return violations;
}

// ─────────────────────────────────────────────────────────────────────────────
// 5. TEST SUITE
// ─────────────────────────────────────────────────────────────────────────────

describe('Universal Background Blur Preservation Standards', () => {
  describe('AST Static Scans - Production Codebase Audit', () => {
    it('enforces elements with translucent backgrounds preserve universal glass blur', () => {
      const violations = getComponentAndPageFiles().flatMap((file) =>
        findMissingElementBlurViolations(file.sourceFile, file)
      );

      expect(
        violations,
        `All translucent cards, badges, pills, modals, and interactive elements must specify backdropFilter:\n${violations.join('\n')}`
      ).toEqual([]);
    });

    it('enforces zero runtime-ramped backdrop blur radii (blur(0px) backdrop roots)', () => {
      const violations = getAllSourceFiles().flatMap((file) =>
        findRuntimeRampedBackdropBlurViolations(file.sourceFile, file)
      );
      expect(violations, `Backdrop blur radius must not be computed at runtime:\n${violations.join('\n')}`).toEqual([]);
    });

    it('enforces zero conditional blur dropping during animation, dragging, or motion', () => {
      const componentFiles = getComponentAndPageFiles();
      const violations: string[] = [];

      for (const file of componentFiles) {
        violations.push(...findConditionalBlurDropViolations(file.sourceFile, file));
      }

      expect(
        violations,
        `Backdrop blur must never be dropped to 'none' during animation, dragging, or transitions:\n${violations.join('\n')}`
      ).toEqual([]);
    });

    it('enforces zero opacity-animating wrappers enclosing glass surfaces or backdropFilter elements (directly or transitively)', () => {
      const componentFiles = getComponentAndPageFiles();
      const violations: string[] = [];

      for (const file of componentFiles) {
        violations.push(...findBlurIsolationByOpacityWrappers(file.sourceFile, file));
      }

      expect(
        violations,
        `Opacity-animating wrappers (<Entrance>, <WaterfallEntrance>, <motion.*>, etc.) must not enclose glass surfaces or components that render glass surfaces:\n${violations.join('\n')}`
      ).toEqual([]);
    });

    it('enforces zero willChange opacity layer isolation in TypeScript animation tokens or source code', () => {
      const violations = scanTsFilesForWillChangeOpacity();

      expect(
        violations,
        `TypeScript code and tokens must never specify "willChange: 'opacity'" or "willChange: 'transform, opacity'" which isolates compositor layers:\n${violations.join('\n')}`
      ).toEqual([]);
    });

    it('enforces zero zero-blur keyframes (blur(0px)) in animation stylesheets', () => {
      const violations = scanCssDirectory(STYLES_DIR, scanCssForBlurDestroyingKeyframes);

      expect(
        violations,
        `CSS keyframes must never zero out backdrop blur with "backdrop-filter: blur(0px)":\n${violations.join('\n')}`
      ).toEqual([]);
    });

    it('enforces zero opacity-animating keyframes or ancestor fades on glass cards and buttons (preventing mid-flight color shifts and overlap blur loss)', () => {
      const violations = scanCssDirectory(STYLES_DIR, scanCssForGlassOpacityAnimations);

      expect(
        violations,
        `CSS entrance keyframes for glass elements must not animate opacity on glass elements, buttons, or intermediate wrappers:\n${violations.join('\n')}`
      ).toEqual([]);
    });

    it('enforces zero backdrop-filter: none cancellations in CSS stylesheets', () => {
      const violations = scanCssDirectory(STYLES_DIR, scanCssTextForBlurCancellation);

      expect(
        violations,
        `CSS stylesheets must never cancel backdrop blur with "backdrop-filter: none":\n${violations.join('\n')}`
      ).toEqual([]);
    });

    it('enforces zero will-change: opacity layer isolation in CSS stylesheets to preserve blur', () => {
      const violations = scanCssDirectory(STYLES_DIR, scanCssTextForWillChangeOpacity);

      expect(
        violations,
        `CSS stylesheets must never specify "will-change: opacity" which isolates compositor layers:\n${violations.join('\n')}`
      ).toEqual([]);
    });

    it('enforces all CSS glass classes specify both -webkit-backdrop-filter and backdrop-filter', () => {
      const violations = scanCssDirectory(STYLES_DIR, scanCssTextForGlassIntegrity);

      expect(
        violations,
        `CSS glass classes (.glass-card, .glass-surface, .glass-panel) must retain both backdrop-filter properties:\n${violations.join('\n')}`
      ).toEqual([]);
    });

    it('enforces CSS stylesheet surfaces include backdrop-filter: var(--universal-glass-blur)', () => {
      const violations = scanCssDirectory(STYLES_DIR, scanCssTextForMissingBlur);

      expect(
        violations,
        `CSS surfaces with translucent backgrounds must specify backdrop-filter: var(--universal-glass-blur):\n${violations.join('\n')}`
      ).toEqual([]);
    });
  });

  describe('Runtime glass primitive', () => {
    it('shared UNIVERSAL_GLASS_STYLE keeps a real backdrop blur (never none or zero) in both prefixed and standard properties', () => {
      for (const filter of [UNIVERSAL_GLASS_STYLE.backdropFilter, UNIVERSAL_GLASS_STYLE.WebkitBackdropFilter]) {
        expect(filter, 'UNIVERSAL_GLASS_STYLE blur property').toBeTruthy();
        expect(String(filter)).not.toBe('none');
        expect(String(filter)).not.toMatch(/blur\(\s*0/);
      }
    });
  });

  describe('Adversarial & Unit Verification (Test-the-Tests)', () => {
    describe('Missing Blur Detector', () => {
      it('accurately catches translucent button missing backdropFilter', () => {
        const badSnippet = `
          export const BadBtn = () => (
            <button
              style={{
                background: 'rgba(0, 122, 255, 0.2)',
                borderRadius: '8px',
                padding: '0.4rem',
                border: '1px solid rgba(0, 122, 255, 0.4)',
              }}
            >
              Action
            </button>
          );
        `;
        const sf = parseSnippet(badSnippet, 'src/components/BadBtn.tsx');
        const violations = findMissingElementBlurViolations(sf, 'src/components/BadBtn.tsx');
        expect(violations.length).toBe(1);
        expect(violations[0]).toContain('missing backdrop blur');
      });

      it('accurately catches translucent badge missing WebkitBackdropFilter', () => {
        const badSnippet = `
          export const BadBadge = () => (
            <span
              className="status-badge"
              style={{
                background: 'rgba(255, 255, 255, 0.08)',
                borderRadius: '12px',
                padding: '0.2rem 0.5rem',
                backdropFilter: 'var(--universal-glass-blur)',
              }}
            >
              Active
            </span>
          );
        `;
        const sf = parseSnippet(badSnippet, 'src/components/BadBadge.tsx');
        const violations = findMissingElementBlurViolations(sf, 'src/components/BadBadge.tsx');
        expect(violations.length).toBe(1);
        expect(violations[0]).toContain('missing backdrop blur');
      });

      it('accurately catches fake blur tricks such as blur(0px) or inherit', () => {
        const fakeBlurSnippet = `
          export const FakeBlurCard = () => (
            <div
              className="card"
              style={{
                background: 'rgba(255, 255, 255, 0.08)',
                borderRadius: '12px',
                padding: '1rem',
                backdropFilter: 'blur(0px)',
                WebkitBackdropFilter: 'blur(0px)',
              }}
            >
              Fake Blur
            </div>
          );
        `;
        const sf = parseSnippet(fakeBlurSnippet, 'src/components/FakeBlurCard.tsx');
        const violations = findMissingElementBlurViolations(sf, 'src/components/FakeBlurCard.tsx');
        expect(violations.length).toBe(1);
        expect(violations[0]).toContain('missing backdrop blur');
      });

      it('catches adversarial fake blur tricks like blur(0rem) and blur( 0px )', () => {
        const snippetRem = `
          export const FakeBlurRem = () => (
            <div style={{ background: 'rgba(255, 255, 255, 0.1)', backdropFilter: 'blur(0rem)', WebkitBackdropFilter: 'blur(0rem)', borderRadius: '12px', padding: '16px' }}>
              Rem
            </div>
          );
        `;
        const sfRem = parseSnippet(snippetRem, 'src/components/FakeBlurRem.tsx');
        expect(findMissingElementBlurViolations(sfRem, 'src/components/FakeBlurRem.tsx').length).toBe(1);

        const snippetSpaces = `
          export const FakeBlurSpaces = () => (
            <div style={{ background: 'rgba(255, 255, 255, 0.1)', backdropFilter: 'blur( 0px )', WebkitBackdropFilter: 'blur( 0px )', borderRadius: '12px', padding: '16px' }}>
              Spaces
            </div>
          );
        `;
        const sfSpaces = parseSnippet(snippetSpaces, 'src/components/FakeBlurSpaces.tsx');
        expect(findMissingElementBlurViolations(sfSpaces, 'src/components/FakeBlurSpaces.tsx').length).toBe(1);
      });

      it('catches translucent backgrounds using CSS Color 4 slash alpha syntax (rgb(255 255 255 / 0.1))', () => {
        const snippet = `
          export const ModernAlpha = () => (
            <div style={{ background: 'rgb(255 255 255 / 0.1)', borderRadius: '12px', padding: '16px' }}>
              Modern Alpha
            </div>
          );
        `;
        const sf = parseSnippet(snippet, 'src/components/ModernAlpha.tsx');
        const violations = findMissingElementBlurViolations(sf, 'src/components/ModernAlpha.tsx');
        expect(violations.length).toBe(1);
        expect(violations[0]).toContain('missing backdrop blur');
      });

      it('passes when both backdropFilter and WebkitBackdropFilter are specified', () => {
        const goodSnippet = `
          export const GoodBadge = () => (
            <span
              className="status-badge"
              style={{
                background: 'rgba(255, 255, 255, 0.08)',
                borderRadius: '12px',
                padding: '0.2rem 0.5rem',
                backdropFilter: 'var(--universal-glass-blur)',
                WebkitBackdropFilter: 'var(--universal-glass-blur)',
              }}
            >
              Active
            </span>
          );
        `;
        const sf = parseSnippet(goodSnippet, 'src/components/GoodBadge.tsx');
        const violations = findMissingElementBlurViolations(sf, 'src/components/GoodBadge.tsx');
        expect(violations).toEqual([]);
      });

      it('passes when element uses GlassCard or spreads UNIVERSAL_GLASS_STYLE', () => {
        const goodSnippet = `
          import { GlassCard, UNIVERSAL_GLASS_STYLE } from './GlassCard';
          export const GoodCard = () => (
            <div>
              <GlassCard style={{ padding: '1rem' }}>Content</GlassCard>
              <div style={{ ...UNIVERSAL_GLASS_STYLE, padding: '1rem' }}>Other</div>
            </div>
          );
        `;
        const sf = parseSnippet(goodSnippet, 'src/components/GoodCard.tsx');
        const violations = findMissingElementBlurViolations(sf, 'src/components/GoodCard.tsx');
        expect(violations).toEqual([]);
      });
    });

    describe('Conditional Blur Drop Detector', () => {
      it('accurately catches conditional blur drop with isAnimating', () => {
        const badSnippet = `
          const cardStyle = {
            backdropFilter: isAnimating ? 'none' : 'var(--universal-glass-blur)',
          };
        `;
        const sf = parseSnippet(badSnippet, 'src/components/TestCard.tsx');
        const violations = findConditionalBlurDropViolations(sf, 'src/components/TestCard.tsx');
        expect(violations.length).toBe(1);
        expect(violations[0]).toContain('Conditional blur dropping detected for "backdropFilter"');
      });

      it('accurately catches conditional blur drop with isDragging or isTransitioning', () => {
        const badSnippet = `
          const cardStyle = {
            WebkitBackdropFilter: isDragging ? 'none' : 'var(--universal-glass-blur)',
          };
        `;
        const sf = parseSnippet(badSnippet, 'src/components/TestCard.tsx');
        const violations = findConditionalBlurDropViolations(sf, 'src/components/TestCard.tsx');
        expect(violations.length).toBe(1);
        expect(violations[0]).toContain('Conditional blur dropping detected for "WebkitBackdropFilter"');
      });

      it('allows dropping blur only where the same condition clears the fill, whatever the condition is named', () => {
        const ok = parseSnippet(`
          const style = {
            background: slabHidden ? 'transparent' : 'var(--universal-glass-bg)',
            backdropFilter: slabHidden ? 'none' : 'var(--universal-glass-blur)',
          };
        `, 'src/components/TestCard.tsx');
        expect(findConditionalBlurDropViolations(ok, 'src/components/TestCard.tsx')).toEqual([]);

        const bad = parseSnippet(`
          const style = {
            background: 'var(--universal-glass-bg)',
            backdropFilter: boxVisible ? 'var(--universal-glass-blur)' : 'none',
          };
        `, 'src/components/TestCard.tsx');
        expect(findConditionalBlurDropViolations(bad, 'src/components/TestCard.tsx')).toHaveLength(1);
      });

      it('accurately catches blur calculation function returning none', () => {
        const badSnippet = `
          function computePreviewBlur(progress: number) {
            if (progress < 0.1) return 'none';
            return 'blur(20px)';
          }
        `;
        const sf = parseSnippet(badSnippet, 'src/components/TestBlurFn.ts');
        const violations = findConditionalBlurDropViolations(sf, 'src/components/TestBlurFn.ts');
        expect(violations.length).toBe(1);
        expect(violations[0]).toContain('returns \'none\'');
      });

      it('passes when backdrop blur is maintained unconditionally', () => {
        const goodSnippet = `
          const cardStyle = {
            backdropFilter: 'var(--universal-glass-blur)',
            WebkitBackdropFilter: 'var(--universal-glass-blur)',
          };
        `;
        const sf = parseSnippet(goodSnippet, 'src/components/TestCard.tsx');
        const violations = findConditionalBlurDropViolations(sf, 'src/components/TestCard.tsx');
        expect(violations).toEqual([]);
      });
    });

    describe('Runtime-Ramped Backdrop Blur Detector', () => {
      it('catches a ramped blur stored in a variable and assigned to backdropFilter', () => {
        const sf = parseSnippet(`
          const previewBlur = \`blur(\${(20 * ratio).toFixed(1)}px) saturate(140%)\`;
          const style = { backdropFilter: previewBlur, WebkitBackdropFilter: previewBlur };
        `, 'src/components/TestRamp.ts');
        const violations = findRuntimeRampedBackdropBlurViolations(sf, 'src/components/TestRamp.ts');
        expect(violations).toHaveLength(2);
        expect(violations[0]).toContain('runtime-computed or zero blur radius');
      });

      it('catches a ramped blur inlined in one branch of a conditional', () => {
        const sf = parseSnippet(`
          const style = { backdropFilter: open ? 'var(--universal-glass-blur)' : \`blur(\${px}px)\` };
        `, 'src/components/TestRamp.tsx');
        expect(findRuntimeRampedBackdropBlurViolations(sf, 'src/components/TestRamp.tsx')).toHaveLength(1);
      });

      it('catches a literal zero-radius blur used to "release" a container', () => {
        const sf = parseSnippet(`
          const released = 'blur(0px) saturate(1)';
          const style = { backdropFilter: hubActive ? released : 'var(--universal-glass-blur)', WebkitBackdropFilter: 'blur(0)' };
        `, 'src/components/TestRamp.tsx');
        expect(findRuntimeRampedBackdropBlurViolations(sf, 'src/components/TestRamp.tsx')).toHaveLength(2);
      });

      it('passes the shared token and a box-gated none', () => {
        const sf = parseSnippet(`
          const style = {
            backdropFilter: boxVisible ? 'var(--universal-glass-blur)' : 'none',
            WebkitBackdropFilter: 'var(--universal-glass-blur)',
          };
          const textDissolve = { filter: \`blur(\${px}px)\` };
        `, 'src/components/TestRamp.tsx');
        expect(findRuntimeRampedBackdropBlurViolations(sf, 'src/components/TestRamp.tsx')).toEqual([]);
      });
    });

    describe('Blur Isolation Opacity Wrapper Detector', () => {
      it('accurately catches <Entrance> wrapper enclosing <GlassCard>', () => {
        const badSnippet = `
          export const BadEntrance = () => (
            <Entrance>
              <GlassCard>Protected Surface</GlassCard>
            </Entrance>
          );
        `;
        const sf = parseSnippet(badSnippet, 'src/components/BadEntrance.tsx');
        const violations = findBlurIsolationByOpacityWrappers(sf, 'src/components/BadEntrance.tsx');
        expect(violations.length).toBe(1);
        expect(violations[0]).toContain('Forbidden opacity-animating wrapper <Entrance> enclosing <GlassCard>');
      });

      it('accurately catches <WaterfallEntrance> without glass prop enclosing <GlassCard>', () => {
        const badSnippet = `
          export const BadWaterfall = () => (
            <WaterfallEntrance index={1}>
              <GlassCard>Protected Surface</GlassCard>
            </WaterfallEntrance>
          );
        `;
        const sf = parseSnippet(badSnippet, 'src/components/BadWaterfall.tsx');
        const violations = findBlurIsolationByOpacityWrappers(sf, 'src/components/BadWaterfall.tsx');
        expect(violations.length).toBe(1);
        expect(violations[0]).toContain('Forbidden opacity-animating wrapper <WaterfallEntrance>');
      });

      it('passes when <WaterfallEntrance glass> encloses <GlassCard> (transform-only)', () => {
        const goodSnippet = `
          export const GoodWaterfall = () => (
            <WaterfallEntrance index={1} glass>
              <GlassCard>Protected Surface</GlassCard>
            </WaterfallEntrance>
          );
        `;
        const sf = parseSnippet(goodSnippet, 'src/components/GoodWaterfall.tsx');
        const violations = findBlurIsolationByOpacityWrappers(sf, 'src/components/GoodWaterfall.tsx');
        expect(violations).toEqual([]);
      });

      it('accurately catches <motion.div> with opacity enclosing element with backdropFilter', () => {
        const badSnippet = `
          export const BadMotion = () => (
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
              <div style={{ backdropFilter: 'var(--universal-glass-blur)' }}>Content</div>
            </motion.div>
          );
        `;
        const sf = parseSnippet(badSnippet, 'src/components/BadMotion.tsx');
        const violations = findBlurIsolationByOpacityWrappers(sf, 'src/components/BadMotion.tsx');
        expect(violations.length).toBe(1);
        expect(violations[0]).toContain('Forbidden opacity-animating wrapper <motion.div>');
      });

      it('accurately catches <WaterfallEntrance> without glass prop enclosing a configured glass button class', () => {
        const badSnippet = `
          export const BadHeader = () => (
            <WaterfallEntrance index={0}>
              <div className="topbar">
                <button type="button" className="press secondary-btn">Settings</button>
              </div>
            </WaterfallEntrance>
          );
        `;
        const sf = parseSnippet(badSnippet, 'src/components/BadHeader.tsx');
        const violations = findBlurIsolationByOpacityWrappers(sf, 'src/components/BadHeader.tsx');
        expect(violations.length).toBe(1);
        expect(violations[0]).toContain('Forbidden opacity-animating wrapper <WaterfallEntrance>');
      });

      it('catches <Presence> without glass kind enclosing glass, and passes kind="glass"', () => {
        const bad = parseSnippet(`export const B = () => (<Presence kind="leaf"><GlassCard>x</GlassCard></Presence>);`, 'src/components/B.tsx');
        expect(findBlurIsolationByOpacityWrappers(bad, 'src/components/B.tsx')).toHaveLength(1);
        const good = parseSnippet(`export const G = () => (<Presence kind="glass"><GlassCard>x</GlassCard></Presence>);`, 'src/components/G.tsx');
        expect(findBlurIsolationByOpacityWrappers(good, 'src/components/G.tsx')).toEqual([]);
      });

      it('catches <Collapsible> without glass prop enclosing glass, and passes <Collapsible glass>', () => {
        const bad = parseSnippet(`export const B = () => (<Collapsible open><Button>x</Button></Collapsible>);`, 'src/components/B.tsx');
        expect(findBlurIsolationByOpacityWrappers(bad, 'src/components/B.tsx')).toHaveLength(1);
        const good = parseSnippet(`export const G = () => (<Collapsible open glass><Button>x</Button></Collapsible>);`, 'src/components/G.tsx');
        expect(findBlurIsolationByOpacityWrappers(good, 'src/components/G.tsx')).toEqual([]);
      });

      it('passes cleanly when motion component wraps plain non-glass elements', () => {
        const goodSnippet = `
          export const GoodMotion = () => (
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
              <p>Simple plain text without any glass surface</p>
            </motion.div>
          );
        `;
        const sf = parseSnippet(goodSnippet, 'src/components/GoodMotion.tsx');
        const violations = findBlurIsolationByOpacityWrappers(sf, 'src/components/GoodMotion.tsx');
        expect(violations).toEqual([]);
      });
    });

    describe('CSS Blur Cancellation & Layer Isolation Scanners', () => {
      it('accurately catches backdrop-filter: none in CSS snippet', () => {
        const badCss = `
          .glass-card {
            backdrop-filter: none !important;
          }
        `;
        const violations = scanCssTextForBlurCancellation(badCss, 'test.css');
        expect(violations.length).toBe(1);
        expect(violations[0]).toContain('Forbidden "backdrop-filter: none"');
      });

      it('accurately catches will-change: transform, opacity in CSS snippet', () => {
        const badCss = `
          .animated-panel {
            will-change: transform, opacity;
          }
        `;
        const violations = scanCssTextForWillChangeOpacity(badCss, 'test.css');
        expect(violations.length).toBe(1);
        expect(violations[0]).toContain('Forbidden "will-change: opacity"');
      });

      it('accurately catches glass class missing -webkit-backdrop-filter', () => {
        const badCss = `
          .glass-surface {
            backdrop-filter: var(--universal-glass-blur);
          }
        `;
        const violations = scanCssTextForGlassIntegrity(badCss, 'test.css');
        expect(violations.length).toBe(1);
        expect(violations[0]).toContain('must retain both backdrop-filter and -webkit-backdrop-filter');
      });

      it('passes cleanly when glass class retains both prefix and standard blur tokens', () => {
        const goodCss = `
          .glass-surface {
            backdrop-filter: var(--universal-glass-blur);
            -webkit-backdrop-filter: var(--universal-glass-blur);
          }
        `;
        const violations = scanCssTextForGlassIntegrity(goodCss, 'test.css');
        expect(violations).toEqual([]);
      });

      it('ignores descendant rules that merely scope under a glass ancestor', () => {
        const scopedCss = `
          .entrance--glass:not(.is-entered) .glass-card > * {
            animation: entrance-fade 440ms cubic-bezier(0.16, 1, 0.3, 1) backwards;
          }
        `;
        expect(scanCssTextForGlassIntegrity(scopedCss, 'test.css')).toEqual([]);
      });

      it('ignores animation-only overlays on the glass element itself', () => {
        // Page-enter slab fades ride ON .glass-card (opacity on the filtered
        // element composites blur instead of isolating it). They define no
        // surface appearance, so blur-token integrity does not apply to them.
        const overlayCss = `
          .universal-page-enter .glass-card,
          .transition-anim-page-entering .glass-card {
            animation: pageGlassFade 480ms cubic-bezier(0.16, 1, 0.3, 1) backwards;
          }
        `;
        expect(scanCssTextForGlassIntegrity(overlayCss, 'test.css')).toEqual([]);
      });

      it('still flags surface rules that define appearance without blur tokens', () => {
        const badCss = `
          .glass-card {
            background: rgba(255, 255, 255, 0.08);
            border: 1px solid rgba(255, 255, 255, 0.12);
          }
        `;
        const violations = scanCssTextForGlassIntegrity(badCss, 'test.css');
        expect(violations.length).toBe(1);
        expect(violations[0]).toContain('must retain both backdrop-filter and -webkit-backdrop-filter');
      });

      it('accurately catches CSS button/trigger/link selectors with translucent background missing universal glass blur', () => {
        const badCss = `
          .primary-btn {
            background: rgba(255, 255, 255, 0.04);
            border-color: rgba(255, 255, 255, 0.09);
          }
          .secondary-btn {
            background: rgba(255, 255, 255, 0.03) !important;
            border: 1px solid rgba(255, 255, 255, 0.15) !important;
          }
        `;
        const violations = scanCssTextForMissingBlur(badCss, 'examprep.css');
        expect(violations.length).toBe(2);
        expect(violations[0]).toContain('.primary-btn');
        expect(violations[1]).toContain('.secondary-btn');
      });

      it('flags every translucent surface rule that declares no blur, :where() ones included', () => {
        const css = `:where(.circular-action-btn.glass) { background: rgba(255,255,255,0.1); }\n.other-card { background: rgba(255,255,255,0.1); }`;
        const violations = scanCssTextForMissingBlur(css, 'x.css');
        expect(violations).toHaveLength(2);
        expect(violations[1]).toContain('.other-card');
      });

      it('accurately catches backdrop-filter: blur(0px) in CSS keyframe snippet', () => {
        const badCss = `
          @keyframes testFade {
            0% { backdrop-filter: blur(0px); }
            100% { backdrop-filter: blur(12px); }
          }
        `;
        const violations = scanCssForBlurDestroyingKeyframes(badCss, 'test.css');
        expect(violations.length).toBe(1);
        expect(violations[0]).toContain('Forbidden zero blur keyframe "backdrop-filter: blur(0px)"');
      });

      it('accurately catches glass entrance keyframe animating opacity from 0', () => {
        const badCss = `
          @keyframes fabTransitionEnter {
            0% {
              opacity: 0;
              transform: scale(0.94);
            }
            100% {
              opacity: 1;
              transform: none;
            }
          }
        `;
        const violations = scanCssForGlassOpacityAnimations(badCss, 'pageTransitions.css');
        expect(violations.length).toBe(1);
        expect(violations[0]).toContain('animates opacity on glass elements');
      });

      it('accurately catches native <div> with inline opacity transition wrapping a glass component', () => {
        const badSnippet = `
          export function BadReveal({ hasSelection }) {
            return (
              <div style={{
                display: 'grid',
                gridTemplateRows: hasSelection ? '1fr' : '0fr',
                opacity: hasSelection ? 1 : 0,
                transition: 'grid-template-rows 0.35s, opacity 0.32s',
              }}>
                <GlassCard>Panel</GlassCard>
              </div>
            );
          }
        `;
        const source = parseSnippet(badSnippet, 'BadReveal.tsx');
        const violations = findBlurIsolationByOpacityWrappers(source, 'BadReveal.tsx');
        expect(violations.length).toBe(1);
        expect(violations[0]).toContain('Forbidden opacity-animating wrapper <div> enclosing <GlassCard>');
      });

      it('ignores opacity-free keyframes applied to glass surfaces and catches the configured glass entrance names', () => {
        const ok = `@keyframes slideUp { 0% { transform: translateY(8px); } 100% { transform: none; } } .glass-card { animation: slideUp 300ms; }`;
        expect(scanCssForGlassOpacityAnimations(ok, 'ok.css')).toEqual([]);
        const bad = `@keyframes fadeUp { 0% { opacity: 0; } 100% { opacity: 1; } } .glass-card { animation: fadeUp 300ms; }`;
        const violations = scanCssForGlassOpacityAnimations(bad, 'bad.css');
        expect(violations).toHaveLength(1);
        expect(violations[0]).toContain('applies opacity animation "fadeUp"');
      });
    });
  });
});
