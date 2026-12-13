import ts from 'typescript';
import fs from 'fs';
import path from 'path';
import { readDir, readText, parseFile } from './sourceIndex';

export interface ParsedSourceFile {
  filePath: string;
  relativePath: string;
  sourceFile: ts.SourceFile;
  content: string;
}

const SRC_DIR = path.resolve(__dirname, '../../');
const FRONTEND_ROOT = path.resolve(__dirname, '../../../');

/**
 * Recursively retrieves all .ts and .tsx files in the given directory,
 * ignoring __tests__, __tests_v2__, node_modules, dist, and declaration files.
 */
function scanFilesRecursively(dir: string, fileList: string[] = []): string[] {
  const entries = readDir(dir);

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);

    if (entry.isDirectory()) {
      if (
        entry.name === '__tests__' ||
        entry.name === '__tests_v2__' ||
        entry.name === 'node_modules' ||
        entry.name === 'dist' ||
        entry.name.startsWith('.')
      ) {
        continue;
      }
      scanFilesRecursively(fullPath, fileList);
    } else if (
      (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) &&
      !entry.name.endsWith('.d.ts')
    ) {
      fileList.push(fullPath);
    }
  }

  return fileList;
}

/** Reads and parses one file through the shared source index (parsed once per worker, keyed by mtime). */
function toParsedSourceFile(filePath: string): ParsedSourceFile {
  const relativePath = path.relative(FRONTEND_ROOT, filePath).replace(/\\/g, '/');
  return { filePath, relativePath, sourceFile: parseFile(filePath, relativePath), content: readText(filePath) };
}

/**
 * Returns all parsed TypeScript/React source files in frontend/src/.
 * Each file is parsed once via the shared source index.
 */
export function getAllSourceFiles(): ParsedSourceFile[] {
  return scanFilesRecursively(SRC_DIR).map(toParsedSourceFile);
}

/**
 * Filters source files specifically related to state, context, and store logic.
 */
export function getStateAndStoreFiles(): ParsedSourceFile[] {
  return getAllSourceFiles().filter((file) => {
    const p = file.relativePath.toLowerCase();
    return (
      p.includes('/context/') ||
      p.includes('/types/state') ||
      p.includes('state') ||
      p.includes('store') ||
      p.includes('reducer')
    );
  });
}

/**
 * Filters source files to UI components and pages.
 */
export function getComponentAndPageFiles(): ParsedSourceFile[] {
  return getAllSourceFiles().filter((file) => {
    const p = file.relativePath.toLowerCase();
    return p.includes('src/components/') || p.includes('src/pages/');
  });
}

/**
 * Recursively walks an AST node and executes visitor on each node.
 */
export function walkAst(node: ts.Node, visitor: (node: ts.Node) => void): void {
  visitor(node);
  ts.forEachChild(node, (child) => walkAst(child, visitor));
}

/**
 * Walks AST across all source files matching an optional filter.
 */
export function inspectAllNodes(
  visitor: (node: ts.Node, file: ParsedSourceFile) => void,
  filter?: (file: ParsedSourceFile) => boolean
): void {
  const files = filter ? getAllSourceFiles().filter(filter) : getAllSourceFiles();
  for (const file of files) {
    walkAst(file.sourceFile, (node) => visitor(node, file));
  }
}

/**
 * Returns 1-based line number of a given AST node.
 */
export function getLineNumber(sourceFile: ts.SourceFile, node: ts.Node): number {
  const pos = node.getStart(sourceFile);
  return sourceFile.getLineAndCharacterOfPosition(pos).line + 1;
}

/**
 * Formats a violation according to the standards suite convention:
 * `${file}:${line} - ${message}`
 */
export function formatViolation(
  file: ParsedSourceFile | string,
  line: number,
  message: string
): string {
  const relativePath = typeof file === 'string' ? file : file.relativePath;
  return `${relativePath}:${line} - ${message}`;
}

/**
 * Helper to parse a temporary code snippet into an AST SourceFile.
 * Useful for adversarial and test-the-tests unit verification.
 */
