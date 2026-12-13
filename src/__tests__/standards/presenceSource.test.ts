/// <reference types="node" />
/**
 * presenceSource.test.ts: cheap static guard for reactive presence.
 *
 * A surface that mounts and unmounts on a condition must animate in and out. This flags, per file:
 *  - `{cond && <Surface />}` / `{cond ? <Surface /> : null}` where the element is a surface or overlay
 *    and no ancestor in the same file is a presence wrapper;
 *  - components that `return null` based on the current page / startup state.
 *
 * KNOWN_UNANIMATED is a ratchet: a per-file count of findings that predate the guard. It may only shrink;
 * a new finding fails, and so does a count that is now too high.
 *
 * Per-app edits: change only the CONFIG block below.
 */
import { describe, it, expect } from 'vitest';
import ts from 'typescript';
import { getAllSourceFiles, parseSnippet, walkAst, getLineNumber } from './astHelper';

// ---------------------------------------------------------------- CONFIG (edit per app)
/** Components that animate their children in and out; a conditional surface inside one is fine. */
const PRESENCE_WRAPPERS = new Set([
  'AnimatePresence', 'Presence', 'Collapsible', 'BlurCrossfade',
  'Entrance', 'WaterfallEntrance',
]);
/** Components that are a surface or overlay by themselves. Add the app's cards, modals, drawers. */
const SURFACE_TAGS = new Set(['GlassCard', 'PressableCard', 'Container', 'Modal']);
const OVERLAY_ROLES = new Set(['dialog', 'menu', 'listbox', 'alert', 'status', 'tooltip']);
const OVERLAY_CLASS = /(popup|popover|dropdown|menu|banner|toast|sheet|overlay|drawer|notice)/i;
/** An `if (<this>) return null` is a page-gated unmount. Edit to the app's routing/startup state names. */
const PAGE_CONDITION = /currentPage|APP_PAGE|previewMode/;
/** Per-file count of findings that existed when the guard was added (relative to the frontend root). Never raise a number. */
const KNOWN_UNANIMATED: Record<string, number> = {};
// ----------------------------------------------------------------

export interface PresenceFinding {
  line: number;
  kind: 'conditional-surface' | 'return-null-by-page';
  detail: string;
}

type Jsx = ts.JsxElement | ts.JsxSelfClosingElement;

const tagNameOf = (el: Jsx) => (ts.isJsxElement(el) ? el.openingElement.tagName : el.tagName).getText();
const attrsOf = (el: Jsx) => (ts.isJsxElement(el) ? el.openingElement.attributes : el.attributes).properties;

function unwrap(node: ts.Expression): ts.Expression {
  let cur = node;
  while (ts.isParenthesizedExpression(cur)) cur = cur.expression;
  return cur;
}

