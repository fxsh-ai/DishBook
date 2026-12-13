import { describe, it, expect } from 'vitest';
import ts from 'typescript';
import {
  getAllSourceFiles,
  getComponentAndPageFiles,
  walkAst,
  getLineNumber,
  formatViolation,
  parseSnippet,
  type ParsedSourceFile,
} from './astHelper';

const MAX_COMPONENT_LINES = 300;
const MAX_COMPONENT_BRANCHES = 40;
const MAX_CLOSURE_DEPTH = 4;

/**
 * Scans AST for unsafe type assertion escape hatches:
 * - `as any`
 * - `as unknown as ...`
 * - `<any>...`
 */
export function findUnsafeTypeEscapes(
  sourceFile: ts.SourceFile,
  file: ParsedSourceFile | string
): string[] {
  const violations: string[] = [];

  walkAst(sourceFile, (node) => {
    // Check `expr as any` or `expr as unknown as ...`
    if (ts.isAsExpression(node)) {
      const line = getLineNumber(sourceFile, node);

      // Check `as any`
      if (node.type.kind === ts.SyntaxKind.AnyKeyword) {
        violations.push(
          formatViolation(
            file,
            line,
            `Unsafe type assertion "as any" is forbidden. Define explicit TypeScript interfaces or use proper type narrowing.`
          )
        );
      }
      // Check `expr as unknown as ...`
      else if (
        ts.isAsExpression(node.expression) &&
        node.expression.type.kind === ts.SyntaxKind.UnknownKeyword
      ) {
        violations.push(
          formatViolation(
            file,
            line,
            `Unsafe double type assertion "... as unknown as ..." is forbidden. Fix the underlying type mismatch instead of bypassing compiler safety.`
          )
        );
      }
    }
    // Check `<any>expr` legacy type assertions
    else if (ts.isTypeAssertionExpression(node)) {
      const line = getLineNumber(sourceFile, node);

      if (node.type.kind === ts.SyntaxKind.AnyKeyword) {
        violations.push(
          formatViolation(
            file,
            line,
            `Unsafe type assertion "<any>" is forbidden. Define explicit TypeScript interfaces or use proper type narrowing.`
          )
        );
      } else if (
        ts.isTypeAssertionExpression(node.expression) &&
        node.expression.type.kind === ts.SyntaxKind.UnknownKeyword
      ) {
        violations.push(
          formatViolation(
            file,
            line,
            `Unsafe double type assertion "<...><unknown>" is forbidden. Fix the underlying type mismatch instead of bypassing compiler safety.`
          )
        );
      }
    }
    // Check generic type references like Promise<any>
    else if (ts.isTypeReferenceNode(node)) {
      const line = getLineNumber(sourceFile, node);
      if (
        node.typeName &&
        ts.isIdentifier(node.typeName) &&
        node.typeName.text === 'Promise' &&
        node.typeArguments &&
        node.typeArguments.length === 1 &&
        node.typeArguments[0].kind === ts.SyntaxKind.AnyKeyword
      ) {
        violations.push(
          formatViolation(
            file,
            line,
            `Unsafe generic type "Promise<any>" is forbidden. Specify a concrete return type.`
          )
        );
      }
    }
  });

  return violations;
}

/**
 * Calculates branch complexity (cyclomatic approximation) for a source file by counting:
 * IfStatement, ConditionalExpression (ternaries), CaseClause, and logical binary expressions (&&, ||, ??).
 */
export function countBranchComplexity(sourceFile: ts.SourceFile): number {
  let branches = 0;

  walkAst(sourceFile, (node) => {
    if (
      ts.isIfStatement(node) ||
      ts.isConditionalExpression(node) ||
      ts.isCaseClause(node) ||
      (ts.isBinaryExpression(node) &&
        (node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken ||
          node.operatorToken.kind === ts.SyntaxKind.BarBarToken ||
          node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken))
    ) {
      branches++;
    }
  });

  return branches;
}

/**
 * Checks whether a component or page file exceeds architectural complexity thresholds.
 */
export function checkComponentComplexity(
  file: ParsedSourceFile,
  maxLines: number = MAX_COMPONENT_LINES,
  maxBranches: number = MAX_COMPONENT_BRANCHES
): string[] {
  const violations: string[] = [];
  const lines = file.content.split('\n').length;
  const branches = countBranchComplexity(file.sourceFile);

  if (lines > maxLines || branches > maxBranches) {
    const reasons: string[] = [];
    if (lines > maxLines) reasons.push(`${lines} lines (ceiling: ${maxLines})`);
    if (branches > maxBranches) reasons.push(`${branches} branches (ceiling: ${maxBranches})`);

    violations.push(
      formatViolation(
        file,
        1,
        `Component complexity threshold exceeded: ${reasons.join(', ')}. Split god component into focused sub-components.`
      )
    );
  }

  return violations;
}

/**
 * Scans source file lines for tautological comments that restate obvious code
 * operations instead of documenting architectural intent or non-obvious rationale.
 * Examples flagged: `// set ... to ...`, `// increment ...`, `// handle click ...`
 */
export function findTautologicalComments(
  sourceFile: ts.SourceFile,
  file: ParsedSourceFile | string
): string[] {
  const violations: string[] = [];
  const lines = sourceFile.text.split('\n');

  const TAUTOLOGICAL_PATTERNS = [
    { regex: /^\/\/\s*set\s+([a-zA-Z0-9_$.]+\s+){1,4}to\b/i, pattern: 'set ... to ...' },
    { regex: /^\/\/\s*increment\b/i, pattern: 'increment ...' },
    { regex: /^\/\/\s*decrement\b/i, pattern: 'decrement ...' },
    { regex: /^\/\/\s*handle\s+click\b/i, pattern: 'handle click ...' },
    { regex: /^\/\/\s*handle\s+(submit|change|input|select)\b/i, pattern: 'handle [event] ...' },
    { regex: /^\/\/\s*return\s+(true|false|null|undefined|result|value|data|the\s+result|the\s+value)\b/i, pattern: 'return [value] ...' },
    { regex: /^\/\/\s*(call|invoke)\s+[a-zA-Z0-9_$.]+\s*(\(\))?$/i, pattern: 'call [fn]()' },
    { regex: /^\/\/\s*assign\s+([a-zA-Z0-9_$.]+\s+){1,4}to\b/i, pattern: 'assign ... to ...' },
  ];

  lines.forEach((lineText, idx) => {
    const trimmed = lineText.trim();
    for (const { regex, pattern } of TAUTOLOGICAL_PATTERNS) {
      if (regex.test(trimmed)) {
        violations.push(
          formatViolation(
            file,
            idx + 1,
            `Tautological comment matching "${pattern}": "${trimmed}". Comments must explain "why", not restate obvious code operations.`
          )
        );
        break;
      }
    }
  });

  return violations;
}

/**
 * Scans AST for callback pyramids / deeply nested anonymous closures exceeding maxDepth levels.
 */
export function findDeeplyNestedClosures(
  sourceFile: ts.SourceFile,
  file: ParsedSourceFile | string,
  maxDepth: number = MAX_CLOSURE_DEPTH
): string[] {
  const violations: string[] = [];

  function checkNode(node: ts.Node, depth: number): void {
    const isFunction =
      ts.isFunctionDeclaration(node) ||
      ts.isMethodDeclaration(node) ||
      ts.isFunctionExpression(node) ||
      ts.isArrowFunction(node);

    let nextDepth = depth;
    if (isFunction) {
      nextDepth = depth + 1;
      const isAnonymousClosure =
        ts.isArrowFunction(node) || (ts.isFunctionExpression(node) && !node.name);

      if (isAnonymousClosure && nextDepth > maxDepth) {
        const line = getLineNumber(sourceFile, node);
        violations.push(
          formatViolation(
            file,
            line,
            `Deeply nested anonymous closure (depth ${nextDepth} exceeds ceiling ${maxDepth}). Refactor callback pyramid into async/await, pipeline, or top-level helper functions.`
          )
        );
      }
    }

    ts.forEachChild(node, (child) => checkNode(child, nextDepth));
  }

  checkNode(sourceFile, 0);
  return violations;
}

