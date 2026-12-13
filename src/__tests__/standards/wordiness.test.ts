import { describe, it, expect } from 'vitest';
import ts from 'typescript';
import {
  getAllSourceFiles,
  formatViolation,
  parseSnippet,
  walkAst,
  getLineNumber,
  type ParsedSourceFile,
} from './astHelper';

/**
 * Detector 1: Boolean wordiness
 * Flags: if (cond) return true; else return false;
 *        if (cond) return false; else return true;
 *        if (cond) return true; return false;
 */
export function findBooleanWordiness(
  sourceFile: ts.SourceFile,
  file: ParsedSourceFile | string
): string[] {
  const violations: string[] = [];

  const isBooleanReturn = (stmt: ts.Statement): boolean | null => {
    if (ts.isReturnStatement(stmt) && stmt.expression) {
      if (stmt.expression.kind === ts.SyntaxKind.TrueKeyword) return true;
      if (stmt.expression.kind === ts.SyntaxKind.FalseKeyword) return false;
    }
    return null;
  };

  const getSingleStatement = (node: ts.Statement): ts.Statement | null => {
    if (ts.isBlock(node)) {
      const nonEmpties = node.statements.filter((s) => !ts.isEmptyStatement(s));
      return nonEmpties.length === 1 ? nonEmpties[0] : null;
    }
    return node;
  };

  walkAst(sourceFile, (node) => {
    // Case A: if (cond) return true; else return false;
    if (ts.isIfStatement(node) && node.elseStatement) {
      const thenStmt = getSingleStatement(node.thenStatement);
      const elseStmt = getSingleStatement(node.elseStatement);

      if (thenStmt && elseStmt) {
        const thenBool = isBooleanReturn(thenStmt);
        const elseBool = isBooleanReturn(elseStmt);

        if (thenBool !== null && elseBool !== null && thenBool !== elseBool) {
          const line = getLineNumber(sourceFile, node);
          violations.push(
            formatViolation(
              file,
              line,
              `Boolean wordiness: "if (${node.expression.getText(sourceFile)}) return ${thenBool}; else return ${elseBool};". Simplify to "return ${thenBool ? '' : '!'}${node.expression.getText(sourceFile)};" or Boolean(...).`
            )
          );
        }
      }
    }

    // Case B: In a block, if (cond) return true; followed by return false;
    if (ts.isBlock(node)) {
      const stmts = node.statements;
      for (let i = 0; i < stmts.length - 1; i++) {
        const curr = stmts[i];
        const next = stmts[i + 1];

        if (ts.isIfStatement(curr) && !curr.elseStatement) {
          const thenStmt = getSingleStatement(curr.thenStatement);
          if (thenStmt) {
            const thenBool = isBooleanReturn(thenStmt);
            const nextBool = isBooleanReturn(next);

            if (thenBool !== null && nextBool !== null && thenBool !== nextBool) {
              const line = getLineNumber(sourceFile, curr);
              violations.push(
                formatViolation(
                  file,
                  line,
                  `Boolean wordiness: "if (${curr.expression.getText(sourceFile)}) return ${thenBool}; return ${nextBool};". Simplify to "return ${thenBool ? '' : '!'}${curr.expression.getText(sourceFile)};".`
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

/**
 * Detector 2: Ternary redundancy
 * Flags: cond ? true : false
 *        cond ? false : true
 */
export function findTernaryRedundancy(
  sourceFile: ts.SourceFile,
  file: ParsedSourceFile | string
): string[] {
  const violations: string[] = [];

  walkAst(sourceFile, (node) => {
    if (ts.isConditionalExpression(node)) {
      const trueKind = node.whenTrue.kind;
      const falseKind = node.whenFalse.kind;

      const isTrueFirst =
        trueKind === ts.SyntaxKind.TrueKeyword && falseKind === ts.SyntaxKind.FalseKeyword;
      const isFalseFirst =
        trueKind === ts.SyntaxKind.FalseKeyword && falseKind === ts.SyntaxKind.TrueKeyword;

      if (isTrueFirst || isFalseFirst) {
        const line = getLineNumber(sourceFile, node);
        violations.push(
          formatViolation(
            file,
            line,
            `Ternary redundancy: "${node.getText(sourceFile)}". Simplify to "${isTrueFirst ? 'Boolean(...)' : '!(...)'}".`
          )
        );
      }
    }
  });

  return violations;
}

/**
 * Detector 3: Object property duplication
 * Flags: { foo: foo, bar: bar } where shorthand { foo, bar } is available.
 */
export function findObjectPropertyDuplication(
  sourceFile: ts.SourceFile,
  file: ParsedSourceFile | string
): string[] {
  const violations: string[] = [];

  walkAst(sourceFile, (node) => {
    if (ts.isPropertyAssignment(node)) {
      const propName = node.name;
      const propValue = node.initializer;

      if (ts.isIdentifier(propName) && ts.isIdentifier(propValue)) {
        if (propName.text === propValue.text) {
          const line = getLineNumber(sourceFile, node);
          violations.push(
            formatViolation(
              file,
              line,
              `Object property duplication: "${propName.text}: ${propValue.text}". Use concise object shorthand "{ ${propName.text} }".`
            )
          );
        }
      }
    }
  });

  return violations;
}

/**
 * Detector 4: Imperative collection transformation loops
 * Flags: empty array declaration `const res = []` followed by `.forEach(x => res.push(...))`
 * which should simply be `.map(...)`.
 */
export function findImperativeCollectionTransforms(
  sourceFile: ts.SourceFile,
  file: ParsedSourceFile | string
): string[] {
  const violations: string[] = [];

  walkAst(sourceFile, (node) => {
    if (ts.isBlock(node)) {
      const stmts = node.statements;

      for (let i = 0; i < stmts.length - 1; i++) {
        const stmt = stmts[i];
        if (ts.isVariableStatement(stmt)) {
          for (const decl of stmt.declarationList.declarations) {
            if (
              ts.isIdentifier(decl.name) &&
              decl.initializer &&
              ts.isArrayLiteralExpression(decl.initializer) &&
              decl.initializer.elements.length === 0
            ) {
              const arrayVarName = decl.name.text;

              // Check succeeding statements for .forEach(x => arrayVarName.push(...))
              for (let j = i + 1; j < Math.min(i + 4, stmts.length); j++) {
                const nextStmt = stmts[j];
                if (ts.isExpressionStatement(nextStmt) && ts.isCallExpression(nextStmt.expression)) {
                  const expr = nextStmt.expression;
                  if (
                    ts.isPropertyAccessExpression(expr.expression) &&
                    expr.expression.name.text === 'forEach' &&
                    expr.arguments.length > 0
                  ) {
                    const callback = expr.arguments[0];
                    if (ts.isArrowFunction(callback) || ts.isFunctionExpression(callback)) {
                      let hasPushToArray = false;
                      const pushTargets = new Set<string>();
                      walkAst(callback.body, (inner) => {
                        if (
                          ts.isCallExpression(inner) &&
                          ts.isPropertyAccessExpression(inner.expression) &&
                          inner.expression.name.text === 'push' &&
                          ts.isIdentifier(inner.expression.expression)
                        ) {
                          pushTargets.add(inner.expression.expression.text);
                          if (inner.expression.expression.text === arrayVarName) {
                            hasPushToArray = true;
                          }
                        }
                      });

                      // If partitioning into multiple arrays (e.g. front/back), .map() is not a valid replacement
                      if (hasPushToArray && pushTargets.size <= 1) {
                        const line = getLineNumber(sourceFile, nextStmt);
                        violations.push(
                          formatViolation(
                            file,
                            line,
                            `Imperative collection transformation: empty array "${arrayVarName}" populated via ".forEach(x => ${arrayVarName}.push(...))". Replace with declarative ".map(...)".`
                          )
                        );
                      }
                    }
                  }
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
 * Helper to get the rightmost operand in a left-nested binary expression tree.
 */
function getRightmostOperand(node: ts.Expression): ts.Expression {
  let curr = node;
  while (ts.isParenthesizedExpression(curr)) {
    curr = curr.expression;
  }
  if (ts.isBinaryExpression(curr) && curr.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
    return getRightmostOperand(curr.right);
  }
  return curr;
}

/**
 * Detector 5: Re-invented optional chaining
 * Flags: chained binary `&&` guards like `user && user.profile && user.profile.id`
 * that should use `user?.profile?.id`.
 */
export function findReinventedOptionalChaining(
  sourceFile: ts.SourceFile,
  file: ParsedSourceFile | string
): string[] {
  const violations: string[] = [];

  walkAst(sourceFile, (node) => {
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
      // Check if right side is a PropertyAccessExpression whose base object matches the left guard
      if (ts.isPropertyAccessExpression(node.right)) {
        const accessedObjectText = node.right.expression.getText(sourceFile);
        const guardNode = getRightmostOperand(node.left);
        const guardText = guardNode.getText(sourceFile);

        if (accessedObjectText === guardText && !node.right.questionDotToken) {
          const line = getLineNumber(sourceFile, node);
          violations.push(
            formatViolation(
              file,
              line,
              `Re-invented optional chaining: "${guardText} && ${node.right.getText(sourceFile)}". Use optional chaining "${accessedObjectText}?.${node.right.name.text}".`
            )
          );
        }
      }
    }
  });

  return violations;
}

/**
 * Helper to check if a statement only returns a literal (string, number, boolean, null).
 */
function isLiteralReturnStatement(stmt: ts.Statement): boolean {
  if (ts.isReturnStatement(stmt) && stmt.expression) {
    const expr = stmt.expression;
    return (
      ts.isStringLiteral(expr) ||
      ts.isNumericLiteral(expr) ||
      expr.kind === ts.SyntaxKind.TrueKeyword ||
      expr.kind === ts.SyntaxKind.FalseKeyword ||
      expr.kind === ts.SyntaxKind.NullKeyword
    );
  }
  return false;
}

/**
 * Detector 6: Sprawling branch mapping
 * Flags: switch or if-else ladders whose sole job is returning a literal mapping value
 * (should be a const lookup table / Record).
 */
export function findSprawlingBranchMappings(
  sourceFile: ts.SourceFile,
  file: ParsedSourceFile | string
): string[] {
  const violations: string[] = [];

  walkAst(sourceFile, (node) => {
    // Check switch statements
    if (ts.isSwitchStatement(node)) {
      const clauses = node.caseBlock.clauses;
      if (clauses.length >= 3) {
        let allClausesReturnLiteral = true;

        for (const clause of clauses) {
          const nonEmpties = clause.statements.filter((s) => !ts.isEmptyStatement(s));
          if (nonEmpties.length === 1 && isLiteralReturnStatement(nonEmpties[0])) {
            continue;
          }
          allClausesReturnLiteral = false;
          break;
        }

        if (allClausesReturnLiteral) {
          const line = getLineNumber(sourceFile, node);
          violations.push(
            formatViolation(
              file,
              line,
              `Sprawling branch mapping in switch statement (${clauses.length} cases returning literal values). Replace with a const lookup table / Record object.`
            )
          );
        }
      }
    }

    // Check if-else ladders
    if (ts.isIfStatement(node)) {
      // Only inspect the root of an if-else chain
      // If parent is an elseStatement of another if, skip to avoid duplicate counts
      if (ts.isIfStatement(node.parent) && node.parent.elseStatement === node) {
        return;
      }

      let branchCount = 0;
      let allBranchesReturnLiteral = true;
      let currIf: ts.IfStatement | null = node;

      while (currIf) {
        branchCount++;
        const thenStmt = ts.isBlock(currIf.thenStatement)
          ? currIf.thenStatement.statements.filter((s) => !ts.isEmptyStatement(s))[0]
          : currIf.thenStatement;

        if (!thenStmt || !isLiteralReturnStatement(thenStmt)) {
          allBranchesReturnLiteral = false;
          break;
        }

        if (currIf.elseStatement) {
          if (ts.isIfStatement(currIf.elseStatement)) {
            currIf = currIf.elseStatement;
          } else {
            // Final else branch
            branchCount++;
            const elseStmt = ts.isBlock(currIf.elseStatement)
              ? currIf.elseStatement.statements.filter((s) => !ts.isEmptyStatement(s))[0]
              : currIf.elseStatement;

            if (!elseStmt || !isLiteralReturnStatement(elseStmt)) {
              allBranchesReturnLiteral = false;
            }
            break;
          }
        } else {
          break;
        }
      }

      if (branchCount >= 3 && allBranchesReturnLiteral) {
        const line = getLineNumber(sourceFile, node);
        violations.push(
          formatViolation(
            file,
            line,
            `Sprawling branch mapping in if-else ladder (${branchCount} branches returning literal values). Replace with a const lookup table / Record object.`
          )
        );
      }
    }
  });

  return violations;
}

describe('Wordiness & Code Simplification Standards', () => {
  it('enforces concise boolean logic: zero verbose if (cond) return true; else return false;', () => {
    const allFiles = getAllSourceFiles();
    const violations: string[] = [];

    for (const file of allFiles) {
      violations.push(...findBooleanWordiness(file.sourceFile, file));
    }

    expect(
      violations,
      `Boolean wordiness detected. Simplify to return cond / return !cond / Boolean(cond):\n${violations.join('\n')}`
    ).toEqual([]);
  });

  it('enforces concise ternaries: zero redundant cond ? true : false', () => {
    const allFiles = getAllSourceFiles();
    const violations: string[] = [];

    for (const file of allFiles) {
      violations.push(...findTernaryRedundancy(file.sourceFile, file));
    }

    expect(
      violations,
      `Redundant ternary booleans detected. Simplify to Boolean(cond) or !cond:\n${violations.join('\n')}`
    ).toEqual([]);
  });

  it('enforces object property shorthand: zero { foo: foo } property duplications', () => {
    const allFiles = getAllSourceFiles();
    const violations: string[] = [];

    for (const file of allFiles) {
      violations.push(...findObjectPropertyDuplication(file.sourceFile, file));
    }

    expect(
      violations,
      `Object property duplications detected. Use shorthand property names:\n${violations.join('\n')}`
    ).toEqual([]);
  });

  it('enforces declarative collections: zero empty array + .forEach(x => res.push(...)) transformation loops', () => {
    const allFiles = getAllSourceFiles();
    const violations: string[] = [];

    for (const file of allFiles) {
      violations.push(...findImperativeCollectionTransforms(file.sourceFile, file));
    }

    expect(
      violations,
      `Imperative collection transformations detected. Replace .forEach + .push with .map():\n${violations.join('\n')}`
    ).toEqual([]);
  });

  it('enforces optional chaining: zero re-invented a && a.b guards', () => {
    const allFiles = getAllSourceFiles();
    const violations: string[] = [];

    for (const file of allFiles) {
      violations.push(...findReinventedOptionalChaining(file.sourceFile, file));
    }

    expect(
      violations,
      `Re-invented optional chaining detected. Use '?.' operator:\n${violations.join('\n')}`
    ).toEqual([]);
  });

  it('enforces lookup tables: zero sprawling branch mapping switch or if-else ladders', () => {
    const allFiles = getAllSourceFiles();
    const violations: string[] = [];

    for (const file of allFiles) {
      violations.push(...findSprawlingBranchMappings(file.sourceFile, file));
    }

    expect(
      violations,
      `Sprawling branch mappings detected. Replace with const lookup table / Record object:\n${violations.join('\n')}`
    ).toEqual([]);
  });

  // ============================================================================
  // ADVERSARIAL & UNIT VERIFICATION (TEST-THE-TESTS)
  // ============================================================================
  describe('Adversarial & Unit Verification (Test-the-Tests)', () => {
    describe('1. Boolean Wordiness', () => {
      it('flags verbose if-else returning boolean literals and permits simplified return', () => {
        const badSnippet = `
          function isAdult(age: number) {
            if (age >= 18) {
              return true;
            } else {
              return false;
            }
          }
          function isMinor(age: number) {
            if (age < 18) return true;
            return false;
          }
        `;
        const sf1 = parseSnippet(badSnippet, 'src/badBool.ts');
        const v1 = findBooleanWordiness(sf1, 'src/badBool.ts');
        expect(v1.length).toBe(2);
        expect(v1[0]).toContain('Boolean wordiness');
        expect(v1[1]).toContain('Boolean wordiness');

        const goodSnippet = `
          function isAdult(age: number) {
            return age >= 18;
          }
          function isMinor(age: number) {
            return age < 18;
          }
        `;
        const sf2 = parseSnippet(goodSnippet, 'src/goodBool.ts');
        const v2 = findBooleanWordiness(sf2, 'src/goodBool.ts');
        expect(v2).toEqual([]);
      });
    });

    describe('2. Ternary Redundancy', () => {
      it('flags redundant cond ? true : false and cond ? false : true', () => {
        const badSnippet = `
          const isValid = value.length > 0 ? true : false;
          const isInvalid = isReady ? false : true;
        `;
        const sf1 = parseSnippet(badSnippet, 'src/badTernary.ts');
        const v1 = findTernaryRedundancy(sf1, 'src/badTernary.ts');
        expect(v1.length).toBe(2);
        expect(v1[0]).toContain('Ternary redundancy');
        expect(v1[1]).toContain('Ternary redundancy');

        const goodSnippet = `
          const isValid = value.length > 0;
          const isInvalid = !isReady;
          const label = isReady ? 'Ready' : 'Pending';
        `;
        const sf2 = parseSnippet(goodSnippet, 'src/goodTernary.ts');
        const v2 = findTernaryRedundancy(sf2, 'src/goodTernary.ts');
        expect(v2).toEqual([]);
      });
    });

    describe('3. Object Property Duplication', () => {
      it('flags { foo: foo } and permits shorthand { foo }', () => {
        const badSnippet = `
          const payload = {
            id: id,
            name: name,
            email: email,
          };
        `;
        const sf1 = parseSnippet(badSnippet, 'src/badObj.ts');
        const v1 = findObjectPropertyDuplication(sf1, 'src/badObj.ts');
        expect(v1.length).toBe(3);
        expect(v1[0]).toContain('id: id');
        expect(v1[1]).toContain('name: name');
        expect(v1[2]).toContain('email: email');

        const goodSnippet = `
          const payload = {
            id,
            name,
            email,
            custom: otherValue,
          };
        `;
        const sf2 = parseSnippet(goodSnippet, 'src/goodObj.ts');
        const v2 = findObjectPropertyDuplication(sf2, 'src/goodObj.ts');
        expect(v2).toEqual([]);
      });
    });

    describe('4. Imperative Collection Transformation Loops', () => {
      it('flags empty array + forEach(x => push(...)) and permits .map()', () => {
        const badSnippet = `
          function getTitles(items: Item[]) {
            const result = [];
            items.forEach((item) => {
              result.push(item.title);
            });
            return result;
          }
        `;
        const sf1 = parseSnippet(badSnippet, 'src/badLoop.ts');
        const v1 = findImperativeCollectionTransforms(sf1, 'src/badLoop.ts');
        expect(v1.length).toBe(1);
        expect(v1[0]).toContain('populated via ".forEach(x => result.push(...))"');

        const goodSnippet = `
          function getTitles(items: Item[]) {
            return items.map((item) => item.title);
          }
        `;
        const sf2 = parseSnippet(goodSnippet, 'src/goodLoop.ts');
        const v2 = findImperativeCollectionTransforms(sf2, 'src/goodLoop.ts');
        expect(v2).toEqual([]);
      });
    });

    describe('5. Re-invented Optional Chaining', () => {
      it('flags chained binary && property guards and permits optional chaining', () => {
        const badSnippet = `
          function getUserCity(user: any) {
            const city = user && user.profile && user.profile.city;
            const zip = order && order.shipping;
            return { city, zip };
          }
        `;
        const sf1 = parseSnippet(badSnippet, 'src/badOptional.ts');
        const v1 = findReinventedOptionalChaining(sf1, 'src/badOptional.ts');
        expect(v1.length).toBe(3);
        expect(v1.some((v) => v.includes('user && user.profile'))).toBe(true);
        expect(v1.some((v) => v.includes('user.profile && user.profile.city'))).toBe(true);
        expect(v1.some((v) => v.includes('order && order.shipping'))).toBe(true);

        const goodSnippet = `
          function getUserCity(user: any) {
            const city = user?.profile?.city;
            const zip = order?.shipping;
            const shouldRun = isReady && doSomething();
            return { city, zip, shouldRun };
          }
        `;
        const sf2 = parseSnippet(goodSnippet, 'src/goodOptional.ts');
        const v2 = findReinventedOptionalChaining(sf2, 'src/goodOptional.ts');
        expect(v2).toEqual([]);
      });
    });

    describe('6. Sprawling Branch Mapping', () => {
      it('flags switch and if-else ladders returning literal values and permits const lookup table', () => {
        const badSnippet = `
          function getTheme(status: string) {
            switch (status) {
              case 'active':
                return 'green';
              case 'pending':
                return 'yellow';
              case 'error':
                return 'red';
              default:
                return 'gray';
            }
          }

          function getRoleBadge(role: string) {
            if (role === 'admin') {
              return 'badge-admin';
            } else if (role === 'editor') {
              return 'badge-editor';
            } else if (role === 'viewer') {
              return 'badge-viewer';
            } else {
              return 'badge-default';
            }
          }
        `;
        const sf1 = parseSnippet(badSnippet, 'src/badBranch.ts');
        const v1 = findSprawlingBranchMappings(sf1, 'src/badBranch.ts');
        expect(v1.length).toBe(2);
        expect(v1[0]).toContain('Sprawling branch mapping in switch statement');
        expect(v1[1]).toContain('Sprawling branch mapping in if-else ladder');

        const goodSnippet = `
          const THEME_MAP: Record<string, string> = {
            active: 'green',
            pending: 'yellow',
            error: 'red',
          };
          function getTheme(status: string) {
            return THEME_MAP[status] ?? 'gray';
          }

          function complexBranch(x: number) {
            if (x > 10) {
              doWorkA();
              return compute(x);
            } else if (x > 5) {
              doWorkB();
              return compute(x * 2);
            }
            return fallback();
          }
        `;
        const sf2 = parseSnippet(goodSnippet, 'src/goodBranch.ts');
        const v2 = findSprawlingBranchMappings(sf2, 'src/goodBranch.ts');
        expect(v2).toEqual([]);
      });
    });
  });
});