export function parseSnippet(code: string, fileName = 'snippet.tsx'): ts.SourceFile {
  return ts.createSourceFile(
    fileName,
    code,
    ts.ScriptTarget.Latest,
    /* setParentNodes */ true
  );
}

/**
 * Recursively scans directory for test files (*.test.ts, *.test.tsx, *.spec.ts, *.spec.tsx).
 */
function scanTestFilesRecursively(dir: string, fileList: string[] = []): string[] {
  if (!fs.existsSync(dir)) return fileList;
  const entries = readDir(dir);

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);

    if (entry.isDirectory()) {
      if (
        entry.name === 'node_modules' ||
        entry.name === 'dist' ||
        entry.name.startsWith('.')
      ) {
        continue;
      }
      scanTestFilesRecursively(fullPath, fileList);
    } else if (
      (entry.name.endsWith('.test.ts') ||
        entry.name.endsWith('.test.tsx') ||
        entry.name.endsWith('.spec.ts') ||
        entry.name.endsWith('.spec.tsx')) &&
      !entry.name.endsWith('.d.ts')
    ) {
      fileList.push(fullPath);
    }
  }

  return fileList;
}

/**
 * Returns all parsed test files across src/__tests__/ (excluding standards definitions).
 */
export function getAllTestFiles(): ParsedSourceFile[] {
  const testDirs = [
    path.join(SRC_DIR, '__tests__'),
    path.join(FRONTEND_ROOT, 'e2e'),
  ];

  const filePaths: string[] = [];
  for (const dir of testDirs) {
    scanTestFilesRecursively(dir, filePaths);
  }

  const filteredPaths = filePaths.filter(
    (p) => !p.includes('/standards/') && !p.includes('\\standards\\')
  );

  return filteredPaths.map(toParsedSourceFile);
}

/**
 * Returns all UI / component / page / integration test files.
 */
export function getUiTestFiles(): ParsedSourceFile[] {
  return getAllTestFiles().filter((file) => {
    const p = file.relativePath.toLowerCase();
    return (
      (p.endsWith('.tsx') ||
      p.includes('/components/') ||
      p.includes('/pages/') ||
      p.includes('/integration/')) &&
      !p.startsWith('e2e/')
    );
  });
}

/**
 * Returns all Playwright E2E test files in frontend/e2e/.
 */
export function getE2eTestFiles(): ParsedSourceFile[] {
  return getAllTestFiles().filter((file) => {
    const p = file.relativePath.toLowerCase();
    return p.startsWith('e2e/') || p.includes('/e2e/');
  });
}

// ============================================================================
// CRAFTSMANSHIP & ANTI-SLOP AST HELPER UTILITIES
// ============================================================================

export interface CatchClauseInfo {
  node: ts.CatchClause;
  variableName?: string;
  block: ts.Block;
  statements: ts.Statement[];
  line: number;
}

/**
 * Finds all catch clauses and extracts their body statements.
 */
export function findCatchClauses(sourceFile: ts.SourceFile): CatchClauseInfo[] {
  const results: CatchClauseInfo[] = [];

  walkAst(sourceFile, (node) => {
    if (ts.isCatchClause(node)) {
      const variableName =
        node.variableDeclaration && ts.isIdentifier(node.variableDeclaration.name)
          ? node.variableDeclaration.name.text
          : undefined;

      results.push({
        node,
        variableName,
        block: node.block,
        statements: Array.from(node.block.statements),
        line: getLineNumber(sourceFile, node),
      });
    }
  });

  return results;
}

/**
 * Checks whether a catch block swallows the exception:
 * - Empty catch block
 * - Catch block with only comments/empty statements
 * - Catch block that only calls console.log/console.warn without rethrowing,
 *   returning an error result, or reporting to an error tracker/handler.
 */