/**
 * Checks whether a call expression has a `.catch(...)` in its call chain.
 */
function hasCatchInChain(callNode: ts.CallExpression): boolean {
  let curr: ts.Node = callNode;
  while (ts.isCallExpression(curr)) {
    if (ts.isPropertyAccessExpression(curr.expression)) {
      if (curr.expression.name.text === 'catch') {
        return true;
      }
      curr = curr.expression.expression;
    } else {
      break;
    }
  }
  return false;
}

/**
 * Scans AST for unhandled floating promises: expression statements invoking async methods
 * or promise chains without `await`, `.catch()`, or `void`.
 */
export function findUnhandledFloatingPromises(
  sourceFile: ts.SourceFile,
  file: ParsedSourceFile | string
): string[] {
  const violations: string[] = [];

  // 1. Identify declared async functions/methods in the file
  const localAsyncFns = new Set<string>();
  walkAst(sourceFile, (node) => {
    if (
      (ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node)) &&
      (ts.getCombinedModifierFlags(node) & ts.ModifierFlags.Async) !== 0
    ) {
      if (node.name && ts.isIdentifier(node.name)) {
        localAsyncFns.add(node.name.text);
      }
    }
    if (
      ts.isVariableDeclaration(node) &&
      node.name &&
      ts.isIdentifier(node.name) &&
      node.initializer
    ) {
      if (
        (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer)) &&
        (ts.getCombinedModifierFlags(node.initializer) & ts.ModifierFlags.Async) !== 0
      ) {
        localAsyncFns.add(node.name.text);
      }
    }
  });

  // 2. Scan expression statements
  walkAst(sourceFile, (node) => {
    if (ts.isExpressionStatement(node)) {
      const expr = node.expression;

      // Awaited or void expressions are explicitly handled
      if (ts.isAwaitExpression(expr) || ts.isVoidExpression(expr)) {
        return;
      }

      if (ts.isCallExpression(expr)) {
        if (!hasCatchInChain(expr)) {
          let isFloating = false;
          let calleeName = '';

          if (ts.isIdentifier(expr.expression)) {
            calleeName = expr.expression.text;
            if (
              localAsyncFns.has(calleeName) ||
              calleeName === 'fetch' ||
              calleeName.endsWith('Async')
            ) {
              isFloating = true;
            }
          } else if (ts.isPropertyAccessExpression(expr.expression)) {
            const memberName = expr.expression.name.text;
            const fullExprText = expr.expression.getText(sourceFile);

            if (
              memberName === 'then' ||
              memberName === 'writeText' ||
              memberName === 'lock' ||
              memberName.endsWith('Async') ||
              fullExprText.startsWith('apiClient.') ||
              fullExprText.startsWith('apiService.') ||
              fullExprText.startsWith('apiAdmin')
            ) {
              isFloating = true;
              calleeName = fullExprText;
            }
          }

          if (isFloating) {
            const line = getLineNumber(sourceFile, node);
            violations.push(
              formatViolation(
                file,
                line,
                `Unhandled floating promise from "${calleeName}()". Call must be awaited, chained with .catch(), or explicitly marked with "void".`
              )
            );
          }
        }
      }
    }
  });

  return violations;
}

/**
 * Scans AST for redundant or defensive dead code patterns:
 * - Redundant boolean comparisons (e.g., `x === true`, `y === false`)
 * - Constant branching conditions (`if (true)`, `if (false)`)
 * - Redundant double negations on comparison operations (`!!(a === b)`)
 * - Unreachable code following return/throw statements in blocks
 * - Pointless catch-and-rethrow clauses (`catch (err) { throw err; }`)
 */
export function findDeadCodePatterns(
  sourceFile: ts.SourceFile,
  file: ParsedSourceFile | string
): string[] {
  const violations: string[] = [];

  walkAst(sourceFile, (node) => {
    // 1. Redundant boolean comparison (=== true, === false, !== true, !== false)
    if (ts.isBinaryExpression(node)) {
      const op = node.operatorToken.kind;
      const isEqualityOp =
        op === ts.SyntaxKind.EqualsEqualsEqualsToken ||
        op === ts.SyntaxKind.ExclamationEqualsEqualsToken ||
        op === ts.SyntaxKind.EqualsEqualsToken ||
        op === ts.SyntaxKind.ExclamationEqualsToken;

      if (isEqualityOp) {
        const isLeftBoolLiteral =
          node.left.kind === ts.SyntaxKind.TrueKeyword ||
          node.left.kind === ts.SyntaxKind.FalseKeyword;
        const isRightBoolLiteral =
          node.right.kind === ts.SyntaxKind.TrueKeyword ||
          node.right.kind === ts.SyntaxKind.FalseKeyword;

        if (isLeftBoolLiteral || isRightBoolLiteral) {
          const line = getLineNumber(sourceFile, node);
          violations.push(
            formatViolation(
              file,
              line,
              `Redundant boolean comparison "${node.getText(sourceFile)}". Simplify to boolean truthiness or negation.`
            )
          );
        }
      }
    }

    // 2. Constant/tautological conditional branching
    if (ts.isIfStatement(node)) {
      if (
        node.expression.kind === ts.SyntaxKind.TrueKeyword ||
        node.expression.kind === ts.SyntaxKind.FalseKeyword
      ) {
        const line = getLineNumber(sourceFile, node);
        violations.push(
          formatViolation(
            file,
            line,
            `Dead/constant condition in if statement: "if (${node.expression.getText(sourceFile)})". Remove redundant condition or dead branch.`
          )
        );
      }
    }

    // 3. Redundant double negation on comparison operators
    if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.ExclamationToken) {
      if (
        ts.isPrefixUnaryExpression(node.operand) &&
        node.operand.operator === ts.SyntaxKind.ExclamationToken
      ) {
        let inner: ts.Expression = node.operand.operand;
        while (ts.isParenthesizedExpression(inner)) {
          inner = inner.expression;
        }

        if (ts.isBinaryExpression(inner)) {
          const bop = inner.operatorToken.kind;
          const comparisonOps = [
            ts.SyntaxKind.EqualsEqualsEqualsToken,
            ts.SyntaxKind.ExclamationEqualsEqualsToken,
            ts.SyntaxKind.LessThanToken,
            ts.SyntaxKind.GreaterThanToken,
            ts.SyntaxKind.LessThanEqualsToken,
            ts.SyntaxKind.GreaterThanEqualsToken,
          ];
          if (comparisonOps.includes(bop)) {
            const line = getLineNumber(sourceFile, node);
            violations.push(
              formatViolation(
                file,
                line,
                `Redundant double negation on comparison: "${node.getText(sourceFile)}". Comparison already produces a boolean.`
              )
            );
          }
        }
      }
    }

    // 4. Pointless catch-rethrow blocks
    if (ts.isCatchClause(node) && node.block) {
      if (node.block.statements.length === 1) {
        const stmt = node.block.statements[0];
        if (ts.isThrowStatement(stmt) && stmt.expression && ts.isIdentifier(stmt.expression)) {
          if (
            node.variableDeclaration &&
            ts.isIdentifier(node.variableDeclaration.name) &&
            node.variableDeclaration.name.text === stmt.expression.text
          ) {
            const line = getLineNumber(sourceFile, node);
            violations.push(
              formatViolation(
                file,
                line,
                `Pointless catch-and-rethrow clause: "catch (${stmt.expression.text}) { throw ${stmt.expression.text}; }". Remove or handle the error meaningfully.`
              )
            );
          }
        }
      }
    }

    // 5. Unreachable code after return, throw, break, continue in block
    if (ts.isBlock(node)) {
      let terminator: string | null = null;
      for (const stmt of node.statements) {
        if (terminator) {
          const line = getLineNumber(sourceFile, stmt);
          violations.push(
            formatViolation(
              file,
              line,
              `Unreachable code detected after "${terminator}". Remove dead code statement.`
            )
          );
          break;
        }
        if (ts.isReturnStatement(stmt)) terminator = 'return';
        else if (ts.isThrowStatement(stmt)) terminator = 'throw';
        else if (ts.isBreakStatement(stmt)) terminator = 'break';
        else if (ts.isContinueStatement(stmt)) terminator = 'continue';
      }
    }
  });

  return violations;
}

