/// <reference types="node" />
/**
 * noDebugArtifacts.test.ts: committed source carries no debugging leftovers.
 * Flags console.log/debug/trace/info/dir/table/time/timeEnd/group/assert (and their count/groupEnd siblings),
 * `debugger`, and any global hung on window / globalThis (`window.x = ...`, `globalThis.x = ...`, not only `__x`):
 * a module-level global is either a debug handle or hidden shared state, and both belong in an import.
 * console.warn/error stay allowed: they report real faults. Tests and e2e files are exempt.
 *
 * Baseline: baselines/noDebugArtifacts.json, `{ "<path relative to src/>::<rule name>": <hits allowed> }`. An app carries old
 * debt there without editing this test (e.g. a global it genuinely installs). Counts may only be lowered.
 */
import { describe, it, expect } from 'vitest';
import path from 'path';
import { readDir, readText } from './sourceIndex';
import { loadBaseline, ratchetProblems } from './baselines';

const SRC_DIR = path.resolve(__dirname, '../..');

function sourceFiles(dir: string): string[] {
  return readDir(dir).flatMap((e) => {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === '__tests__' ? [] : sourceFiles(full);
    return /\.(ts|tsx)$/.test(e.name) && !/\.(test|spec)\.tsx?$/.test(e.name) ? [full] : [];
  });
}

const stripComments = (code: string) => code.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' ')).replace(/(^|[^:])\/\/.*$/gm, '$1');

const GLOBAL_WRITE = /\b(?:window|globalThis)\.[A-Za-z_$][\w$]*\s*=(?!=)/g;
const count = (c: string, re: RegExp) => [...c.matchAll(re)].length;

const RULES: [string, (code: string) => number][] = [
  ['console debug output', (c) => count(c, /\bconsole\.(log|debug|trace|info|dir|dirxml|table|time|timeEnd|timeLog|group|groupCollapsed|groupEnd|assert|count|countReset)\s*\(/g)],
  ['debugger statement', (c) => count(c, /^\s*debugger\s*;?\s*$/gm)],
  ['global written on window/globalThis', (c) => count(c, GLOBAL_WRITE)],
];

/** Hits per rule name in `code` (rules with no hit are left out). */
export function countDebugArtifacts(code: string): Record<string, number> {
  const clean = stripComments(code);
  const out: Record<string, number> = {};
  for (const [name, hits] of RULES) {
    const n = hits(clean);
    if (n > 0) out[name] = n;
  }
  return out;
}

export function findDebugArtifacts(code: string): string[] {
  return Object.keys(countDebugArtifacts(code));
}

describe('no debug artifacts in committed source', () => {
  it('has no console debug output, debugger or window/globalThis globals under src/ beyond the baseline', () => {
    const found: Record<string, number> = {};
    for (const f of sourceFiles(SRC_DIR)) {
      for (const [rule, n] of Object.entries(countDebugArtifacts(readText(f)))) {
        found[`${path.relative(SRC_DIR, f).replace(/\\/g, '/')}::${rule}`] = n;
      }
    }
    const { grew, shrank } = ratchetProblems(found, loadBaseline('noDebugArtifacts'));
    expect(
      grew.map((k) => `${k} (${found[k]} found)`),
      'Fix the code: remove the debug output, debugger or window/globalThis global. baselines/noDebugArtifacts.json only holds old debt and may only be lowered.',
    ).toEqual([]);
    expect(shrank, 'Debug leftovers were removed: lower or delete these entries in baselines/noDebugArtifacts.json (it may only shrink)').toEqual([]);
  });

  describe('detector', () => {
    it('flags each leftover', () => {
      expect(findDebugArtifacts("console.log('x');")).toEqual(['console debug output']);
      const methods = ['info', 'dir', 'table', 'time', 'timeEnd', 'group', 'assert'];
      expect(methods.map((m) => findDebugArtifacts(`console.${m}(x);`))).toEqual(methods.map(() => ['console debug output']));
      expect(findDebugArtifacts('function f() {\n  debugger;\n}')).toEqual(['debugger statement']);
      expect(findDebugArtifacts('window.__store = store;')).toEqual(['global written on window/globalThis']);
      expect(findDebugArtifacts('window.appStore = store;')).toEqual(['global written on window/globalThis']);
      expect(findDebugArtifacts('globalThis.bus = bus;')).toEqual(['global written on window/globalThis']);
    });
    it('counts every hit of a rule', () => {
      expect(countDebugArtifacts("console.log(1); console.info(2);\nwindow.a = 1; globalThis.b = 2; window.c = 3;")).toEqual({
        'console debug output': 2,
        'global written on window/globalThis': 3,
      });
    });
    it('ignores warn/error, commented-out text, comparisons and nested property writes', () => {
      expect(findDebugArtifacts("console.error('boom'); console.warn('w');")).toEqual([]);
      expect(findDebugArtifacts("// console.log('x')\n/* debugger; */\n// window.x = 1")).toEqual([]);
      expect(findDebugArtifacts('if (window.innerWidth == 3 || globalThis.x === y) {}')).toEqual([]);
      expect(findDebugArtifacts("window.location.hash = '#a'; window.scrollTo(0, 0); const w = window.innerWidth;")).toEqual([]);
      expect(findDebugArtifacts('const timer = setTimeout(f); performance.now(); logger.info(x);')).toEqual([]);
    });
  });
});
