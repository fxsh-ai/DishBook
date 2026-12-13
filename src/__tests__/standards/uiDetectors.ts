/// <reference types="node" />
/**
 * uiDetectors.ts: pure, app-agnostic AST detectors for four UI bug classes. The standards tests that call them
 * (placeholderPresence, inputSquircle, animatedSwaps, uiReuse) also run each detector over a seeded bad snippet,
 * so a detector that stops detecting fails its own self-test instead of silently passing the app.
 *
 *   1. placeholders   every text input / textarea / field component usage sets a non-empty placeholder
 *   2. squircle       a bordered text input is drawn by the squircle path, not a CSS border-radius rectangle
 *   3. swaps          content that mounts, unmounts or swaps is wrapped in a motion primitive
 *   4. reuse          near-identical components, same form field set, hand-rolled kit primitives
 *
 * Nothing here names an app's domain. The few vocabulary lists (motion wrappers, squircle shells, kit primitives)
 * are exported constants a different app can extend by editing this file's top, nothing else.
 */
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { getLineNumber } from './astHelper';

export interface Finding {
  line: number;
  kind: string;
  detail: string;
}

type JsxNode = ts.JsxElement | ts.JsxSelfClosingElement;

/* ───────────────────────── shared JSX helpers ───────────────────────── */

export const isJsx = (n: ts.Node): n is JsxNode => ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n);
export const tagOf = (el: JsxNode): string => (ts.isJsxElement(el) ? el.openingElement.tagName : el.tagName).getText();
export const attrsOf = (el: JsxNode): readonly ts.JsxAttributeLike[] =>
  (ts.isJsxElement(el) ? el.openingElement.attributes : el.attributes).properties;

export function unwrap(node: ts.Expression): ts.Expression {
  let cur = node;
  while (ts.isParenthesizedExpression(cur) || ts.isAsExpression(cur) || ts.isNonNullExpression(cur)) cur = cur.expression;
  return cur;
}

export function findAttr(el: JsxNode, name: string): ts.JsxAttribute | undefined {
  return attrsOf(el).find((a): a is ts.JsxAttribute => ts.isJsxAttribute(a) && a.name.getText() === name);
}

/** The attribute's literal string value; `undefined` when absent or not a plain literal. */
export function stringAttr(el: JsxNode, name: string): string | undefined {
  const init = findAttr(el, name)?.initializer;
  if (!init) return undefined;
  if (ts.isStringLiteral(init)) return init.text;
  if (ts.isJsxExpression(init) && init.expression) {
    const e = unwrap(init.expression);
    if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return e.text;
  }
  return undefined;
}

const hasSpread = (el: JsxNode) => attrsOf(el).some(ts.isJsxSpreadAttribute);

function* jsxNodes(root: ts.Node): Generator<JsxNode> {
  const stack: ts.Node[] = [root];
  while (stack.length) {
    const n = stack.pop() as ts.Node;
    if (isJsx(n)) yield n;
    ts.forEachChild(n, (c) => { stack.push(c); });
  }
}

function jsxAncestors(node: ts.Node): JsxNode[] {
  const out: JsxNode[] = [];
  for (let p = node.parent; p; p = p.parent) if (isJsx(p)) out.push(p);
  return out;
}

/* ───────────────────────── 1. placeholders ───────────────────────── */

/** Input types that take typed text. Everything else (checkbox, range, file, date, ...) has no placeholder. */
export const TEXT_INPUT_TYPES = new Set(['', 'text', 'email', 'password', 'search', 'tel', 'url', 'number']);
/** Field components every app of the kit layout has; wrappers that forward props to them are discovered automatically. */
export const SEED_FIELD_COMPONENTS = ['TextField', 'SearchInput'];

/** Field components that fill the native placeholder from another prop (with a default) when none is passed (component -> prop). */
export const PLACEHOLDER_FROM_PROP: Record<string, string> = { SearchInput: 'label' };

export type PlaceholderState = 'ok' | 'missing' | 'empty';

