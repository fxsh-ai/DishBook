/**
 * testHygiene.test.ts: standards for the tests themselves. Every rule is zero tolerance except two per-file count
 * ratchets for old debt an app carries (counts may only be lowered; fix the test code instead of raising them):
 *   baselines/testHygiene.fireEvent.json      { "<test file path>": <fireEvent-instead-of-userEvent hits> }
 *   baselines/testHygiene.internalMocks.json  { "<test file path>": <vi.mock of app-internal modules> }
 */
import { describe, it, expect } from 'vitest';
import ts from 'typescript';
import path from 'path';
import { readDir, readText, parseFile } from './sourceIndex';
import { loadBaseline, ratchetProblems } from './baselines';
import {
  getAllTestFiles,
  getUiTestFiles,
  walkAst,
  getLineNumber,
  formatViolation,
  parseSnippet,
  type ParsedSourceFile,
} from './astHelper';

const TEST_LIFECYCLE_FUNCTIONS = new Set([
  'it',
  'test',
  'describe',
  'beforeEach',
  'afterEach',
  'beforeAll',
  'afterAll',
]);

const LAZY_TEST_NAME_PATTERNS = [
  /^(should\s+)?works?$/i,
  /^(should\s+)?work$/i,
  /^(should\s+)?passes?$/i,
  /^(should\s+)?pass$/i,
  /^test(\s*\d+)?$/i,
  /^(it\s+)?handles?\s+things?$/i,
  /^(it\s+)?handles?\s+stuff$/i,
  /^(does\s+something|tests?\s+something|runs?)$/i,
  /^basic\s+test$/i,
];

const DIRECT_DOM_QUERY_METHODS = new Set([
  'querySelector',
  'querySelectorAll',
  'getElementsByClassName',
  'getElementById',
  'getElementsByTagName',
  'getElementsByName',
]);

/**
 * Checks AST for committed focus, skip and conditional-skip modifiers (a weakened test reads green while not running):
 * - it.only, test.only, describe.only, fit, fdescribe
 * - it.skip, test.skip, describe.skip, test.describe.skip, it.concurrent.skip
 * - it.skipIf / it.runIf / test.skipIf / test.runIf / describe.skipIf (conditional registration)
 * - it.todo / test.todo (placeholder that never asserts), test.fixme / test.describe.fixme (Playwright)
 * - Playwright `test.skip(cond, reason)` / `test.fixme(...)` inside a test body (conditional skip at run time)
 * An inapplicable check is written as a plain early return with a comment naming the fixed repo property that makes
 * it inapplicable (see kitSync.test.ts), so the guard is reviewed code, not a runner flag.
 */
const WEAKENING_MODIFIERS = new Set(['only', 'skip', 'skipIf', 'runIf', 'todo', 'fixme']);
const TEST_REGISTRARS = new Set(['it', 'test', 'describe', 'suite', 'context', 'test.describe', 'test.step']);

export function findCommittedFocusOrSkip(
  sourceFile: ts.SourceFile,
  file: ParsedSourceFile | string
): string[] {
  const violations: string[] = [];

  walkAst(sourceFile, (node) => {
    if (ts.isCallExpression(node)) {
      const expr = node.expression;

      // Case 1: it.only, test.skip, it.skipIf(cond), describe.skip, test.fixme, it.todo, etc.
      if (ts.isPropertyAccessExpression(expr)) {
        const propName = expr.name.text;
        if (WEAKENING_MODIFIERS.has(propName)) {
          const targetObj = expr.expression.getText(sourceFile);
          if (TEST_REGISTRARS.has(targetObj) || targetObj.endsWith('.concurrent')) {
            const line = getLineNumber(sourceFile, expr);
            let enclosing: ts.Node | undefined = node.parent;
            while (enclosing && !ts.isFunctionLike(enclosing)) enclosing = enclosing.parent;
            const inBody = !!enclosing && ts.isCallExpression(enclosing.parent) && /^(it|test)\b/.test(enclosing.parent.expression.getText(sourceFile));
            const why = inBody
              ? 'conditionally skips from inside a test body'
              : propName === 'only'
                ? 'focuses the run'
                : 'keeps the test from running while the suite reads green';
            violations.push(
              formatViolation(
                file,
                line,
                `Committed test modifier "${targetObj}.${propName}" is forbidden: it ${why}. Remove .only/.skip/.skipIf/.runIf/.todo/.fixme before committing.`
              )
            );
          }
        }
      }
      // Case 2: fit, fdescribe legacy focus identifiers
      else if (ts.isIdentifier(expr)) {
        if (expr.text === 'fit' || expr.text === 'fdescribe') {
          const line = getLineNumber(sourceFile, expr);
          violations.push(
            formatViolation(
              file,
              line,
              `Committed test modifier "${expr.text}" is forbidden. Remove focused test before committing.`
            )
          );
        }
      }
    }
  });

  return violations;
}

const RAW_WALL_CLOCK_DELAY_FUNCTIONS = new Set([
  'setTimeout',
  'setInterval',
  'sleep',
  'delay',
  'waitForTimeout',
]);

/**
 * Scans test execution blocks for raw wall-clock timer calls (setTimeout, setInterval, sleep, delay, new Promise-wrapped setTimeout).
 * Enforces Vitest fake timers (vi.useFakeTimers() and vi.advanceTimersByTime()).
 */
export function findRawWallClockTimersInTests(
  sourceFile: ts.SourceFile,
  file: ParsedSourceFile | string
): string[] {
  const violations: string[] = [];

  function checkNode(node: ts.Node, inTestBlock: boolean): void {
    let currentInTest = inTestBlock;

    if (ts.isCallExpression(node)) {
      const expr = node.expression;
      let fnName = '';
      if (ts.isIdentifier(expr)) {
        fnName = expr.text;
      } else if (ts.isPropertyAccessExpression(expr)) {
        fnName = expr.name.text;
      }

      if (TEST_LIFECYCLE_FUNCTIONS.has(fnName)) {
        currentInTest = true;
      }

      if (currentInTest) {
        // Direct setTimeout / setInterval / sleep / delay
        if (RAW_WALL_CLOCK_DELAY_FUNCTIONS.has(fnName)) {
          const line = getLineNumber(sourceFile, node);
          violations.push(
            formatViolation(
              file,
              line,
              `Raw wall-clock timer "${fnName}()" inside test execution block. Replace with Vitest fake timers (vi.useFakeTimers() and vi.advanceTimersByTime()) to eliminate flaky tests.`
            )
          );
        }
      }
    }

    // Check new Promise((resolve) => setTimeout(resolve, ...))
    if (currentInTest && ts.isNewExpression(node)) {
      if (ts.isIdentifier(node.expression) && node.expression.text === 'Promise') {
        let hasTimerInPromise = false;
        walkAst(node, (inner) => {
          if (ts.isCallExpression(inner)) {
            const innerExpr = inner.expression;
            const innerName = ts.isIdentifier(innerExpr)
              ? innerExpr.text
              : ts.isPropertyAccessExpression(innerExpr)
              ? innerExpr.name.text
              : '';
            if (RAW_WALL_CLOCK_DELAY_FUNCTIONS.has(innerName)) {
              hasTimerInPromise = true;
            }
          }
        });

        if (hasTimerInPromise) {
          const line = getLineNumber(sourceFile, node);
          violations.push(
            formatViolation(
              file,
              line,
              `Raw wall-clock Promise delay (new Promise with setTimeout/delay) inside test execution block. Replace with Vitest fake timers to avoid non-deterministic wall-clock sleeping.`
            )
          );
        }
      }
    }

    ts.forEachChild(node, (child) => checkNode(child, currentInTest));
  }

  checkNode(sourceFile, false);
  return violations;
}

/**
 * Validates that every it(...) or test(...) block contains at least one assertion (expect).
 * Flags phantom tests that execute code without asserting expected behavior.
 */
