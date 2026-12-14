import type { Page } from '@playwright/test';
import { getSquirclePath, getSquircleCornersPath } from '../../../src/utils/squircle';
import { within, type ShapeOptions } from '../appConfig';
import type { Box } from '../visualAudit';

/**
 * Shape fidelity, read from what the browser paints: every rounded surface is the kit's continuous-corner
 * squircle (figma-squircle at the app's smoothing, for one of its radius tokens or a pill), clipped to the
 * surface's real size, with exactly one outline. A CSS border-radius draws circular arcs; `corner-shape` is ignored
 * by Safari, so both are disabled while measuring (SAFARI_CORNERS) to render the way an iPhone does.
 */

/** Disables `corner-shape` so Chromium draws what Safari draws for anything the squircle clip missed. */
export const SAFARI_CORNERS = '*,*::before,*::after{corner-shape:round!important;-webkit-corner-shape:round!important}';
/** Path numbers may differ by this much from the reference (the browser re-serialises the path). */
const PATH_TOLERANCE_PX = 1;
/** Two outlines whose boxes agree within this are one box outlined twice. */
const SAME_EDGE_PX = 2;
/** Computed corner-shape values that draw circular arcs (Chromium serialises `round` as superellipse(1)). */
const ROUND_CORNER = new Set(['round', 'superellipse(1)']);

/** Visible rounded surfaces that still paint as rounded rectangles, or whose CSS border still follows the arc. */
export async function roundedRectViolations(page: Page, scope: string, shape: ShapeOptions): Promise<string[]> {
  return page.evaluate(({ roots, skipAttr }) => {
    const bad: string[] = [];
    const transparent = (c: string) =>
      c === 'transparent' ||
      /^(?:rgba\([^)]*,[^)]*,[^)]*,\s*0(?:\.0+)?\)|(?:rgba?|hsla?|oklch|oklab|lch|lab|color)\([^)]*\/\s*0(?:\.0+)?%?\))$/i.test(c);
    for (const el of Array.from(document.querySelectorAll<HTMLElement>(roots))) {
      const r = el.getBoundingClientRect();
      if (r.width < 8 || r.height < 8 || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) continue;
      if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      let hidden = false;
      for (let a: HTMLElement | null = el; a; a = a.parentElement) if (Number(getComputedStyle(a).opacity) < 0.05) hidden = true;
      if (hidden || el.closest(`[${skipAttr}]`)) continue;
      const cs = getComputedStyle(el);
      const clipped = cs.clipPath.startsWith('path(');
      const radius = parseFloat(cs.borderTopLeftRadius) || 0;
      const pct = cs.borderTopLeftRadius.includes('%');
      const pill = pct ? radius >= 50 : radius >= Math.min(r.width, r.height) / 2 - 0.5;
      const borderVisible = parseFloat(cs.borderTopWidth) > 0 && cs.borderTopStyle !== 'none' && !transparent(cs.borderTopColor);
      const paints = !transparent(cs.backgroundColor) || cs.backgroundImage !== 'none' || cs.backdropFilter !== 'none' || borderVisible;
      const label = `${el.tagName.toLowerCase()}.${String(el.className).trim().split(/\s+/).join('.')} "${(el.innerText || '').trim().slice(0, 20)}" ${Math.round(r.width)}x${Math.round(r.height)}`;
      if (!clipped && paints && radius >= 3 && !pill) bad.push(`rounded rectangle: ${label} r=${cs.borderTopLeftRadius}`);
      const redrawn = cs.borderImageSource !== 'none' || !!el.querySelector(':scope > svg path[stroke]');
      if (clipped && borderVisible && !redrawn) bad.push(`border still follows the circular arc: ${label}`);
    }
    return bad;
  }, { roots: within(scope), skipAttr: shape.skipAttr });
}

export interface PaintedShape {
  label: string;
  box: Box;
  /** Untransformed sub-pixel border box: the size a squircle clip is built for. */
  layout: { w: number; h: number };
  /** Corner radii (top-left, top-right, bottom-right, bottom-left): computed, or the declared radius when zeroed. */
  radii: number[];
  clipPath: string;
  cornerShape: string;
  /** The CSS border-radius itself is non-zero, so corner-shape changes what paints. */
  cssRounded: boolean;
  cssBorder: boolean;
  ringShadow: boolean;
  pseudoOutline: string;
  svgStroke: boolean;
  /** Clipped and outlined by the global squircle runtime (verified by squircleAudit.spec.ts). */
  runtimeManaged: boolean;
}

