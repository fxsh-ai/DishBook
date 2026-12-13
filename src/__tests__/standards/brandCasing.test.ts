import { describe, it, expect } from 'vitest';
import * as ts from 'typescript';
import path from 'path';
import { readDir, readText } from './sourceIndex';

/**
 * PER-APP CONFIG: edit when forking the kit into an app.
 *  - BRAND: the canonical lowercase brand name used in user-facing copy.
 *  - BRAND_ALIASES: extra lowercase spellings that must also keep canonical casing (e.g. a common typo of the brand).
 * Any other casing of these words in JSX text / string literals is a violation.
 */
export const BRAND = 'appkit';
export const BRAND_ALIASES: string[] = [];

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const BRAND_REGEX_SOURCE = `\\b(${[BRAND, ...BRAND_ALIASES].map(escapeRegex).join('|')})\\b`;
const CANONICAL = new Set([BRAND, ...BRAND_ALIASES]);

function getFiles(dir: string, extension: string[]): string[] {
  let results: string[] = [];
  const list = readDir(dir);
  for (const file of list) {
    if (file.isDirectory()) {
      if (file.name !== 'node_modules' && file.name !== '__tests__') {
        results = results.concat(getFiles(path.join(dir, file.name), extension));
      }
    } else if (extension.some((ext) => file.name.endsWith(ext))) {
      results.push(path.join(dir, file.name));
    }
  }
  return results;
}

export const findViolations = (sourceFile: ts.SourceFile): string[] => {
  const violations: string[] = [];

  const checkText = (text: string, node: ts.Node) => {
    const regex = new RegExp(BRAND_REGEX_SOURCE, 'gi');
    let match;
    while ((match = regex.exec(text)) !== null) {
      if (!CANONICAL.has(match[0])) {
        const { line, character } = sourceFile.getLineAndCharacterOfPosition(node.getStart());
        violations.push(
          `${sourceFile.fileName}:${line + 1}:${character + 1} - Found incorrectly cased '${match[0]}' instead of '${match[0].toLowerCase()}'`
        );
      }
    }
  };

  const visit = (node: ts.Node) => {
    if (ts.isJsxText(node)) {
      checkText(node.text, node);
    } else if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      if (!(node.parent && ts.isImportDeclaration(node.parent))) checkText(node.text, node);
    } else if (ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) {
      checkText(node.text, node);
    }
    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  return violations;
};

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

describe('Brand Casing Standards', () => {
  it(`enforces lowercase "${BRAND}" in all user-facing copy`, () => {
    const srcDir = path.resolve(__dirname, '../../../src');
    const allViolations: string[] = [];

    for (const file of getFiles(srcDir, ['.ts', '.tsx'])) {
      const sourceCode = readText(file);
      const sourceFile = ts.createSourceFile(file, sourceCode, ts.ScriptTarget.Latest, true);
      allViolations.push(...findViolations(sourceFile));
    }

    expect(allViolations).toEqual([]);
  });

  it('test-the-tests: flags wrongly cased brand in JSX text, attributes, and template strings', () => {
    const adversarialCode = `
      const App = () => (
        <div title="${cap(BRAND)} App">
          <p>Welcome to ${BRAND.toUpperCase()}!</p>
          <p>The ${BRAND} app is cool, but ${cap(BRAND)} is better.</p>
          <input placeholder={\`Search ${cap(BRAND)}...\`} />
        </div>
      );
    `;
    const sourceFile = ts.createSourceFile('adversarial.tsx', adversarialCode, ts.ScriptTarget.Latest, true);
    const violations = findViolations(sourceFile);

    expect(violations.length).toBe(4);
    expect(violations[0]).toContain(`Found incorrectly cased '${cap(BRAND)}'`);
    expect(violations[1]).toContain(`Found incorrectly cased '${BRAND.toUpperCase()}'`);
  });

  it('test-the-tests: accepts canonical lowercase brand and ignores import specifiers', () => {
    const code = `import x from './${cap(BRAND)}';\nconst a = <p>${BRAND} rocks</p>;`;
    const sourceFile = ts.createSourceFile('ok.tsx', code, ts.ScriptTarget.Latest, true);
    expect(findViolations(sourceFile)).toEqual([]);
  });
});
