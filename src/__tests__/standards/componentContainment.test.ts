/// <reference types="node" />
/**
 * componentContainment.test.ts: vanilla-CSS setup and modal hygiene.
 *
 * 1. No Tailwind directives (@tailwind, @apply, @theme) in any stylesheet.
 * 2. No Tailwind plugin in the PostCSS/Vite/Tailwind config files.
 * 3. No modal renders a redundant inline "Cancel" button (the modal already has a close control).
 *
 * Not ported: "modals compose the base Modal primitive". The kit has no Modal yet; when an app adds
 * components/modals/Modal.tsx, add a block that requires every sibling modal to import it.
 *
 * Per-app edits: change only the CONFIG block below.
 */
import { describe, it, expect } from 'vitest';
import ts from 'typescript';
import fs from 'fs';
import path from 'path';
import { walkAst, getLineNumber, formatViolation, parseSnippet } from './astHelper';
import { readDir, readText } from './sourceIndex';

// ---------------------------------------------------------------- CONFIG (edit per app)
const FRONTEND_ROOT = path.resolve(__dirname, '../../..');
const SRC_DIR = path.join(FRONTEND_ROOT, 'src');
const STYLES_DIR = path.join(SRC_DIR, 'styles');
/** Framework at-rules that do not belong in a vanilla-CSS setup. */
const FORBIDDEN_DIRECTIVES = ['tailwind', 'apply', 'theme'];
/** Config files (relative to the frontend root) that must not reference Tailwind; absent files are fine. */
const CONFIG_FILES = ['postcss.config.js', 'postcss.config.cjs', 'postcss.config.mjs', 'vite.config.ts', 'vite.config.js', 'vite.config.mjs'];
const FORBIDDEN_CONFIG_STRINGS = ['tailwindcss', '@tailwindcss/postcss', '@tailwindcss/vite'];
/** Files that must not exist at all. */
const FORBIDDEN_CONFIG_FILES = ['tailwind.config.js', 'tailwind.config.ts', 'tailwind.config.cjs', 'tailwind.config.mjs'];
/** Directories (relative to src) whose components are modals; scanned for a redundant Cancel button. */
const MODAL_DIRS = ['components/modals'];
// ----------------------------------------------------------------

export function scanCssForForbiddenDirectives(css: string, fileName: string, directives: string[] = FORBIDDEN_DIRECTIVES): string[] {
  const re = new RegExp(`@(?:${directives.join('|')})\\b`, 'i');
  const out: string[] = [];
  css.split('\n').forEach((line, i) => {
    if (re.test(line.trim())) out.push(`${fileName}:${i + 1} - forbidden framework directive "${line.trim()}" in vanilla CSS`);
  });
  return out;
}

export function findRedundantCancelButtons(sourceFile: ts.SourceFile, file: string): string[] {
  const violations: string[] = [];
  walkAst(sourceFile, (node) => {
    if (!ts.isJsxElement(node)) return;
    if (node.openingElement.tagName.getText(sourceFile) !== 'button') return;
    if (/>\s*Cancel\s*</i.test(node.getText(sourceFile))) {
      violations.push(formatViolation(file, getLineNumber(sourceFile, node), 'redundant Cancel button; the modal already has a close control'));
    }
  });
  return violations;
}

export function findTailwindReferences(configText: string, needles: string[] = FORBIDDEN_CONFIG_STRINGS): string[] {
  return needles.filter((n) => configText.includes(n));
}

function walk(dir: string, ext: string[], out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  for (const entry of readDir(dir)) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, ext, out);
    else if (ext.some((e) => entry.name.endsWith(e))) out.push(full);
  }
  return out;
}

describe('Containment: vanilla CSS', () => {
  it('no stylesheet contains @tailwind, @apply or @theme', () => {
    const files = walk(STYLES_DIR, ['.css']);
    expect(files.length).toBeGreaterThan(0);
    const violations = files.flatMap((f) => scanCssForForbiddenDirectives(readText(f), path.relative(SRC_DIR, f)));
    expect(violations).toEqual([]);
  });

  it.each(CONFIG_FILES)('%s references no Tailwind plugin', (name) => {
    const file = path.join(FRONTEND_ROOT, name);
    const text = fs.existsSync(file) ? readText(file) : '';
    expect(findTailwindReferences(text)).toEqual([]);
  });

  it('no Tailwind config file exists', () => {
    expect(FORBIDDEN_CONFIG_FILES.filter((n) => fs.existsSync(path.join(FRONTEND_ROOT, n)))).toEqual([]);
  });
});

describe('Containment: modals', () => {
  it('no modal renders a redundant inline Cancel button', () => {
    const files = MODAL_DIRS.flatMap((d) => walk(path.join(SRC_DIR, d), ['.tsx']));
    const violations = files.flatMap((f) => {
      const text = readText(f);
      return findRedundantCancelButtons(parseSnippet(text, f), path.relative(SRC_DIR, f));
    });
    expect(violations).toEqual([]);
  });
});

describe('Containment: detectors fail on bad input (test-the-tests)', () => {
  it('flags framework directives and passes plain CSS', () => {
    const v = scanCssForForbiddenDirectives('@tailwind base;\n.a { @apply font-bold; }\n@theme { --x: 1; }', 'bad.css');
    expect(v).toHaveLength(3);
    expect(scanCssForForbiddenDirectives('@import "a.css";\n@media (min-width: 1px) { .a { color: red; } }', 'ok.css')).toEqual([]);
  });

  it('flags a redundant Cancel button, with or without padding spaces', () => {
    const bad = parseSnippet(`export const M = () => <div><button onClick={f}>Cancel</button><button> Cancel </button></div>;`, 'M.tsx');
    expect(findRedundantCancelButtons(bad, 'M.tsx')).toHaveLength(2);
    const good = parseSnippet(`export const M = () => <div><button onClick={f}>Confirm</button></div>;`, 'M.tsx');
    expect(findRedundantCancelButtons(good, 'M.tsx')).toEqual([]);
  });

  it('flags Tailwind in a config file', () => {
    expect(findTailwindReferences(`export default { plugins: { '@tailwindcss/postcss': {} } }`)).not.toEqual([]);
    expect(findTailwindReferences(`export default { plugins: { autoprefixer: {} } }`)).toEqual([]);
  });
});
