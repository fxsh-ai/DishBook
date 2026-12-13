/**
 * squircleRuntime.ts — Makes every rounded surface in the app a squircle.
 *
 * CSS `border-radius` can only draw circular arcs, and `corner-shape` is not
 * supported in Safari, so on iPhone every element styled with a radius
 * renders as a plain rounded rectangle. Rather than wrapping each element in
 * a component, this runtime watches the DOM and, for any element that paints
 * something (background, border, glass blur, media) with a non-pill
 * border-radius:
 *   1. clips it to the universal squircle path (getSquircleCornersPath), and
 *   2. redraws its border as a squircle stroke via `border-image` (painted
 *      above the background, below content), because the CSS border would
 *      still follow the circular arc and get cut at the corners.
 *
 * It also reshapes the masked press/hover sheen ring (`::before`) to a
 * squircle band. Pills and circles (radius ≥ half the short side) are left
 * to CSS — their semicircular ends are already exact. Components that set
 * their own squircle clip-path (Container, Button, GlassCard, cards) keep
 * it; only a CSS border or ring they didn't redraw is fixed up.
 * Add `data-squircle-skip` to opt an element out (e.g. a surface whose
 * children must overflow it).
 */
import {
  getSquircleCornersPath,
  offsetSvgPath,
  PILL_INTENT_PX,
  resolveCornerShape,
  resolveSquircleCornerRadius,
  type SquircleCornerRadii,
} from './squircle';

export const SQUIRCLE_AUTO_ATTR = 'data-squircle-auto';
export const SQUIRCLE_SKIP_ATTR = 'data-squircle-skip';

/** Sub-pixel tolerance when detecting pill-shaped and zero-radius corners. */
const PILL_EPSILON_PX = 0.5;
const MEDIA_TAGS = new Set(['IMG', 'VIDEO', 'CANVAS', 'IFRAME', 'INPUT', 'TEXTAREA', 'SELECT', 'BUTTON']);

interface Applied {
  key: string;
  /** Our clip-path as the browser serializes it ('' when a component owns the clip). */
  clipPath: string;
  borderImage: string;
  ring: string;
  /** The element's own inline corner radii, restored on release / re-read. */
  sourceRadius: InlineRadius;
  /** The corner radii we set (each corner's resolved squircle radius). */
  radiusOverride: string[];
}

const RADIUS_PROPS = [
  'border-top-left-radius',
  'border-top-right-radius',
  'border-bottom-right-radius',
  'border-bottom-left-radius',
] as const;

type InlineValue = { value: string; priority: string };
/**
 * The shorthand is kept as well as the corners: a shorthand written with
 * var() (e.g. `var(--squircle-radius-md, 14px)`) reports empty longhands, so
 * restoring only the corners would wipe the radius out.
 */
type InlineRadius = { shorthand: InlineValue; corners: InlineValue[]; cornerShape: InlineValue };

const applied = new WeakMap<HTMLElement, Applied>();

/**
 * The press / hover sheen ring (`::before` in buttons/border-glow.css) is a
 * conic gradient masked to a band with `border-radius`, i.e. a circular
 * ring. Pseudo-elements can't take inline styles, so the runtime hands each
 * host a squircle band mask through a custom property and this one rule
 * applies it.
 */
export const SQUIRCLE_RING_CSS =
  '[data-squircle-ring]::before{' +
  '-webkit-mask:var(--squircle-ring) 0 0/100% 100% no-repeat!important;' +
  'mask:var(--squircle-ring) 0 0/100% 100% no-repeat!important;' +
  '-webkit-mask-composite:source-over!important;mask-composite:add!important}';

/**
 * The element's untransformed border-box size with sub-pixel precision. offsetWidth/offsetHeight round to whole
 * pixels, so a 40.5px-tall bar measured as 41 gets a squircle outline that the SVG viewBox shrinks to fit, leaving
 * the clip edge showing as a second line beside the stroke.
 */
