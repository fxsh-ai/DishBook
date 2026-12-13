import { describe, it, expect } from 'vitest';
import path from 'node:path';
import ts from 'typescript';
import { readDir, parseFile } from './sourceIndex';
import { loadBaseline, ratchetProblems } from './baselines';

/**
 * Comments, UI copy and string literals describe what the code does, not how good it is. Words such as
 * "premium", "elegant" or "best practices" claim quality without saying anything a reader can check or a
 * test can hold the code to. Say the behavior instead ("fades in over 200ms", "keeps blur while it fades").
 *
 * Scope: comments, JSX text and string / template literals in non-test TS and TSX under src/. Identifiers are not
 * scanned and are never renamed for this rule.
 *
 * Known limits: a comment-looking run inside JSX text is not treated as a comment (JSX text is scanned as
 * text instead, so it is still covered); CSS comments are not scanned; only whole words match, so
 * "premiumize" is not flagged.
 *
 * Baseline: baselines/noQualityLabels.json, `{ "<file path>": <hit count> }`, old debt per file. It may only be lowered.
 */

const ROOT = path.resolve(__dirname, '../../..');

const QUALITY_LABEL = /\b(premium|apple[\s-]+(?:style|like)|best[\s-]+practices?|world[\s-]+class|enterprise[\s-]+grade|blazing|elegant)\b/i;

export interface QualityHit {
  line: number;
  label: string;
  where: 'comment' | 'text' | 'string';
}

/** Every quality label in the comments, JSX text and string literals of `sf`. */
export function findQualityLabels(sf: ts.SourceFile): QualityHit[] {
  const text = sf.text;
  const hits: QualityHit[] = [];
  const check = (value: string, pos: number, where: QualityHit['where']) => {
    const m = QUALITY_LABEL.exec(value);
    if (m) hits.push({ line: sf.getLineAndCharacterOfPosition(pos).line + 1, label: m[1]!.toLowerCase(), where });
  };
  const seenComments = new Set<number>();
  const comments = (ranges: ts.CommentRange[] | undefined) => {
    for (const r of ranges ?? []) {
      if (seenComments.has(r.pos)) continue;
      seenComments.add(r.pos);
      check(text.slice(r.pos, r.end), r.pos, 'comment');
    }
  };
  const visit = (n: ts.Node) => {
    if (n.kind !== ts.SyntaxKind.JsxText) {
      comments(ts.getLeadingCommentRanges(text, n.getFullStart()));
      comments(ts.getTrailingCommentRanges(text, n.end));
    }
    if (ts.isJsxText(n)) check(n.text, n.getStart(sf), 'text');
    else if (
      ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) ||
      ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n)
    ) check(n.text, n.getStart(sf), 'string');
    ts.forEachChild(n, visit);
  };
  visit(sf);
  comments(ts.getLeadingCommentRanges(text, sf.endOfFileToken.getFullStart()));
  return hits;
}

function sourceFiles(dir: string): string[] {
  return readDir(dir).flatMap((e) => {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === '__tests__' || e.name === 'node_modules' ? [] : sourceFiles(full);
    return /\.tsx?$/.test(e.name) && !/\.d\.ts$/.test(e.name) && !/\.(test|spec)\./.test(e.name) ? [full] : [];
  });
}

const parse = (code: string) => ts.createSourceFile('x.tsx', code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);

describe('no quality labels in comments, copy and strings', () => {
  it('detector flags each label in a comment, JSX text and a string', () => {
    expect(findQualityLabels(parse('// A premium feel\nconst a = 1;')).map((h) => h.where)).toEqual(['comment']);
    expect(findQualityLabels(parse('/** Elegant API */\nexport const a = 1;')).map((h) => h.label)).toEqual(['elegant']);
    expect(findQualityLabels(parse('const a = <p>World-class study tools</p>;')).map((h) => h.where)).toEqual(['text']);
    expect(findQualityLabels(parse("const a = 'Apple-style sheet';")).map((h) => h.label)).toEqual(['apple-style']);
    expect(findQualityLabels(parse('const a = `Blazing ${x} fast`;')).map((h) => h.label)).toEqual(['blazing']);
    expect(findQualityLabels(parse('const a = 1; // follows best practices'))).toHaveLength(1);
    expect(findQualityLabels(parse("const a = 'enterprise grade';"))).toHaveLength(1);
  });

  it('detector ignores identifiers, partial words and behavior descriptions', () => {
    expect(findQualityLabels(parse('const premiumPlan = 1; function elegantFn() {}'))).toEqual([]);
    expect(findQualityLabels(parse("// premiumize the data\nconst a = 'applesauce';"))).toEqual([]);
    expect(findQualityLabels(parse('// Fades in over 200ms and keeps the blur.\nconst a = 1;'))).toEqual([]);
  });

  it('src has no quality labels beyond the ratchet baseline', () => {
    const actual: Record<string, number> = {};
    const detail: string[] = [];
    for (const f of sourceFiles(path.join(ROOT, 'src'))) {
      const rel = path.relative(ROOT, f);
      const hits = findQualityLabels(parseFile(f, f));
      if (hits.length) actual[rel] = hits.length;
      for (const h of hits) detail.push(`${rel}:${h.line} "${h.label}" in ${h.where}`);
    }
    const { grew, shrank } = ratchetProblems(actual, loadBaseline('noQualityLabels'));
    expect(
      grew.map((f) => detail.filter((d) => d.startsWith(`${f}:`)).join('\n')),
      'Fix the code: describe the behavior instead of naming a quality. baselines/noQualityLabels.json only holds old debt and may only be lowered.',
    ).toEqual([]);
    expect(shrank, 'Hits were fixed: lower or delete these entries in baselines/noQualityLabels.json (it may only shrink)').toEqual([]);
  });
});

