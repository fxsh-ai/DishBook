import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { readDir, readText } from './sourceIndex';

/**
 * Emoji and decorative dingbats (sparkles, rockets, stars, check and cross marks) read as generated filler.
 * The app's iconography is Phosphor through AppIcon; status is words or a drawn shape. Maths symbols and
 * arrows are not covered. Tests are excluded so a fixture may name a glyph.
 */

const ROOT = path.resolve(__dirname, '../../..');
const DINGBATS = '\\u2713-\\u2718\\u2728\\u2733\\u2734\\u2744\\u2747\\u274C\\u274E\\u2753-\\u2755\\u2757\\u2763\\u2764\\u2795-\\u2797';
const SLOP = new RegExp(`[${DINGBATS}]|(?![\\u00A9\\u00AE\\u2122])\\p{Extended_Pictographic}`, 'u');

export function findGlyphSlop(text: string): Array<{ line: number; glyph: string }> {
  const out: Array<{ line: number; glyph: string }> = [];
  text.split('\n').forEach((lineText, i) => {
    const m = SLOP.exec(lineText);
    if (m) out.push({ line: i + 1, glyph: m[0] });
  });
  return out;
}

function sourceFiles(dir: string): string[] {
  return readDir(dir).flatMap((e) => {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === '__tests__' || e.name === 'node_modules' ? [] : sourceFiles(full);
    return /\.(tsx?|css|html)$/.test(e.name) ? [full] : [];
  });
}

describe('no emoji or decorative glyphs in shipped source', () => {
  it('detector flags sparkles, rockets, stars, check and cross marks', () => {
    for (const glyph of ['✨', '🚀', '⭐', '✓', '✕', '❌', '⚠️', '🎉']) {
      expect(findGlyphSlop(`label: 'Hi ${glyph}'`)).toHaveLength(1);
    }
  });

  it('detector leaves maths, arrows and plain text alone', () => {
    expect(findGlyphSlop("N₂(g) ⇌ 2NH₃(g) → x ≥ 1 © 2026 • item")).toEqual([]);
  });

  it('src and index.html contain none', () => {
    const indexHtml = path.join(ROOT, 'index.html');
    const files = [...sourceFiles(path.join(ROOT, 'src')), ...(fs.existsSync(indexHtml) ? [indexHtml] : [])];
    const violations = files.flatMap((f) =>
      findGlyphSlop(readText(f)).map((v) => `${path.relative(ROOT, f)}:${v.line} ${v.glyph}`),
    );
    expect(violations).toEqual([]);
  });
});

const SLOP_COPY = /unlock your potential|supercharge|elevate your|let['\u2019]s dive in|seamless/i;

/** Line numbers of string literals / JSX text (not comments) that contain generic AI-marketing phrases. */
export function findSlopCopy(source: string, fileName = 'x.tsx'): number[] {
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const lines: number[] = [];
  const visit = (n: ts.Node) => {
    if (
      (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isTemplateHead(n) ||
        ts.isTemplateMiddle(n) || ts.isTemplateTail(n) || ts.isJsxText(n)) &&
      SLOP_COPY.test(n.text)
    ) {
      lines.push(sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return lines;
}

describe('no generic AI-marketing phrases in UI copy', () => {
  it('detector flags string and JSX copy but ignores comments', () => {
    expect(findSlopCopy("const a = 'Supercharge your notes';")).toEqual([1]);
    expect(findSlopCopy('const a = <p>A seamless way to study</p>;')).toEqual([1]);
    expect(findSlopCopy("// seamless\nconst a = 1;")).toEqual([]);
  });

  it('src contains none', () => {
    const violations = sourceFiles(path.join(ROOT, 'src'))
      .filter((f) => /\.tsx?$/.test(f))
      .flatMap((f) => findSlopCopy(readText(f), f).map((l) => `${path.relative(ROOT, f)}:${l}`));
    expect(violations).toEqual([]);
  });
});