export function layoutBox(el: HTMLElement): { w: number; h: number } {
  const cs = getComputedStyle(el);
  let w = parseFloat(cs.width);
  let h = parseFloat(cs.height);
  if (!Number.isFinite(w) || !Number.isFinite(h)) return { w: el.offsetWidth, h: el.offsetHeight };
  if (cs.boxSizing !== 'border-box') {
    const sum = (...v: string[]) => v.reduce((t, x) => t + (parseFloat(x) || 0), 0);
    w += sum(cs.paddingLeft, cs.paddingRight, cs.borderLeftWidth, cs.borderRightWidth);
    h += sum(cs.paddingTop, cs.paddingBottom, cs.borderTopWidth, cs.borderBottomWidth);
  }
  return { w, h };
}

function isTransparent(color: string): boolean {
  return color === 'transparent' || /rgba\([^)]*,\s*0(\.0+)?\)$/.test(color);
}

/** Resolves a computed corner radius ("20px", "50%", "10px 12px") to px. */
function cornerPx(value: string, w: number, h: number): number {
  const first = value.trim().split(/\s+/)[0] ?? '0';
  const n = parseFloat(first);
  if (!Number.isFinite(n)) return 0;
  if (!first.endsWith('%')) return n;
  // 50% is a circle or capsule: read it as pill intent, not as a big surface radius.
  return n >= 50 ? PILL_INTENT_PX : (Math.min(w, h) * n) / 100;
}

function insetRadii(radii: SquircleCornerRadii, by: number): SquircleCornerRadii {
  const f = (r: number) => Math.max(0, r - by);
  return { topLeft: f(radii.topLeft), topRight: f(radii.topRight), bottomRight: f(radii.bottomRight), bottomLeft: f(radii.bottomLeft) };
}

const svgUrl = (svg: string) => `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;

function paintsSurface(el: HTMLElement, cs: CSSStyleDeclaration): boolean {
  return (
    MEDIA_TAGS.has(el.tagName) ||
    !isTransparent(cs.backgroundColor) ||
    cs.backgroundImage !== 'none' ||
    (cs.backdropFilter && cs.backdropFilter !== 'none') ||
    (parseFloat(cs.borderTopWidth) > 0 && cs.borderTopStyle !== 'none' && !isTransparent(cs.borderTopColor))
  );
}

/** Border drawn as a squircle stroke, or '' when the border isn't a uniform visible line. */
function borderImageFor(cs: CSSStyleDeclaration, w: number, h: number, radii: SquircleCornerRadii): string {
  const sides = ['top', 'right', 'bottom', 'left'];
  const widths = sides.map((s) => parseFloat(cs.getPropertyValue(`border-${s}-width`)) || 0);
  const styles = sides.map((s) => cs.getPropertyValue(`border-${s}-style`));
  const colors = sides.map((s) => cs.getPropertyValue(`border-${s}-color`));
  const bw = widths[0] ?? 0;
  const firstColor = colors[0] ?? '';
  const uniform =
    bw > 0 &&
    widths.every((v) => v === bw) &&
    styles.every((v) => v === 'solid') &&
    colors.every((v) => v === firstColor) &&
    !isTransparent(firstColor);
  if (!uniform) return '';
  const half = bw / 2;
  const stroke = offsetSvgPath(
    getSquircleCornersPath(Math.max(1, w - bw), Math.max(1, h - bw), insetRadii(radii, half)),
    half,
    half
  );
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">` +
    `<path d="${stroke}" fill="none" stroke="${colors[0]}" stroke-width="${bw}"/></svg>`;
  return `${svgUrl(svg)} ${bw} fill / ${bw}px / 0 stretch`;
}