/** Every visible element inside `scope` that paints a fill or an outline, with the geometry that decides its shape. */
export async function collectPaintedShapes(page: Page, scope: string, shape: ShapeOptions): Promise<PaintedShape[]> {
  return page.evaluate(({ roots, runtimeAttr, radiusAttr, strokeClass }) => {
    const colorTokenRe = /(?:rgba?|hsla?|oklch|oklab|lch|lab|color)\([^)]*\)/gi;
    const alphaOf = (color: string) => {
      if (!color || color === 'transparent') return 0;
      const slash = color.match(/\/\s*([\d.]+)(%?)\s*\)$/);
      if (slash) return parseFloat(slash[1]) / (slash[2] ? 100 : 1);
      const parts = color.match(/rgba?\(([^)]+)\)/i)?.[1].split(/[\s,/]+/).filter(Boolean) ?? [];
      return parts.length > 3 ? parseFloat(parts[3]) : 1;
    };
    const hasBorder = (cs: CSSStyleDeclaration) =>
      ['top', 'right', 'bottom', 'left'].some((side) =>
        parseFloat(cs.getPropertyValue(`border-${side}-width`)) > 0 &&
        cs.getPropertyValue(`border-${side}-style`) !== 'none' &&
        alphaOf(cs.getPropertyValue(`border-${side}-color`)) > 0.02);
    // A ring is a shadow with no offset and no blur but a spread: a border drawn as a shadow.
    const hasRing = (cs: CSSStyleDeclaration) =>
      cs.boxShadow !== 'none' &&
      cs.boxShadow.split(/,(?![^(]*\))/).some((part) => {
        const nums = (part.replace(colorTokenRe, '').match(/-?\d*\.?\d+px/g) ?? []).map(parseFloat);
        const color = part.match(colorTokenRe)?.[0] ?? 'rgb(0,0,0)';
        return nums.length >= 4 && nums[0] === 0 && nums[1] === 0 && nums[2] === 0 && nums[3] > 0 && alphaOf(color) > 0.02;
      });
    const fills = (cs: CSSStyleDeclaration) => alphaOf(cs.backgroundColor) > 0.02 || cs.backgroundImage !== 'none';
    // A face with backface-visibility: hidden that its 3D context turned away from the viewer (a flip card's back)
    // is not painted. Its transform is composed with the ancestors it shares a preserve-3d context with.
    const facesAway = (el: HTMLElement) => {
      if (getComputedStyle(el).backfaceVisibility !== 'hidden') return false;
      let m = new DOMMatrix();
      for (let n: HTMLElement | null = el; n; n = n.parentElement) {
        const t = getComputedStyle(n).transform;
        if (t && t !== 'none') m = new DOMMatrix(t).multiply(m);
        const parent = n.parentElement;
        if (!parent || getComputedStyle(parent).transformStyle !== 'preserve-3d') break;
      }
      return m.m33 < 0;
    };
    const label = (el: HTMLElement) => {
      const cls = (typeof el.className === 'string' ? el.className : '').trim().split(/\s+/).filter(Boolean).slice(0, 3).join('.');
      const text = (el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 30);
      return `${el.tagName.toLowerCase()}${cls ? `.${cls}` : ''} "${text}"`;
    };
    const layoutOf = (cs: CSSStyleDeclaration) => {
      const pad = (a: string, b: string) => (cs.boxSizing === 'border-box' ? 0 : parseFloat(a) + parseFloat(b));
      return {
        w: parseFloat(cs.width) + pad(cs.paddingLeft, cs.paddingRight) + pad(cs.borderLeftWidth, cs.borderRightWidth),
        h: parseFloat(cs.height) + pad(cs.paddingTop, cs.paddingBottom) + pad(cs.borderTopWidth, cs.borderBottomWidth),
      };
    };

    const out: PaintedShape[] = [];
    for (const el of Array.from(document.querySelectorAll<HTMLElement>(roots))) {
      const r = el.getBoundingClientRect();
      if (r.width < 12 || r.height < 12 || r.bottom <= 0 || r.top >= window.innerHeight || r.right <= 0 || r.left >= window.innerWidth) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility !== 'visible') continue;
      let opacity = 1;
      for (let n: Element | null = el; n && n !== document.documentElement; n = n.parentElement) opacity *= parseFloat(getComputedStyle(n).opacity);
      if (opacity < 0.05 || facesAway(el)) continue;

      const cssBorder = hasBorder(cs);
      const ringShadow = hasRing(cs);
      const pseudoOutline = ['::before', '::after']
        .filter((p) => {
          const ps = getComputedStyle(el, p);
          return ps.content !== 'none' && ps.display !== 'none' && (hasBorder(ps) || hasRing(ps));
        })
        .join(' ');
      if (!fills(cs) && !cssBorder && !ringShadow && !pseudoOutline) continue;

      const computed = [cs.borderTopLeftRadius, cs.borderTopRightRadius, cs.borderBottomRightRadius, cs.borderBottomLeftRadius].map((v) => parseFloat(v) || 0);
      // A component clipped to its own squircle declares its requested radius in data-squircle (and squircleRuntime may later clamp inline border-radius to fit short boxes).
      const declared = Number(el.getAttribute(radiusAttr));
      const radii = (computed.every((v) => v === 0) || el.hasAttribute(runtimeAttr)) && declared > 0 ? computed.map(() => declared) : computed;
      out.push({
        label: label(el),
        box: { x: r.left, y: r.top, w: r.width, h: r.height },
        layout: layoutOf(cs),
        radii,
        clipPath: cs.clipPath,
        cornerShape: cs.getPropertyValue('corner-shape') || 'round',
        cssRounded: computed.some((v) => v > 0),
        cssBorder,
        ringShadow,
        pseudoOutline,
        svgStroke: Array.from(el.children).some((c) => c.classList.contains(strokeClass)),
        runtimeManaged: el.hasAttribute(runtimeAttr) && !el.hasAttribute(radiusAttr),
      });
    }
    return out;
  }, { roots: within(scope), runtimeAttr: shape.runtimeAttr, radiusAttr: shape.radiusAttr, strokeClass: shape.strokeClass });
}