export function isSwallowedExceptionCatch(
  catchNode: ts.CatchClause,
  sourceFile: ts.SourceFile
): { isSwallowed: boolean; reason: string } {
  const statements = catchNode.block.statements;
  if (statements.length === 0) {
    return {
      isSwallowed: true,
      reason: 'Empty catch block completely swallows exceptions.',
    };
  }

  let hasThrow = false;
  let hasReturn = false;
  let hasErrorReporting = false;
  let hasOtherHandling = false;

  const isBenignConsoleLog = (callText: string): boolean => {
    return /^(console\.)?(log|warn|info|debug)$/.test(callText);
  };

  const isErrorReportingCall = (callText: string): boolean => {
    const lower = callText.toLowerCase();
    return (
      callText === 'console.error' ||
      callText.endsWith('.error') ||
      lower.includes('reporterror') ||
      lower.includes('captureexception') ||
      lower.includes('logerror') ||
      lower.includes('seterror') ||
      lower.includes('toast') ||
      lower.includes('dispatch') ||
      lower.includes('reject') ||
      lower.includes('handleerror')
    );
  };

  for (const stmt of statements) {
    if (ts.isEmptyStatement(stmt)) continue;

    if (ts.isThrowStatement(stmt)) {
      hasThrow = true;
      continue;
    }

    if (ts.isReturnStatement(stmt)) {
      hasReturn = true;
      continue;
    }

    if (ts.isExpressionStatement(stmt)) {
      const expr = stmt.expression;
      if (ts.isCallExpression(expr)) {
        const calleeText = expr.expression.getText(sourceFile);
        if (isErrorReportingCall(calleeText)) {
          hasErrorReporting = true;
          continue;
        }
        if (isBenignConsoleLog(calleeText)) {
          continue;
        }
      }
    }

    hasOtherHandling = true;
  }

  if (!hasThrow && !hasReturn && !hasErrorReporting && !hasOtherHandling) {
    return {
      isSwallowed: true,
      reason: 'Catch block only logs via console.log/console.warn without rethrowing, returning an error result, or reporting the error.',
    };
  }

  return { isSwallowed: false, reason: '' };
}

export type EffectResourceType =
  | 'addEventListener'
  | 'setInterval'
  | 'setTimeout'
  | 'requestAnimationFrame'
  | 'ResizeObserver'
  | 'IntersectionObserver'
  | 'MutationObserver'
  | 'subscribe'
  | 'addListener'
  | 'globalWrite';

export interface EffectResourceCall {
  type: EffectResourceType;
  node: ts.Node;
  line: number;
  /** Human-readable name of the release the cleanup must perform. */
  release: string;
  /** True when the effect's returned cleanup (or a local function it calls) performs the release. */
  released: boolean;
}

export interface UseEffectCallInfo {
  /** Which hook: 'useEffect' or 'useLayoutEffect'. */
  hook: 'useEffect' | 'useLayoutEffect';
  callNode: ts.CallExpression;
  callbackNode: ts.ArrowFunction | ts.FunctionExpression | null;
  cleanupReturnNode: ts.ReturnStatement | null;
  hasCleanupFunction: boolean;
  resourceCalls: EffectResourceCall[];
  immediateStateSets: Array<{
    node: ts.CallExpression;
    setterName: string;
    line: number;
  }>;
  line: number;
}

const EFFECT_HOOKS: Record<string, UseEffectCallInfo['hook']> = {
  useEffect: 'useEffect',
  'React.useEffect': 'useEffect',
  useLayoutEffect: 'useLayoutEffect',
  'React.useLayoutEffect': 'useLayoutEffect',
};

const OBSERVER_CLASSES = new Set(['ResizeObserver', 'IntersectionObserver', 'MutationObserver']);
const GLOBAL_OBJECTS = new Set(['window', 'globalThis']);

/** Top-level `return <expr>` statements of the effect body (the cleanup candidates), skipping nested functions. */
function collectCleanupReturns(body: ts.Block): ts.ReturnStatement[] {
  const out: ts.ReturnStatement[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isFunctionLike(n)) return;
    if (ts.isReturnStatement(n) && n.expression) out.push(n);
    ts.forEachChild(n, visit);
  };
  body.statements.forEach(visit);
  return out;
}

/**
 * The text a cleanup runs: the returned expressions plus, transitively, the bodies of effect-local functions they
 * name (`return cleanup`, `return () => teardown()`), so a release written in a helper still counts.
 */