/** Squircle band mask for a masked `::before` ring, or '' when there is none. */
function ringMaskFor(el: HTMLElement, cs: CSSStyleDeclaration, w: number, h: number, radii: SquircleCornerRadii): string {
  const ps = getComputedStyle(el, '::before');
  const mask = ps.getPropertyValue('mask-image') || ps.getPropertyValue('-webkit-mask-image');
  if (!ps.content || ps.content === 'none' || ps.content === 'normal' || ps.position !== 'absolute' || !mask || mask === 'none') return '';
  const pad = parseFloat(ps.paddingTop) || 0;
  const px = (v: string) => parseFloat(v) || 0;
  // Absolute insets are measured from the host's padding edge (inside its border).
  const left = px(cs.borderLeftWidth) + px(ps.left);
  const top = px(cs.borderTopWidth) + px(ps.top);
  const pw = w - left - px(cs.borderRightWidth) - px(ps.right);
  const ph = h - top - px(cs.borderBottomWidth) - px(ps.bottom);
  if (!(pad > 0) || !(pw > 0) || !(ph > 0) || w <= 2 * pad || h <= 2 * pad) return '';
  // Band of width `pad` running just inside the host's squircle edge, in the pseudo-element's coordinates.
  const outer = offsetSvgPath(getSquircleCornersPath(w, h, radii), -left, -top);
  const inner = offsetSvgPath(getSquircleCornersPath(w - 2 * pad, h - 2 * pad, insetRadii(radii, pad)), pad - left, pad - top);
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${pw}" height="${ph}" viewBox="0 0 ${pw} ${ph}">` +
    `<path d="${outer} ${inner}" fill="#000" fill-rule="evenodd"/></svg>`;
  return svgUrl(svg);
}

const readInline = (el: HTMLElement, prop: string): InlineValue => ({
  value: el.style.getPropertyValue(prop),
  priority: el.style.getPropertyPriority(prop),
});

const readInlineRadius = (el: HTMLElement): InlineRadius => ({
  shorthand: readInline(el, 'border-radius'),
  corners: RADIUS_PROPS.map((prop) => readInline(el, prop)),
  cornerShape: readInline(el, 'corner-shape'),
});

/** Puts back the element's own inline radius (undoing our override). */
function restoreRadius(el: HTMLElement, source: InlineRadius): void {
  for (const prop of RADIUS_PROPS) el.style.removeProperty(prop);
  el.style.removeProperty('corner-shape');
  if (source.cornerShape.value) el.style.setProperty('corner-shape', source.cornerShape.value, source.cornerShape.priority);
  if (source.shorthand.value) {
    el.style.setProperty('border-radius', source.shorthand.value, source.shorthand.priority);
    return;
  }
  RADIUS_PROPS.forEach((prop, i) => {
    const { value, priority } = source.corners[i] ?? { value: '', priority: '' };
    if (value) el.style.setProperty(prop, value, priority);
  });
}

/**
 * Each corner's CSS radius set to its squircle radius. The squircle lies inside
 * the circle of its own radius (they share the arc; the squircle only cuts in
 * where it eases into the edges), so the clip alone decides the shape. A larger
 * CSS radius would round the corners past the squircle; 0px would leave a
 * square corner wherever an engine paints outside the clip (WebKit backdrop
 * blur, focus outlines).
 */
function radiusOverrideFor(radii: SquircleCornerRadii, short: number): string[] {
  const corners = [radii.topLeft, radii.topRight, radii.bottomRight, radii.bottomLeft];
  // Floor to 0.01px so the serialized value never exceeds the squircle radius.
  return corners.map((r) => `${Math.floor(resolveSquircleCornerRadius(r, short) * 100) / 100}px`);
}

/**
 * The override radii are circular arcs (round corners). A native `corner-shape: squircle` on the same
 * radius bulges past the clip's curve, and Chrome paints the background and backdrop blur on that wider
 * shape, so the fill would show outside the squircle stroke at every corner. Pills stay true capsules.
 */
function overrideRadius(el: HTMLElement, values: string[]): void {
  RADIUS_PROPS.forEach((prop, i) => el.style.setProperty(prop, values[i] ?? '', 'important'));
  el.style.setProperty('corner-shape', 'round', 'important');
}

function hasRadiusOverride(el: HTMLElement, values: string[]): boolean {
  return RADIUS_PROPS.every(
    (prop, i) => el.style.getPropertyValue(prop) === values[i] && el.style.getPropertyPriority(prop) === 'important'
  );
}

/** A radius past any real box: CSS clamps it to a perfect capsule. */
const PILL_OVERRIDE_PX = 9999;

