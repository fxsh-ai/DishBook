import { describe, it, expect } from 'vitest';
import path from 'node:path';
import ts from 'typescript';
import { readDir, parseFile } from './sourceIndex';
import { loadBaseline, ratchetProblems } from './baselines';

/**
 * Names say what a thing is in the domain, not how fancy or how final it is. Three shapes are rejected:
 *   - a first word of Enhanced, Smart or Better   (EnhancedList, smartSearch, BetterCard)
 *   - a last word of Util(s), Helper(s) or Manager (dateUtils, FormHelper, ModalManager)
 *   - a last word of New, Final, Temp, Old or V<number> after another word (CardNew, listFinal, cardV2)
 *
 * Scope: declared functions, classes, components, hooks, consts, types, interfaces and enums, plus file
 * basenames, in non-test TS and TSX under src/.
 *
 * Matching is by word, split on camelCase / PascalCase / snake_case / digit boundaries, so `renew`, `Holder`,
 * `smartphone` and `Newsletter` are fine (one word each, none equal to a listed word).
 * Known limits: a leading `use` is skipped (so `useSmartSearch` is rejected); only declared names are read, not properties, parameters or destructured bindings; a
 * lone suffix word (`New`, `Old`) is not a suffix and passes, while a lone `Utils` or `Smart` still matches;
 * acronym runs split greedily (`HTMLHelper` -> HTML, Helper); `.d.ts` files are skipped.
 *
 * Baseline: baselines/domainNaming.json, `{ "<file>" | "<file>::<name>": 1 }`, old names an app keeps. It may only be lowered.
 */

const ROOT = path.resolve(__dirname, '../../..');

const PREFIX_WORDS = new Set(['enhanced', 'smart', 'better']);
const ROLE_WORDS = new Set(['util', 'utils', 'helper', 'helpers', 'manager']);
const STATE_WORDS = new Set(['new', 'final', 'temp', 'old']);

export function splitWords(name: string): string[] {
  return name.match(/[A-Z]+(?![a-z])|[A-Z]?[a-z]+|\d+/g) ?? [];
}

/** Why `name` is rejected, or null when it is fine. */
export function badNameReason(name: string): string | null {
  const all = splitWords(name).map((w) => w.toLowerCase());
  // A hook's `use` is a marker, not part of its name: useSmartSearch starts with Smart.
  const words = all[0] === 'use' && all.length > 1 ? all.slice(1) : all;
  const first = words[0];
  const last = words[words.length - 1];
  if (first && PREFIX_WORDS.has(first)) return `starts with "${first}"`;
  if (last && ROLE_WORDS.has(last)) return `ends with "${last}"`;
  if (words.length >= 2 && last && STATE_WORDS.has(last)) return `ends with "${last}"`;
  if (words.length >= 3 && /^\d+$/.test(last ?? '') && words[words.length - 2] === 'v') return 'ends with a version suffix';
  return null;
}

export interface NameHit { name: string; line: number; reason: string }

/** Every declared name in `sf` that badNameReason rejects. */
export function findBadNames(sf: ts.SourceFile): NameHit[] {
  const hits: NameHit[] = [];
  const check = (id: ts.Identifier | undefined) => {
    if (!id) return;
    const reason = badNameReason(id.text);
    if (reason) hits.push({ name: id.text, line: sf.getLineAndCharacterOfPosition(id.getStart(sf)).line + 1, reason });
  };
  const visit = (n: ts.Node) => {
    if (
      ts.isFunctionDeclaration(n) || ts.isClassDeclaration(n) || ts.isTypeAliasDeclaration(n) ||
      ts.isInterfaceDeclaration(n) || ts.isEnumDeclaration(n)
    ) check(n.name);
    else if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name)) check(n.name);
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return hits;
}

/** The basename of a source file without its extension(s), checked like a declared name. */
export function badFileReason(file: string): string | null {
  return badNameReason(path.basename(file).replace(/(\.d)?\.[cm]?[jt]sx?$/, '').replace(/\.[a-z]+$/, ''));
}

function sourceFiles(dir: string): string[] {
  return readDir(dir).flatMap((e) => {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === '__tests__' || e.name === 'node_modules' ? [] : sourceFiles(full);
    return /\.tsx?$/.test(e.name) && !/\.d\.ts$/.test(e.name) && !/\.(test|spec)\./.test(e.name) ? [full] : [];
  });
}

const parse = (code: string) => ts.createSourceFile('x.tsx', code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);

describe('domain naming', () => {
  it('rejects the vague prefixes, role suffixes and state suffixes', () => {
    const bads = ['EnhancedList', 'smartSearch', 'BetterCard', 'dateUtils', 'Utils', 'FormHelper', 'helpers', 'ModalManager', 'CardNew', 'listFinal', 'tempOld', 'cardV2', 'CARD_V12', 'MAX_TEMP', 'HTMLHelper'];
    expect(bads.filter((n) => badNameReason(n) === null), 'names that should be rejected').toEqual([]);
  });

  it('accepts names that only contain those letters', () => {
    const oks = ['renew', 'Holder', 'smartphone', 'Newsletter', 'Newest', 'Folder', 'Manage', 'bestFit', 'Old', 'New', 'useOldest', 'V2', 'Betterment', 'HelperText2Go', 'utilsLike'];
    expect(oks.filter((n) => badNameReason(n) !== null), 'names that should pass').toEqual([]);
  });

  it('finds declared functions, classes, consts, types and enums, and skips properties and parameters', () => {
    const sf = parse(`
      export function useSmartSearch() {}
      class DataManager {}
      const tabsNew = 1;
      type CardV2 = {};
      interface FormHelper {}
      enum StateOld { A }
      const ok = { enhancedThing: 1 };
      function fine(smartArg: number) { return smartArg; }
    `);
    expect(findBadNames(sf).map((h) => h.name)).toEqual(['useSmartSearch', 'DataManager', 'tabsNew', 'CardV2', 'FormHelper', 'StateOld']);
  });

  it('checks file basenames', () => {
    expect(badFileReason('/x/src/lib/dateUtils.ts')).not.toBeNull();
    expect(badFileReason('/x/src/components/EnhancedCard.tsx')).not.toBeNull();
    expect(badFileReason('/x/src/components/Card.tsx')).toBeNull();
    expect(badFileReason('/x/src/utils/squircleRuntime.ts')).toBeNull();
  });

  it('src names stay within the ratchet baseline', () => {
    const found: Record<string, number> = {};
    for (const f of sourceFiles(path.join(ROOT, 'src'))) {
      const rel = path.relative(ROOT, f);
      if (badFileReason(f)) found[rel] = 1;
      for (const h of findBadNames(parseFile(f, f))) found[`${rel}::${h.name}`] = 1;
    }
    const { grew, shrank } = ratchetProblems(found, loadBaseline('domainNaming'));
    expect(grew, 'Fix the code: rename to the domain concept. baselines/domainNaming.json only holds old names and may only be lowered.').toEqual([]);
    expect(shrank, 'Renamed already: delete these entries from baselines/domainNaming.json (it may only shrink)').toEqual([]);
  });
});