/** Surfaces drawing two outlines: a border plus a stroke or ring, a ring cut by the clip, or two elements on one box. */
export function outlineProblems(shapes: PaintedShape[]): string[] {
  const problems: string[] = [];
  for (const s of shapes) {
    const clippedToPath = s.clipPath.startsWith('path(');
    if (clippedToPath && s.cssBorder && !s.runtimeManaged) {
      problems.push(`${s.label}: CSS border follows border-radius while the clip follows the squircle path, so two outline shapes overlap at the corners (stroke the path instead)`);
    }
    if (s.cssBorder && s.svgStroke) problems.push(`${s.label}: CSS border and a squircle stroke draw two outlines`);
    if (s.cssBorder && s.ringShadow) problems.push(`${s.label}: CSS border plus a box-shadow ring draw two outlines`);
    if (s.ringShadow && clippedToPath) problems.push(`${s.label}: box-shadow ring is a rounded rectangle cut by the squircle clip`);
    if (s.pseudoOutline && (s.cssBorder || s.ringShadow || s.svgStroke)) problems.push(`${s.label}: ${s.pseudoOutline} draws a second outline over the element's own`);
  }
  const outlined = shapes.filter((s) => s.cssBorder || s.ringShadow || s.svgStroke);
  for (let i = 0; i < outlined.length; i++) {
    for (let j = i + 1; j < outlined.length; j++) {
      const a = outlined[i].box;
      const b = outlined[j].box;
      if ([a.x - b.x, a.y - b.y, a.w - b.w, a.h - b.h].every((d) => Math.abs(d) <= SAME_EDGE_PX)) {
        problems.push(`${outlined[i].label} and ${outlined[j].label} outline the same box: double border`);
      }
    }
  }
  return problems;
}

const numbersOf = (path: string) => (path.match(/-?\d*\.?\d+(e-?\d+)?/g) ?? []).map(Number);

/**
 * figma-squircle emits relative commands (c, a); browsers serialise a computed clip-path in absolute ones (C, A).
 * Converts M/L/C/A/H/V/Z paths to absolute.
 */
export function toAbsolutePath(path: string): string {
  const out: string[] = [];
  let x = 0;
  let y = 0;
  for (const [, cmd, args] of path.matchAll(/([MLCAHVZmlcahvz])([^MLCAHVZmlcahvz]*)/g)) {
    const n = numbersOf(args);
    const rel = cmd === cmd.toLowerCase();
    const C = cmd.toUpperCase();
    if (C === 'Z') { out.push('Z'); continue; }
    if (C === 'H') { x = rel ? x + n[0] : n[0]; out.push(`L ${x} ${y}`); continue; }
    if (C === 'V') { y = rel ? y + n[0] : n[0]; out.push(`L ${x} ${y}`); continue; }
    if (C === 'A') {
      const [rx, ry, rot, large, sweep, ex, ey] = n;
      x = rel ? x + ex : ex; y = rel ? y + ey : ey;
      out.push(`A ${rx} ${ry} ${rot} ${large} ${sweep} ${x} ${y}`);
      continue;
    }
    const pts = n.map((v, i) => (rel ? v + (i % 2 === 0 ? x : y) : v));
    x = pts[pts.length - 2]; y = pts[pts.length - 1];
    out.push(`${C} ${pts.join(' ')}`);
  }
  return out.join(' ');
}