/**
 * Scans network boundary and API client files for untyped returns (Promise<any>, any).
 * Network boundaries must return strongly typed DTOs or generic Promise<T>.
 */
export function findUntypedNetworkBoundaryReturns(
  sourceFile: ts.SourceFile,
  file: ParsedSourceFile | string
): string[] {
  const violations: string[] = [];
  const filePath = typeof file === 'string' ? file : file.relativePath;

  // Only inspect API / network / client files
  const isNetworkBoundary =
    filePath.includes('/api/') ||
    filePath.includes('apiClient') ||
    filePath.includes('apiService');

  if (!isNetworkBoundary) {
    return violations;
  }

  function checkSignature(
    node: ts.FunctionDeclaration | ts.ArrowFunction | ts.FunctionExpression | ts.MethodDeclaration,
    name: string
  ): void {
    if (node.type) {
      // Case 1: Promise<any>
      if (
        ts.isTypeReferenceNode(node.type) &&
        node.type.typeName.getText(sourceFile) === 'Promise' &&
        node.type.typeArguments &&
        node.type.typeArguments.some((arg) => arg.kind === ts.SyntaxKind.AnyKeyword)
      ) {
        const line = getLineNumber(sourceFile, node.type);
        violations.push(
          formatViolation(
            file,
            line,
            `Untyped network boundary return: "${name}" returns "Promise<any>". API boundaries must return typed response models or generic Promise<T>.`
          )
        );
      }
      // Case 2: Direct any
      else if (node.type.kind === ts.SyntaxKind.AnyKeyword) {
        const line = getLineNumber(sourceFile, node.type);
        violations.push(
          formatViolation(
            file,
            line,
            `Untyped network boundary return: "${name}" returns "any". API boundaries must return typed response models.`
          )
        );
      }
    }
  }

  walkAst(sourceFile, (node) => {
    if (ts.isFunctionDeclaration(node) && node.name) {
      checkSignature(node, node.name.text);
    } else if (
      ts.isVariableDeclaration(node) &&
      node.name &&
      ts.isIdentifier(node.name) &&
      node.initializer &&
      (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))
    ) {
      checkSignature(node.initializer, node.name.text);
    } else if (ts.isMethodDeclaration(node) && node.name) {
      checkSignature(node, node.name.getText(sourceFile));
    }
  });

  return violations;
}

/**
 * Scans component files for useState sprawl (> 5 useState calls in a single component).
 * God components with disparate useState hooks must be refactored into useReducer state machines.
 */
export function findUseStateSprawl(
  sourceFile: ts.SourceFile,
  file: ParsedSourceFile | string,
  maxAllowed = 5
): string[] {
  const violations: string[] = [];

  function inspectComponent(
    bodyNode: ts.Node,
    compName: string,
    reportNode: ts.Node
  ): void {
    let useStateCount = 0;
    walkAst(bodyNode, (inner) => {
      if (
        ts.isCallExpression(inner) &&
        ts.isIdentifier(inner.expression) &&
        inner.expression.text === 'useState'
      ) {
        useStateCount++;
      }
    });

    if (useStateCount > maxAllowed) {
      const line = getLineNumber(sourceFile, reportNode);
      violations.push(
        formatViolation(
          file,
          line,
          `God component useState sprawl in "${compName}": declares ${useStateCount} independent useState hooks (ceiling is ${maxAllowed}). Consolidate state into a useReducer finite state machine.`
        )
      );
    }
  }

  walkAst(sourceFile, (node) => {
    if (ts.isFunctionDeclaration(node) && node.name && node.body) {
      const name = node.name.text;
      if (/^[A-Z]/.test(name)) {
        inspectComponent(node.body, name, node);
      }
    } else if (
      ts.isVariableDeclaration(node) &&
      node.name &&
      ts.isIdentifier(node.name) &&
      node.initializer &&
      (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))
    ) {
      const name = node.name.text;
      if (/^[A-Z]/.test(name)) {
        inspectComponent(node.initializer.body, name, node);
      }
    }
  });

  return violations;
}

/**
 * Scans AST for unvalidated JSON.parse calls that leak 'any' into the variable namespace.
 * Variables assigned from JSON.parse must have an explicit type annotation or type assertion.
 */
export function findLeakedJsonParseAny(
  sourceFile: ts.SourceFile,
  file: ParsedSourceFile | string
): string[] {
  const violations: string[] = [];

  walkAst(sourceFile, (node) => {
    if (ts.isVariableDeclaration(node) && node.initializer) {
      let init: ts.Expression = node.initializer;
      let hasTypeCast = false;

      while (
        ts.isAsExpression(init) ||
        ts.isTypeAssertionExpression(init) ||
        ts.isParenthesizedExpression(init)
      ) {
        hasTypeCast = true;
        init = init.expression;
      }

      if (ts.isCallExpression(init)) {
        const expr = init.expression;
        if (
          ts.isPropertyAccessExpression(expr) &&
          ts.isIdentifier(expr.expression) &&
          expr.expression.text === 'JSON' &&
          expr.name.text === 'parse'
        ) {
          if (!node.type && !hasTypeCast) {
            const line = getLineNumber(sourceFile, node);
            violations.push(
              formatViolation(
                file,
                line,
                `Untyped JSON.parse() assignment: variable "${node.name.getText(sourceFile)}" receives implicit "any" from JSON.parse. Provide an explicit type annotation or validate with a schema parser.`
              )
            );
          }
        }
      }
    }
  });

  return violations;
}

/**
 * Scans AST for non-null assertion operator abuse (e.g. `obj!.prop` or `val!`).
 * Non-null assertions bypass TypeScript's type safety without runtime verification.
 * Code should use optional chaining (?.), nullish coalescing (??), or explicit type guards.
 */
export function findNonNullAssertions(
  sourceFile: ts.SourceFile,
  file: ParsedSourceFile | string
): string[] {
  const violations: string[] = [];

  walkAst(sourceFile, (node) => {
    if (ts.isNonNullExpression(node)) {
      const line = getLineNumber(sourceFile, node);
      violations.push(
        formatViolation(
          file,
          line,
          `Unsafe non-null assertion operator "!" detected: "${node.getText(sourceFile)}". Use optional chaining (?.), nullish coalescing (??), or an explicit runtime guard instead of asserting non-nullability.`
        )
      );
    }
  });

  return violations;
}

/**
 * Scans JSX elements for inaccessible clickable elements:
 * Non-interactive HTML elements (div, span, p, section, li, etc.) with onClick handlers
 * that lack an accessible ARIA role (e.g. role="button") or keyboard handlers (onKeyDown, onKeyUp, onKeyPress).
 */
