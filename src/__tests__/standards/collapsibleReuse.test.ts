/// <reference types="node" />
/**
 * collapsibleReuse.test.ts: expandable content goes through the shared accordion, never a hand-rolled reveal.
 *
 * 1. In drawer / accordion / list / collapsible files, `{open && <div>...</div>}` (a condition naming open/expand/
 *    collapse/show) mounts the body on frame 0 with no height animation and no exit; use the shared accordion.
 * 2. Nowhere may an inline `gridTemplateRows` with a `0fr` track (the 0fr <-> 1fr reveal) re-implement the accordion.
 * 3. Nowhere may a collapsing child flip `overflow: open ? 'visible' : 'hidden'` (it overflows on frame 0 of the enter,
 *    so opening animates far less than closing).
 *
 * Per-app edits: change only the CONFIG block below.
 */
import { describe, it, expect } from 'vitest';
import ts from 'typescript';
import { getAllSourceFiles, parseSnippet, walkAst, getLineNumber, formatViolation } from './astHelper';

// ---------------------------------------------------------------- CONFIG (edit per app)
/** The shared expander every collapsible body must use. */
const SHARED_ACCORDION = 'Collapsible';
/** Files (relative path) that implement the shared expander and are exempt. */
const IMPLEMENTATION_FILES = ['src/components/navigation/Collapsible.tsx'];
/** A file is a collapsible host when its path matches this (rule 1 only applies there). */
const COLLAPSIBLE_FILE = /drawer|accordion|list|collapsible|expand|disclosure/i;
/** A `cond && <el>` condition is an open-state toggle when its text matches this. */
const OPEN_CONDITION = /open|expand|collaps|show/i;
/** Container tags that, rendered behind an open-state condition, are a hand-rolled body. */
const BODY_TAGS = new Set(['div', 'ul', 'ol', 'section', 'dl']);
/** Files (relative path) allowed an exception, with the reason. */
const EXEMPT: Record<string, string> = {};
// ----------------------------------------------------------------

function unwrap(expr: ts.Expression): ts.Expression {
  return ts.isParenthesizedExpression(expr) ? unwrap(expr.expression) : expr;
}

function jsxTag(node: ts.Expression, sf: ts.SourceFile): string | null {
  if (ts.isJsxElement(node)) return node.openingElement.tagName.getText(sf);
  if (ts.isJsxSelfClosingElement(node)) return node.tagName.getText(sf);
  if (ts.isJsxFragment(node)) return '';
  return null;
}