/** The reference squircle outlines for a box and its corner radii (uniform and per-corner forms). */
function referencePaths(w: number, h: number, radii: number[], smoothing: number): string[] {
  const [topLeft, topRight, bottomRight, bottomLeft] = radii;
  const paths = [getSquircleCornersPath(w, h, { topLeft, topRight, bottomRight, bottomLeft })];
  if (radii.every((r) => r === topLeft)) paths.push(getSquirclePath(w, h, topLeft, smoothing));
  return paths;
}

const samePath = (clipPath: string, reference: string) => {
  const actual = numbersOf(clipPath.match(/path\("([^"]+)"\)/)?.[1] ?? '');
  const expected = numbersOf(toAbsolutePath(reference));
  return expected.length === actual.length && expected.every((n, i) => Math.abs(n - actual[i]) <= PATH_TOLERANCE_PX);
};

/**
 * Rounded surfaces that are not the continuous-corner squircle: rounded by CSS instead of clipped, rounded with a
 * radius that is not a token (or a pill), or clipped to a path that is not the squircle for their size.
 */
export function squircleProblems(shapes: PaintedShape[], shape: ShapeOptions): string[] {
  const problems: string[] = [];
  for (const s of shapes) {
    const clippedToPath = s.clipPath.startsWith('path(');
    const short = Math.min(s.layout.w, s.layout.h);
    const pillAt = short / 2 - 0.5;
    const maxRadius = Math.max(...s.radii);
    // A pill or circle is a true pill: squircle smoothing on a half-side radius paints a flattened lozenge in between.
    if (s.cssRounded && maxRadius >= pillAt && !ROUND_CORNER.has(s.cornerShape)) {
      problems.push(`${s.label}: pill painted with corner-shape ${s.cornerShape}, a blend of pill and squircle; pills keep round corners`);
      continue;
    }
    if (!clippedToPath) {
      if (maxRadius >= shape.minRoundedPx && maxRadius < pillAt) {
        problems.push(`${s.label}: rounded by CSS (border-radius ${maxRadius}px, corner-shape ${s.cornerShape}), not the squircle path; use the kit's GlassCard/Superellipse/Button`);
      }
      continue;
    }
    // A corner is square, a pill (half the short side, however the CSS wrote it), or one of the radius tokens.
    const drawn = s.radii.map((r) => (r >= pillAt ? short / 2 : r));
    const offToken = drawn.filter((r) => r > 0.5 && r < short / 2 && !shape.radiusTokens.some((t) => Math.abs(t - r) < 0.5));
    if (offToken.length) {
      problems.push(`${s.label}: corner radius ${offToken[0]}px is not a radius token (${shape.radiusTokens.join(', ')}px) or a pill`);
      continue;
    }
    if (!referencePaths(s.layout.w, s.layout.h, drawn, shape.smoothing).some((ref) => samePath(s.clipPath, ref))) {
      problems.push(`${s.label}: clip path is not the squircle for its ${s.layout.w}x${s.layout.h} box (stale size or another curve)`);
    }
  }
  return problems;
}

export interface ActionShape { label: string; w: number; h: number; radius: string }

/** Size and declared corner of every visible match of `selector`. */
export async function shapesOf(page: Page, selector: string, shape: ShapeOptions): Promise<ActionShape[]> {
  return page.locator(selector).evaluateAll((els, radiusAttr) =>
    els.filter((el) => el.getBoundingClientRect().width > 0).map((el) => {
      const r = el.getBoundingClientRect();
      const radius = el.getAttribute(radiusAttr) ?? getComputedStyle(el).borderTopLeftRadius;
      return { label: (el.textContent ?? '').trim().slice(0, 30), w: Math.round(r.width), h: Math.round(r.height), radius };
    }), shape.radiusAttr);
}

/** Members whose width, height or corner differs from the first one's. */
export function sameShapeProblems(name: string, shapes: ActionShape[]): string[] {
  const [first, ...rest] = shapes;
  if (!first) return [];
  return rest
    .filter((s) => s.w !== first.w || s.h !== first.h || s.radius !== first.radius)
    .map((s) => `${name}: "${s.label}" is ${s.w}x${s.h} r=${s.radius}, "${first.label}" is ${first.w}x${first.h} r=${first.radius}`);
}