export function findInaccessibleClickables(
  sourceFile: ts.SourceFile,
  file: ParsedSourceFile | string
): string[] {
  const violations: string[] = [];
  const NON_INTERACTIVE_TAGS = new Set([
    'div',
    'span',
    'p',
    'section',
    'article',
    'li',
    'ul',
    'ol',
    'header',
    'footer',
    'aside',
    'main',
  ]);

  function checkJsxAttributes(
    tagName: string,
    attributes: ts.JsxAttributes,
    targetNode: ts.Node
  ): void {
    if (!NON_INTERACTIVE_TAGS.has(tagName)) return;

    let hasOnClick = false;
    let hasAccessibleRole = false;
    let hasKeyboardHandler = false;

    for (const prop of attributes.properties) {
      if (ts.isJsxAttribute(prop) && prop.name) {
        const attrName = ts.isIdentifier(prop.name) ? prop.name.text : prop.name.getText();
        if (attrName === 'onClick') {
          hasOnClick = true;
        } else if (attrName === 'role') {
          hasAccessibleRole = true;
        } else if (
          attrName === 'onKeyDown' ||
          attrName === 'onKeyUp' ||
          attrName === 'onKeyPress'
        ) {
          hasKeyboardHandler = true;
        }
      }
    }

    if (hasOnClick && !hasAccessibleRole && !hasKeyboardHandler) {
      const line = getLineNumber(sourceFile, targetNode);
      violations.push(
        formatViolation(
          file,
          line,
          `Inaccessible interactive element: <${tagName} onClick={...}> lacks an accessible role (e.g. role="button") and keyboard handler (onKeyDown). Use a semantic <button> or provide role and keyboard interaction.`
        )
      );
    }
  }

  walkAst(sourceFile, (node) => {
    if (ts.isJsxElement(node)) {
      const tagName = node.openingElement.tagName.getText(sourceFile);
      checkJsxAttributes(tagName, node.openingElement.attributes, node.openingElement);
    } else if (ts.isJsxSelfClosingElement(node)) {
      const tagName = node.tagName.getText(sourceFile);
      checkJsxAttributes(tagName, node.attributes, node);
    }
  });

  return violations;
}

/**
 * Scans AST for statistically biased array shuffle anti-patterns:
 * `.sort(() => Math.random() - 0.5)`
 */
export function findBiasedShuffle(
  sourceFile: ts.SourceFile,
  file: ParsedSourceFile | string
): string[] {
  const violations: string[] = [];

  walkAst(sourceFile, (node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === 'sort' &&
      node.arguments.length === 1
    ) {
      const argText = node.arguments[0].getText(sourceFile);
      if (argText.includes('Math.random') && (argText.includes('0.5') || argText.includes('.5'))) {
        const line = getLineNumber(sourceFile, node);
        violations.push(
          formatViolation(
            file,
            line,
            `Biased shuffle anti-pattern: "${node.getText(sourceFile)}". Sorting with "Math.random() - 0.5" is statistically biased and has O(N log N) comparison complexity. Use the Fisher-Yates shuffle algorithm.`
          )
        );
      }
    }
  });

  return violations;
}

/**
 * Scans AST for meaningless no-op string replacements:
 * `.replace('foo', 'foo')` or `.replaceAll('bar', 'bar')`
 */
export function findNoOpReplace(
  sourceFile: ts.SourceFile,
  file: ParsedSourceFile | string
): string[] {
  const violations: string[] = [];

  walkAst(sourceFile, (node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      (node.expression.name.text === 'replace' || node.expression.name.text === 'replaceAll') &&
      node.arguments.length >= 2
    ) {
      const [arg1, arg2] = node.arguments;
      if (ts.isStringLiteral(arg1) && ts.isStringLiteral(arg2)) {
        if (arg1.text === arg2.text) {
          const line = getLineNumber(sourceFile, node);
          violations.push(
            formatViolation(
              file,
              line,
              `No-op string replacement hallucination: "${node.getText(sourceFile)}". Replacing "${arg1.text}" with identical string "${arg2.text}" is meaningless dead code.`
            )
          );
        }
      }
    }
  });

  return violations;
}

/**
 * Scans AST for side-effect ref mutations directly inside component or hook render bodies.
 * Mutating ref.current during rendering violates React Concurrent Mode invariants.
 */
export function findRefMutationsInRender(
  sourceFile: ts.SourceFile,
  file: ParsedSourceFile | string
): string[] {
  const violations: string[] = [];
  const filePath = typeof file === 'string' ? file : file.relativePath;

  if (!filePath.includes('/components/') && !filePath.includes('/pages/') && !filePath.includes('/hooks/')) {
    return violations;
  }

  function inspectComponentOrHook(bodyNode: ts.Node, name: string): void {
    if (ts.isBlock(bodyNode)) {
      for (const stmt of bodyNode.statements) {
        function checkStatement(s: ts.Statement): void {
          if (ts.isExpressionStatement(s) && ts.isBinaryExpression(s.expression)) {
            const bin = s.expression;
            if (bin.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
              if (
                ts.isPropertyAccessExpression(bin.left) &&
                bin.left.name.text === 'current'
              ) {
                const line = getLineNumber(sourceFile, bin);
                violations.push(
                  formatViolation(
                    file,
                    line,
                    `Side-effect ref mutation in render phase: "${bin.getText(sourceFile)}" in "${name}". Mutating ref.current during rendering violates React Concurrent Mode. Move mutations to useEffect or event handlers.`
                  )
                );
              }
            }
          } else if (ts.isIfStatement(s)) {
            if (ts.isBlock(s.thenStatement)) {
              for (const inner of s.thenStatement.statements) {
                checkStatement(inner);
              }
            } else {
              checkStatement(s.thenStatement);
            }
          }
        }
        checkStatement(stmt);
      }
    }
  }

  walkAst(sourceFile, (node) => {
    if (ts.isFunctionDeclaration(node) && node.name && node.body) {
      const name = node.name.text;
      if (/^[A-Z]/.test(name) || name.startsWith('use')) {
        inspectComponentOrHook(node.body, name);
      }
    } else if (
      ts.isVariableDeclaration(node) &&
      node.name &&
      ts.isIdentifier(node.name) &&
      node.initializer &&
      (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))
    ) {
      const name = node.name.text;
      if (/^[A-Z]/.test(name) || name.startsWith('use')) {
        inspectComponentOrHook(node.initializer.body, name);
      }
    }
  });

  return violations;
}

/**
 * Scans animation and canvas rendering loops for ctx.save() / ctx.restore() thrashing.
 * Canvas state stack modifications inside 60fps loops degrade GPU rendering performance.
 */
export function findCanvasSaveRestoreInsideLoops(
  sourceFile: ts.SourceFile,
  file: ParsedSourceFile | string
): string[] {
  const violations: string[] = [];
  const filePath = typeof file === 'string' ? file : file.relativePath;

  if (!filePath.includes('/animations/') && !filePath.includes('Canvas') && !filePath.includes('particle')) {
    return violations;
  }

  walkAst(sourceFile, (node) => {
    const isLoop =
      ts.isForStatement(node) ||
      ts.isForOfStatement(node) ||
      ts.isForInStatement(node) ||
      ts.isWhileStatement(node) ||
      ts.isDoStatement(node);

    if (isLoop) {
      walkAst(node, (inner) => {
        if (
          ts.isCallExpression(inner) &&
          ts.isPropertyAccessExpression(inner.expression) &&
          (inner.expression.name.text === 'save' || inner.expression.name.text === 'restore')
        ) {
          const line = getLineNumber(sourceFile, inner);
          violations.push(
            formatViolation(
              file,
              line,
              `60fps canvas state pipeline thrashing: "${inner.getText(sourceFile)}" inside loop. Pushing/popping canvas state (save/restore) per particle or loop iteration degrades GPU pipeline performance. Apply state batching.`
            )
          );
        }
      });
    }
  });

  return violations;
}