function cleanupText(body: ts.Block, returns: ts.ReturnStatement[], sf: ts.SourceFile): string {
  const locals = new Map<string, ts.Node>();
  const collect = (n: ts.Node) => {
    if (ts.isFunctionDeclaration(n) && n.name) locals.set(n.name.text, n);
    else if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer) {
      const init = n.initializer;
      if (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) locals.set(n.name.text, init);
    } else if (
      ts.isBinaryExpression(n) &&
      n.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isIdentifier(n.left) &&
      (ts.isArrowFunction(n.right) || ts.isFunctionExpression(n.right))
    ) {
      locals.set(n.left.text, n.right);
    }
    ts.forEachChild(n, collect);
  };
  collect(body);
  const seen = new Set<string>();
  const parts: string[] = [];
  const queue: ts.Node[] = returns.map((r) => r.expression as ts.Expression);
  while (queue.length) {
    const node = queue.pop() as ts.Node;
    parts.push(node.getText(sf));
    const visitIds = (n: ts.Node) => {
      if (ts.isIdentifier(n) && locals.has(n.text) && !seen.has(n.text)) {
        seen.add(n.text);
        queue.push(locals.get(n.text) as ts.Node);
      }
      ts.forEachChild(n, visitIds);
    };
    visitIds(node);
  }
  return parts.join('\n');
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Name bound to an allocation's result (`const id = setInterval(...)`, `ref.current = new ResizeObserver(...)`). */
function boundName(node: ts.Node, sf: ts.SourceFile): string | null {
  let p = node.parent;
  while (p && (ts.isParenthesizedExpression(p) || ts.isConditionalExpression(p) || ts.isAsExpression(p))) p = p.parent;
  if (p && ts.isVariableDeclaration(p) && ts.isIdentifier(p.name)) return p.name.text;
  if (p && ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.EqualsToken) return p.left.getText(sf);
  return null;
}