function isSurface(el: Jsx): boolean {
  const tag = tagNameOf(el);
  if (PRESENCE_WRAPPERS.has(tag)) return false;
  if (SURFACE_TAGS.has(tag)) return true;
  for (const attr of attrsOf(el)) {
    if (!ts.isJsxAttribute(attr) || !attr.initializer) continue;
    const name = attr.name.getText();
    const text = attr.initializer.getText();
    if (name === 'role' && [...OVERLAY_ROLES].some((r) => text.includes(`'${r}'`) || text.includes(`"${r}"`))) return true;
    // BEM children (`kit-banner__title`) are parts inside a surface, not the surface itself.
    if (name === 'className' && text.split(/[\s'"`{}]+/).some((t) => !t.includes('__') && OVERLAY_CLASS.test(t))) return true;
    if (name === 'style' && /position:\s*['"](absolute|fixed)['"]/.test(text)) return true;
  }
  return false;
}

function hasPresenceAncestor(node: ts.Node): boolean {
  for (let p = node.parent; p; p = p.parent) {
    if ((ts.isJsxElement(p) || ts.isJsxSelfClosingElement(p)) && PRESENCE_WRAPPERS.has(tagNameOf(p))) return true;
  }
  return false;
}

function jsxOf(node: ts.Expression): Jsx | null {
  const e = unwrap(node);
  return ts.isJsxElement(e) || ts.isJsxSelfClosingElement(e) ? e : null;
}

export function findUnanimatedPresence(sourceFile: ts.SourceFile): PresenceFinding[] {
  const out: PresenceFinding[] = [];
  walkAst(sourceFile, (node) => {
    if (ts.isJsxExpression(node) && node.expression) {
      const expr = unwrap(node.expression);
      let mounted: Jsx | null = null;
      if (ts.isBinaryExpression(expr) && expr.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
        mounted = jsxOf(expr.right);
      } else if (ts.isConditionalExpression(expr)) {
        const whenTrue = unwrap(expr.whenTrue);
        const whenFalse = unwrap(expr.whenFalse);
        if (whenFalse.kind === ts.SyntaxKind.NullKeyword) mounted = jsxOf(whenTrue);
        else if (whenTrue.kind === ts.SyntaxKind.NullKeyword) mounted = jsxOf(whenFalse);
      }
      if (mounted && isSurface(mounted) && !hasPresenceAncestor(node)) {
        out.push({ line: getLineNumber(sourceFile, node), kind: 'conditional-surface', detail: tagNameOf(mounted) });
      }
    }
    if (ts.isIfStatement(node) && PAGE_CONDITION.test(node.expression.getText())) {
      const then = ts.isBlock(node.thenStatement) ? node.thenStatement.statements[0] : node.thenStatement;
      if (then && ts.isReturnStatement(then) && then.expression?.kind === ts.SyntaxKind.NullKeyword) {
        out.push({ line: getLineNumber(sourceFile, node), kind: 'return-null-by-page', detail: node.expression.getText() });
      }
    }
  });
  return out;
}

describe('presence source guard: detector (test-the-tests)', () => {
  const find = (code: string) => findUnanimatedPresence(parseSnippet(code));

  it('flags a conditional surface without a presence wrapper', () => {
    expect(find('const A = () => <div>{open && <GlassCard>x</GlassCard>}</div>;').map((f) => f.detail)).toEqual(['GlassCard']);
    expect(find('const A = () => <div>{open ? <div role="menu" /> : null}</div>;')).toHaveLength(1);
    expect(find('const A = () => <div>{open ? null : <Modal />}</div>;')).toHaveLength(1);
    expect(find('const A = () => <div>{open && <div style={{ position: "fixed" }} />}</div>;')).toHaveLength(1);
    expect(find('const A = () => <div>{open && <div className="toast-row" />}</div>;')).toHaveLength(1);
  });

  it('accepts a conditional surface inside a presence wrapper, and plain content', () => {
    expect(find('const A = () => <AnimatePresence>{open && <GlassCard>x</GlassCard>}</AnimatePresence>;')).toEqual([]);
    expect(find('const A = () => <Collapsible open={o}>{o && <Container>x</Container>}</Collapsible>;')).toEqual([]);
    expect(find('const A = () => <div>{open && <span>text</span>}</div>;')).toEqual([]);
  });

  it('flags components that return null by page, not by data', () => {
    expect(find('function A() { if (currentPage === APP_PAGE.TUTOR) return null; return <div />; }').map((f) => f.kind)).toEqual(['return-null-by-page']);
    expect(find('function A() { if (!items.length) return null; return <div />; }')).toEqual([]);
  });
});

describe('presence source guard: kit source', () => {
  it('has no new un-animated conditional surfaces, and the known list only shrinks', () => {
    const counts: Record<string, number> = {};
    for (const file of getAllSourceFiles()) {
      const found = findUnanimatedPresence(file.sourceFile);
      if (found.length) counts[file.relativePath] = found.length;
    }
    const grew = Object.entries(counts)
      .filter(([f, n]) => n > (KNOWN_UNANIMATED[f] ?? 0))
      .map(([f, n]) => `${f}: ${n} (allowed ${KNOWN_UNANIMATED[f] ?? 0})`);
    const stale = Object.entries(KNOWN_UNANIMATED)
      .filter(([f, n]) => (counts[f] ?? 0) < n)
      .map(([f, n]) => `${f}: ${counts[f] ?? 0} (listed ${n})`);
    expect(grew, 'animate it with a presence wrapper (AnimatePresence / Presence / Collapsible)').toEqual([]);
    expect(stale, 'lower or remove these KNOWN_UNANIMATED entries').toEqual([]);
  });
});