export function placeholderState(el: JsxNode): PlaceholderState {
  const attr = findAttr(el, 'placeholder');
  if (!attr) return hasSpread(el) ? 'ok' : 'missing'; // {...props} may carry it: judged where the wrapper is used
  const init = attr.initializer;
  if (!init) return 'empty';
  if (ts.isStringLiteral(init)) return init.text.trim() ? 'ok' : 'empty';
  if (ts.isJsxExpression(init)) {
    if (!init.expression) return 'empty';
    const e = unwrap(init.expression);
    if ((ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) && !e.text.trim()) return 'empty';
    if (e.kind === ts.SyntaxKind.NullKeyword || (ts.isIdentifier(e) && e.text === 'undefined')) return 'empty';
  }
  return 'ok';
}

export function isTextLikeNative(el: JsxNode): boolean {
  const tag = tagOf(el);
  if (tag === 'textarea') return true;
  if (tag !== 'input') return false;
  const typeAttr = findAttr(el, 'type');
  if (!typeAttr) return true;
  const type = stringAttr(el, 'type');
  return type === undefined ? true : TEXT_INPUT_TYPES.has(type.toLowerCase());
}

interface ComponentDef {
  name: string;
  node: ts.Node;
  exported: boolean;
}

/** Top-level components: capitalised function declarations and const arrow/function expressions (also inside memo / forwardRef). */
export function componentsOf(sf: ts.SourceFile): ComponentDef[] {
  const out: ComponentDef[] = [];
  const fnOf = (e: ts.Expression | undefined): ts.Node | undefined => {
    if (!e) return undefined;
    const x = unwrap(e);
    if (ts.isArrowFunction(x) || ts.isFunctionExpression(x)) return x;
    if (ts.isCallExpression(x)) for (const a of x.arguments) { const f = fnOf(a as ts.Expression); if (f) return f; }
    return undefined;
  };
  const isExported = (n: ts.Node) => ts.canHaveModifiers(n) && !!ts.getModifiers(n)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
  for (const st of sf.statements) {
    if (ts.isFunctionDeclaration(st) && st.name && /^[A-Z]/.test(st.name.text) && st.body) {
      out.push({ name: st.name.text, node: st, exported: isExported(st) });
    } else if (ts.isVariableStatement(st)) {
      for (const d of st.declarationList.declarations) {
        if (!ts.isIdentifier(d.name) || !/^[A-Z]/.test(d.name.text)) continue;
        const fn = fnOf(d.initializer);
        if (fn) out.push({ name: d.name.text, node: fn, exported: isExported(st) });
      }
    }
  }
  return out;
}

/**
 * Names of components that forward their props into a text field: they render a native text input/textarea or a
 * known field component with a `{...props}` spread and no placeholder of their own. A usage of one needs a
 * placeholder exactly like a usage of <TextField>. Discovered to a fixpoint across the given files.
 */
export function discoverFieldComponents(files: { sourceFile: ts.SourceFile }[], seeds: readonly string[] = SEED_FIELD_COMPONENTS): Set<string> {
  const known = new Set(seeds);
  let grew = true;
  while (grew) {
    grew = false;
    for (const { sourceFile } of files) {
      for (const comp of componentsOf(sourceFile)) {
        if (known.has(comp.name)) continue;
        for (const el of jsxNodes(comp.node)) {
          const tag = tagOf(el);
          const isField = isTextLikeNative(el) || known.has(tag);
          if (isField && hasSpread(el) && !findAttr(el, 'placeholder')) { known.add(comp.name); grew = true; break; }
        }
      }
    }
  }
  return known;
}

/**
 * Components that fill their input's placeholder from one of their own props, e.g. `placeholder={props['aria-label']}`.
 * Maps component name -> that prop ('aria-label' or 'label'). A usage must pass the prop, non-empty.
 */
export function discoverDerivedPlaceholders(files: { sourceFile: ts.SourceFile }[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const { sourceFile } of files) {
    for (const comp of componentsOf(sourceFile)) {
      for (const el of jsxNodes(comp.node)) {
        if (!isTextLikeNative(el)) continue;
        const init = findAttr(el, 'placeholder')?.initializer;
        if (!init || !ts.isJsxExpression(init) || !init.expression) continue;
        const text = init.expression.getText();
        const prop = /aria-label/.test(text) ? 'aria-label' : /\blabel\b/.test(text) ? 'label' : null;
        if (prop) out.set(comp.name, prop);
      }
    }
  }
  return out;
}

