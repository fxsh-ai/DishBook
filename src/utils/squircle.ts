import { getSvgPath } from 'figma-squircle';

const COORDINATE_PRECISION_SCALE = 10000;

/**
 * Offsets absolute M and L coordinates in an SVG path string by (x0, y0).
 * Relative commands (lowercase c, a, l) remain unaffected.
 */
export function offsetSvgPath(pathStr: string, x0: number = 0, y0: number = 0): string {
  if (!x0 && !y0) return pathStr;
  return pathStr.replace(/([ML])\s*(-?[\d.]+)\s+(-?[\d.]+)/g, (_, cmd, x, y) => {
    const nx = Math.round((Number(x) + x0) * COORDINATE_PRECISION_SCALE) / COORDINATE_PRECISION_SCALE;
    const ny = Math.round((Number(y) + y0) * COORDINATE_PRECISION_SCALE) / COORDINATE_PRECISION_SCALE;
    return `${cmd} ${nx} ${ny}`;
  });
}

/**
 * The kit's continuous-curvature squircle shape: figma-squircle at 60% corner smoothing.
 * Each corner eases out of the straight edge with zero curvature (no hip bump).
 * At 60% smoothing the corner runs 1.6 * r along each edge.
 */
export const SQUIRCLE_CORNER_SMOOTHING = 0.6;
export const SQUIRCLE_CORNER_EXTENT = 1 + SQUIRCLE_CORNER_SMOOTHING;

export interface SquircleGeometry {
  /** Corner radius actually drawn. */
  radius: number;
  /** Corner smoothing actually drawn (0.6 = continuous squircle, 0 = pill / circle ends). */
  smoothing: number;
  /** Distance from the box corner where the curve meets the straight edge. */
  extent: number;
}

/**
 * Shape contract: every rounded box is deliberately either a squircle (a rounded rectangle with
 * four smooth corners and straight sides between them) or a pill (two semicircular ends). Nothing
 * in between: a squircle whose 1.6 * r corners would meet in the middle reads as a lumpy pill.
 *
 *   - radius >= PILL_INTENT_PX (999px, 50%): a pill.
 *   - surface radius (>= SURFACE_RADIUS_PX: cards, sheets, list groups): always a squircle; the
 *     radius shrinks on a short box so its sides stay straight.
 *   - control radius (< SURFACE_RADIUS_PX: buttons, fields, chips, tiles): a pill once the radius
 *     reaches CONTROL_PILL_SNAP of the short side, otherwise a squircle, shrunk the same way.
 */
export const PILL_INTENT_PX = 100;
export const SURFACE_RADIUS_PX = 20;
export const CONTROL_PILL_SNAP = 0.4;
/** Largest squircle radius whose two corners still leave a straight side: 2 * 1.6 * r <= short. */
export const SQUIRCLE_MAX_FRACTION = 1 / (2 * SQUIRCLE_CORNER_EXTENT);

export interface CornerShape {
  pill: boolean;
  /** Radius to draw: half the short side for a pill. */
  radius: number;
}

export function resolveCornerShape(requested: number, short: number): CornerShape {
  const half = Math.max(0, short / 2);
  const r = Math.max(0, Number.isFinite(requested) ? requested : 0);
  if (r <= 0 || half <= 0) return { pill: false, radius: 0 };
  const surface = r >= SURFACE_RADIUS_PX && r < PILL_INTENT_PX;
  const pill = r >= PILL_INTENT_PX || (!surface && r >= CONTROL_PILL_SNAP * short);
  if (pill) return { pill: true, radius: half };
  return { pill: false, radius: Math.min(r, short * SQUIRCLE_MAX_FRACTION) };
}

/** One corner's drawn radius for a box whose short side is `short` (see resolveCornerShape). */
export function resolveSquircleCornerRadius(requested: number, short: number): number {
  return resolveCornerShape(requested, short).radius;
}

export function getSquircleGeometry(
  width: number,
  height: number,
  radius: number = 20,
  smoothing: number = SQUIRCLE_CORNER_SMOOTHING
): SquircleGeometry {
  const short = Math.max(0, Math.min(width, height));
  const r = resolveSquircleCornerRadius(radius, short);
  const isPill = r > 0 && r >= short / 2;
  const xi = isPill || !(smoothing > 0) ? 0 : SQUIRCLE_CORNER_SMOOTHING;
  // figma-squircle never lets a corner run past the middle of the short side.
  const full = r * (1 + xi);
  if (full <= short / 2) return { radius: r, smoothing: xi, extent: full };
  return { radius: r, smoothing: short / 2 / r - 1, extent: short / 2 };
}