function release(el: HTMLElement): void {
  const prev = applied.get(el);
  if (!prev) return;
  if (prev.clipPath && el.style.clipPath === prev.clipPath) {
    el.style.clipPath = '';
    el.style.removeProperty('-webkit-clip-path');
  }
  if (hasRadiusOverride(el, prev.radiusOverride)) restoreRadius(el, prev.sourceRadius);
  if (prev.borderImage) el.style.removeProperty('border-image');
  if (prev.ring) {
    el.style.removeProperty('--squircle-ring');
    el.removeAttribute('data-squircle-ring');
  }
  el.removeAttribute(SQUIRCLE_AUTO_ATTR);
  applied.delete(el);
}

/**
 * Applies (or updates / removes) the squircle on one element.
 * Returns true when the element is a candidate worth observing for resizes.
 */
export function applySquircle(el: HTMLElement): boolean {
  // UI-PRESS-5: grouped .list-row highlights switch per-corner radii dynamically on :hover/:active via CSS pressCorners.css;
  // baking inline !important radii from rest state would block those dynamic corner rules.
  if (el.hasAttribute(SQUIRCLE_SKIP_ATTR) || el.classList.contains('list-row')) {
    release(el);
    return false;
  }
  const prev = applied.get(el);
  // A component (Container, Button, GlassCard, cards) drew its own squircle clip:
  // keep its clip, but still fix its radius, CSS border and ring.
  const ownClip = el.style.clipPath;
  // Any inline clip the runtime did not write (squircle path or a live inset() morph) is the component's.
  const componentClip = ownClip !== '' && ownClip !== 'none' && ownClip !== prev?.clipPath;

  // Read the element's real radius: undo our override for the read, or
  // adopt a new inline value if React / a component replaced it.
  const overridden = !!prev && hasRadiusOverride(el, prev.radiusOverride);
  // A replaced radius leaves our `corner-shape: round !important` behind, so keep the recorded source shape.
  const sourceRadius = overridden ? prev.sourceRadius : { ...readInlineRadius(el), ...(prev && { cornerShape: prev.sourceRadius.cornerShape }) };
  if (overridden) restoreRadius(el, sourceRadius);

  const cs = getComputedStyle(el);
  const { w, h } = layoutBox(el);
  // Components that already zeroed their radius declare it in data-squircle.
  const declared = componentClip ? Number(el.getAttribute('data-squircle')) || 0 : 0;
  const corner = (v: string) => cornerPx(v, w, h) || declared;
  const radii: SquircleCornerRadii = {
    topLeft: corner(cs.borderTopLeftRadius),
    topRight: corner(cs.borderTopRightRadius),
    bottomRight: corner(cs.borderBottomRightRadius),
    bottomLeft: corner(cs.borderBottomLeftRadius),
  };
  const corners = Object.values(radii);
  const short = Math.min(w, h);
  // Shape contract: every element is either a squircle or a true pill. A pill is left to CSS
  // (one continuous curve); a control radius close to half its height is snapped up to a pill.
  const pill = !componentClip && w > 0 && h > 0 && corners.every((r) => resolveCornerShape(r, short).pill);
  if (pill && paintsSurface(el, cs) && corners.some((r) => r < short / 2 - PILL_EPSILON_PX)) {
    if (prev?.clipPath) release(el);
    const radiusOverride = RADIUS_PROPS.map(() => `${PILL_OVERRIDE_PX}px`);
    overrideRadius(el, radiusOverride);
    applied.set(el, { key: 'pill', clipPath: '', borderImage: '', ring: '', sourceRadius, radiusOverride });
    return true;
  }
  const skip = corners.every((r) => r < PILL_EPSILON_PX) || (!componentClip && !paintsSurface(el, cs)) || pill;
  if (skip || !(w > 0) || !(h > 0)) {
    if (overridden && !skip) overrideRadius(el, prev.radiusOverride);
    else if (prev) release(el);
    return !(corners.every((r) => r < PILL_EPSILON_PX) || (!componentClip && !paintsSurface(el, cs)));
  }

  const hasOwnStroke = componentClip && !!el.querySelector(':scope > svg path[stroke]');
  const border = hasOwnStroke ? '' : borderImageFor(cs, w, h, radii);
  const ring = ringMaskFor(el, cs, w, h, radii);
  // The CSS radius must not round the corners past the squircle: wherever the
  // squircle (capped on small boxes) runs outside a larger CSS circle, the
  // circle would win and the corner would read as a rounded rectangle.
  const radiusOverride = radiusOverrideFor(radii, Math.min(w, h));
  overrideRadius(el, radiusOverride);

  const key = `${componentClip}|${w}x${h}|${corners.join(',')}|${border}|${ring.length}`;
  if (prev && prev.key === key && (componentClip || el.style.clipPath === prev.clipPath)) {
    prev.sourceRadius = sourceRadius;
    prev.radiusOverride = radiusOverride;
    return true;
  }

  let clipPath = '';
  if (!componentClip) {
    el.style.clipPath = `path("${getSquircleCornersPath(w, h, radii)}")`;
    // Store the value as the browser serializes it, so ownership checks compare like with like.
    clipPath = el.style.clipPath;
    el.style.setProperty('-webkit-clip-path', clipPath);
  }
  // !important: stylesheets set `border: … !important`, and that shorthand
  // also resets border-image — only an inline !important outranks it.
  if (border) el.style.setProperty('border-image', border, 'important');
  else if (prev?.borderImage) el.style.removeProperty('border-image');
  if (ring) {
    el.style.setProperty('--squircle-ring', ring);
    el.setAttribute('data-squircle-ring', '');
  } else if (prev?.ring) {
    el.style.removeProperty('--squircle-ring');
    el.removeAttribute('data-squircle-ring');
  }
  el.setAttribute(SQUIRCLE_AUTO_ATTR, '');
  applied.set(el, { key, clipPath, borderImage: border, ring, sourceRadius, radiusOverride });
  return true;
}