/** Text inputs, textareas and field-component usages without a non-empty placeholder. */
export function findMissingPlaceholders(
  sf: ts.SourceFile,
  fieldComponents: ReadonlySet<string> = new Set(SEED_FIELD_COMPONENTS),
  derived: ReadonlyMap<string, string> = new Map(),
): Finding[] {
  const out: Finding[] = [];
  for (const el of jsxNodes(sf)) {
    const tag = tagOf(el);
    const source = derived.get(tag);
    if (source && !hasSpread(el) && !findAttr(el, 'placeholder') && !isTextLikeNative(el)) {
      const type = stringAttr(el, 'type');
      if (type !== undefined && !TEXT_INPUT_TYPES.has(type.toLowerCase())) continue;
      if (!findAttr(el, source) || stringAttr(el, source)?.trim() === '') {
        out.push({ line: getLineNumber(sf, el), kind: 'placeholder-missing', detail: `<${tag}> fills its placeholder from "${source}" and none is passed; add a short example such as "e.g. ..."` });
      }
      continue;
    }
    if (!(isTextLikeNative(el) || fieldComponents.has(tag))) continue;
    if (fieldComponents.has(tag) && stringAttr(el, 'type') !== undefined && !TEXT_INPUT_TYPES.has(stringAttr(el, 'type')!.toLowerCase())) continue;
    const state = placeholderState(el);
    if (state === 'ok') continue;
    const fallback = PLACEHOLDER_FROM_PROP[tag];
    // The component fills the placeholder from that prop and has a default for it: only an explicit empty value is wrong.
    if (state === 'missing' && fallback && (!findAttr(el, fallback) || (stringAttr(el, fallback) ?? 'x').trim())) continue;
    out.push({ line: getLineNumber(sf, el), kind: `placeholder-${state}`, detail: `<${tag}> has ${state === 'empty' ? 'an empty' : 'no'} placeholder; add a short example such as "e.g. ..."` });
  }
  return out;
}

/* ───────────────────────── 2. squircle borders on inputs ───────────────────────── */

/** Components whose job is to draw the squircle border; an input inside one is drawn by the squircle path. */
export const SQUIRCLE_SHELLS = new Set(['Superellipse', 'TextField', 'SearchInput', 'GlassCard']);
const BORDER_STYLE_KEYS = /^(border|borderWidth|borderTop|borderRight|borderBottom|borderLeft|borderRadius|borderStyle)$/;

/** Class names declared in CSS text with both a visible border and a non-zero border-radius. */
export function roundedBorderClasses(css: string): Set<string> {
  const out = new Set<string>();
  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const rule = /([^{}]+)\{([^{}]*)\}/g;
  for (let m = rule.exec(stripped); m; m = rule.exec(stripped)) {
    const body = m[2];
    const border = /(?:^|;|\s)border(?:-(?:top|right|bottom|left))?(?:-width)?\s*:\s*(?!\s*(?:none|0(?![.\d])|initial|unset))[^;]+/i.test(body);
    const radius = /(?:^|;|\s)border-radius\s*:\s*(?!\s*0(?![.\d]))[^;]+/i.test(body);
    if (!(border && radius)) continue;
    for (const cls of m[1].match(/\.[A-Za-z_][\w-]*/g) ?? []) out.add(cls.slice(1));
  }
  return out;
}

/** Every class declared with a rounded border across the given CSS texts. */
export function roundedBorderClassesIn(cssTexts: string[]): Set<string> {
  const all = new Set<string>();
  for (const css of cssTexts) for (const c of roundedBorderClasses(css)) all.add(c);
  return all;
}

export function readCssUnder(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.name === 'node_modules' || e.name === '__tests__' || e.name.startsWith('.')) continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.css')) out.push(fs.readFileSync(p, 'utf-8'));
    }
  };
  walk(dir);
  return out;
}

function classNames(el: JsxNode): string[] {
  const init = findAttr(el, 'className')?.initializer;
  if (!init) return [];
  const text = init.getText();
  // Literal pieces only: quoted strings and template chunks. Names behind expressions are unknowable statically.
  return (text.match(/[A-Za-z_][\w-]*/g) ?? []).filter((c) => !['className'].includes(c));
}

