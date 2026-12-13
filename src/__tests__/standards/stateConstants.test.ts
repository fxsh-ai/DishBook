import { describe, it, expect } from 'vitest';
import ts from 'typescript';
import {
  getStateAndStoreFiles,
  getAllSourceFiles,
  walkAst,
  getLineNumber,
  formatViolation,
  parseSnippet,
  type ParsedSourceFile,
} from './astHelper';

/**
 * Checks whether an AST node is a TypeScript enum declaration.
 */
export function findEnumDeclarations(sourceFile: ts.SourceFile, file: ParsedSourceFile | string): string[] {
  const violations: string[] = [];
  walkAst(sourceFile, (node) => {
    if (ts.isEnumDeclaration(node)) {
      const line = getLineNumber(sourceFile, node);
      const name = node.name.text;
      violations.push(
        formatViolation(
          file,
          line,
          `TypeScript enum "${name}" is forbidden. State standards require 'as const' dictionaries or string literal unions.`
        )
      );
    }
  });
  return violations;
}

/**
 * Validates that constant dictionaries representing state keys, action types,
 * and phase states use 'as const' assertions rather than loose mutable objects.
 */
export function findNonConstStateDictionaries(
  sourceFile: ts.SourceFile,
  file: ParsedSourceFile | string
): string[] {
  const violations: string[] = [];

  walkAst(sourceFile, (node) => {
    if (ts.isVariableDeclaration(node) && node.name && ts.isIdentifier(node.name)) {
      const varName = node.name.text;
      // State constant dictionaries typically follow UPPER_SNAKE_CASE naming conventions
      const isConstantDictPattern =
        /^[A-Z0-9_]+$/.test(varName) &&
        (varName.includes('STATE') ||
          varName.includes('PAGE') ||
          varName.includes('PHASE') ||
          varName.includes('TYPE') ||
          varName.includes('ACTION') ||
          varName.includes('STATUS') ||
          varName.includes('MODE') ||
          varName.includes('TRANSITION'));

      if (isConstantDictPattern && node.initializer) {
        let isObjectLiteral = false;
        let hasAsConst = false;

        if (ts.isObjectLiteralExpression(node.initializer)) {
          isObjectLiteral = true;
          hasAsConst = false;
        } else if (
          ts.isAsExpression(node.initializer) ||
          ts.isTypeAssertionExpression(node.initializer)
        ) {
          const innerExpr = node.initializer.expression;
          if (ts.isObjectLiteralExpression(innerExpr)) {
            isObjectLiteral = true;
            const typeNode = node.initializer.type;
            if (ts.isTypeReferenceNode(typeNode) && typeNode.typeName.getText(sourceFile) === 'const') {
              hasAsConst = true;
            }
          }
        }

        if (isObjectLiteral && !hasAsConst) {
          const line = getLineNumber(sourceFile, node);
          violations.push(
            formatViolation(
              file,
              line,
              `State constant dictionary "${varName}" must use "as const" assertion to guarantee immutability and literal types.`
            )
          );
        }
      }
    }
  });

  return violations;
}

/**
 * Inspects all state dispatchers for raw string literal action types.
 * Enforces zero raw string literals in `dispatch(...)` calls.
 */
