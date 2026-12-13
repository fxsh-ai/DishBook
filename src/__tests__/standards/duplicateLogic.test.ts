/// <reference types="node" />
/**
 * duplicateLogic.test.ts: the same logic is not pasted into two files under another name.
 *
 * Every function, arrow function, method and hook body in src/ (non-test) is reduced to a normalized AST shape:
 * node kinds only, with identifiers, literals and type annotations erased, so two copies that differ only in names,
 * constants or types hash the same. Shapes of at least MIN_NODES nodes that occur in more than one file are reported
 * (only the outermost copy: a duplicated function's inner callbacks are not repeated). Extract the shared logic into
 * one module and import it.
 *
 * MIN_NODES: measured on the kit (46 source files, 248 function bodies). From 10 up to 29 nodes the kit has exactly
 * one cross-file repeat (the 29-node forwarded-ref merge callback in Button, Container and Superellipse, baselined
 * below); from 30 up it has none. 25 keeps that real repeat visible while staying clear of one-liners.
 *
 * Baseline: baselines/duplicateLogic.json, `{ "<groupKey()>": 1 }`, known repeats an app carries. It may only be lowered:
 * a new repeat fails; fixing a known one fails until its entry is deleted, so the baseline never hides a regression.
 */
import { describe, it, expect } from 'vitest';
import crypto from 'crypto';
import ts from 'typescript';
import { getAllSourceFiles, getLineNumber, parseSnippet } from './astHelper';
import { loadBaseline, ratchetProblems } from './baselines';

export const MIN_NODES = 25;

type FunctionLikeNode = ts.FunctionDeclaration | ts.FunctionExpression | ts.ArrowFunction | ts.MethodDeclaration;

export interface DuplicateSite {
  file: string;
  name: string;
  line: number;
}

export interface DuplicateGroup {
  nodes: number;
  sites: DuplicateSite[];
}

const isFunctionLikeNode = (n: ts.Node): n is FunctionLikeNode =>
  ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n) || ts.isArrowFunction(n) || ts.isMethodDeclaration(n);

/** Kind sequence of a subtree with names, literal values and type annotations erased, plus its node count. */
export function normalizedShape(root: ts.Node): { shape: string; nodes: number } {
  const out: number[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isTypeNode(n) || ts.isTypeParameterDeclaration(n)) return;
    out.push(n.kind);
    ts.forEachChild(n, visit);
    out.push(-1); // close marker keeps the tree structure, not just the preorder
  };
  // Hash the body and parameters, not the declaration's own name.
  const fn = root as FunctionLikeNode;
  fn.parameters.forEach(visit);
  if (fn.body) visit(fn.body);
  return { shape: out.join(','), nodes: out.filter((k) => k !== -1).length };
}

function functionName(fn: FunctionLikeNode, sf: ts.SourceFile): string {
  if ((ts.isFunctionDeclaration(fn) || ts.isMethodDeclaration(fn) || ts.isFunctionExpression(fn)) && fn.name) {
    return fn.name.getText(sf);
  }
  const p = fn.parent;
  if (p && ts.isVariableDeclaration(p)) return p.name.getText(sf);
  if (p && ts.isPropertyAssignment(p)) return p.name.getText(sf);
  if (p && ts.isCallExpression(p)) return `<callback of ${p.expression.getText(sf).slice(0, 40)}>`;
  return '<anonymous>';
}

/**
 * Groups function bodies of at least minNodes normalized nodes whose shapes repeat across two or more files.
 * Pure: takes parsed files, returns groups sorted by size. Nested copies inside a reported function are dropped.
 */