/** Classifies one node of an effect body as a resource allocation, with the release its cleanup must contain. */
function classifyAllocation(
  inner: ts.Node,
  sf: ts.SourceFile,
  cleanup: string
): Omit<EffectResourceCall, 'line'> | null {
  const has = (re: RegExp) => re.test(cleanup);
  const bound = boundName(inner, sf);
  const refersToBound = bound !== null && new RegExp(`(^|[^\\w$.])${escapeRe(bound)}\\b`).test(cleanup);

  if (ts.isNewExpression(inner) && ts.isIdentifier(inner.expression) && OBSERVER_CLASSES.has(inner.expression.text)) {
    const released = has(/\.disconnect\s*\(/) || (refersToBound && has(/\.unobserve\s*\(/));
    return { type: inner.expression.text as EffectResourceType, node: inner, release: '.disconnect()', released };
  }

  if (
    ts.isBinaryExpression(inner) &&
    inner.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
    ts.isPropertyAccessExpression(inner.left) &&
    ts.isIdentifier(inner.left.expression) &&
    GLOBAL_OBJECTS.has(inner.left.expression.text)
  ) {
    const prop = inner.left.name.text;
    // Released by `delete window.x`, or by writing it back (`window.x = previous`), on either global alias.
    const released = new RegExp(`\\b(window|globalThis)\\.${escapeRe(prop)}\\b`).test(cleanup);
    return { type: 'globalWrite', node: inner, release: `delete/restore window.${prop}`, released };
  }

  if (!ts.isCallExpression(inner)) return null;
  const callee = inner.expression;
  const callName = ts.isPropertyAccessExpression(callee)
    ? callee.name.text
    : ts.isIdentifier(callee)
      ? callee.text
      : '';

  switch (callName) {
    case 'addEventListener': {
      const evt = inner.arguments[0];
      const options = inner.arguments[2];
      const usesSignal = !!options && /\bsignal\b/.test(options.getText(sf));
      const sameEvent =
        evt && (ts.isStringLiteral(evt) || ts.isNoSubstitutionTemplateLiteral(evt))
          ? new RegExp(`removeEventListener\\s*\\(\\s*['"\`]${escapeRe(evt.text)}['"\`]`).test(cleanup)
          : has(/removeEventListener\s*\(/);
      return {
        type: 'addEventListener',
        node: inner,
        release: 'removeEventListener() for the same event (or abort() of its signal)',
        released: sameEvent || (usesSignal && has(/\.abort\s*\(/)),
      };
    }
    case 'setInterval':
      return { type: 'setInterval', node: inner, release: 'clearInterval()', released: has(/\bclearInterval\s*\(/) };
    case 'setTimeout':
      return { type: 'setTimeout', node: inner, release: 'clearTimeout()', released: has(/\bclearTimeout\s*\(/) };
    case 'requestAnimationFrame':
      return {
        type: 'requestAnimationFrame',
        node: inner,
        release: 'cancelAnimationFrame()',
        released: has(/\bcancelAnimationFrame\s*\(/),
      };
    case 'addListener':
      return { type: 'addListener', node: inner, release: 'removeListener()', released: has(/\.removeListener\s*\(/) };
    case 'subscribe': {
      if (!ts.isPropertyAccessExpression(callee)) return null;
      // Released by `.unsubscribe()`, or by calling / returning the disposer the subscribe call handed back.
      const released = has(/\bunsubscribe\s*\(/) || refersToBound || cleanup.trim() === inner.getText(sf);
      return { type: 'subscribe', node: inner, release: 'unsubscribe() / the returned disposer', released };
    }
    default:
      return null;
  }
}

/**
 * Finds all useEffect / useLayoutEffect calls and inspects their callbacks for:
 * - Cleanup return statements (any top-level `return <expr>` of the effect body)
 * - Resource allocations: addEventListener, setInterval, setTimeout, requestAnimationFrame,
 *   new Resize/Intersection/MutationObserver, `.subscribe(`, matchMedia `.addListener`, and
 *   `window.x =` / `globalThis.x =` writes, each with whether the cleanup performs its matching release
 * - Immediate synchronous setState calls (effect-driven state sync)
 */
export function findUseEffectCalls(sourceFile: ts.SourceFile): UseEffectCallInfo[] {
  const results: UseEffectCallInfo[] = [];

  walkAst(sourceFile, (node) => {
    if (ts.isCallExpression(node)) {
      const hook = EFFECT_HOOKS[node.expression.getText(sourceFile)];
      if (hook) {
        const callbackArg = node.arguments[0];
        let callbackNode: ts.ArrowFunction | ts.FunctionExpression | null = null;
        let cleanupReturnNode: ts.ReturnStatement | null = null;
        let hasCleanupFunction = false;
        const resourceCalls: EffectResourceCall[] = [];
        const immediateStateSets: UseEffectCallInfo['immediateStateSets'] = [];

        if (
          callbackArg &&
          (ts.isArrowFunction(callbackArg) || ts.isFunctionExpression(callbackArg))
        ) {
          callbackNode = callbackArg;
          const callbackBody = callbackArg.body;
          const returns = ts.isBlock(callbackBody) ? collectCleanupReturns(callbackBody) : [];
          cleanupReturnNode = returns[returns.length - 1] ?? null;
          // A concise body (`() => store.subscribe(fn)`) returns its expression: that is the cleanup.
          hasCleanupFunction = returns.length > 0 || !ts.isBlock(callbackBody);
          const returned = new Set<ts.Node>(
            ts.isBlock(callbackBody) ? returns.map((r) => r.expression as ts.Expression) : [callbackBody]
          );
          const cleanup = ts.isBlock(callbackBody)
            ? cleanupText(callbackBody, returns, sourceFile)
            : callbackBody.getText(sourceFile);

          // Scan for allocations outside the returned cleanup expressions (their own teardown is not an allocation).
          const scan = (inner: ts.Node) => {
            if (returned.has(inner)) return;
            const alloc = classifyAllocation(inner, sourceFile, cleanup);
            if (alloc) resourceCalls.push({ ...alloc, line: getLineNumber(sourceFile, inner) });
            ts.forEachChild(inner, scan);
          };
          scan(callbackBody);

          // Check for immediate synchronous state setters (effect-driven state sync)
          // Walks statements within the effect body without recursing into nested function callbacks
          const checkNodeForImmediateStateSet = (curr: ts.Node) => {
            if (
              curr !== callbackBody &&
              (ts.isFunctionDeclaration(curr) ||
                ts.isArrowFunction(curr) ||
                ts.isFunctionExpression(curr))
            ) {
              return;
            }

            if (ts.isCallExpression(curr)) {
              let fnName = '';
              if (ts.isIdentifier(curr.expression)) {
                fnName = curr.expression.text;
              } else if (ts.isPropertyAccessExpression(curr.expression)) {
                fnName = curr.expression.name.text;
              }

              const BROWSER_SET_APIS = new Set([
                'setTimeout',
                'setInterval',
                'setTime',
                'setItem',
                'setAttribute',
                'setRequestHeader',
              ]);

              if (/^set[A-Z]/.test(fnName) && !BROWSER_SET_APIS.has(fnName)) {
                immediateStateSets.push({
                  node: curr,
                  setterName: fnName,
                  line: getLineNumber(sourceFile, curr),
                });
              }
            }

            ts.forEachChild(curr, checkNodeForImmediateStateSet);
          };

          checkNodeForImmediateStateSet(callbackBody);
        }

        results.push({
          hook,
          callNode: node,
          callbackNode,
          cleanupReturnNode,
          hasCleanupFunction,
          resourceCalls,
          immediateStateSets,
          line: getLineNumber(sourceFile, node),
        });
      }
    }
  });

  return results;
}

export interface NestedArrayIterationInfo {
  outerCall: ts.CallExpression;
  outerMethod: string;
  innerCall: ts.CallExpression;
  innerMethod: string;
  line: number;
}

const ARRAY_ITERATION_METHODS = new Set([
  'filter',
  'map',
  'find',
  'forEach',
  'some',
  'every',
  'flatMap',
  'reduce',
]);

const INNER_SEARCH_METHODS = new Set(['includes', 'indexOf', 'find']);

/**
 * Detects nested array iterations where an iteration method (.filter, .map, .find, .forEach, .some, .every)
 * contains an inner search method (.includes, .indexOf, .find), indicating O(N^2) quadratic complexity.
 */
export function findNestedArrayIterations(sourceFile: ts.SourceFile): NestedArrayIterationInfo[] {
  const results: NestedArrayIterationInfo[] = [];

  walkAst(sourceFile, (node) => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const outerMethod = node.expression.name.text;
      if (ARRAY_ITERATION_METHODS.has(outerMethod)) {
        const callbackArg = node.arguments[0];
        if (
          callbackArg &&
          (ts.isArrowFunction(callbackArg) || ts.isFunctionExpression(callbackArg))
        ) {
          // Inspect the callback body for inner search calls
          walkAst(callbackArg.body, (inner) => {
            if (ts.isCallExpression(inner) && ts.isPropertyAccessExpression(inner.expression)) {
              const innerMethod = inner.expression.name.text;
              if (INNER_SEARCH_METHODS.has(innerMethod)) {
                // Ensure the inner call is not the outer call itself
                if (inner !== node) {
                  results.push({
                    outerCall: node,
                    outerMethod,
                    innerCall: inner,
                    innerMethod,
                    line: getLineNumber(sourceFile, inner),
                  });
                }
              }
            }
          });
        }
      }
    }
  });

  return results;
}

export interface PassThroughWrapperInfo {
  node: ts.Node;
  wrapperName: string;
  targetName: string;
  paramCount: number;
  line: number;
}

/**
 * Detects function declarations/expressions that are pure pass-through wrappers
 * (calling another function with identical arguments without transformation or logic).
 */
export function findPassThroughWrappers(sourceFile: ts.SourceFile): PassThroughWrapperInfo[] {
  const results: PassThroughWrapperInfo[] = [];

  function inspectFunction(
    node: ts.FunctionDeclaration | ts.ArrowFunction | ts.FunctionExpression | ts.MethodDeclaration,
    wrapperName: string
  ): void {
    const params = node.parameters;
    const paramNames: string[] = [];

    for (const param of params) {
      if (ts.isIdentifier(param.name)) {
        paramNames.push(param.name.text);
      } else {
        // Complex or destructuring param - not a pure trivial pass-through
        return;
      }
    }

    let callExpr: ts.CallExpression | null = null;

    if (node.body) {
      if (ts.isBlock(node.body)) {
        const statements = node.body.statements.filter((s) => !ts.isEmptyStatement(s));
        if (statements.length === 1) {
          const singleStmt = statements[0];
          if (ts.isReturnStatement(singleStmt) && singleStmt.expression) {
            if (ts.isCallExpression(singleStmt.expression)) {
              callExpr = singleStmt.expression;
            }
          } else if (ts.isExpressionStatement(singleStmt)) {
            if (ts.isCallExpression(singleStmt.expression)) {
              callExpr = singleStmt.expression;
            }
          }
        }
      } else if (ts.isCallExpression(node.body)) {
        // Concise arrow function: (a, b) => target(a, b)
        callExpr = node.body;
      }
    }

    if (!callExpr) return;

    const targetName = callExpr.expression.getText(sourceFile);
    if (!targetName || targetName === wrapperName) return;

    // Check if arguments match parameters identically
    const args = callExpr.arguments;
    if (args.length !== paramNames.length) return;

    for (let i = 0; i < args.length; i++) {
      const arg = args[i];
      if (!ts.isIdentifier(arg) || arg.text !== paramNames[i]) {
        return;
      }
    }

    results.push({
      node,
      wrapperName: wrapperName || '<anonymous>',
      targetName,
      paramCount: paramNames.length,
      line: getLineNumber(sourceFile, node),
    });
  }

  walkAst(sourceFile, (node) => {
    if (ts.isFunctionDeclaration(node) && node.name) {
      inspectFunction(node, node.name.text);
    } else if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer &&
      (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))
    ) {
      inspectFunction(node.initializer, node.name.text);
    } else if (ts.isMethodDeclaration(node) && ts.isIdentifier(node.name)) {
      inspectFunction(node, node.name.text);
    }
  });

  return results;
}

export interface MagicNumberCalculationInfo {
  node: ts.Node;
  value: number;
  rawText: string;
  operator: string;
  line: number;
}

const ALLOWED_CALCULATION_NUMBERS = new Set([-1, 0, 1, 2, 100]);

const ARITHMETIC_OPERATOR_KINDS = new Set([
  ts.SyntaxKind.PlusToken,
  ts.SyntaxKind.MinusToken,
  ts.SyntaxKind.AsteriskToken,
  ts.SyntaxKind.SlashToken,
  ts.SyntaxKind.PercentToken,
  ts.SyntaxKind.AsteriskAsteriskToken,
]);

/**
 * Detects numeric literals in calculations (excluding 0, 1, 2, -1, 100).
 */
export function findMagicNumbersInCalculations(
  sourceFile: ts.SourceFile
): MagicNumberCalculationInfo[] {
  const results: MagicNumberCalculationInfo[] = [];

  walkAst(sourceFile, (node) => {
    if (ts.isBinaryExpression(node)) {
      const op = node.operatorToken;
      if (ARITHMETIC_OPERATOR_KINDS.has(op.kind)) {
        // Exclude string concatenation if operator is + and either side is a string/template
        if (op.kind === ts.SyntaxKind.PlusToken) {
          const isString = (n: ts.Expression) =>
            ts.isStringLiteral(n) ||
            ts.isNoSubstitutionTemplateLiteral(n) ||
            ts.isTemplateExpression(n);
          if (isString(node.left) || isString(node.right)) {
            return;
          }
        }

        const inspectOperand = (operand: ts.Expression) => {
          let value: number | null = null;
          let rawText = '';
          let targetNode: ts.Node = operand;

          if (ts.isNumericLiteral(operand)) {
            value = Number(operand.text);
            rawText = operand.text;
          } else if (
            ts.isPrefixUnaryExpression(operand) &&
            operand.operator === ts.SyntaxKind.MinusToken &&
            ts.isNumericLiteral(operand.operand)
          ) {
            value = -Number(operand.operand.text);
            rawText = '-' + operand.operand.text;
            targetNode = operand;
          }

          if (value !== null && !ALLOWED_CALCULATION_NUMBERS.has(value)) {
            results.push({
              node: targetNode,
              value,
              rawText,
              operator: op.getText(sourceFile),
              line: getLineNumber(sourceFile, targetNode),
            });
          }
        };

        inspectOperand(node.left);
        inspectOperand(node.right);
      }
    }
  });

  return results;
}