/**
 * Starts watching `root` (default: document.body). Returns a stop function.
 */
export function startSquircleRuntime(root: HTMLElement = document.body): () => void {
  const style = document.createElement('style');
  style.setAttribute('data-squircle-runtime', '');
  style.textContent = SQUIRCLE_RING_CSS;
  document.head.appendChild(style);
  const resizeObserver =
    typeof ResizeObserver === 'undefined'
      ? null
      : new ResizeObserver((entries) => {
          for (const entry of entries) queue(entry.target as HTMLElement, false);
        });
  const observed = new WeakSet<Element>();
  const pending = new Map<HTMLElement, boolean>();
  let frame = 0;

  const visit = (el: HTMLElement) => {
    if (applySquircle(el) && resizeObserver && !observed.has(el)) {
      observed.add(el);
      resizeObserver.observe(el);
    }
  };

  const flush = () => {
    frame = 0;
    const batch = [...pending];
    pending.clear();
    for (const [el, deep] of batch) {
      if (!el.isConnected) continue;
      visit(el);
      if (deep) el.querySelectorAll<HTMLElement>('*').forEach((child) => child instanceof HTMLElement && visit(child));
    }
    // Drop the style mutations our own writes just queued (the flush is
    // synchronous, so anything pending now is ours) — otherwise every write
    // would re-queue its element and loop.
    mutationObserver.takeRecords();
  };

  function queue(el: HTMLElement, deep: boolean) {
    pending.set(el, deep || !!pending.get(el));
    if (!frame) frame = requestAnimationFrame(flush);
  }

  const mutationObserver = new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === 'childList') {
        record.addedNodes.forEach((node) => node instanceof HTMLElement && queue(node, true));
      } else if (record.target instanceof HTMLElement) {
        // Class changes can restyle descendants; inline style changes only the element.
        queue(record.target, record.attributeName === 'class');
      }
    }
  });
  mutationObserver.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style'] });
  const onTransitionEnd = (e: Event) => e.target instanceof HTMLElement && queue(e.target, false);
  root.addEventListener('transitionend', onTransitionEnd);

  queue(root, true);

  return () => {
    mutationObserver.disconnect();
    resizeObserver?.disconnect();
    root.removeEventListener('transitionend', onTransitionEnd);
    if (frame) cancelAnimationFrame(frame);
    style.remove();
  };
}