export function findRawStringDispatchers(
  sourceFile: ts.SourceFile,
  file: ParsedSourceFile | string
): string[] {
  const violations: string[] = [];

  walkAst(sourceFile, (node) => {
    if (ts.isCallExpression(node)) {
      const expr = node.expression;
      const isDispatch =
        (ts.isIdentifier(expr) && expr.text === 'dispatch') ||
        (ts.isPropertyAccessExpression(expr) && expr.name.text === 'dispatch');

      if (isDispatch && node.arguments.length > 0) {
        const firstArg = node.arguments[0];

        // Case 1: dispatch('ACTION_STRING')
        if (ts.isStringLiteral(firstArg) || ts.isNoSubstitutionTemplateLiteral(firstArg)) {
          const line = getLineNumber(sourceFile, firstArg);
          violations.push(
            formatViolation(
              file,
              line,
              `Raw string literal ${firstArg.getText(sourceFile)} passed directly to state dispatcher. State dispatchers must use named constants or typed action creators.`
            )
          );
        }
        // Case 2: dispatch({ type: 'RAW_ACTION_STRING', ... })
        else if (ts.isObjectLiteralExpression(firstArg)) {
          for (const prop of firstArg.properties) {
            if (ts.isPropertyAssignment(prop)) {
              const propName = prop.name.getText(sourceFile).replace(/['"]/g, '');
              if (propName === 'type') {
                const init = prop.initializer;
                if (ts.isStringLiteral(init) || ts.isNoSubstitutionTemplateLiteral(init)) {
                  const line = getLineNumber(sourceFile, init);
                  violations.push(
                    formatViolation(
                      file,
                      line,
                      `Raw string literal ${init.getText(sourceFile)} in state dispatcher action type. State dispatchers must use named constants (e.g. ACTION_TYPE.FOO) instead of raw strings.`
                    )
                  );
                }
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
 * PER-APP CONFIG: edit when forking the kit into an app.
 *  - APP_STATE_IDENTIFIERS: lowercase names of the app's own discriminant variables (e.g. 'tooltype', 'examscope',
 *    'contenttype'). Comparing any of these to a raw string literal is a violation; use named constants instead.
 *  - APP_STATE_SWITCH_DISCRIMINANTS: lowercase switch expressions treated as state discriminants (app additions).
 * The generic kit entries below (page/phase/status/mode/tab/action.type) apply to every app.
 */
const APP_STATE_IDENTIFIERS: string[] = [];
const APP_STATE_SWITCH_DISCRIMINANTS: string[] = [];

const STATE_VARIABLE_IDENTIFIERS = new Set([
  'currentpage',
  'page',
  'returnpage',
  'prevpage',
  'phase',
  'status',
  'viewmode',
  'mode',
  'activetab',
  'tab',
  'action.type',
  'state.currentpage',
  'state.phase',
  'state.status',
  ...APP_STATE_IDENTIFIERS,
]);

const STATE_SWITCH_DISCRIMINANTS = new Set([
  'action.type',
  'currentpage',
  'state.currentpage',
  'phase',
  'status',
  ...APP_STATE_SWITCH_DISCRIMINANTS,
]);

/**
 * Scans AST for raw string literal state comparisons and switch cases.
 * Enforces named constants (PAGE_NAMES, ACTION_TYPES, etc.) or typed literal unions.
 */
export function findRawStringStateChecks(
  sourceFile: ts.SourceFile,
  file: ParsedSourceFile | string
): string[] {
  const violations: string[] = [];

  walkAst(sourceFile, (node) => {
    // 1. Binary comparisons (===, !==, ==, !=)
    if (ts.isBinaryExpression(node)) {
      const op = node.operatorToken.kind;
      const isEquality =
        op === ts.SyntaxKind.EqualsEqualsEqualsToken ||
        op === ts.SyntaxKind.ExclamationEqualsEqualsToken ||
        op === ts.SyntaxKind.EqualsEqualsToken ||
        op === ts.SyntaxKind.ExclamationEqualsToken;

      if (isEquality) {
        let stringNode: ts.StringLiteral | ts.NoSubstitutionTemplateLiteral | null = null;
        let otherNode: ts.Expression | null = null;

        if (ts.isStringLiteral(node.left) || ts.isNoSubstitutionTemplateLiteral(node.left)) {
          stringNode = node.left;
          otherNode = node.right;
        } else if (ts.isStringLiteral(node.right) || ts.isNoSubstitutionTemplateLiteral(node.right)) {
          stringNode = node.right;
          otherNode = node.left;
        }

        if (stringNode && otherNode) {
          const stringVal = stringNode.text.trim();
          // Exclude empty string checks (input validation like val === '')
          if (stringVal.length > 0) {
            const exprText = otherNode.getText(sourceFile).toLowerCase();
            const cleanExpr = exprText.replace(/^[a-zA-Z0-9_$]+\./, '');

            if (
              STATE_VARIABLE_IDENTIFIERS.has(exprText) ||
              STATE_VARIABLE_IDENTIFIERS.has(cleanExpr) ||
              exprText.endsWith('.currentpage') ||
              exprText.endsWith('.status') ||
              exprText.endsWith('.phase') ||
              (exprText.endsWith('.type') && exprText.includes('action'))
            ) {
              const line = getLineNumber(sourceFile, node);
              violations.push(
                formatViolation(
                  file,
                  line,
                  `Raw string literal '${stringVal}' used in state comparison against "${otherNode.getText(sourceFile)}". State checks must reference named constants or typed literal unions.`
                )
              );
            }
          }
        }
      }
    }

    // 2. Switch statements on state discriminants
    if (ts.isSwitchStatement(node)) {
      const switchExpr = node.expression.getText(sourceFile).toLowerCase();
      const isStateSwitch = STATE_SWITCH_DISCRIMINANTS.has(switchExpr);

      if (isStateSwitch) {
        for (const clause of node.caseBlock.clauses) {
          if (ts.isCaseClause(clause)) {
            if (
              ts.isStringLiteral(clause.expression) ||
              ts.isNoSubstitutionTemplateLiteral(clause.expression)
            ) {
              const line = getLineNumber(sourceFile, clause);
              violations.push(
                formatViolation(
                  file,
                  line,
                  `Raw string literal '${clause.expression.text}' in switch case against state discriminant "${node.expression.getText(sourceFile)}". Use named constants (e.g. ACTION_TYPES.${clause.expression.text}) instead.`
                )
              );
            }
          }
        }
      }
    }
  });

  return violations;
}

describe('State Constants, Enums & Dispatcher Standards', () => {
  it('enforces zero TypeScript enum declarations across state, context, and store files', () => {
    const stateFiles = getStateAndStoreFiles();
    const violations: string[] = [];

    for (const file of stateFiles) {
      violations.push(...findEnumDeclarations(file.sourceFile, file));
    }

    expect(
      violations,
      `State architecture must not contain 'enum' declarations:\n${violations.join('\n')}`
    ).toEqual([]);
  });

  it('enforces that state dictionaries and phase states are defined using as const objects or typed literal unions', () => {
    const stateFiles = getStateAndStoreFiles();
    const violations: string[] = [];

    for (const file of stateFiles) {
      violations.push(...findNonConstStateDictionaries(file.sourceFile, file));
    }

    expect(
      violations,
      `State/phase dictionaries must use 'as const' objects or typed literal unions:\n${violations.join('\n')}`
    ).toEqual([]);
  });

  it('enforces zero raw string literals in state dispatchers across all source files', () => {
    const allFiles = getAllSourceFiles();
    const violations: string[] = [];

    for (const file of allFiles) {
      violations.push(...findRawStringDispatchers(file.sourceFile, file));
    }

    expect(
      violations,
      `State dispatchers must not use raw string literals. Use named constants or typed action creators:\n${violations.join('\n')}`
    ).toEqual([]);
  });

  it('enforces zero raw string literals in state checks across all source files', () => {
    const allFiles = getAllSourceFiles();
    const violations: string[] = [];

    for (const file of allFiles) {
      violations.push(...findRawStringStateChecks(file.sourceFile, file));
    }

    expect(
      violations,
      `State checks must not use raw string literals. Use named constants (e.g. PAGE_NAMES, ACTION_TYPES) or typed literal unions:\n${violations.join('\n')}`
    ).toEqual([]);
  });

  describe('Adversarial & Unit Verification (Test-the-Tests)', () => {
    it('accurately catches enum declarations and ignores const objects', () => {
      const enumCode = `
        export enum UserPhase {
          IDLE = 'idle',
          ACTIVE = 'active'
        }
      `;
      const sf1 = parseSnippet(enumCode, 'src/context/testState.ts');
      const v1 = findEnumDeclarations(sf1, 'src/context/testState.ts');
      expect(v1.length).toBe(1);
      expect(v1[0]).toContain('TypeScript enum "UserPhase" is forbidden');

      const constCode = `
        export const USER_PHASE = {
          IDLE: 'idle',
          ACTIVE: 'active'
        } as const;
      `;
      const sf2 = parseSnippet(constCode, 'src/context/testState.ts');
      const v2 = findEnumDeclarations(sf2, 'src/context/testState.ts');
      expect(v2).toEqual([]);
    });

    it('accurately catches state dictionaries defined without as const', () => {
      const badDict = `
        export const MODAL_TYPE = {
          LOGIN: 'login',
          REGISTER: 'register'
        };
      `;
      const sf1 = parseSnippet(badDict, 'src/context/testState.ts');
      const v1 = findNonConstStateDictionaries(sf1, 'src/context/testState.ts');
      expect(v1.length).toBe(1);
      expect(v1[0]).toContain('MODAL_TYPE" must use "as const" assertion');

      const goodDict = `
        export const MODAL_TYPE = {
          LOGIN: 'login',
          REGISTER: 'register'
        } as const;
      `;
      const sf2 = parseSnippet(goodDict, 'src/context/testState.ts');
      const v2 = findNonConstStateDictionaries(sf2, 'src/context/testState.ts');
      expect(v2).toEqual([]);
    });

    it('accurately catches raw string literals in dispatch calls', () => {
      const badDispatch = `
        function TestComponent() {
          const { dispatch } = useApp();
          dispatch({ type: 'DELETE_ITEM', payload: 123 });
          dispatch('RESET');
        }
      `;
      const sf1 = parseSnippet(badDispatch, 'src/components/TestComp.tsx');
      const v1 = findRawStringDispatchers(sf1, 'src/components/TestComp.tsx');
      expect(v1.length).toBe(2);
      expect(v1[0]).toContain('Raw string literal \'DELETE_ITEM\' in state dispatcher');
      expect(v1[1]).toContain('Raw string literal \'RESET\' passed directly to state dispatcher');

      const goodDispatch = `
        function TestComponent() {
          const { dispatch } = useApp();
          dispatch({ type: ACTIONS.DELETE_ITEM, payload: 123 });
          dispatch(resetAction());
        }
      `;
      const sf2 = parseSnippet(goodDispatch, 'src/components/TestComp.tsx');
      const v2 = findRawStringDispatchers(sf2, 'src/components/TestComp.tsx');
      expect(v2).toEqual([]);
    });

    it('accurately catches raw string literals in state comparisons and switch cases', () => {
      const badStateChecks = `
        function CheckComponent() {
          const { state } = useApp();
          if (state.currentPage === 'settings') {
            console.log('generating');
          }
          if (status === 'loading') {
            return null;
          }
          switch (action.type) {
            case 'ADD_ITEM':
              return 1;
            case 'DELETE_ITEM':
              return 2;
          }
        }
      `;
      const sf1 = parseSnippet(badStateChecks, 'src/components/TestComp.tsx');
      const v1 = findRawStringStateChecks(sf1, 'src/components/TestComp.tsx');
      expect(v1.length).toBe(4);
      expect(v1.some((v) => v.includes("Raw string literal 'settings'"))).toBe(true);
      expect(v1.some((v) => v.includes("Raw string literal 'loading'"))).toBe(true);
      expect(v1.some((v) => v.includes("Raw string literal 'ADD_ITEM'"))).toBe(true);
      expect(v1.some((v) => v.includes("Raw string literal 'DELETE_ITEM'"))).toBe(true);

      const goodStateChecks = `
        function CheckComponent() {
          const { state } = useApp();
          if (state.currentPage === PAGE_NAMES.SETTINGS) {
            console.log('generating');
          }
          if (status === STATUS.LOADING) {
            return null;
          }
          switch (action.type) {
            case ACTION_TYPES.ADD_ITEM:
              return 1;
          }
        }
      `;
      const sf2 = parseSnippet(goodStateChecks, 'src/components/TestComp.tsx');
      const v2 = findRawStringStateChecks(sf2, 'src/components/TestComp.tsx');
      expect(v2).toEqual([]);
    });
  });
});