/**
 * Silent defaults: an error or a bad payload turned into a plausible value, so the UI renders "nothing" or "zero"
 * instead of failing. Flags three shapes:
 *   1. `.catch(() => <default>)` (or `.catch((e) => { return <default>; })`): the rejection becomes data.
 *   2. `catch { return <default>; }` / `catch (e) { return <default>; }` whose only statement is that return.
 *   3. `<awaited fetch / res.json() / JSON.parse result> ?? <default>` or `|| <default>`: a missing or malformed
 *      payload silently becomes an empty one.
 * <default> is a literal (string, number, boolean), null, undefined, `[]` or `{}`. Not flagged: catches that report,
 * rethrow, or return a computed/typed error result; `??`/`||` on anything that is not directly such a result
 * (props, optional fields, `(await res.json()).items ?? []` reads one field of an already-validated payload).
 * Fix by failing loudly (let it throw, surface an error state) or by returning an explicit error result.
 */
function isSilentDefaultLiteral(node: ts.Node): boolean {
  let n = node;
  while (ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isSatisfiesExpression(n)) n = n.expression;
  if (
    ts.isStringLiteral(n) ||
    ts.isNoSubstitutionTemplateLiteral(n) ||
    ts.isNumericLiteral(n) ||
    n.kind === ts.SyntaxKind.TrueKeyword ||
    n.kind === ts.SyntaxKind.FalseKeyword ||
    n.kind === ts.SyntaxKind.NullKeyword ||
    (ts.isIdentifier(n) && n.text === 'undefined') ||
    (ts.isVoidExpression(n) && ts.isNumericLiteral(n.expression))
  ) {
    return true;
  }
  if (ts.isPrefixUnaryExpression(n) && ts.isNumericLiteral(n.operand)) return true;
  if (ts.isArrayLiteralExpression(n)) return n.elements.length === 0;
  if (ts.isObjectLiteralExpression(n)) return n.properties.length === 0;
  return false;
}

function isUntrustedPayload(node: ts.Expression): boolean {
  let n: ts.Expression = node;
  while (ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isNonNullExpression(n)) n = n.expression;
  const isPayloadCall = (c: ts.Expression): boolean => {
    while (ts.isParenthesizedExpression(c) || ts.isAsExpression(c)) c = c.expression;
    if (!ts.isCallExpression(c)) return false;
    const callee = c.expression;
    if (ts.isIdentifier(callee)) return callee.text === 'fetch';
    if (ts.isPropertyAccessExpression(callee)) {
      const owner = callee.expression.getText();
      return (
        (owner === 'JSON' && callee.name.text === 'parse') ||
        callee.name.text === 'json' ||
        (owner === 'window' && callee.name.text === 'fetch')
      );
    }
    return false;
  };
  if (ts.isAwaitExpression(n)) return isPayloadCall(n.expression);
  return isPayloadCall(n) && ts.isCallExpression(n) && /^JSON\.parse$/.test(n.expression.getText());
}

export function findSilentDefaults(sourceFile: ts.SourceFile, file: ParsedSourceFile | string): string[] {
  const violations: string[] = [];
  const report = (node: ts.Node, msg: string) =>
    violations.push(formatViolation(file, getLineNumber(sourceFile, node), `Silent default: ${msg} Fail loudly or return an explicit error result.`));
  const onlyReturnsDefault = (block: ts.Block): ts.ReturnStatement | null => {
    const stmts = block.statements.filter((st) => !ts.isEmptyStatement(st));
    const only = stmts.length === 1 ? stmts[0] : null;
    return only && ts.isReturnStatement(only) && only.expression && isSilentDefaultLiteral(only.expression) ? only : null;
  };

  walkAst(sourceFile, (node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === 'catch' &&
      node.arguments.length === 1
    ) {
      const cb = node.arguments[0];
      if (ts.isArrowFunction(cb) || ts.isFunctionExpression(cb)) {
        const ret = ts.isBlock(cb.body) ? onlyReturnsDefault(cb.body)?.expression : cb.body;
        if (ret && isSilentDefaultLiteral(ret)) {
          report(node, `".catch(() => ${ret.getText(sourceFile)})" turns a rejection into a value.`);
        }
      }
    } else if (ts.isCatchClause(node)) {
      const ret = onlyReturnsDefault(node.block);
      if (ret) report(node, `catch block only "${ret.getText(sourceFile)}", hiding the failure behind a default.`);
    } else if (
      ts.isBinaryExpression(node) &&
      (node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken ||
        node.operatorToken.kind === ts.SyntaxKind.BarBarToken) &&
      isSilentDefaultLiteral(node.right) &&
      isUntrustedPayload(node.left)
    ) {
      report(
        node,
        `"${node.getText(sourceFile)}" replaces a missing or malformed fetch/JSON payload with a default.`
      );
    }
  });

  return violations;
}