function styleProps(node: ts.JsxOpeningLikeElement, sf: ts.SourceFile): Map<string, ts.Expression> {
  const out = new Map<string, ts.Expression>();
  for (const attr of node.attributes.properties) {
    if (!ts.isJsxAttribute(attr) || attr.name.getText(sf) !== 'style') continue;
    const expr = attr.initializer && ts.isJsxExpression(attr.initializer) ? attr.initializer.expression : undefined;
    if (!expr || !ts.isObjectLiteralExpression(expr)) continue;
    for (const p of expr.properties) if (ts.isPropertyAssignment(p)) out.set(p.name.getText(sf).replace(/['"]/g, ''), p.initializer);
  }
  return out;
}

/** Rule 1: `{open && <div>}` style bodies in collapsible host files. */
export function findConditionalBodies(sf: ts.SourceFile, file: string): string[] {
  if (!COLLAPSIBLE_FILE.test(file)) return [];
  const out: string[] = [];
  walkAst(sf, (node) => {
    if (!ts.isJsxExpression(node) || !node.expression) return;
    const expr = unwrap(node.expression);
    if (!ts.isBinaryExpression(expr) || expr.operatorToken.kind !== ts.SyntaxKind.AmpersandAmpersandToken) return;
    const tag = jsxTag(unwrap(expr.right), sf);
    if (tag === null || (tag !== '' && !BODY_TAGS.has(tag.toLowerCase()))) return;
    const cond = expr.left.getText(sf);
    if (!OPEN_CONDITION.test(cond)) return;
    out.push(formatViolation(file, getLineNumber(sf, node), `{${cond} && <${tag || '>'}...>} mounts on frame 0; use <${SHARED_ACCORDION} open={${cond}}>`));
  });
  return out;
}

/** Rules 2 and 3: inline grid-row reveal wrappers and asymmetric overflow flips, anywhere. */
export function findHandRolledReveals(sf: ts.SourceFile, file: string): string[] {
  const out: string[] = [];
  walkAst(sf, (node) => {
    if (!ts.isJsxOpeningElement(node) && !ts.isJsxSelfClosingElement(node)) return;
    const props = styleProps(node, sf);
    const rows = props.get('gridTemplateRows')?.getText(sf) ?? '';
    if (/\b0fr\b/.test(rows)) {
      out.push(formatViolation(file, getLineNumber(sf, node), `inline gridTemplateRows reveal (${rows}); use <${SHARED_ACCORDION}>`));
    }
    const overflow = props.get('overflow');
    if (overflow && ts.isConditionalExpression(unwrap(overflow))) {
      const text = overflow.getText(sf);
      if (/visible/.test(text) && /hidden/.test(text)) {
        out.push(formatViolation(file, getLineNumber(sf, node), `overflow flips visible/hidden with state (${text}); use <${SHARED_ACCORDION}>`));
      }
    }
  });
  return out;
}

function scan(sf: ts.SourceFile, file: string): string[] {
  return [...findConditionalBodies(sf, file), ...findHandRolledReveals(sf, file)];
}

const sources = () => getAllSourceFiles().filter((f) => !IMPLEMENTATION_FILES.includes(f.relativePath));

describe('Collapsible reuse: production source', () => {
  it(`the shared ${SHARED_ACCORDION} exists`, () => {
    const impl = getAllSourceFiles().filter((f) => IMPLEMENTATION_FILES.includes(f.relativePath));
    expect(impl.map((f) => f.relativePath)).toEqual(IMPLEMENTATION_FILES);
    expect(impl.some((f) => f.content.includes(`function ${SHARED_ACCORDION}`))).toBe(true);
  });

  it('no hand-rolled collapsible body or reveal wrapper', () => {
    const violations = sources()
      .filter((f) => !(f.relativePath in EXEMPT))
      .flatMap((f) => scan(f.sourceFile, f.relativePath));
    expect(violations).toEqual([]);
  });

  it('no stale EXEMPT entry', () => {
    const stale = Object.keys(EXEMPT).filter((rel) => {
      const f = sources().find((s) => s.relativePath === rel);
      return !f || scan(f.sourceFile, rel).length === 0;
    });
    expect(stale, 'remove these EXEMPT entries').toEqual([]);
  });
});

describe('Collapsible reuse: detectors fail on bad input (test-the-tests)', () => {
  it('flags {isExpanded && <div>} in a drawer file, and fragments and lists too', () => {
    const sf = parseSnippet(`export function D({ isExpanded, open }) {
      return <div>
        {isExpanded && (<div className="body"><p>x</p></div>)}
        {open && <><p>y</p></>}
        {showDetails && <ul><li>z</li></ul>}
      </div>;
    }`, 'FilterDrawer.tsx');
    const v = findConditionalBodies(sf, 'src/components/FilterDrawer.tsx');
    expect(v).toHaveLength(3);
    expect(v[0]).toContain(`<${SHARED_ACCORDION} open={isExpanded}>`);
  });

  it('passes the shared accordion, non-open conditions, components, and non-collapsible files', () => {
    const ok = parseSnippet(`export function D({ isExpanded, hasError }) {
      return <div>
        <${SHARED_ACCORDION} open={isExpanded}><div>x</div></${SHARED_ACCORDION}>
        {hasError && <div role="alert">e</div>}
        {isExpanded && <Badge />}
      </div>;
    }`, 'FilterDrawer.tsx');
    expect(findConditionalBodies(ok, 'src/components/FilterDrawer.tsx')).toEqual([]);
    const elsewhere = parseSnippet(`export const P = ({ open }) => <div>{open && <div>x</div>}</div>;`, 'Profile.tsx');
    expect(findConditionalBodies(elsewhere, 'src/pages/Profile.tsx')).toEqual([]);
  });

  it('flags inline grid-row reveals and overflow flips anywhere, and passes static styles', () => {
    const bad = parseSnippet(`export const R = ({ open }) => (
      <div style={{ display: 'grid', gridTemplateRows: open ? '1fr' : '0fr' }}>
        <div style={{ minHeight: 0, overflow: open ? 'visible' : 'hidden' }}>x</div>
      </div>);`, 'Panel.tsx');
    expect(findHandRolledReveals(bad, 'src/Panel.tsx')).toHaveLength(2);
    const good = parseSnippet(`export const R = () => <div style={{ display: 'grid', gridTemplateRows: '1fr 1fr', overflow: 'hidden' }} />;`, 'Panel.tsx');
    expect(findHandRolledReveals(good, 'src/Panel.tsx')).toEqual([]);
  });
});