/** Raw text inputs / textareas (outside a squircle shell) whose own style or class, or a close wrapper's, paints a rounded CSS border. */
export function findCssBorderedInputs(sf: ts.SourceFile, roundedClasses: ReadonlySet<string>, fieldComponents: ReadonlySet<string> = new Set()): Finding[] {
  const out: Finding[] = [];
  for (const el of jsxNodes(sf)) {
    const tag = tagOf(el);
    const isRaw = isTextLikeNative(el);
    if (!isRaw && !fieldComponents.has(tag)) continue;
    if (!isRaw && SQUIRCLE_SHELLS.has(tag)) continue;
    const ancestors = jsxAncestors(el);
    if (ancestors.some((a) => SQUIRCLE_SHELLS.has(tagOf(a)))) continue;
    // Wrapper elements that frame the input: the nearest few ancestors in this file.
    const chain: JsxNode[] = [el, ...ancestors.slice(0, 3)];
    for (const n of chain) {
      const style = findAttr(n, 'style')?.initializer;
      if (style && ts.isJsxExpression(style) && style.expression && ts.isObjectLiteralExpression(unwrap(style.expression))) {
        const keys = (unwrap(style.expression) as ts.ObjectLiteralExpression).properties.map((p) => (p.name ? p.name.getText() : ''));
        if (keys.some((k) => BORDER_STYLE_KEYS.test(k))) {
          out.push({ line: getLineNumber(sf, n), kind: 'inline-border', detail: `<${tagOf(n)}> frames a <${tag}> with an inline border/radius; use the squircle field (TextField / Superellipse)` });
          break;
        }
      }
      const hit = classNames(n).find((c) => roundedClasses.has(c));
      if (hit) {
        out.push({ line: getLineNumber(sf, n), kind: 'css-border', detail: `.${hit} draws a CSS border-radius rectangle around a <${tag}>; use the squircle field (TextField / Superellipse)` });
        break;
      }
    }
  }
  return out;
}

/* ───────────────────────── 3. animated swaps ───────────────────────── */

/** Primitives that animate what mounts, unmounts or swaps inside them (plus anything `motion.*`). */
export const MOTION_WRAPPERS = new Set([
  'Presence', 'SwapTransition', 'ViewSwap', 'AnimatePresence', 'WaterfallEntrance', 'Collapsible',
  'Entrance', 'BlurCrossfade', 'LayoutGroup', 'Reorder', 'MotionConfig',
]);
const TEXT_LEVEL = new Set(['span', 'p', 'small', 'strong', 'em', 'b', 'i', 'br', 'label', 'sup', 'sub', 'code', 'svg', 'path', 'img', 'hr']);
/** Text-level elements, icons and the kit's border/glint decorations: not content that needs to enter. */
const isDecorative = (t: string) => /Icon$|^Ph[A-Z]|Border$|Glint$/.test(t) || TEXT_LEVEL.has(t);
const FIELD_CONTROLS = new Set(['input', 'textarea', 'select']);
const MOTION_PROPS = ['initial', 'animate', 'exit', 'layout', 'variants'];

const isMotionTag = (t: string) => MOTION_WRAPPERS.has(t) || t.startsWith('motion.') || t.startsWith('m.');
const isMotionEl = (el: JsxNode) => isMotionTag(tagOf(el)) || (MOTION_PROPS.some((p) => findAttr(el, p)) && /^(motion|m)\./.test(tagOf(el)));

function insideMap(node: ts.Node): boolean {
  for (let p = node.parent; p; p = p.parent) {
    if (ts.isCallExpression(p) && ts.isPropertyAccessExpression(p.expression) && /^(map|flatMap)$/.test(p.expression.name.text)) return true;
  }
  return false;
}

/** Names called or rendered inside a motion wrapper in this file, so a `renderStep()` helper placed under one counts as wrapped. */
function namesUnderMotion(sf: ts.SourceFile): Set<string> {
  const names = new Set<string>();
  for (const el of jsxNodes(sf)) {
    if (!isMotionEl(el)) continue;
    const visit = (n: ts.Node) => {
      if (ts.isCallExpression(n) && ts.isIdentifier(n.expression)) names.add(n.expression.text);
      if (isJsx(n)) names.add(tagOf(n));
      ts.forEachChild(n, visit);
    };
    visit(el);
  }
  return names;
}