export function findDuplicateFunctions(
  files: ReadonlyArray<{ path: string; sourceFile: ts.SourceFile }>,
  minNodes = MIN_NODES
): DuplicateGroup[] {
  const byHash = new Map<string, Array<DuplicateSite & { node: ts.Node; nodes: number }>>();
  for (const { path: file, sourceFile } of files) {
    const visit = (n: ts.Node) => {
      if (isFunctionLikeNode(n) && n.body) {
        const { shape, nodes } = normalizedShape(n);
        if (nodes >= minNodes) {
          const hash = crypto.createHash('sha1').update(shape).digest('hex');
          const list = byHash.get(hash) ?? [];
          list.push({ file, name: functionName(n, sourceFile), line: getLineNumber(sourceFile, n), node: n, nodes });
          byHash.set(hash, list);
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(sourceFile);
  }

  const repeated = [...byHash.values()].filter((sites) => new Set(sites.map((s) => s.file)).size > 1);
  const reportedNodes = new Set<ts.Node>(repeated.flatMap((sites) => sites.map((s) => s.node)));
  const hasReportedAncestor = (n: ts.Node) => {
    for (let p = n.parent; p; p = p.parent) if (reportedNodes.has(p)) return true;
    return false;
  };

  return repeated
    .filter((sites) => !sites.every((s) => hasReportedAncestor(s.node)))
    .map((sites) => ({
      nodes: sites[0].nodes,
      sites: sites
        .map(({ file, name, line }) => ({ file, name, line }))
        .sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line),
    }))
    .sort((a, b) => b.nodes - a.nodes);
}

/** Stable baseline key for a group: its sites without line numbers, so unrelated edits do not churn the baseline. */
export const groupKey = (g: DuplicateGroup) => g.sites.map((s) => `${s.file}#${s.name}`).join(' | ');

describe('duplicate logic across source files', () => {
  it(`has no new cross-file duplicate function bodies of ${MIN_NODES}+ normalized AST nodes (baseline may only shrink)`, () => {
    const files = getAllSourceFiles()
      .filter((f) => !/\.(test|spec)\.tsx?$/.test(f.relativePath))
      .map((f) => ({ path: f.relativePath, sourceFile: f.sourceFile }));
    const groups = findDuplicateFunctions(files);
    const found = Object.fromEntries(groups.map((g) => [groupKey(g), 1]));
    const { grew, shrank } = ratchetProblems(found, loadBaseline('duplicateLogic'));
    const fresh = groups.filter((g) => grew.includes(groupKey(g)));

    expect(
      fresh.map((g) => `${g.nodes} nodes: ${g.sites.map((s) => `${s.file}:${s.line} ${s.name}`).join('  ==  ')}`),
      'Duplicated logic across files. Fix the code: extract it into one shared module and import it from both places. baselines/duplicateLogic.json only holds old debt and may only be lowered.'
    ).toEqual([]);
    expect(shrank, 'These known duplicates are gone: delete them from baselines/duplicateLogic.json so the ratchet tightens.').toEqual([]);
  });

  describe('detector', () => {
    const body = (name: string, k: string) => `
      export function ${name}(items: Item[], ${k}: number): Total {
        let sum = 0;
        for (const item of items) {
          if (item.active && item.weight > ${k}) {
            sum += item.weight * item.count;
          } else if (item.pending) {
            sum -= Math.min(item.count, ${k});
          }
        }
        const rounded = Math.round(sum * 100) / 100;
        return { total: rounded, label: rounded > 0 ? 'gain' : 'loss' };
      }
    `;
    const parse = (code: string, file: string) => ({ path: file, sourceFile: parseSnippet(code, file) });
    const MIN = 30;

    it('flags two functions in different files that are identical modulo names, literals and types', () => {
      const a = parse(body('sumWeights', 'limit'), 'src/utils/a.ts');
      const b = parse(body('tallyLoad', 'cap').replace(/: Total/, ': Result').replace("'gain'", "'up'"), 'src/lib/b.ts');
      const groups = findDuplicateFunctions([a, b], MIN);
      expect(groups).toHaveLength(1);
      expect(groupKey(groups[0])).toBe('src/lib/b.ts#tallyLoad | src/utils/a.ts#sumWeights');
    });

    it('also matches an arrow-function copy and reports only the outermost duplicate', () => {
      const arrow = body('x', 'limit').replace('export function x(items: Item[], limit: number): Total {', 'export const totalOf = (items: Item[], limit: number): Total => {').replace(/}\s*$/, '};');
      const groups = findDuplicateFunctions([parse(body('sumWeights', 'limit'), 'src/a.ts'), parse(arrow, 'src/b.ts')], MIN);
      expect(groups.map(groupKey)).toEqual(['src/a.ts#sumWeights | src/b.ts#totalOf']);
    });

    it('does not flag structurally different functions, small ones, or repeats within one file', () => {
      const different = body('other', 'limit').replace('sum += item.weight * item.count;', 'sum += item.weight;\n log(sum);');
      expect(findDuplicateFunctions([parse(body('a', 'k'), 'src/a.ts'), parse(different, 'src/b.ts')], MIN)).toEqual([]);
      const tiny = 'export const f = (a: number) => a + 1;';
      expect(findDuplicateFunctions([parse(tiny, 'src/a.ts'), parse(tiny, 'src/b.ts')], MIN)).toEqual([]);
      const twice = body('one', 'k') + body('two', 'k');
      expect(findDuplicateFunctions([parse(twice, 'src/a.ts')], MIN)).toEqual([]);
    });
  });
});