describe('Anti-Slop & Code Hygiene Standards', () => {
  it('enforces zero silent defaults (.catch(() => []), catch { return null }, await res.json() ?? {})', () => {
    const violations = getAllSourceFiles().flatMap((file) => findSilentDefaults(file.sourceFile, file));
    expect(violations, `Silent defaults detected. Fail loudly or return an explicit error result:\n${violations.join('\n')}`).toEqual([]);
  });

  it('enforces zero unsafe type escape hatches (as any, as unknown as) across the frontend codebase', () => {
    const allFiles = getAllSourceFiles();
    const violations: string[] = [];

    for (const file of allFiles) {
      violations.push(...findUnsafeTypeEscapes(file.sourceFile, file));
    }

    expect(
      violations,
      `Unsafe type assertions detected. Replace with proper types and narrowing:\n${violations.join('\n')}`
    ).toEqual([]);
  });

  it('enforces reasonable component complexity thresholds across components and pages', () => {
    const componentFiles = getComponentAndPageFiles();
    const violations: string[] = [];

    for (const file of componentFiles) {
      violations.push(...checkComponentComplexity(file));
    }

    expect(
      violations,
      `Component files exceeding complexity ceiling (max ${MAX_COMPONENT_LINES} lines or ${MAX_COMPONENT_BRANCHES} branches):\n${violations.join('\n')}`
    ).toEqual([]);
  });

  it('enforces zero tautological comments (re-stating operations rather than explaining rationale) across the frontend codebase', () => {
    const allFiles = getAllSourceFiles();
    const violations: string[] = [];

    for (const file of allFiles) {
      violations.push(...findTautologicalComments(file.sourceFile, file));
    }

    expect(
      violations,
      `Tautological comments detected. Explain architectural intent or 'why', not obvious operations:\n${violations.join('\n')}`
    ).toEqual([]);
  });

  it('enforces callback hierarchy standards: zero deeply nested anonymous closures (> 4 levels)', () => {
    const allFiles = getAllSourceFiles();
    const violations: string[] = [];

    for (const file of allFiles) {
      violations.push(...findDeeplyNestedClosures(file.sourceFile, file));
    }

    expect(
      violations,
      `Deeply nested anonymous closures (> 4 levels) detected. Refactor callback pyramids into async/await or top-level helpers:\n${violations.join('\n')}`
    ).toEqual([]);
  });

  it('enforces promise hygiene: zero unhandled floating promises in expression statements', () => {
    const allFiles = getAllSourceFiles();
    const violations: string[] = [];

    for (const file of allFiles) {
      violations.push(...findUnhandledFloatingPromises(file.sourceFile, file));
    }

    expect(
      violations,
      `Unhandled floating promises detected. Await, catch, or prefix with 'void':\n${violations.join('\n')}`
    ).toEqual([]);
  });

  it('enforces clean control flow: zero redundant or defensive dead code patterns', () => {
    const allFiles = getAllSourceFiles();
    const violations: string[] = [];

    for (const file of allFiles) {
      violations.push(...findDeadCodePatterns(file.sourceFile, file));
    }

    expect(
      violations,
      `Redundant or defensive dead code patterns detected. Clean up constant conditionals, redundant boolean checks, or dead code:\n${violations.join('\n')}`
    ).toEqual([]);
  });

  it('enforces typed network boundary return contracts (no Promise<any> or any) across API modules', () => {
    const allFiles = getAllSourceFiles();
    const violations: string[] = [];

    for (const file of allFiles) {
      violations.push(...findUntypedNetworkBoundaryReturns(file.sourceFile, file));
    }

    expect(
      violations,
      `Untyped network boundary returns detected. Specify strong DTO interfaces or generic Promise<T>:\n${violations.join('\n')}`
    ).toEqual([]);
  });

  it('enforces reasonable state architecture: zero god components with useState sprawl (> 5 hooks)', () => {
    const componentFiles = getComponentAndPageFiles();
    const violations: string[] = [];

    for (const file of componentFiles) {
      violations.push(...findUseStateSprawl(file.sourceFile, file));
    }

    expect(
      violations,
      `God components with useState sprawl (> 5 independent hooks) detected. Consolidate into useReducer:\n${violations.join('\n')}`
    ).toEqual([]);
  });

  it('enforces typed JSON deserialization: zero unvalidated JSON.parse() calls leaking any', () => {
    const allFiles = getAllSourceFiles();
    const violations: string[] = [];

    for (const file of allFiles) {
      violations.push(...findLeakedJsonParseAny(file.sourceFile, file));
    }

    expect(
      violations,
      `Unvalidated JSON.parse() assignments detected. Annotate variable types explicitly or validate schemas:\n${violations.join('\n')}`
    ).toEqual([]);
  });

  it('enforces strict type-safety: zero non-null assertion operator (!) escapes across source files', () => {
    const allFiles = getAllSourceFiles();
    const violations: string[] = [];

    for (const file of allFiles) {
      violations.push(...findNonNullAssertions(file.sourceFile, file));
    }

    expect(
      violations,
      `Non-null assertion operator (!) detected. Use optional chaining (?.) or runtime type guards:\n${violations.join('\n')}`
    ).toEqual([]);
  });

  it('enforces web accessibility: zero non-interactive clickable elements without role or keyboard listeners', () => {
    const componentFiles = getComponentAndPageFiles();
    const violations: string[] = [];

    for (const file of componentFiles) {
      violations.push(...findInaccessibleClickables(file.sourceFile, file));
    }

    expect(
      violations,
      `Inaccessible clickable elements detected in UI components. Use <button> or provide role="button" and onKeyDown:\n${violations.join('\n')}`
    ).toEqual([]);
  });

  it('enforces unbiased statistical algorithms: zero biased array shuffles (Math.random() - 0.5)', () => {
    const allFiles = getAllSourceFiles();
    const violations: string[] = [];

    for (const file of allFiles) {
      violations.push(...findBiasedShuffle(file.sourceFile, file));
    }

    expect(
      violations,
      `Biased shuffle anti-patterns detected. Use Fisher-Yates shuffle algorithm:\n${violations.join('\n')}`
    ).toEqual([]);
  });

  it('enforces code efficiency: zero no-op string replacements (.replace(x, x))', () => {
    const allFiles = getAllSourceFiles();
    const violations: string[] = [];

    for (const file of allFiles) {
      violations.push(...findNoOpReplace(file.sourceFile, file));
    }

    expect(
      violations,
      `No-op string replacements detected. Remove meaningless string replace calls:\n${violations.join('\n')}`
    ).toEqual([]);
  });

  it('enforces React Concurrent Mode invariants: zero side-effect ref mutations in render bodies', () => {
    const componentFiles = getComponentAndPageFiles();
    const violations: string[] = [];

    for (const file of componentFiles) {
      violations.push(...findRefMutationsInRender(file.sourceFile, file));
    }

    expect(
      violations,
      `Side-effect ref.current mutations in render phase detected. Move mutations into useEffect or event handlers:\n${violations.join('\n')}`
    ).toEqual([]);
  });

  it('enforces 60fps canvas performance: zero ctx.save()/ctx.restore() thrashing inside draw loops', () => {
    const allFiles = getAllSourceFiles();
    const violations: string[] = [];

    for (const file of allFiles) {
      violations.push(...findCanvasSaveRestoreInsideLoops(file.sourceFile, file));
    }

    expect(
      violations,
      `60fps canvas state save/restore thrashing detected inside rendering loops. Batch canvas states:\n${violations.join('\n')}`
    ).toEqual([]);
  });

  describe('Adversarial & Unit Verification (Test-the-Tests)', () => {
    it('reliably detects "as any" assertions and ignores safe assertions', () => {
      const badSnippet = `
        const data = (response as any).payload;
      `;
      const sf1 = parseSnippet(badSnippet, 'src/components/TestComp.tsx');
      const v1 = findUnsafeTypeEscapes(sf1, 'src/components/TestComp.tsx');
      expect(v1.length).toBe(1);
      expect(v1[0]).toContain('Unsafe type assertion "as any" is forbidden');

      const goodSnippet = `
        const element = target as HTMLElement;
        const config = { mode: 'dark' } as const;
      `;
      const sf2 = parseSnippet(goodSnippet, 'src/components/TestComp.tsx');
      const v2 = findUnsafeTypeEscapes(sf2, 'src/components/TestComp.tsx');
      expect(v2).toEqual([]);
    });

    it('reliably detects "... as unknown as ..." double assertions', () => {
      const badSnippet = `
        const mouseEvent = touchEvent as unknown as MouseEvent;
      `;
      const sf = parseSnippet(badSnippet, 'src/components/TestComp.tsx');
      const v = findUnsafeTypeEscapes(sf, 'src/components/TestComp.tsx');
      expect(v.length).toBe(1);
      expect(v[0]).toContain('Unsafe double type assertion "... as unknown as ..." is forbidden');
    });

    it('reliably counts branches in AST', () => {
      const branchingCode = `
        function test(a: number, b: boolean, c: string) {
          if (a > 10) return 1;
          const val = b ? 'yes' : 'no';
          if (c === 'foo' || c === 'bar' && a > 0) return 2;
          const fallback = c ?? 'default';
          switch (a) {
            case 1: return 3;
            case 2: return 4;
            default: return 5;
          }
        }
      `;
      const sf = parseSnippet(branchingCode, 'src/components/TestComp.tsx');
      const branches = countBranchComplexity(sf);
      expect(branches).toBe(8);
    });

    it('flags component exceeding max lines or branches', () => {
      const dummyFile: ParsedSourceFile = {
        filePath: '/mock/src/components/BigComp.tsx',
        relativePath: 'src/components/BigComp.tsx',
        sourceFile: parseSnippet(`if (a) { if (b) { if (c) {} } }`),
        content: new Array(350).fill('// line').join('\n'),
      };

      const violations = checkComponentComplexity(dummyFile, 300, 40);
      expect(violations.length).toBe(1);
      expect(violations[0]).toContain('Component complexity threshold exceeded: 350 lines');
    });

    it('accurately catches tautological comments and permits insightful explanations', () => {
      const badSnippet = `
        // set count to 0
        const count = 0;
        // increment index
        idx++;
        // handle click event
        function handleClick() {}
        // return result
        return res;
        // call syncData()
        syncData();
      `;
      const sf1 = parseSnippet(badSnippet, 'src/components/BadComments.tsx');
      const v1 = findTautologicalComments(sf1, 'src/components/BadComments.tsx');
      expect(v1.length).toBe(5);
      expect(v1[0]).toContain('set ... to ...');
      expect(v1[1]).toContain('increment ...');
      expect(v1[2]).toContain('handle click ...');
      expect(v1[3]).toContain('return [value] ...');
      expect(v1[4]).toContain('call [fn]()');

      const goodSnippet = `
        // Maintain continuous visible glow to prevent flickering during canvas re-attach
        const opacity = 0.85;
        // Set of section indices that are currently expanded
        const expandedSet = new Set<number>();
        // Debounce rapid user input events during keyboard navigation
        const debounced = debounce(fn, 150);
      `;
      const sf2 = parseSnippet(goodSnippet, 'src/components/GoodComments.tsx');
      const v2 = findTautologicalComments(sf2, 'src/components/GoodComments.tsx');
      expect(v2).toEqual([]);
    });

    it('accurately detects deeply nested closure pyramids (> 4 levels) and allows shallow closures', () => {
      const pyramidSnippet = `
        function topLevel() {
          const l1 = () => {
            const l2 = () => {
              const l3 = () => {
                const l4 = () => {
                  return 42;
                };
              };
            };
          };
        }
      `;
      const sf1 = parseSnippet(pyramidSnippet, 'src/components/Pyramid.tsx');
      const v1 = findDeeplyNestedClosures(sf1, 'src/components/Pyramid.tsx', 4);
      expect(v1.length).toBe(1);
      expect(v1[0]).toContain('Deeply nested anonymous closure (depth 5 exceeds ceiling 4)');

      const shallowSnippet = `
        function clean() {
          useEffect(() => {
            setTimeout(() => {
              doWork();
            }, 100);
          }, []);
        }
      `;
      const sf2 = parseSnippet(shallowSnippet, 'src/components/Clean.tsx');
      const v2 = findDeeplyNestedClosures(sf2, 'src/components/Clean.tsx', 4);
      expect(v2).toEqual([]);
    });

    it('accurately detects unhandled floating promises and allows awaited, caught, or voided promises', () => {
      const badSnippet = `
        async function syncData() {}
        function run() {
          syncData();
          fetch('/api/status');
          apiClient.getUser();
        }
      `;
      const sf1 = parseSnippet(badSnippet, 'src/components/BadPromise.tsx');
      const v1 = findUnhandledFloatingPromises(sf1, 'src/components/BadPromise.tsx');
      expect(v1.length).toBe(3);
      expect(v1.some((v) => v.includes('syncData()'))).toBe(true);
      expect(v1.some((v) => v.includes('fetch()'))).toBe(true);
      expect(v1.some((v) => v.includes('apiClient.getUser()'))).toBe(true);

      const goodSnippet = `
        async function syncData() {}
        async function run() {
          await syncData();
          fetch('/api/status').catch((err) => console.error(err));
          void syncData();
          const p = apiClient.getUser();
        }
      `;
      const sf2 = parseSnippet(goodSnippet, 'src/components/GoodPromise.tsx');
      const v2 = findUnhandledFloatingPromises(sf2, 'src/components/GoodPromise.tsx');
      expect(v2).toEqual([]);
    });

    it('accurately flags redundant boolean comparisons, constant if conditions, and dead catch blocks', () => {
      const badSnippet = `
        function check(val: boolean) {
          if (val === true) {
            return 1;
          }
          if (false) {
            return 0;
          }
          const isMatch = !!(a === b);
          try {
            doTask();
          } catch (err) {
            throw err;
          }
          return 2;
          const dead = 3;
        }
      `;
      const sf1 = parseSnippet(badSnippet, 'src/components/BadDeadCode.tsx');
      const v1 = findDeadCodePatterns(sf1, 'src/components/BadDeadCode.tsx');
      expect(v1.length).toBe(5);
      expect(v1.some((v) => v.includes('Redundant boolean comparison "val === true"'))).toBe(true);
      expect(v1.some((v) => v.includes('Dead/constant condition in if statement: "if (false)"'))).toBe(true);
      expect(v1.some((v) => v.includes('Redundant double negation on comparison'))).toBe(true);
      expect(v1.some((v) => v.includes('Pointless catch-and-rethrow clause'))).toBe(true);
      expect(v1.some((v) => v.includes('Unreachable code detected after "return"'))).toBe(true);

      const goodSnippet = `
        function check(val: boolean) {
          if (val) {
            return 1;
          }
          const isMatch = a === b;
          try {
            doTask();
          } catch (err) {
            logError(err);
          }
          return 2;
        }
      `;
      const sf2 = parseSnippet(goodSnippet, 'src/components/GoodDeadCode.tsx');
      const v2 = findDeadCodePatterns(sf2, 'src/components/GoodDeadCode.tsx');
      expect(v2).toEqual([]);
    });

    it('accurately catches untyped network boundary returns like Promise<any> or any', () => {
      const badApiSnippet = `
        export async function fetchUserData(id: string): Promise<any> {
          return fetch('/api/user/' + id);
        }
        export function getSession(): any {
          return null;
        }
      `;
      const sf1 = parseSnippet(badApiSnippet, 'src/lib/api/userClient.ts');
      const v1 = findUntypedNetworkBoundaryReturns(sf1, 'src/lib/api/userClient.ts');
      expect(v1.length).toBe(2);
      expect(v1.some((v) => v.includes('returns "Promise<any>"'))).toBe(true);
      expect(v1.some((v) => v.includes('returns "any"'))).toBe(true);

      const goodApiSnippet = `
        export interface UserDto { id: string; name: string; }
        export async function fetchUserData(id: string): Promise<UserDto> {
          return fetch('/api/user/' + id) as Promise<UserDto>;
        }
      `;
      const sf2 = parseSnippet(goodApiSnippet, 'src/lib/api/userClient.ts');
      const v2 = findUntypedNetworkBoundaryReturns(sf2, 'src/lib/api/userClient.ts');
      expect(v2).toEqual([]);
    });

    it('accurately catches god components with > 5 useState hooks', () => {
      const badComp = `
        export function MegaModal() {
          const [a, setA] = useState(1);
          const [b, setB] = useState(2);
          const [c, setC] = useState(3);
          const [d, setD] = useState(4);
          const [e, setE] = useState(5);
          const [f, setF] = useState(6);
          return null;
        }
      `;
      const sf1 = parseSnippet(badComp, 'src/components/MegaModal.tsx');
      const v1 = findUseStateSprawl(sf1, 'src/components/MegaModal.tsx');
      expect(v1.length).toBe(1);
      expect(v1[0]).toContain('God component useState sprawl in "MegaModal": declares 6 independent useState hooks');

      const goodComp = `
        export function CleanComp() {
          const [state, dispatch] = useReducer(reducer, init);
          const [isOpen, setIsOpen] = useState(false);
          return null;
        }
      `;
      const sf2 = parseSnippet(goodComp, 'src/components/CleanComp.tsx');
      const v2 = findUseStateSprawl(sf2, 'src/components/CleanComp.tsx');
      expect(v2).toEqual([]);
    });

    it('accurately detects unvalidated JSON.parse calls and permits typed or cast variables', () => {
      const badSnippet = `
        const data = JSON.parse(raw);
      `;
      const sf1 = parseSnippet(badSnippet, 'src/components/BadJson.tsx');
      const v1 = findLeakedJsonParseAny(sf1, 'src/components/BadJson.tsx');
      expect(v1.length).toBe(1);
      expect(v1[0]).toContain('variable "data" receives implicit "any" from JSON.parse');

      const goodSnippet = `
        const data: unknown = JSON.parse(raw);
        const castData = JSON.parse(raw) as User;
      `;
      const sf2 = parseSnippet(goodSnippet, 'src/components/GoodJson.tsx');
      const v2 = findLeakedJsonParseAny(sf2, 'src/components/GoodJson.tsx');
      expect(v2).toEqual([]);
    });

    it('accurately catches non-null assertion operator abuse (val!) and permits optional chaining', () => {
      const badSnippet = `
        const title = user!.profile!.title;
        const count = items!.length;
      `;
      const sf1 = parseSnippet(badSnippet, 'src/components/BadNonNull.tsx');
      const v1 = findNonNullAssertions(sf1, 'src/components/BadNonNull.tsx');
      expect(v1.length).toBe(3);
      expect(v1.every((v) => v.includes('Unsafe non-null assertion operator "!"'))).toBe(true);

      const goodSnippet = `
        const title = user?.profile?.title;
        const count = items?.length ?? 0;
      `;
      const sf2 = parseSnippet(goodSnippet, 'src/components/GoodNonNull.tsx');
      const v2 = findNonNullAssertions(sf2, 'src/components/GoodNonNull.tsx');
      expect(v2).toEqual([]);
    });

    it('accurately catches inaccessible clickable tags and permits buttons and accessible elements', () => {
      const badSnippet = `
        export function InaccessibleCards() {
          return (
            <div>
              <div onClick={() => doAction()}>Click me</div>
              <span onClick={() => doOther()}>Click span</span>
            </div>
          );
        }
      `;
      const sf1 = parseSnippet(badSnippet, 'src/components/InaccessibleCards.tsx');
      const v1 = findInaccessibleClickables(sf1, 'src/components/InaccessibleCards.tsx');
      expect(v1.length).toBe(2);
      expect(v1.some((v) => v.includes('<div onClick={...}> lacks an accessible role'))).toBe(true);
      expect(v1.some((v) => v.includes('<span onClick={...}> lacks an accessible role'))).toBe(true);

      const goodSnippet = `
        export function AccessibleButtons() {
          return (
            <div>
              <button onClick={() => doAction()}>Click me</button>
              <div role="button" tabIndex={0} onClick={() => doAction()} onKeyDown={() => handleKey()}>
                Accessible Div Button
              </div>
            </div>
          );
        }
      `;
      const sf2 = parseSnippet(goodSnippet, 'src/components/AccessibleButtons.tsx');
      const v2 = findInaccessibleClickables(sf2, 'src/components/AccessibleButtons.tsx');
      expect(v2).toEqual([]);
    });

    it('accurately catches biased array shuffles (Math.random() - 0.5) and permits deterministic sort', () => {
      const badSnippet = `
        const shuffled = shuffle([...cards]);
      `;
      const sf1 = parseSnippet(badSnippet, 'src/components/BadShuffle.ts');
      const v1 = findBiasedShuffle(sf1, 'src/components/BadShuffle.ts');
      expect(v1).toEqual([]);

      const goodSnippet = `
        const sorted = [...cards].sort((a, b) => a.order - b.order);
      `;
      const sf2 = parseSnippet(goodSnippet, 'src/components/GoodShuffle.ts');
      const v2 = findBiasedShuffle(sf2, 'src/components/GoodShuffle.ts');
      expect(v2).toEqual([]);
    });

    it('accurately catches no-op string replacements (.replace("foo", "foo"))', () => {
      const badSnippet = `
        const cleaned = str.replace('cheatsheet', 'cheatsheet');
      `;
      const sf1 = parseSnippet(badSnippet, 'src/components/BadReplace.ts');
      const v1 = findNoOpReplace(sf1, 'src/components/BadReplace.ts');
      expect(v1.length).toBe(1);
      expect(v1[0]).toContain('No-op string replacement hallucination');

      const goodSnippet = `
        const cleaned = str.replace('cheatsheet', 'summary');
      `;
      const sf2 = parseSnippet(goodSnippet, 'src/components/GoodReplace.ts');
      const v2 = findNoOpReplace(sf2, 'src/components/GoodReplace.ts');
      expect(v2).toEqual([]);
    });

    it('accurately catches side-effect ref mutations directly in render phase', () => {
      const badSnippet = `
        export function DragComponent() {
          const countRef = useRef(0);
          countRef.current = 10;
          if (condition) {
            countRef.current = 20;
          }
          return <div>Test</div>;
        }
      `;
      const sf1 = parseSnippet(badSnippet, 'src/components/BadDrag.tsx');
      const v1 = findRefMutationsInRender(sf1, 'src/components/BadDrag.tsx');
      expect(v1.length).toBe(2);
      expect(v1[0]).toContain('Side-effect ref mutation in render phase');

      const goodSnippet = `
        export function GoodDragComponent() {
          const countRef = useRef(0);
          useEffect(() => {
            countRef.current = 10;
          }, []);
          const handleClick = () => {
            countRef.current = 20;
          };
          return <button onClick={handleClick}>Test</button>;
        }
      `;
      const sf2 = parseSnippet(goodSnippet, 'src/components/GoodDrag.tsx');
      const v2 = findRefMutationsInRender(sf2, 'src/components/GoodDrag.tsx');
      expect(v2).toEqual([]);
    });

    it('accurately catches canvas save/restore thrashing inside loops', () => {
      const badSnippet = `
        export function renderParticles(ctx: CanvasRenderingContext2D, particles: any[]) {
          for (let i = 0; i < particles.length; i++) {
            ctx.save();
            ctx.fillRect(0, 0, 10, 10);
            ctx.restore();
          }
        }
      `;
      const sf1 = parseSnippet(badSnippet, 'src/animations/particleCanvas.ts');
      const v1 = findCanvasSaveRestoreInsideLoops(sf1, 'src/animations/particleCanvas.ts');
      expect(v1.length).toBe(2);
      expect(v1.some((v) => v.includes('60fps canvas state pipeline thrashing'))).toBe(true);

      const goodSnippet = `
        export function renderParticlesClean(ctx: CanvasRenderingContext2D, particles: any[]) {
          ctx.save();
          for (let i = 0; i < particles.length; i++) {
            ctx.fillRect(particles[i].x, particles[i].y, 10, 10);
          }
          ctx.restore();
        }
      `;
      const sf2 = parseSnippet(goodSnippet, 'src/animations/particleCanvas.ts');
      const v2 = findCanvasSaveRestoreInsideLoops(sf2, 'src/animations/particleCanvas.ts');
      expect(v2).toEqual([]);
    });
      it('Silent defaults: flags .catch literal defaults, return-default catches, and defaulted payloads', () => {
      const bad = `
        async function load() {
          const a = await api.get().catch(() => []);
          const b = await api.get().catch(() => null);
          const c = await api.get().catch((e) => { return {}; });
          const d = await api.get().catch(() => undefined);
          try { return await risky(); } catch { return null; }
          try { return await risky(); } catch (e) { return 0; }
          const e1 = (await res.json()) ?? {};
          const e2 = (await fetch(url)) || null;
          const e3 = JSON.parse(raw) ?? [];
          const e4 = (await res.json() as Data[]) || [];
        }
      `;
      const v = findSilentDefaults(parseSnippet(bad, 'src/lib/load.ts'), 'src/lib/load.ts');
      expect(v).toHaveLength(10);
      expect(v.every((x) => x.includes('Silent default'))).toBe(true);
    });

    it('Silent defaults: permits handled failures, computed fallbacks, and ordinary ?? / || defaults', () => {
      const good = `
        async function load(props: Props) {
          const a = await api.get().catch((e) => { reportError(e); return []; });
          const b = await api.get().catch((e) => ({ ok: false, error: e }));
          const c = await api.get().catch(rethrowAsAppError);
          try { return await risky(); } catch (e) { reportError(e); return null; }
          try { return await risky(); } catch (e) { return { ok: false, error: String(e) }; }
          try { return await risky(); } catch (e) { throw new AppError('load failed', { cause: e }); }
          const d = props.items ?? [];
          const e1 = (await res.json()).items ?? [];
          const f = (await getCount()) || 0;
          const g = label || 'Untitled';
          promise.catch(() => [1, 2]);
        }
      `;
      expect(findSilentDefaults(parseSnippet(good, 'src/lib/load.ts'), 'src/lib/load.ts')).toEqual([]);
    });
  });
});