function enclosingFunctionName(node: ts.Node): string | undefined {
  for (let p = node.parent; p; p = p.parent) {
    if (ts.isFunctionDeclaration(p) && p.name) return p.name.text;
    if ((ts.isArrowFunction(p) || ts.isFunctionExpression(p)) && ts.isVariableDeclaration(p.parent) && ts.isIdentifier(p.parent.name)) return p.parent.name.text;
  }
  return undefined;
}

function jsxOf(e: ts.Expression): JsxNode | null {
  const x = unwrap(e);
  return isJsx(x) ? x : null;
}

/**
 * Conditional renders that change what is on screen without a motion primitive around them:
 *  - toggle  `cond && <X/>` or `cond ? <X/> : null`, X a real element (not text-level or an icon)
 *  - swap    `cond ? <A/> : <B/>` with both branches elements (a step or tab swap)
 *  - keyed   `<X key={step}>` outside a `.map`, the key-changed child that remounts on a state change
 * Wrapped means: an ancestor in this file is a motion primitive / `motion.*`, the element itself is one, or the
 * enclosing helper function is called from inside one.
 */
export function findUnanimatedSwaps(sf: ts.SourceFile): Finding[] {
  const out: Finding[] = [];
  // A file that defines a motion primitive is the implementation of the wrapper, not a user of it.
  if (componentsOf(sf).some((c) => MOTION_WRAPPERS.has(c.name))) return out;
  const underMotion = namesUnderMotion(sf);
  const wrapped = (node: ts.Node, mounted: JsxNode[]) => {
    if (mounted.some(isMotionEl)) return true;
    if (jsxAncestors(node).some(isMotionEl)) return true;
    const fn = enclosingFunctionName(node);
    return !!fn && underMotion.has(fn);
  };
  const report = (node: ts.Node, kind: string, detail: string, mounted: JsxNode[]) => {
    if (!wrapped(node, mounted)) out.push({ line: getLineNumber(sf, node), kind, detail });
  };

  const visit = (node: ts.Node) => {
    const expr = ts.isExpression(node) ? unwrap(node) : undefined;
    if (expr === node && ts.isBinaryExpression(expr) && expr.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
      const m = jsxOf(expr.right);
      if (m && !isDecorative(tagOf(m))) report(node, 'toggle', `{cond && <${tagOf(m)}>} mounts without a motion primitive`, [m]);
    } else if (expr === node && ts.isConditionalExpression(expr)) {
      const a = jsxOf(expr.whenTrue);
      const b = jsxOf(expr.whenFalse);
      const aNull = unwrap(expr.whenTrue).kind === ts.SyntaxKind.NullKeyword;
      const bNull = unwrap(expr.whenFalse).kind === ts.SyntaxKind.NullKeyword;
      if (a && b) {
        // `multiline ? <textarea> : <input>` picks a control variant by prop; it is not a state change.
        const variant = FIELD_CONTROLS.has(tagOf(a)) && FIELD_CONTROLS.has(tagOf(b));
        if (!variant && !(isDecorative(tagOf(a)) && isDecorative(tagOf(b)))) report(node, 'swap', `{cond ? <${tagOf(a)}> : <${tagOf(b)}>} swaps without a motion primitive`, [a, b]);
      } else if ((a && bNull) || (b && aNull)) {
        const m = (a ?? b) as JsxNode;
        if (!isDecorative(tagOf(m))) report(node, 'toggle', `{cond ? <${tagOf(m)}> : null} mounts without a motion primitive`, [m]);
      }
    }
    if (isJsx(node) && tagOf(node) === 'SwapTransition') {
      // SwapTransition fades the incoming layer only: no outgoing layer, no height tween. A step flow whose
      // branches are `step === n && <X/>` inside it hard-cuts the old step, so it must use BlurCrossfade.
      const sk = findAttr(node, 'swapKey')?.initializer;
      const keyText = sk && ts.isJsxExpression(sk) && sk.expression ? sk.expression.getText() : undefined;
      if (keyText) {
        let branches = 0;
        const count = (n: ts.Node) => {
          if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken && jsxOf(n.right) && /===/.test(n.left.getText()) && n.left.getText().includes(keyText)) branches++;
          else if (ts.isConditionalExpression(n) && jsxOf(n.whenTrue) && jsxOf(n.whenFalse) && /===/.test(n.condition.getText()) && n.condition.getText().includes(keyText)) branches += 2;
          ts.forEachChild(n, count);
        };
        count(node);
        if (branches >= 2) out.push({ line: getLineNumber(sf, node), kind: 'hardcut', detail: `<SwapTransition swapKey={${keyText}}> hard-cuts ${branches} step branches (no outgoing layer or height tween); use BlurCrossfade` });
      }
    }
    if (isJsx(node)) {
      const keyAttr = findAttr(node, 'key');
      if (keyAttr?.initializer && ts.isJsxExpression(keyAttr.initializer) && keyAttr.initializer.expression && !insideMap(node)) {
        report(node, 'keyed', `<${tagOf(node)} key={${keyAttr.initializer.expression.getText()}}> remounts on change without a motion primitive`, [node]);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

/* ───────────────────────── 4. reusability ───────────────────────── */

export interface ComponentShape {
  file: string;
  name: string;
  line: number;
  nodes: number;
  tags: string[];
  bigrams: Map<string, number>;
  fields: Set<string>;
  renders: Set<string>;
}

const FIELD_TAGS = new Set(['input', 'textarea', 'select']);

function fieldKey(el: JsxNode): string | undefined {
  for (const a of ['name', 'label', 'aria-label', 'placeholder', 'id']) {
    const v = stringAttr(el, a);
    if (v && v.trim()) return v.trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  }
  const val = findAttr(el, 'value')?.initializer;
  if (val && ts.isJsxExpression(val) && val.expression) {
    const e = unwrap(val.expression);
    if (ts.isPropertyAccessExpression(e)) return e.name.text.toLowerCase();
    if (ts.isIdentifier(e)) return e.text.toLowerCase();
  }
  return undefined;
}

export function componentShapes(sf: ts.SourceFile, file: string, fieldComponents: ReadonlySet<string> = new Set(SEED_FIELD_COMPONENTS)): ComponentShape[] {
  const out: ComponentShape[] = [];
  for (const comp of componentsOf(sf)) {
    const tags: string[] = [];
    const bigrams = new Map<string, number>();
    const fields = new Set<string>();
    const renders = new Set<string>();
    const walk = (n: ts.Node, parent: string) => {
      let next = parent;
      if (isJsx(n)) {
        const tag = tagOf(n);
        tags.push(tag);
        const bg = `${parent}>${tag}`;
        bigrams.set(bg, (bigrams.get(bg) ?? 0) + 1);
        if (/^[A-Z]/.test(tag)) renders.add(tag);
        if (FIELD_TAGS.has(tag) || fieldComponents.has(tag)) {
          const k = fieldKey(n);
          if (k && !(tag === 'input' && !isTextLikeNative(n) && !['range', 'checkbox', 'radio'].includes(stringAttr(n, 'type') ?? ''))) fields.add(k);
        }
        next = tag;
      }
      ts.forEachChild(n, (c) => walk(c, next));
    };
    walk(comp.node, '^');
    out.push({ file, name: comp.name, line: getLineNumber(sf, comp.node), nodes: tags.length, tags, bigrams, fields, renders });
  }
  return out;
}

/** Multiset Jaccard over parent>child tag pairs: 1 means the same JSX structure with different text and props. */
export function shapeSimilarity(a: ComponentShape, b: ComponentShape): number {
  let inter = 0;
  let union = 0;
  const keys = new Set([...a.bigrams.keys(), ...b.bigrams.keys()]);
  for (const k of keys) {
    const x = a.bigrams.get(k) ?? 0;
    const y = b.bigrams.get(k) ?? 0;
    inter += Math.min(x, y);
    union += Math.max(x, y);
  }
  return union === 0 ? 0 : inter / union;
}

/**
 * Thresholds. Measured on the kit: its own components never reach 0.85 at 12+ elements (see uiReuse.test.ts, which
 * asserts the kit is clean). A pair this similar is the same markup written twice; below it is shared vocabulary.
 */
export const SIMILARITY_MIN = 0.85;
export const SIMILARITY_MIN_NODES = 12;
export const SIMILARITY_MIN_DISTINCT_TAGS = 4;
export const FIELDS_MIN_SHARED = 3;
export const FIELDS_MIN_JACCARD = 0.75;

export interface PairFinding { a: ComponentShape; b: ComponentShape; detail: string }

const sameSite = (a: ComponentShape, b: ComponentShape) => a.file === b.file && a.name === b.name;
const composes = (a: ComponentShape, b: ComponentShape) => a.renders.has(b.name) || b.renders.has(a.name);

export function findSimilarComponents(shapes: ComponentShape[]): PairFinding[] {
  const out: PairFinding[] = [];
  const eligible = shapes.filter((s) => s.nodes >= SIMILARITY_MIN_NODES && new Set(s.tags).size >= SIMILARITY_MIN_DISTINCT_TAGS);
  for (let i = 0; i < eligible.length; i++) {
    for (let j = i + 1; j < eligible.length; j++) {
      const a = eligible[i];
      const b = eligible[j];
      if (sameSite(a, b) || composes(a, b)) continue;
      const sim = shapeSimilarity(a, b);
      if (sim >= SIMILARITY_MIN) out.push({ a, b, detail: `same JSX structure (${Math.round(sim * 100)}% similar, ${a.nodes}/${b.nodes} elements)` });
    }
  }
  return out;
}

export function findSharedFieldSets(shapes: ComponentShape[]): PairFinding[] {
  const out: PairFinding[] = [];
  const forms = shapes.filter((s) => s.fields.size >= FIELDS_MIN_SHARED);
  for (let i = 0; i < forms.length; i++) {
    for (let j = i + 1; j < forms.length; j++) {
      const a = forms[i];
      const b = forms[j];
      if (sameSite(a, b) || composes(a, b)) continue;
      const shared = [...a.fields].filter((f) => b.fields.has(f));
      const jac = shared.length / new Set([...a.fields, ...b.fields]).size;
      if (shared.length >= FIELDS_MIN_SHARED && jac >= FIELDS_MIN_JACCARD) {
        out.push({ a, b, detail: `both render the same form fields: ${shared.join(', ')}` });
      }
    }
  }
  return out;
}

/** Kit component to use instead of each hand-rolled element. */
export const KIT_REPLACEMENTS: Record<string, string> = {
  button: 'Button / PressableCard',
  input: 'TextField',
  textarea: 'TextField multiline',
  select: 'SegmentedToggle / the kit picker',
  div: 'GlassCard / Superellipse / PressableCard',
};
const HAND_STYLE_KEYS = /^(borderRadius|backdropFilter|WebkitBackdropFilter|border|boxShadow)$/;
const BLUR_OR_RADIUS_KEYS = /^(borderRadius|backdropFilter|WebkitBackdropFilter)$/;

/** Raw elements doing a kit primitive's job: `<div role=button>`, or button/input/textarea/div with an inline radius or blur. */
export function findHandRolledPrimitives(sf: ts.SourceFile): Finding[] {
  const out: Finding[] = [];
  for (const el of jsxNodes(sf)) {
    const tag = tagOf(el);
    if (!(tag in KIT_REPLACEMENTS)) continue;
    if (tag === 'div' && stringAttr(el, 'role') === 'button') {
      out.push({ line: getLineNumber(sf, el), kind: 'div-role-button', detail: `<div role="button"> is a hand-rolled button; use ${KIT_REPLACEMENTS.button}` });
      continue;
    }
    const style = findAttr(el, 'style')?.initializer;
    if (!(style && ts.isJsxExpression(style) && style.expression && ts.isObjectLiteralExpression(unwrap(style.expression)))) continue;
    const keys = (unwrap(style.expression) as ts.ObjectLiteralExpression).properties.map((p) => (p.name ? p.name.getText() : ''));
    const pattern = tag === 'div' ? BLUR_OR_RADIUS_KEYS : HAND_STYLE_KEYS;
    const hit = keys.filter((k) => pattern.test(k));
    if (hit.length) out.push({ line: getLineNumber(sf, el), kind: `raw-${tag}`, detail: `raw <${tag}> styles ${hit.join(', ')} inline; use ${KIT_REPLACEMENTS[tag]}` });
  }
  return out;
}

/* ───────────────────────── ratchet helper ───────────────────────── */

/** Counts keys: `["a","a","b"]` -> `{ a: 2, b: 1 }`. Used to compare findings with a standards/baselines/<name>.json file. */
export function countKeys(keys: string[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const k of keys) out[k] = (out[k] ?? 0) + 1;
  return out;
}