export function findTestsWithoutAssertions(
  sourceFile: ts.SourceFile,
  file: ParsedSourceFile | string
): string[] {
  const violations: string[] = [];

  walkAst(sourceFile, (node) => {
    if (ts.isCallExpression(node)) {
      const expr = node.expression;
      let isTestCall = false;

      if (ts.isIdentifier(expr) && (expr.text === 'it' || expr.text === 'test')) {
        isTestCall = true;
      } else if (ts.isPropertyAccessExpression(expr)) {
        const obj = expr.expression.getText(sourceFile);
        if (
          obj === 'it' ||
          obj === 'test' ||
          obj.startsWith('it.') ||
          obj.startsWith('test.')
        ) {
          isTestCall = true;
        }
      }

      if (isTestCall && node.arguments.length >= 2) {
        const testNameNode = node.arguments[0];
        const testName =
          ts.isStringLiteral(testNameNode) ||
          ts.isNoSubstitutionTemplateLiteral(testNameNode)
            ? testNameNode.text
            : '<unnamed test>';

        // The test function callback is typically the 2nd argument
        const testFn = node.arguments[1];
        if (testFn && (ts.isArrowFunction(testFn) || ts.isFunctionExpression(testFn))) {
          let hasAssertion = false;

          walkAst(testFn, (inner) => {
            if (ts.isCallExpression(inner)) {
              const innerExpr = inner.expression;
              const innerText = innerExpr.getText(sourceFile);

              if (
                innerText === 'expect' ||
                innerText.startsWith('expect(') ||
                innerText.startsWith('expect.') ||
                innerText === 'assert' ||
                innerText.startsWith('assert.')
              ) {
                hasAssertion = true;
              }
            }
          });

          if (!hasAssertion) {
            const line = getLineNumber(sourceFile, node);
            violations.push(
              formatViolation(
                file,
                line,
                `Test "${testName}" has zero assertions (expect). Tests without assertions provide phantom coverage.`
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
 * Validates test naming conventions. Flags lazy test names such as:
 * it('works'), it('should work'), test('test 1'), it('handles things')
 */
export function findLazyTestNames(
  sourceFile: ts.SourceFile,
  file: ParsedSourceFile | string
): string[] {
  const violations: string[] = [];

  walkAst(sourceFile, (node) => {
    if (ts.isCallExpression(node)) {
      const expr = node.expression;
      let isTestCall = false;

      if (ts.isIdentifier(expr) && (expr.text === 'it' || expr.text === 'test')) {
        isTestCall = true;
      } else if (ts.isPropertyAccessExpression(expr)) {
        const obj = expr.expression.getText(sourceFile);
        if (
          obj === 'it' ||
          obj === 'test' ||
          obj.startsWith('it.') ||
          obj.startsWith('test.')
        ) {
          isTestCall = true;
        }
      }

      if (isTestCall && node.arguments.length > 0) {
        const titleNode = node.arguments[0];
        if (
          ts.isStringLiteral(titleNode) ||
          ts.isNoSubstitutionTemplateLiteral(titleNode)
        ) {
          const title = titleNode.text.trim();
          const isLazy =
            title.length < 6 ||
            LAZY_TEST_NAME_PATTERNS.some((pattern) => pattern.test(title));

          if (isLazy) {
            const line = getLineNumber(sourceFile, titleNode);
            violations.push(
              formatViolation(
                file,
                line,
                `Lazy test name "${title}" detected. Test names must describe specific behavior or invariants (e.g. "throws error when input is invalid").`
              )
            );
          }
        }
      }
    }
  });

  return violations;
}

const BANNED_DOM_TRAVERSAL_PROPERTIES = new Set([
  'firstElementChild',
  'lastElementChild',
  'parentElement',
  'parentNode',
  'childNodes',
]);

/**
 * Checks for direct DOM query selector diving in UI test files:
 * flags `container.querySelector`, `el.getElementsByClassName`, etc. in favor of
 * semantic Testing Library queries (getByRole, getByText, getByLabelText).
 */
export function findDirectDomQueriesInTests(
  sourceFile: ts.SourceFile,
  file: ParsedSourceFile | string
): string[] {
  const violations: string[] = [];

  walkAst(sourceFile, (node) => {
    if (ts.isCallExpression(node)) {
      if (ts.isPropertyAccessExpression(node.expression)) {
        const methodName = node.expression.name.text;

        if (DIRECT_DOM_QUERY_METHODS.has(methodName)) {
          const line = getLineNumber(sourceFile, node);
          violations.push(
            formatViolation(
              file,
              line,
              `Direct DOM query ".${methodName}(...)" in test. Use semantic React Testing Library queries (getByRole, getByText, getByLabelText) instead of CSS selector diving.`
            )
          );
        }
      }
    }
  });

  return violations;
}

/**
 * Detects DOM structural navigation workarounds used to evade semantic querying:
 * flags .firstElementChild, .lastElementChild, .parentElement, .parentNode, .childNodes,
 * and direct indexing on .children[i].
 */
export function findDomTraversalEvasions(
  sourceFile: ts.SourceFile,
  file: ParsedSourceFile | string
): string[] {
  const violations: string[] = [];

  walkAst(sourceFile, (node) => {
    // 1. Property access: .firstElementChild, .parentElement, etc.
    if (ts.isPropertyAccessExpression(node)) {
      const prop = node.name.text;
      if (BANNED_DOM_TRAVERSAL_PROPERTIES.has(prop)) {
        const line = getLineNumber(sourceFile, node);
        violations.push(
          formatViolation(
            file,
            line,
            `Banned DOM traversal ".${prop}". Use semantic Testing Library queries (getByRole, getByText) or within(container) instead of fragile tree walking.`
          )
        );
      }
    }

    // 2. Element access on children: container.children[0]
    if (ts.isElementAccessExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      if (node.expression.name.text === 'children') {
        const line = getLineNumber(sourceFile, node);
        violations.push(
          formatViolation(
            file,
            line,
            `Direct indexing on ".children[...]" detected. Query child elements semantically by role, label, or text instead of array indexing.`
          )
        );
      }
    }
  });

  return violations;
}

/**
 * Detects hand-rolled DOM crawler functions (e.g. findElementByClass, walkDom)
 * written to bypass querySelector bans.
 */
export function findCustomDomCrawlerHelpers(
  sourceFile: ts.SourceFile,
  file: ParsedSourceFile | string
): string[] {
  const violations: string[] = [];

  walkAst(sourceFile, (node) => {
    let fnName = '';
    if (ts.isFunctionDeclaration(node) && node.name) {
      fnName = node.name.text;
    } else if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer &&
      (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))
    ) {
      fnName = node.name.text;
    }

    if (fnName && /^(find(All)?ElementBy|crawlDom|walkDomTree)/i.test(fnName)) {
      const line = getLineNumber(sourceFile, node);
      violations.push(
        formatViolation(
          file,
          line,
          `Hand-rolled DOM crawler function "${fnName}" detected. Tests must use Testing Library semantic queries or test IDs instead of custom recursive DOM query engines.`
        )
      );
    }
  });

  return violations;
}

/**
 * Detects masked keyboard accessibility tests where fireEvent.keyDown
 * is immediately followed by a manual fireEvent.click on the same node.
 */
export function findMaskedKeyboardDispatches(
  sourceFile: ts.SourceFile,
  file: ParsedSourceFile | string
): string[] {
  const violations: string[] = [];

  walkAst(sourceFile, (node) => {
    if (ts.isBlock(node)) {
      const statements = node.statements;
      for (let i = 0; i < statements.length - 1; i++) {
        const stmt1 = statements[i];
        const stmt2 = statements[i + 1];

        if (ts.isExpressionStatement(stmt1) && ts.isExpressionStatement(stmt2)) {
          if (ts.isCallExpression(stmt1.expression) && ts.isCallExpression(stmt2.expression)) {
            const call1 = stmt1.expression;
            const call2 = stmt2.expression;

            const text1 = call1.expression.getText(sourceFile);
            const text2 = call2.expression.getText(sourceFile);

            if (text1 === 'fireEvent.keyDown' && text2 === 'fireEvent.click') {
              const arg1 = call1.arguments[0]?.getText(sourceFile);
              const arg2 = call2.arguments[0]?.getText(sourceFile);

              if (arg1 && arg2 && arg1 === arg2) {
                const line = getLineNumber(sourceFile, call2);
                violations.push(
                  formatViolation(
                    file,
                    line,
                    `Masked keyboard test detected: fireEvent.keyDown on "${arg1}" is immediately followed by manual fireEvent.click. If verifying keyboard accessibility, the key event alone must trigger the action.`
                  )
                );
              }
            }
          }
        }
      }
    }
  });

  return violations;
}

/**
 * Scans AST for unfalsifiable or vacuous assertions:
 * 1. expect(x.length).toBeGreaterThanOrEqual(0) or toBeGreaterThan(-1)
 * 2. expect(x).toBe(x) or expect(x).toEqual(x) (tautological identity)
 * 3. expect(typeof x).toBe('object') on objects/arrays
 */
export function findUnfalsifiableAssertions(
  sourceFile: ts.SourceFile,
  file: ParsedSourceFile | string
): string[] {
  const violations: string[] = [];

  walkAst(sourceFile, (node) => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const matcherName = node.expression.name.text;
      const innerExpr = node.expression.expression;

      if (
        ts.isCallExpression(innerExpr) &&
        ts.isIdentifier(innerExpr.expression) &&
        innerExpr.expression.text === 'expect'
      ) {
        const actualArg = innerExpr.arguments[0];
        const matcherArg = node.arguments[0];

        // Case 1: expect(x.length).toBeGreaterThanOrEqual(0)
        if (
          matcherName === 'toBeGreaterThanOrEqual' &&
          matcherArg &&
          ts.isNumericLiteral(matcherArg) &&
          matcherArg.text === '0'
        ) {
          const actualText = actualArg ? actualArg.getText(sourceFile) : '';
          if (
            actualText.endsWith('.length') ||
            actualText.endsWith('.size') ||
            actualText === 'length' ||
            actualText === 'size'
          ) {
            const line = getLineNumber(sourceFile, node);
            violations.push(
              formatViolation(
                file,
                line,
                `Unfalsifiable assertion: "${node.getText(sourceFile)}". Array lengths and collection sizes are non-negative by definition; assert specific expected length or non-emptiness instead.`
              )
            );
          }
        } else if (
          matcherName === 'toBeGreaterThan' &&
          matcherArg &&
          ts.isPrefixUnaryExpression(matcherArg) &&
          matcherArg.operator === ts.SyntaxKind.MinusToken &&
          ts.isNumericLiteral(matcherArg.operand) &&
          matcherArg.operand.text === '1'
        ) {
          const actualText = actualArg ? actualArg.getText(sourceFile) : '';
          if (actualText.endsWith('.length') || actualText.endsWith('.size')) {
            const line = getLineNumber(sourceFile, node);
            violations.push(
              formatViolation(
                file,
                line,
                `Unfalsifiable assertion: "${node.getText(sourceFile)}". Length > -1 is always true; assert specific expected count.`
              )
            );
          }
        }

        // Case 2: Tautological identity assertion: expect(x).toBe(x) or expect(x).toEqual(x)
        if ((matcherName === 'toBe' || matcherName === 'toEqual') && actualArg && matcherArg) {
          const actualText = actualArg.getText(sourceFile).trim();
          const expectedText = matcherArg.getText(sourceFile).trim();
          if (
            actualText === expectedText &&
            actualText.length > 0 &&
            !ts.isNumericLiteral(actualArg) &&
            !ts.isStringLiteral(actualArg) &&
            actualArg.kind !== ts.SyntaxKind.TrueKeyword &&
            actualArg.kind !== ts.SyntaxKind.FalseKeyword
          ) {
            const line = getLineNumber(sourceFile, node);
            violations.push(
              formatViolation(
                file,
                line,
                `Tautological identity assertion: "expect(${actualText}).${matcherName}(${expectedText})". Asserting a variable or expression against itself cannot fail.`
              )
            );
          }
        }

        // Case 3: Vacuous typeof array/object assertion: expect(typeof x).toBe('object')
        if (
          matcherName === 'toBe' &&
          actualArg &&
          ts.isTypeOfExpression(actualArg) &&
          matcherArg &&
          (ts.isStringLiteral(matcherArg) || ts.isNoSubstitutionTemplateLiteral(matcherArg))
        ) {
          if (matcherArg.text === 'object') {
            const line = getLineNumber(sourceFile, node);
            violations.push(
              formatViolation(
                file,
                line,
                `Vacuous type assertion: "${node.getText(sourceFile)}". In JavaScript 'typeof' arrays and objects is always 'object'; assert concrete schema or array identity.`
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
 * Scans AST for conditional assertions inside test functions.
 * Tests must have deterministic, unconditional assertion paths.
 * Flags expect() inside IfStatement bodies.
 */
export function findConditionalAssertions(
  sourceFile: ts.SourceFile,
  file: ParsedSourceFile | string
): string[] {
  const violations: string[] = [];

  function isTestBlock(node: ts.Node): boolean {
    if (ts.isCallExpression(node)) {
      const expr = node.expression;
      if (ts.isIdentifier(expr) && (expr.text === 'it' || expr.text === 'test')) {
        return true;
      }
      if (
        ts.isPropertyAccessExpression(expr) &&
        ts.isIdentifier(expr.expression) &&
        (expr.expression.text === 'it' || expr.expression.text === 'test')
      ) {
        return true;
      }
    }
    return false;
  }

  function checkBlockForConditionalExpects(testNode: ts.CallExpression): void {
    walkAst(testNode, (innerNode) => {
      if (ts.isIfStatement(innerNode)) {
        walkAst(innerNode.thenStatement, (subNode) => {
          if (
            ts.isCallExpression(subNode) &&
            ts.isIdentifier(subNode.expression) &&
            subNode.expression.text === 'expect'
          ) {
            const line = getLineNumber(sourceFile, subNode);
            violations.push(
              formatViolation(
                file,
                line,
                `Conditional assertion detected inside "if" block: "${subNode.getText(sourceFile)}". Tests must execute deterministic assertions; guard preconditions with top-level expect() instead of conditionals.`
              )
            );
          }
        });
      }
    });
  }

  walkAst(sourceFile, (node) => {
    if (isTestBlock(node) && ts.isCallExpression(node)) {
      checkBlockForConditionalExpects(node);
    }
  });

  return violations;
}

/**
 * Scans test blocks for false-positive try/catch patterns:
 * A try/catch block where the catch block contains an assertion (expect),
 * but the try block does NOT have an expect.fail() or throw sentinel.
 * If the tested operation does not throw, the catch block is silently bypassed and the test passes falsely.
 */
export function findFalsePositiveTryCatchTests(
  sourceFile: ts.SourceFile,
  file: ParsedSourceFile | string
): string[] {
  const violations: string[] = [];

  function checkTryStatement(tryStmt: ts.TryStatement): void {
    if (!tryStmt.catchClause) return;

    let catchHasExpect = false;
    walkAst(tryStmt.catchClause.block, (node) => {
      if (
        ts.isCallExpression(node) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === 'expect'
      ) {
        catchHasExpect = true;
      }
    });

    if (!catchHasExpect) return;

    let tryHasFailSentinel = false;
    walkAst(tryStmt.tryBlock, (node) => {
      if (
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        ts.isIdentifier(node.expression.expression) &&
        node.expression.expression.text === 'expect' &&
        (node.expression.name.text === 'fail' || node.expression.name.text === 'unreachable')
      ) {
        tryHasFailSentinel = true;
      }
      if (ts.isThrowStatement(node)) {
        tryHasFailSentinel = true;
      }
    });

    if (!tryHasFailSentinel) {
      const line = getLineNumber(sourceFile, tryStmt);
      violations.push(
        formatViolation(
          file,
          line,
          `False-positive try/catch test pattern: try block tests an error in catch() without an "expect.fail('Expected to throw')" sentinel. If the tested operation does not throw, the catch block is bypassed and the test passes falsely. Use "await expect(promise).rejects.toThrow()" or add "expect.fail()".`
        )
      );
    }
  }

  function isTestBlock(node: ts.Node): boolean {
    if (ts.isCallExpression(node)) {
      const expr = node.expression;
      if (ts.isIdentifier(expr) && (expr.text === 'it' || expr.text === 'test')) {
        return true;
      }
      if (
        ts.isPropertyAccessExpression(expr) &&
        ts.isIdentifier(expr.expression) &&
        (expr.expression.text === 'it' || expr.expression.text === 'test')
      ) {
        return true;
      }
    }
    return false;
  }

  walkAst(sourceFile, (node) => {
    if (isTestBlock(node) && ts.isCallExpression(node)) {
      walkAst(node, (inner) => {
        if (ts.isTryStatement(inner)) {
          checkTryStatement(inner);
        }
      });
    }
  });

  return violations;
}

/**
 * Detects assertions (expect) inside loops (forEach, map, for...of, for...)
 * without a prior length assertion on the collection being iterated.
 * Prevents tests from silently passing with 0 assertions if the array is empty.
 */
export function findAssertionsInLoopsWithoutGuard(
  sourceFile: ts.SourceFile,
  file: ParsedSourceFile | string
): string[] {
  const violations: string[] = [];

  function isTestBlock(node: ts.Node): boolean {
    if (ts.isCallExpression(node)) {
      const expr = node.expression;
      if (ts.isIdentifier(expr) && (expr.text === 'it' || expr.text === 'test')) {
        return true;
      }
      if (
        ts.isPropertyAccessExpression(expr) &&
        ts.isIdentifier(expr.expression) &&
        (expr.expression.text === 'it' || expr.expression.text === 'test')
      ) {
        return true;
      }
    }
    return false;
  }

  function checkTest(testCall: ts.CallExpression): void {
    const callback = testCall.arguments[1];
    if (!callback || (!ts.isArrowFunction(callback) && !ts.isFunctionExpression(callback))) {
      return;
    }

    // Check if the test body has any top-level length / size assertions
    let hasLengthCheck = false;
    walkAst(callback.body, (inner) => {
      if (ts.isCallExpression(inner)) {
        const text = inner.getText(sourceFile);
        if (
          text.includes('.length') ||
          text.includes('.size') ||
          text.includes('toHaveLength') ||
          text.includes('toBeGreaterThan(0)') ||
          text.includes('not.toHaveLength(0)')
        ) {
          hasLengthCheck = true;
        }
      }
    });

    function isStaticallyNonEmpty(expr: ts.Expression, scope: ts.Node): boolean {
      if (ts.isArrayLiteralExpression(expr)) {
        return expr.elements.length > 0;
      }
      if (ts.isCallExpression(expr)) {
        const text = expr.expression.getText(sourceFile);
        if (
          text.startsWith('Object.values') ||
          text.startsWith('Object.keys') ||
          text.startsWith('Object.entries')
        ) {
          return true;
        }
      }
      if (ts.isIdentifier(expr)) {
        const varName = expr.text;
        let foundNonEmptyInit = false;
        walkAst(scope, (n) => {
          if (
            ts.isVariableDeclaration(n) &&
            ts.isIdentifier(n.name) &&
            n.name.text === varName &&
            n.initializer
          ) {
            if (ts.isArrayLiteralExpression(n.initializer) && n.initializer.elements.length > 0) {
              foundNonEmptyInit = true;
            } else if (ts.isCallExpression(n.initializer)) {
              const initText = n.initializer.expression.getText(sourceFile);
              if (
                initText.startsWith('Object.values') ||
                initText.startsWith('Object.keys') ||
                initText.startsWith('Object.entries')
              ) {
                foundNonEmptyInit = true;
              }
            }
          }
        });
        return foundNonEmptyInit;
      }
      return false;
    }

    // Now look for loops containing expect()
    walkAst(callback.body, (inner) => {
      let isLoop = false;
      let loopBody: ts.Node | undefined;
      let iterExpr: ts.Expression | undefined;

      if (ts.isForOfStatement(inner) || ts.isForInStatement(inner)) {
        isLoop = true;
        loopBody = inner.statement;
        iterExpr = inner.expression;
      } else if (ts.isCallExpression(inner) && ts.isPropertyAccessExpression(inner.expression)) {
        const prop = inner.expression.name.text;
        if (prop === 'forEach' || prop === 'map') {
          const arg = inner.arguments[0];
          if (arg && (ts.isArrowFunction(arg) || ts.isFunctionExpression(arg))) {
            isLoop = true;
            loopBody = arg.body;
            iterExpr = inner.expression.expression;
          }
        }
      }

      const isSafe = hasLengthCheck || (iterExpr && isStaticallyNonEmpty(iterExpr, callback.body));

      if (isLoop && loopBody && !isSafe) {
        let loopHasExpect = false;
        let expectNode: ts.Node | undefined;

        walkAst(loopBody, (sub) => {
          if (
            ts.isCallExpression(sub) &&
            ts.isIdentifier(sub.expression) &&
            sub.expression.text === 'expect'
          ) {
            loopHasExpect = true;
            if (!expectNode) expectNode = sub;
          }
        });

        if (loopHasExpect && expectNode) {
          const line = getLineNumber(sourceFile, expectNode);
          violations.push(
            formatViolation(
              file,
              line,
              `Assertion inside un-guarded iteration loop. If the iterated array is empty, tests silently pass with 0 assertions executed. Assert collection length (e.g. expect(items.length).toBeGreaterThan(0)) before looping.`
            )
          );
        }
      }
    });
  }

  walkAst(sourceFile, (node) => {
    if (isTestBlock(node) && ts.isCallExpression(node)) {
      checkTest(node);
    }
  });

  return violations;
}

/**
 * Scans for unawaited async assertions:
 * expect(promise).rejects / expect(promise).resolves must be awaited.
 */
export function findUnawaitedAsyncAssertions(
  sourceFile: ts.SourceFile,
  file: ParsedSourceFile | string
): string[] {
  const violations: string[] = [];

  walkAst(sourceFile, (node) => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const propAccess = node.expression;

      // Check if expression chain has .rejects or .resolves
      let current: ts.Expression = propAccess.expression;
      let hasRejectsOrResolves = false;

      while (ts.isCallExpression(current) || ts.isPropertyAccessExpression(current)) {
        if (ts.isPropertyAccessExpression(current)) {
          if (current.name.text === 'rejects' || current.name.text === 'resolves') {
            hasRejectsOrResolves = true;
            break;
          }
          current = current.expression;
        } else if (ts.isCallExpression(current)) {
          current = current.expression;
        }
      }

      if (hasRejectsOrResolves) {
        let isAwaited = false;
        let parent = node.parent;
        while (parent && !ts.isStatement(parent)) {
          if (ts.isAwaitExpression(parent)) {
            isAwaited = true;
            break;
          }
          parent = parent.parent;
        }

        if (!isAwaited) {
          const line = getLineNumber(sourceFile, node);
          violations.push(
            formatViolation(
              file,
              line,
              `Unawaited async assertion "${node.getText(sourceFile)}". Assertions using .rejects or .resolves return a promise and must be prefixed with "await".`
            )
          );
        }
      }
    }
  });

  return violations;
}

/**
 * Scans for wall-clock timing assertions in tests.
 * Flag assertions comparing measured execution duration or timestamp math against thresholds.
 * (e.g. expect(duration).toBeLessThan(50) or expect(endTime - startTime).toBeLessThan(100)).
 * Enforces fake timers or algorithmic operation counts instead of brittle millisecond tests.
 */
export function findWallClockAssertionsInTests(
  sourceFile: ts.SourceFile,
  file: ParsedSourceFile | string
): string[] {
  const violations: string[] = [];

  const TIMING_IDENTIFIERS = new Set([
    'duration',
    'elapsed',
    'elapsedtime',
    'deltatime',
    'timetaken',
    'executiontime',
  ]);

  walkAst(sourceFile, (node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      (node.expression.name.text === 'toBeLessThan' ||
        node.expression.name.text === 'toBeLessThanOrEqual' ||
        node.expression.name.text === 'toBeGreaterThan')
    ) {
      const innerExpr = node.expression.expression;
      if (
        ts.isCallExpression(innerExpr) &&
        ts.isIdentifier(innerExpr.expression) &&
        innerExpr.expression.text === 'expect'
      ) {
        const actualArg = innerExpr.arguments[0];
        if (actualArg) {
          const text = actualArg.getText(sourceFile).toLowerCase();
          const isTiming =
            TIMING_IDENTIFIERS.has(text) ||
            text.includes('performance.now()') ||
            text.includes('date.now()') ||
            (text.includes('end') && text.includes('start'));

          if (isTiming) {
            const line = getLineNumber(sourceFile, node);
            violations.push(
              formatViolation(
                file,
                line,
                `Wall-clock timing assertion detected: "${node.getText(sourceFile)}". Duration assertions measured in milliseconds cause flaky CI failures on shared runner hardware. Assert algorithmic complexity or use fake timers (vi.useFakeTimers()) instead.`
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
 * Scans for improper waitFor usage patterns:
 * 1. Empty waitFor(() => {}) blocks used as arbitrary sleep delays.
 * 2. Side-effect dispatches (fireEvent, userEvent) placed inside waitFor callbacks.
 */
export function findImproperWaitForPatterns(
  sourceFile: ts.SourceFile,
  file: ParsedSourceFile | string
): string[] {
  const violations: string[] = [];

  walkAst(sourceFile, (node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'waitFor'
    ) {
      const callback = node.arguments[0];
      if (callback && (ts.isArrowFunction(callback) || ts.isFunctionExpression(callback))) {
        const statementCount = ts.isBlock(callback.body)
          ? callback.body.statements.length
          : 1;

        if (statementCount === 0) {
          const line = getLineNumber(sourceFile, node);
          violations.push(
            formatViolation(
              file,
              line,
              `Empty "waitFor(() => {})" detected. Do not use empty waitFor as a sleep delay; await specific state transitions or assertions instead.`
            )
          );
        }

        walkAst(callback.body, (inner) => {
          if (ts.isCallExpression(inner)) {
            const text = inner.expression.getText(sourceFile);
            if (
              text.startsWith('fireEvent.') ||
              text.startsWith('userEvent.') ||
              text.startsWith('dispatch(')
            ) {
              const line = getLineNumber(sourceFile, inner);
              violations.push(
                formatViolation(
                  file,
                  line,
                  `Side-effect interaction "${text}" detected inside waitFor callback. Actions must be triggered outside waitFor; only assertions should live inside waitFor.`
                )
              );
            }
          }
        });
      }
    }
  });

  return violations;
}

/**
 * Bans snapshot tests on entire document.body or container roots.
 * Preserves high-signal granular snapshots and bans noisy full-DOM snapshots.
 */
export function findFullDomSnapshots(
  sourceFile: ts.SourceFile,
  file: ParsedSourceFile | string
): string[] {
  const violations: string[] = [];

  const BANNED_SNAPSHOT_TARGETS = new Set([
    'container',
    'document.body',
    'baseelement',
    'root',
  ]);

  walkAst(sourceFile, (node) => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const method = node.expression.name.text;
      if (method === 'toMatchSnapshot' || method === 'toMatchInlineSnapshot') {
        const innerCall = node.expression.expression;
        if (
          ts.isCallExpression(innerCall) &&
          ts.isIdentifier(innerCall.expression) &&
          innerCall.expression.text === 'expect'
        ) {
          const target = innerCall.arguments[0]?.getText(sourceFile).toLowerCase();
          if (target && BANNED_SNAPSHOT_TARGETS.has(target)) {
            const line = getLineNumber(sourceFile, node);
            violations.push(
              formatViolation(
                file,
                line,
                `Full-DOM snapshot assertion "expect(${target}).${method}()" is forbidden. Full-DOM snapshots fail on trivial cosmetic changes and hide real bugs; assert explicit semantic elements or contract shapes instead.`
              )
            );
          }
        }
      }
    }
  });

  return violations;
}

/** Test calls (it / test and their modifiers) with a literal title and a function body. */
function forEachTestBody(
  sourceFile: ts.SourceFile,
  visit: (title: string, body: ts.ArrowFunction | ts.FunctionExpression, call: ts.CallExpression) => void
): void {
  walkAst(sourceFile, (node) => {
    if (!ts.isCallExpression(node) || node.arguments.length < 2) return;
    let head: ts.Expression = node.expression;
    if (ts.isCallExpression(head)) head = head.expression; // it.each([...])(title, fn)
    const root = head.getText(sourceFile).split('.')[0];
    if (root !== 'it' && root !== 'test') return;
    const [titleNode, fn] = node.arguments;
    if (!(ts.isStringLiteral(titleNode) || ts.isNoSubstitutionTemplateLiteral(titleNode) || ts.isTemplateExpression(titleNode))) return;
    if (!(ts.isArrowFunction(fn) || ts.isFunctionExpression(fn))) return;
    visit(titleNode.getText(sourceFile).slice(1, -1), fn, node);
  });
}

const DISMISSAL_TITLE = /\b(clos(e|es|ed|ing)|dismiss\w*|hid(e|es|den|ing)|remov(e|es|ed|ing)|cancel\w*|exit\w*)\b/i;
/** Assertions that actually prove something went away, or that the dismissal was signalled. */
const ABSENCE_EVIDENCE =
  /\.not\.|\.toBeNull\(|\.toBeFalsy\(|\.toBe\((false|null|undefined)\)|\.toHaveLength\(0\)|waitForElementToBeRemoved|\.toHaveBeenCalled|\.toHaveAttribute\(\s*['"](aria-hidden|hidden|data-state|aria-expanded)|\.toHaveStyle\(/;

/**
 * Hollow dismissal: a test titled close / dismiss / hide / remove / cancel / exit whose only DOM assertion is a
 * positive `toBeInTheDocument()`. It proves the element is present, the opposite of what the title promises.
 * Passes when the test also asserts absence (`.not.toBeInTheDocument()`, `queryBy*(...)).toBeNull()`,
 * `.not.toBeVisible()`, `waitForElementToBeRemoved`, hidden/aria state) or that the dismissal callback fired.
 */
export function findHollowDismissalTests(sourceFile: ts.SourceFile, file: ParsedSourceFile | string): string[] {
  const violations: string[] = [];
  forEachTestBody(sourceFile, (title, fn, call) => {
    if (!DISMISSAL_TITLE.test(title)) return;
    const text = fn.getText(sourceFile);
    if (!/\)\.toBeInTheDocument\(/.test(text) || ABSENCE_EVIDENCE.test(text)) return;
    violations.push(
      formatViolation(
        file,
        getLineNumber(sourceFile, call),
        `Hollow dismissal test "${title}": its only DOM assertion is a positive toBeInTheDocument(). Assert the element is gone (expect(queryBy...).toBeNull() / .not.toBeInTheDocument() / .not.toBeVisible()).`
      )
    );
  });
  return violations;
}

/**
 * fireEvent calls user-event cannot express, so they stay allowed. Small on purpose; everything else (click, dblClick,
 * change, input, keyDown/keyUp/keyPress, focus/blur, mouseDown/Up, submit, ...) goes through userEvent, which fires the
 * whole real sequence (pointerdown -> mousedown -> focus -> pointerup -> mouseup -> click; keydown -> keypress ->
 * input -> keyup) and refuses disabled / pointer-events:none targets the way a browser does.
 *   scroll / transitionEnd / animation*: no user gesture produces them in jsdom; the browser does.
 *   wheel: user-event has no wheel API.
 *   touch*: user-event has no touch API.
 *   pointer*: drag-physics tests need exact clientX/clientY deltas between steps and pointer capture, which jsdom does
 *     not implement and user-event's pointer API cannot drive.
 */
export const FIRE_EVENT_ALLOWLIST = new Set([
  'scroll',
  'wheel',
  'transitionEnd',
  'animationStart',
  'animationEnd',
  'animationIteration',
  'touchStart',
  'touchMove',
  'touchEnd',
  'touchCancel',
  'pointerDown',
  'pointerMove',
  'pointerUp',
  'pointerCancel',
]);

/**
 * Component tests drive interactions with userEvent, not fireEvent (click / type / change / keys / focus). Includes
 * the masked-keyboard case (fireEvent.keyDown followed by a manual fireEvent.click on the same node).
 */
export function findFireEventInteractions(sourceFile: ts.SourceFile, file: ParsedSourceFile | string): string[] {
  const violations = findMaskedKeyboardDispatches(sourceFile, file);
  walkAst(sourceFile, (node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      ts.isIdentifier(node.expression.expression) &&
      node.expression.expression.text === 'fireEvent' &&
      !FIRE_EVENT_ALLOWLIST.has(node.expression.name.text)
    ) {
      const evt = node.expression.name.text;
      violations.push(
        formatViolation(
          file,
          getLineNumber(sourceFile, node),
          `fireEvent.${evt}() in a component test: use userEvent (const user = userEvent.setup(); await user.click/type/keyboard/selectOptions) so the full browser event sequence runs.`
        )
      );
    }
  });
  return violations;
}

const APP_INTERNAL_DIRS = /^src\/(components|hooks|utils|lib|animations|pages|features|context|store)\//;
/**
 * Boundary modules: the edges of the app (network, time, storage, animation engines, browser APIs). Mocking them is
 * how a unit test isolates itself; mocking the app's own components / hooks / utils instead tests the mock.
 */
export const MOCK_BOUNDARY_ALLOWLIST: RegExp[] = [
  /(^|\/)(api|apiClient|client|http|network|fetch\w*|request)(\.\w+)?$/i,
  /(^|\/)(clock|time|now|date)(\.\w+)?$/i,
  /(^|\/)(storage|localStorage|sessionStorage|persist\w*)(\.\w+)?$/i,
  /(^|\/)(analytics|telemetry|logger|sentry)(\.\w+)?$/i,
];

/**
 * Mock only at boundaries: vi.mock / vi.doMock / jest.mock of a relative or `@/` path that lands in the app's own
 * src/components, src/hooks, src/utils, src/lib (and sibling app dirs) is flagged unless the module is a boundary on
 * MOCK_BOUNDARY_ALLOWLIST. Package mocks (framer-motion, gsap, lenis, ...) are boundaries by construction and pass.
 */
export function findInternalModuleMocks(sourceFile: ts.SourceFile, file: ParsedSourceFile | string): string[] {
  const violations: string[] = [];
  const rel = typeof file === 'string' ? file : file.relativePath;
  const dir = rel.split('/').slice(0, -1);
  walkAst(sourceFile, (node) => {
    if (!ts.isCallExpression(node) || !/^(vi|jest)\.(mock|doMock)$/.test(node.expression.getText(sourceFile))) return;
    const arg = node.arguments[0];
    if (!arg || !(ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg))) return;
    let target: string | null = null;
    if (arg.text.startsWith('@/')) target = `src/${arg.text.slice(2)}`;
    else if (arg.text.startsWith('.')) {
      const parts = [...dir];
      for (const seg of arg.text.split('/')) {
        if (seg === '..') parts.pop();
        else if (seg !== '.') parts.push(seg);
      }
      target = parts.join('/');
    }
    if (!target || !APP_INTERNAL_DIRS.test(target)) return;
    if (MOCK_BOUNDARY_ALLOWLIST.some((re) => re.test(target))) return;
    violations.push(
      formatViolation(
        file,
        getLineNumber(sourceFile, node),
        `Mock of app-internal module "${arg.text}" (${target}): mock only at boundaries (network, clock, storage, animation engines). Render the real module, or move the boundary it hides into an allowlisted module.`
      )
    );
  });
  return violations;
}

/** Standards test files: not covered by getAllTestFiles, but they must not skip or focus either. */
function standardsTestFiles(): ParsedSourceFile[] {
  const dir = path.resolve(__dirname);
  return readDir(dir)
    .filter((e) => e.isFile() && /\.test\.tsx?$/.test(e.name))
    .map((e) => {
      const filePath = path.join(dir, e.name);
      const relativePath = `src/__tests__/standards/${e.name}`;
      return { filePath, relativePath, sourceFile: parseFile(filePath, relativePath), content: readText(filePath) };
    });
}

/** Per-file violation counts (files with none are left out) plus the violation lines of each file. */
function countByFile(rows: { file: string; violations: string[] }[]) {
  const found: Record<string, number> = {};
  const byFile: Record<string, string[]> = {};
  for (const { file, violations } of rows) {
    if (!violations.length) continue;
    found[file] = violations.length;
    byFile[file] = violations;
  }
  return { found, byFile };
}

describe('Test Hygiene & Meta-Test Standards (Tests for the Tests)', () => {
  it('enforces zero committed .only / .skip / .skipIf / .runIf / .todo / .fixme modifiers across all test files', () => {
    const allTests = [...getAllTestFiles(), ...standardsTestFiles()];
    const violations: string[] = [];

    for (const file of allTests) {
      violations.push(...findCommittedFocusOrSkip(file.sourceFile, file));
    }

    expect(
      violations,
      `Committed focused or skipped tests detected. Never commit .only or .skip:\n${violations.join('\n')}`
    ).toEqual([]);
  });

  it('enforces zero raw wall-clock timers in test execution blocks across all test files', () => {
    const allTests = getAllTestFiles();
    const violations: string[] = [];

    for (const file of allTests) {
      violations.push(...findRawWallClockTimersInTests(file.sourceFile, file));
    }

    expect(
      violations,
      `Raw wall-clock timers detected in tests. Use Vitest fake timers (vi.useFakeTimers()):\n${violations.join('\n')}`
    ).toEqual([]);
  });

  it('enforces that every it / test block contains at least one assertion (expect)', () => {
    const allTests = getAllTestFiles();
    const violations: string[] = [];

    for (const file of allTests) {
      violations.push(...findTestsWithoutAssertions(file.sourceFile, file));
    }

    expect(
      violations,
      `Tests with zero assertions detected. Add assertions or remove phantom tests:\n${violations.join('\n')}`
    ).toEqual([]);
  });

  it('enforces descriptive test naming conventions and flags lazy test titles across all test files', () => {
    const allTests = getAllTestFiles();
    const violations: string[] = [];

    for (const file of allTests) {
      violations.push(...findLazyTestNames(file.sourceFile, file));
    }

    expect(
      violations,
      `Lazy or uninformative test names detected. Describe expected behavior or invariant:\n${violations.join('\n')}`
    ).toEqual([]);
  });

  it('enforces semantic query hygiene: flags direct DOM selector diving in UI test files', () => {
    const uiTests = getUiTestFiles();
    const violations: string[] = [];

    for (const file of uiTests) {
      violations.push(...findDirectDomQueriesInTests(file.sourceFile, file));
    }

    expect(
      violations,
      `Direct DOM queries (querySelector, getElementsByClassName) detected in UI tests. Use Testing Library semantic queries:\n${violations.join('\n')}`
    ).toEqual([]);
  });

  it('enforces zero DOM traversal evasions (.firstElementChild, .parentElement, .children[i]) across UI tests', () => {
    const uiTests = getUiTestFiles();
    const violations: string[] = [];

    for (const file of uiTests) {
      violations.push(...findDomTraversalEvasions(file.sourceFile, file));
    }

    expect(
      violations,
      `DOM structural traversal evasions detected in UI tests. Use semantic queries or within(container) instead of tree walking:\n${violations.join('\n')}`
    ).toEqual([]);
  });

  it('enforces zero hand-rolled DOM crawler functions in test files', () => {
    const allTests = getAllTestFiles();
    const violations: string[] = [];

    for (const file of allTests) {
      violations.push(...findCustomDomCrawlerHelpers(file.sourceFile, file));
    }

    expect(
      violations,
      `Hand-rolled DOM crawler functions detected. Tests must use Testing Library semantic queries:\n${violations.join('\n')}`
    ).toEqual([]);
  });

  it('enforces userEvent over fireEvent for interactions in component tests (masked keyboard case included)', () => {
    const { found, byFile } = countByFile(
      getAllTestFiles()
        .filter((f) => !f.relativePath.startsWith('e2e/'))
        .map((file) => ({ file: file.relativePath, violations: findFireEventInteractions(file.sourceFile, file) })),
    );
    const { grew, shrank } = ratchetProblems(found, loadBaseline('testHygiene.fireEvent'));
    expect(
      grew.flatMap((f) => byFile[f]!),
      'fireEvent interactions detected. Fix the code: drive clicks, typing and keys through userEvent. baselines/testHygiene.fireEvent.json only holds old debt and may only be lowered.'
    ).toEqual([]);
    expect(shrank, 'fireEvent calls were converted: lower or delete these entries in baselines/testHygiene.fireEvent.json (it may only shrink)').toEqual([]);
  });

  it('enforces that close / dismiss / hide / remove tests assert absence, not presence', () => {
    const violations = getAllTestFiles().flatMap((file) => findHollowDismissalTests(file.sourceFile, file));
    expect(violations, `Hollow dismissal tests detected:\n${violations.join('\n')}`).toEqual([]);
  });

  it('enforces mocking only at boundaries (no vi.mock of the app\'s own components / hooks / utils)', () => {
    const { found, byFile } = countByFile(
      getAllTestFiles().map((file) => ({ file: file.relativePath, violations: findInternalModuleMocks(file.sourceFile, file) })),
    );
    const { grew, shrank } = ratchetProblems(found, loadBaseline('testHygiene.internalMocks'));
    expect(
      grew.flatMap((f) => byFile[f]!),
      'App-internal module mocks detected. Fix the code: render the real module and mock only at boundaries. baselines/testHygiene.internalMocks.json only holds old debt and may only be lowered.'
    ).toEqual([]);
    expect(shrank, 'Internal mocks were removed: lower or delete these entries in baselines/testHygiene.internalMocks.json (it may only shrink)').toEqual([]);
  });

  it('enforces zero unfalsifiable or vacuous assertions across all test files', () => {
    const allTests = getAllTestFiles();
    const violations: string[] = [];

    for (const file of allTests) {
      violations.push(...findUnfalsifiableAssertions(file.sourceFile, file));
    }

    expect(
      violations,
      `Unfalsifiable or vacuous assertions detected in tests. Assert concrete values or expected counts:\n${violations.join('\n')}`
    ).toEqual([]);
  });

  it('enforces deterministic test assertion paths: zero conditional expect() calls inside if statements', () => {
    const allTests = getAllTestFiles();
    const violations: string[] = [];

    for (const file of allTests) {
      violations.push(...findConditionalAssertions(file.sourceFile, file));
    }

    expect(
      violations,
      `Conditional assertions detected inside test blocks. Preconditions must be asserted deterministically:\n${violations.join('\n')}`
    ).toEqual([]);
  });

  it('enforces zero false-positive try/catch patterns in tests (catch expects error but try lacks fail sentinel)', () => {
    const allTests = getAllTestFiles();
    const violations: string[] = [];

    for (const file of allTests) {
      violations.push(...findFalsePositiveTryCatchTests(file.sourceFile, file));
    }

    expect(
      violations,
      `False-positive try/catch test patterns detected. Add "expect.fail()" in try block or use "await expect().rejects.toThrow()":\n${violations.join('\n')}`
    ).toEqual([]);
  });

  it('enforces collection length guards before loop iterations containing assertions across all test files', () => {
    const allTests = getAllTestFiles();
    const violations: string[] = [];

    for (const file of allTests) {
      violations.push(...findAssertionsInLoopsWithoutGuard(file.sourceFile, file));
    }

    expect(
      violations,
      `Unguarded loop assertions detected. Assert collection length before looping:\n${violations.join('\n')}`
    ).toEqual([]);
  });

  it('enforces that all async assertion promises (.rejects / .resolves) are awaited across all test files', () => {
    const allTests = getAllTestFiles();
    const violations: string[] = [];

    for (const file of allTests) {
      violations.push(...findUnawaitedAsyncAssertions(file.sourceFile, file));
    }

    expect(
      violations,
      `Unawaited async assertions detected. Prefix .rejects / .resolves with "await":\n${violations.join('\n')}`
    ).toEqual([]);
  });

  it('enforces zero wall-clock timing assertions across all test files', () => {
    const allTests = getAllTestFiles();
    const violations: string[] = [];

    for (const file of allTests) {
      violations.push(...findWallClockAssertionsInTests(file.sourceFile, file));
    }

    expect(
      violations,
      `Wall-clock timing assertions detected. Use fake timers or assert algorithmic invariants:\n${violations.join('\n')}`
    ).toEqual([]);
  });

  it('enforces clean waitFor hygiene: zero empty callbacks or side-effect dispatches inside waitFor', () => {
    const allTests = getAllTestFiles();
    const violations: string[] = [];

    for (const file of allTests) {
      violations.push(...findImproperWaitForPatterns(file.sourceFile, file));
    }

    expect(
      violations,
      `Improper waitFor patterns detected. Keep side-effects outside waitFor and avoid empty callbacks:\n${violations.join('\n')}`
    ).toEqual([]);
  });

  it('enforces zero full-DOM snapshot assertions (container, document.body) across all test files', () => {
    const allTests = getAllTestFiles();
    const violations: string[] = [];

    for (const file of allTests) {
      violations.push(...findFullDomSnapshots(file.sourceFile, file));
    }

    expect(
      violations,
      `Full-DOM snapshots detected. Ban full-DOM snapshots and assert semantic contracts:\n${violations.join('\n')}`
    ).toEqual([]);
  });

  describe('Adversarial & Unit Verification (Test-the-Tests)', () => {
    it('accurately catches committed .only and .skip modifiers and ignores clean tests', () => {
      const badSnippet = `
        describe.only('focused suite', () => {
          it.skip('skipped test', () => {
            expect(1).toBe(1);
          });
          fit('focused test', () => {
            expect(2).toBe(2);
          });
        });
      `;
      const sf1 = parseSnippet(badSnippet, 'src/__tests__/badFocus.test.ts');
      const v1 = findCommittedFocusOrSkip(sf1, 'src/__tests__/badFocus.test.ts');
      expect(v1.length).toBe(3);
      expect(v1.some((v) => v.includes('describe.only'))).toBe(true);
      expect(v1.some((v) => v.includes('it.skip'))).toBe(true);
      expect(v1.some((v) => v.includes('fit'))).toBe(true);

      const goodSnippet = `
        describe('clean suite', () => {
          it('clean test', () => {
            expect(1).toBe(1);
          });
        });
      `;
      const sf2 = parseSnippet(goodSnippet, 'src/__tests__/goodFocus.test.ts');
      const v2 = findCommittedFocusOrSkip(sf2, 'src/__tests__/goodFocus.test.ts');
      expect(v2).toEqual([]);
    });

    it('accurately detects raw setTimeout, setInterval, sleep, and Promise-wrapped timers in test blocks', () => {
      const badSnippet = `
        describe('timer suite', () => {
          it('uses raw timer', async () => {
            setTimeout(() => {}, 100);
            setInterval(() => {}, 200);
            await sleep(300);
            await new Promise((resolve) => setTimeout(resolve, 450));
            expect(1).toBe(1);
          });
        });
      `;
      const sf1 = parseSnippet(badSnippet, 'src/__tests__/badTimer.test.ts');
      const v1 = findRawWallClockTimersInTests(sf1, 'src/__tests__/badTimer.test.ts');
      expect(v1.length).toBe(5);
      expect(v1.some((v) => v.includes('"setTimeout()"'))).toBe(true);
      expect(v1.some((v) => v.includes('"setInterval()"'))).toBe(true);
      expect(v1.some((v) => v.includes('"sleep()"'))).toBe(true);
      expect(v1.some((v) => v.includes('Raw wall-clock Promise delay'))).toBe(true);

      const goodSnippet = `
        describe('timer suite', () => {
          it('uses fake timers properly', () => {
            vi.useFakeTimers();
            vi.advanceTimersByTime(500);
            expect(true).toBe(true);
          });
        });
      `;
      const sf2 = parseSnippet(goodSnippet, 'src/__tests__/goodTimer.test.ts');
      const v2 = findRawWallClockTimersInTests(sf2, 'src/__tests__/goodTimer.test.ts');
      expect(v2).toEqual([]);
    });

    it('accurately flags test blocks lacking expect() assertions and allows asserted tests', () => {
      const badSnippet = `
        it('phantom test without assertions', () => {
          const x = 1 + 2;
          console.log(x);
        });
      `;
      const sf1 = parseSnippet(badSnippet, 'src/__tests__/badAssertion.test.ts');
      const v1 = findTestsWithoutAssertions(sf1, 'src/__tests__/badAssertion.test.ts');
      expect(v1.length).toBe(1);
      expect(v1[0]).toContain('Test "phantom test without assertions" has zero assertions');

      const goodSnippet = `
        it('asserted test', () => {
          const x = 1 + 2;
          expect(x).toBe(3);
        });
      `;
      const sf2 = parseSnippet(goodSnippet, 'src/__tests__/goodAssertion.test.ts');
      const v2 = findTestsWithoutAssertions(sf2, 'src/__tests__/goodAssertion.test.ts');
      expect(v2).toEqual([]);
    });

    it('accurately detects lazy test names like "works", "test 1", "handles things"', () => {
      const badSnippet = `
        it('works', () => { expect(1).toBe(1); });
        it('should work', () => { expect(1).toBe(1); });
        test('test 1', () => { expect(1).toBe(1); });
        it('handles things', () => { expect(1).toBe(1); });
        it('run', () => { expect(1).toBe(1); });
      `;
      const sf1 = parseSnippet(badSnippet, 'src/__tests__/badNames.test.ts');
      const v1 = findLazyTestNames(sf1, 'src/__tests__/badNames.test.ts');
      expect(v1.length).toBe(5);
      expect(v1.some((v) => v.includes('Lazy test name "works"'))).toBe(true);
      expect(v1.some((v) => v.includes('Lazy test name "should work"'))).toBe(true);
      expect(v1.some((v) => v.includes('Lazy test name "test 1"'))).toBe(true);
      expect(v1.some((v) => v.includes('Lazy test name "handles things"'))).toBe(true);
      expect(v1.some((v) => v.includes('Lazy test name "run"'))).toBe(true);

      const goodSnippet = `
        it('returns zero violations when all source files comply with design system tokens', () => {
          expect(1).toBe(1);
        });
      `;
      const sf2 = parseSnippet(goodSnippet, 'src/__tests__/goodNames.test.ts');
      const v2 = findLazyTestNames(sf2, 'src/__tests__/goodNames.test.ts');
      expect(v2).toEqual([]);
    });

    it('accurately catches direct querySelector / getElementsByClassName diving on containers', () => {
      const badSnippet = `
        it('renders modal with action buttons', () => {
          const { container } = render(<Modal />);
          const closeBtn = container.querySelector('.close-button');
          const cards = container.querySelectorAll('.modal-card');
          const titles = container.getElementsByClassName('title');
          expect(closeBtn).toBeTruthy();
        });
      `;
      const sf1 = parseSnippet(badSnippet, 'src/__tests__/badQuery.test.tsx');
      const v1 = findDirectDomQueriesInTests(sf1, 'src/__tests__/badQuery.test.tsx');
      expect(v1.length).toBe(3);
      expect(v1.some((v) => v.includes('".querySelector(...)"'))).toBe(true);
      expect(v1.some((v) => v.includes('".querySelectorAll(...)"'))).toBe(true);
      expect(v1.some((v) => v.includes('".getElementsByClassName(...)"'))).toBe(true);

      const goodSnippet = `
        it('renders modal with accessible action buttons', () => {
          render(<Modal />);
          expect(screen.getByRole('button', { name: /close/i })).toBeInTheDocument();
          expect(screen.getByText('Modal Title')).toBeInTheDocument();
        });
      `;
      const sf2 = parseSnippet(goodSnippet, 'src/__tests__/goodQuery.test.tsx');
      const v2 = findDirectDomQueriesInTests(sf2, 'src/__tests__/goodQuery.test.tsx');
      expect(v2).toEqual([]);
    });

    it('accurately catches unfalsifiable assertions (e.g. arr.length >= 0, expect(x).toBe(x))', () => {
      const badSnippet = `
        it('bad assertions', () => {
          expect(list.length).toBeGreaterThanOrEqual(0);
          expect(result).toBe(result);
          expect(typeof items).toBe('object');
        });
      `;
      const sf1 = parseSnippet(badSnippet, 'src/__tests__/badUnfalsifiable.test.ts');
      const v1 = findUnfalsifiableAssertions(sf1, 'src/__tests__/badUnfalsifiable.test.ts');
      expect(v1.length).toBe(3);
      expect(v1.some((v) => v.includes('toBeGreaterThanOrEqual'))).toBe(true);
      expect(v1.some((v) => v.includes('Tautological identity'))).toBe(true);
      expect(v1.some((v) => v.includes('Vacuous type assertion'))).toBe(true);

      const goodSnippet = `
        it('good assertions', () => {
          expect(list).toHaveLength(3);
          expect(result).toBe('success');
          expect(items).toEqual(['a', 'b']);
        });
      `;
      const sf2 = parseSnippet(goodSnippet, 'src/__tests__/goodUnfalsifiable.test.ts');
      const v2 = findUnfalsifiableAssertions(sf2, 'src/__tests__/goodUnfalsifiable.test.ts');
      expect(v2).toEqual([]);
    });

    it('accurately catches conditional assertions nested in if blocks', () => {
      const badSnippet = `
        it('conditional assertion test', () => {
          if (data && data.length > 0) {
            expect(data[0].id).toBe('123');
          }
        });
      `;
      const sf1 = parseSnippet(badSnippet, 'src/__tests__/badConditional.test.ts');
      const v1 = findConditionalAssertions(sf1, 'src/__tests__/badConditional.test.ts');
      expect(v1.length).toBe(1);
      expect(v1[0]).toContain('Conditional assertion detected inside "if" block');

      const goodSnippet = `
        it('unconditional assertion test', () => {
          expect(data.length).toBeGreaterThan(0);
          expect(data[0].id).toBe('123');
        });
      `;
      const sf2 = parseSnippet(goodSnippet, 'src/__tests__/goodConditional.test.ts');
      const v2 = findConditionalAssertions(sf2, 'src/__tests__/goodConditional.test.ts');
      expect(v2).toEqual([]);
    });

    it('accurately catches false-positive try/catch patterns lacking expect.fail() in try block', () => {
      const badSnippet = `
        it('tests error handling without fail sentinel', async () => {
          try {
            await doOperation();
          } catch (err: any) {
            expect(err.message).toBe('Failure');
          }
        });
      `;
      const sf1 = parseSnippet(badSnippet, 'src/__tests__/badTryCatch.test.ts');
      const v1 = findFalsePositiveTryCatchTests(sf1, 'src/__tests__/badTryCatch.test.ts');
      expect(v1.length).toBe(1);
      expect(v1[0]).toContain('False-positive try/catch test pattern');

      const goodSnippetWithFail = `
        it('tests error handling with fail sentinel', async () => {
          try {
            await doOperation();
            expect.fail('Expected doOperation to throw');
          } catch (err: any) {
            expect(err.message).toBe('Failure');
          }
        });
      `;
      const sf2 = parseSnippet(goodSnippetWithFail, 'src/__tests__/goodTryCatch.test.ts');
      const v2 = findFalsePositiveTryCatchTests(sf2, 'src/__tests__/goodTryCatch.test.ts');
      expect(v2).toEqual([]);

      const goodSnippetRejects = `
        it('tests error rejection idiomatic style', async () => {
          await expect(doOperation()).rejects.toThrow('Failure');
        });
      `;
      const sf3 = parseSnippet(goodSnippetRejects, 'src/__tests__/goodRejects.test.ts');
      const v3 = findFalsePositiveTryCatchTests(sf3, 'src/__tests__/goodRejects.test.ts');
      expect(v3).toEqual([]);
    });

    it('accurately catches unguarded loop assertions and permits guarded loop assertions', () => {
      const badSnippet = `
        it('tests list unguarded', () => {
          items.forEach((x: any) => {
            expect(x).toBeDefined();
          });
        });
      `;
      const sf1 = parseSnippet(badSnippet, 'src/__tests__/badLoop.test.ts');
      const v1 = findAssertionsInLoopsWithoutGuard(sf1, 'src/__tests__/badLoop.test.ts');
      expect(v1.length).toBe(1);
      expect(v1[0]).toContain('Assertion inside un-guarded iteration loop');

      const goodSnippet = `
        it('tests list guarded', () => {
          expect(items.length).toBeGreaterThan(0);
          items.forEach((x: any) => {
            expect(x).toBeDefined();
          });
        });
      `;
      const sf2 = parseSnippet(goodSnippet, 'src/__tests__/goodLoop.test.ts');
      const v2 = findAssertionsInLoopsWithoutGuard(sf2, 'src/__tests__/goodLoop.test.ts');
      expect(v2).toEqual([]);
    });

    it('accurately catches unawaited async assertions and permits awaited async assertions', () => {
      const badSnippet = `
        it('tests unawaited reject', () => {
          expect(callApi()).rejects.toThrow('Error');
        });
      `;
      const sf1 = parseSnippet(badSnippet, 'src/__tests__/badUnawaited.test.ts');
      const v1 = findUnawaitedAsyncAssertions(sf1, 'src/__tests__/badUnawaited.test.ts');
      expect(v1.length).toBe(1);
      expect(v1[0]).toContain('Unawaited async assertion');

      const goodSnippet = `
        it('tests awaited reject', async () => {
          await expect(callApi()).rejects.toThrow('Error');
        });
      `;
      const sf2 = parseSnippet(goodSnippet, 'src/__tests__/goodAwaited.test.ts');
      const v2 = findUnawaitedAsyncAssertions(sf2, 'src/__tests__/goodAwaited.test.ts');
      expect(v2).toEqual([]);
    });

    it('accurately catches wall-clock timing assertions and permits non-timing comparisons', () => {
      const badSnippet = `
        it('tests execution speed', () => {
          expect(duration).toBeLessThan(50);
        });
      `;
      const sf1 = parseSnippet(badSnippet, 'src/__tests__/badTiming.test.ts');
      const v1 = findWallClockAssertionsInTests(sf1, 'src/__tests__/badTiming.test.ts');
      expect(v1.length).toBe(1);
      expect(v1[0]).toContain('Wall-clock timing assertion detected');

      const goodSnippet = `
        it('tests count limit', () => {
          expect(itemCount).toBeLessThan(50);
        });
      `;
      const sf2 = parseSnippet(goodSnippet, 'src/__tests__/goodCount.test.ts');
      const v2 = findWallClockAssertionsInTests(sf2, 'src/__tests__/goodCount.test.ts');
      expect(v2).toEqual([]);
    });

    it('accurately catches empty waitFor and side-effects in waitFor, permitting assertions', () => {
      const emptyWaitForSnippet = `
        it('tests empty wait', async () => {
          await waitFor(() => {});
        });
      `;
      const sf1 = parseSnippet(emptyWaitForSnippet, 'src/__tests__/emptyWait.test.ts');
      const v1 = findImproperWaitForPatterns(sf1, 'src/__tests__/emptyWait.test.ts');
      expect(v1.length).toBe(1);
      expect(v1[0]).toContain('Empty "waitFor(() => {})" detected');

      const sideEffectSnippet = `
        it('tests side effect in wait', async () => {
          await waitFor(() => {
            fireEvent.click(btn);
          });
        });
      `;
      const sf2 = parseSnippet(sideEffectSnippet, 'src/__tests__/sideEffectWait.test.ts');
      const v2 = findImproperWaitForPatterns(sf2, 'src/__tests__/sideEffectWait.test.ts');
      expect(v2.length).toBe(1);
      expect(v2[0]).toContain('Side-effect interaction "fireEvent.click" detected');

      const cleanSnippet = `
        it('tests clean wait', async () => {
          await waitFor(() => {
            expect(screen.getByRole('button')).toBeVisible();
          });
        });
      `;
      const sf3 = parseSnippet(cleanSnippet, 'src/__tests__/cleanWait.test.ts');
      const v3 = findImproperWaitForPatterns(sf3, 'src/__tests__/cleanWait.test.ts');
      expect(v3).toEqual([]);
    });

    it('accurately catches full-DOM snapshots and permits granular snapshots', () => {
      const badSnippet = `
        it('tests full dom snapshot', () => {
          expect(container).toMatchSnapshot();
        });
      `;
      const sf1 = parseSnippet(badSnippet, 'src/__tests__/badSnapshot.test.ts');
      const v1 = findFullDomSnapshots(sf1, 'src/__tests__/badSnapshot.test.ts');
      expect(v1.length).toBe(1);
      expect(v1[0]).toContain('Full-DOM snapshot assertion');

      const goodSnippet = `
        it('tests granular snapshot', () => {
          expect(serializedState).toMatchSnapshot();
        });
      `;
      const sf2 = parseSnippet(goodSnippet, 'src/__tests__/goodSnapshot.test.ts');
      const v2 = findFullDomSnapshots(sf2, 'src/__tests__/goodSnapshot.test.ts');
      expect(v2).toEqual([]);
    });
      it('flags conditional skips, todos, fixmes and describe.skip, including Playwright skips inside a test body', () => {
      const bad = `
        describe.skip('suite', () => {});
        it.skipIf(!process.env.CI)('only in CI', () => { expect(1).toBe(1); });
        it.runIf(isMac)('mac only', () => { expect(1).toBe(1); });
        test.skipIf(noRoot)('root', () => { expect(1).toBe(1); });
        it.todo('write me');
        test.fixme('broken', async () => { expect(1).toBe(1); });
        test.describe.skip('pw suite', () => {});
        test('pw conditional', async ({ browserName }) => {
          test.skip(browserName === 'webkit', 'flaky');
          test.fixme(isMobile);
          expect(1).toBe(1);
        });
      `;
      const v = findCommittedFocusOrSkip(parseSnippet(bad, 'e2e/bad.spec.ts'), 'e2e/bad.spec.ts');
      expect(v).toHaveLength(9);
      expect(v.filter((x) => x.includes('inside a test body'))).toHaveLength(2);
      const good = `
        const skip = (x: number) => x;
        describe('suite', () => {
          it('guards with a documented early return', () => {
            // Not applicable in the kit itself: it has no .kit-manifest.json.
            if (!hasManifest) return;
            expect(drift()).toEqual([]);
          });
          it('calls an unrelated skip', () => { expect(list.skip(2)).toEqual([]); expect(skip(1)).toBe(1); });
        });
      `;
      expect(findCommittedFocusOrSkip(parseSnippet(good, 'src/__tests__/good.test.ts'), 'good')).toEqual([]);
    });

    it('flags hollow dismissal tests that only assert presence, and permits real absence assertions', () => {
      const bad = `
        it('closes the dialog on Escape', async () => {
          await user.keyboard('{Escape}');
          expect(screen.getByRole('dialog')).toBeInTheDocument();
        });
        it('dismisses the toast', () => {
          expect(screen.getByText('Saved')).toBeInTheDocument();
          expect(screen.getByRole('status')).toHaveClass('toast');
        });
      `;
      expect(findHollowDismissalTests(parseSnippet(bad, 'src/__tests__/Dialog.test.tsx'), 'x')).toHaveLength(2);
      const good = `
        it('closes the dialog on Escape', async () => {
          expect(screen.getByRole('dialog')).toBeInTheDocument();
          await user.keyboard('{Escape}');
          expect(screen.queryByRole('dialog')).toBeNull();
        });
        it('hides the panel', () => { expect(screen.getByTestId('panel')).not.toBeVisible(); });
        it('removes the row', async () => { await waitForElementToBeRemoved(() => screen.queryByText('a')); expect(1).toBe(1); });
        it('calls onClose when cancel is pressed', async () => {
          expect(screen.getByRole('button')).toBeInTheDocument();
          expect(onClose).toHaveBeenCalledTimes(1);
        });
        it('renders the title', () => { expect(screen.getByText('t')).toBeInTheDocument(); });
      `;
      expect(findHollowDismissalTests(parseSnippet(good, 'src/__tests__/Dialog.test.tsx'), 'x')).toEqual([]);
    });

    it('flags fireEvent click/change/keys (and the masked keyboard pair) but allows events userEvent cannot drive', () => {
      const bad = `
        it('t', () => {
          fireEvent.click(btn);
          fireEvent.change(input, { target: { value: 'a' } });
          fireEvent.keyDown(tab, { key: 'Enter' });
          fireEvent.click(tab);
        });
      `;
      const v = findFireEventInteractions(parseSnippet(bad, 'src/__tests__/X.test.tsx'), 'x');
      expect(v.filter((x) => x.includes('Masked keyboard'))).toHaveLength(1);
      expect(v.filter((x) => x.includes('use userEvent'))).toHaveLength(4);
      const good = `
        it('t', async () => {
          const user = userEvent.setup();
          await user.click(btn);
          fireEvent.pointerDown(track, { clientX: 10 });
          fireEvent.pointerMove(track, { clientX: 90 });
          fireEvent.scroll(list, { target: { scrollTop: 40 } });
          fireEvent.transitionEnd(panel);
          fireEvent.touchStart(card, { touches: [{ clientX: 0 }] });
        });
      `;
      expect(findFireEventInteractions(parseSnippet(good, 'src/__tests__/X.test.tsx'), 'x')).toEqual([]);
    });

    it('flags vi.mock of app-internal modules and allows boundary and package mocks', () => {
      const bad = `
        vi.mock('../../../components/common/Button');
        vi.mock('../../../hooks/useSwapLayers', () => ({ useSwapLayers: vi.fn() }));
        jest.mock('@/utils/superellipse');
        vi.doMock('../../../lib/dateUtils');
      `;
      const file = 'src/__tests__/components/common/Card.test.tsx';
      const v = findInternalModuleMocks(parseSnippet(bad, file), file);
      expect(v).toHaveLength(4);
      expect(v.some((x) => x.includes('src/components/common/Button'))).toBe(true);
      const bad2 = findInternalModuleMocks(parseSnippet(`vi.mock('../../../hooks/useSwapLayers');`, file), file);
      expect(bad2).toHaveLength(1);
      const good = `
        vi.mock('framer-motion', () => ({}));
        vi.mock('gsap');
        vi.mock('lenis');
        vi.mock('../../../lib/api');
        vi.mock('../../../utils/storage');
        vi.mock('@/lib/clock');
        vi.mock('./fixtures/data');
      `;
      expect(findInternalModuleMocks(parseSnippet(good, file), file)).toEqual([]);
    });
  });
});