function degenerateRect(width: number, height: number, x0: number, y0: number): string {
  return `M ${x0} ${y0} H ${x0 + width} V ${y0 + height} H ${x0} Z`;
}

/**
 * The single source of truth for every squircle in the kit (component
 * clip-paths, SVG borders, accent rings and the global squircle runtime).
 * Returns an SVG path for a `width x height` box at (x0, y0).
 */
export function getSquirclePath(
  width: number,
  height: number,
  radius: number = 20,
  smoothing: number = SQUIRCLE_CORNER_SMOOTHING,
  x0: number = 0,
  y0: number = 0
): string {
  if (!(width > 0) || !(height > 0)) return degenerateRect(width, height, x0, y0);
  const { radius: r, smoothing: xi } = getSquircleGeometry(width, height, radius, smoothing);
  const raw = getSvgPath({ width, height, cornerRadius: r, cornerSmoothing: xi, preserveSmoothing: false });
  return offsetSvgPath(raw, x0, y0);
}

export interface SquircleCornerRadii {
  topLeft: number;
  topRight: number;
  bottomRight: number;
  bottomLeft: number;
}

/**
 * Per-corner variant (e.g. a sheet rounded only on top). Each corner follows
 * the same rule as getSquirclePath; figma-squircle drops smoothing only
 * on corners that are pills, so mixed shapes stay exact.
 */
export function getSquircleCornersPath(width: number, height: number, radii: SquircleCornerRadii): string {
  if (!(width > 0) || !(height > 0)) return degenerateRect(width, height, 0, 0);
  const short = Math.min(width, height);
  return getSvgPath({
    width,
    height,
    topLeftCornerRadius: resolveSquircleCornerRadius(radii.topLeft, short),
    topRightCornerRadius: resolveSquircleCornerRadius(radii.topRight, short),
    bottomRightCornerRadius: resolveSquircleCornerRadius(radii.bottomRight, short),
    bottomLeftCornerRadius: resolveSquircleCornerRadius(radii.bottomLeft, short),
    cornerSmoothing: SQUIRCLE_CORNER_SMOOTHING,
    preserveSmoothing: false,
  });
}

/**
 * Returns the inner radius for a concentrically nested squircle.
 * Rule: R_inner = max(0, R_outer - insetPx) so the inner outline fits flush
 * inside the outer container without clipping gaps or hip mismatches.
 */
export function getNestedSquircleRadius(outerRadiusPx: number, insetPx: number): number {
  return Math.max(0, outerRadiusPx - insetPx);
}

/**
 * Radius to request for an outline inset `insetPx` inside a box whose short side is `outerShort`
 * and whose corner was requested as `outerRequested`. The inset outline keeps the outer box's
 * shape class: a pill's inset radius would otherwise land in the surface band and be drawn as a
 * squarer squircle whose ends fall outside the pill clip.
 */
export function getNestedCornerRequest(outerRequested: number, outerShort: number, insetPx: number): number {
  const outer = resolveCornerShape(outerRequested, outerShort);
  return outer.pill ? PILL_INTENT_PX : getNestedSquircleRadius(outer.radius, insetPx);
}

/**
 * Superellipse-signature wrapper over getSquirclePath (the `_n` exponent is ignored;
 * every surface draws the same continuous corner via getSquirclePath).
 */
export function getSuperellipseSquirclePath(
  width: number,
  height: number,
  radius: number = 20,
  _n: number = 5,
  x0: number = 0,
  y0: number = 0,
  smoothing: number = SQUIRCLE_CORNER_SMOOTHING
): string {
  return getSquirclePath(width, height, radius, smoothing, x0, y0);
}

/**
 * Fully-rounded squircle (radius = half the short side): a capsule for
 * rectangles, a circle for squares.
 */
export function getContinuousSuperellipsePath(
  width: number,
  height: number,
  _n: number = 5,
  x0: number = 0,
  y0: number = 0,
  _segments: number = 64
): string {
  return getSquirclePath(width, height, PILL_INTENT_PX, SQUIRCLE_CORNER_SMOOTHING, x0, y0);
}
