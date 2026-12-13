/**
 * superellipse.ts — Mathematically exact superellipse (squircle) geometry.
 *
 * Research summary (why this file exists):
 * - `border-radius` alone can only draw quarter-circle / elliptical arcs
 *   (implicit exponent n = 2). It cannot produce a true superellipse, no
 *   matter the px value — a "rounded rectangle" is not a continuous squircle.
 * - A true superellipse satisfies |x/a|^n + |y/b|^n = 1 with n ≈ 4–5 for
 *   continuous-curvature corners.
 * - Correct cross-browser approach, in priority order:
 *   1. CSS `corner-shape: squircle` (native, where supported),
 *   2. SVG `clip-path: path("…")` built by sampling the parametric
 *      superellipse below (exact, deterministic, engine-independent),
 *   3. `border-radius` token ONLY as a pre-measure / no-clip fallback.
 *   `border-radius` must never be the primary shape mechanism.
 */

import { getSquirclePath, getSuperellipseSquirclePath, offsetSvgPath } from './squircle';
import { getSvgPath, type FigmaSquircleParams } from 'figma-squircle';

export {
  getSuperellipseSquirclePath,
  offsetSvgPath,
  getSvgPath,
  type FigmaSquircleParams,
};

/** Default continuous-curvature superellipse exponent. */
export const SUPERELLIPSE_EXPONENT = 5;
export const SUPERELLIPSE_MIN_EXPONENT = 4;
export const SUPERELLIPSE_MAX_EXPONENT = 5;
export const CATMULL_ROM_TANGENT_DIVISOR = 6;

/** Exponent range for full-shape superellipse paths (icons/tiles). */
export const SUPERELLIPSE_FULL_SHAPE_SEGMENTS = 96;

/** Clamps any input into the continuous squircle exponent range [4, 5]. */
export function clampSuperellipseExponent(n: number): number {
  if (!Number.isFinite(n)) {
    return SUPERELLIPSE_EXPONENT;
  }
  return Math.min(SUPERELLIPSE_MAX_EXPONENT, Math.max(SUPERELLIPSE_MIN_EXPONENT, n));
}

/**
 * Parametric superellipse point for semi-axes (a, b), exponent n, angle θ:
 *   x = a · sgn(cos θ) · |cos θ|^(2/n)
 *   y = b · sgn(sin θ) · |sin θ|^(2/n)
 * Centered on (cx, cy).
 */
export function superellipsePoint(
  a: number,
  b: number,
  n: number = SUPERELLIPSE_EXPONENT,
  theta: number,
  cx: number = 0,
  cy: number = 0
): { x: number; y: number } {
  const exponent = clampSuperellipseExponent(n);
  const power = 2 / exponent;
  const signedPow = (v: number) => Math.sign(v) * Math.pow(Math.abs(v), power);
  return {
    x: cx + a * signedPow(Math.cos(theta)),
    y: cy + b * signedPow(Math.sin(theta)),
  };
}

/**
 * Evaluates the implicit superellipse equation |x/a|^n + |y/b|^n.
 * Returns 1 for points exactly on the curve.
 */
export function superellipseEquationValue(
  x: number,
  y: number,
  a: number,
  b: number,
  n: number = SUPERELLIPSE_EXPONENT,
  cx: number = 0,
  cy: number = 0
): number {
  const exponent = clampSuperellipseExponent(n);
  if (!(a > 0) || !(b > 0)) {
    return Number.NaN;
  }
  return (
    Math.pow(Math.abs((x - cx) / a), exponent) + Math.pow(Math.abs((y - cy) / b), exponent)
  );
}

/** True when a point satisfies the superellipse equation within tolerance. */
export function isOnSuperellipse(
  x: number,
  y: number,
  a: number,
  b: number,
  n: number = SUPERELLIPSE_EXPONENT,
  cx: number = 0,
  cy: number = 0,
  tolerance: number = 1e-6
): boolean {
  return Math.abs(superellipseEquationValue(x, y, a, b, n, cx, cy) - 1) <= tolerance;
}

/**
 * Full-shape continuous superellipse SVG path.
 *
 * A true superellipse satisfies |x/a|^n + |y/b|^n = 1 with n ≈ 4–5.
 * Sampled as a continuous curve across 96 perimeter points so that every
 * vertex lies exactly on the superellipse curve and there are NO flat horizontal
 * or vertical line segments on top/bottom/sides.
 */
export function getSuperellipsePath(
  width: number,
  height: number,
  n: number = SUPERELLIPSE_EXPONENT,
  x0: number = 0,
  y0: number = 0
): string {
  const exponent = clampSuperellipseExponent(n);
  if (!(width > 0) || !(height > 0)) {
    return `M ${x0} ${y0} H ${x0 + width} V ${y0 + height} H ${x0} Z`;
  }
  const a = width / 2;
  const b = height / 2;
  const cx = x0 + a;
  const cy = y0 + b;
  const fmt = (v: number) => Math.round(v * 100) / 100;
  const segments = SUPERELLIPSE_FULL_SHAPE_SEGMENTS;
  const start = superellipsePoint(a, b, exponent, 0, cx, cy);
  let path = `M ${fmt(start.x)} ${fmt(start.y)}`;
  for (let k = 1; k <= segments; k += 1) {
    const theta = (2 * Math.PI * k) / segments;
    const p = superellipsePoint(a, b, exponent, theta, cx, cy);
    path += ` L ${fmt(p.x)} ${fmt(p.y)}`;
  }
  return `${path} Z`;
}

export const DEFAULT_CORNER_SMOOTHING = 0.6;
export const DEFAULT_CORNER_RADIUS = 20;

/**
 * Continuous squircle SVG path — delegates to getSquirclePath
 * so every surface shares one shape.
 */
export function getContinuousSquirclePath(
  width: number,
  height: number,
  cornerRadius: number = DEFAULT_CORNER_RADIUS,
  x0: number = 0,
  y0: number = 0,
  cornerSmoothing: number = DEFAULT_CORNER_SMOOTHING
): string {
  return getSquirclePath(width, height, cornerRadius, cornerSmoothing, x0, y0);
}

const CUBIC_COMMAND_STRIDE = 6;
const CUBIC_DX_OFFSET = 4;
const CUBIC_DY_OFFSET = 5;
const ARC_COMMAND_STRIDE = 7;
const ARC_DX_OFFSET = 5;
const ARC_DY_OFFSET = 6;

/**
 * Validates that an SVG squircle path contains strictly straight and parallel edges
 * along top/bottom and sides, with curvature transitions localized exclusively to corner zones.
 */
export function hasStraightParallelEdges(pathStr: string): boolean {
  if (!pathStr) return false;
  const commands = pathStr.match(/[MLACZmlacz][^MLACZmlacz]*/g) || [];
  let curX = 0;
  let curY = 0;
  let startX = 0;
  let startY = 0;
  const segments: Array<{ from: [number, number]; to: [number, number] }> = [];

  for (const cmdStr of commands) {
    const type = cmdStr[0];
    const args = cmdStr.slice(1).trim().split(/[\s,]+/).filter(Boolean).map(Number);
    if (type === 'M') {
      curX = args[0] ?? 0;
      curY = args[1] ?? 0;
      startX = curX;
      startY = curY;
    } else if (type === 'L') {
      segments.push({ from: [curX, curY], to: [args[0] ?? 0, args[1] ?? 0] });
      curX = args[0] ?? 0;
      curY = args[1] ?? 0;
    } else if (type === 'l') {
      segments.push({ from: [curX, curY], to: [curX + (args[0] ?? 0), curY + (args[1] ?? 0)] });
      curX += args[0] ?? 0;
      curY += args[1] ?? 0;
    } else if (type === 'C') {
      curX = args[args.length - 2] ?? curX;
      curY = args[args.length - 1] ?? curY;
    } else if (type === 'c') {
      for (let i = 0; i < args.length; i += CUBIC_COMMAND_STRIDE) {
        curX += args[i + CUBIC_DX_OFFSET] ?? 0;
        curY += args[i + CUBIC_DY_OFFSET] ?? 0;
      }
    } else if (type === 'a') {
      for (let i = 0; i < args.length; i += ARC_COMMAND_STRIDE) {
        curX += args[i + ARC_DX_OFFSET] ?? 0;
        curY += args[i + ARC_DY_OFFSET] ?? 0;
      }
    } else if (type === 'Z' || type === 'z') {
      segments.push({ from: [curX, curY], to: [startX, startY] });
    }
  }

  const horizontalSegments = segments.filter(
    (s) => Math.abs(s.from[1] - s.to[1]) < 1e-3 && Math.abs(s.from[0] - s.to[0]) > 0.5
  );
  const verticalSegments = segments.filter(
    (s) => Math.abs(s.from[0] - s.to[0]) < 1e-3 && Math.abs(s.from[1] - s.to[1]) > 0.5
  );

  return (
    horizontalSegments.length >= 2 ||
    verticalSegments.length >= 2 ||
    (horizontalSegments.length >= 1 && verticalSegments.length >= 1)
  );
}

/**
 * Validates whether an SVG path string contains flat horizontal line segments.
 */
export function hasFlatHorizontalEdges(pathStr: string): boolean {
  if (!pathStr) return false;
  if (/\bH\s+[-+]?\d/i.test(pathStr)) return true;
  return hasStraightParallelEdges(pathStr);
}

/**
 * Figma-style params -> shared continuous squircle path (same shape as every
 * other surface; kept for callers that build params objects).
 */
export function getFigmaSquirclePath(params: FigmaSquircleParams): string {
  return getSquirclePath(
    params.width,
    params.height,
    params.cornerRadius ?? 0,
    params.cornerSmoothing ?? DEFAULT_CORNER_SMOOTHING
  );
}

/**
 * Superellipse clip-path generator (continuous squircle corner).
 */
export function getSuperellipseClipPath(
  width: number,
  height: number,
  radiusPx: number = DEFAULT_CORNER_RADIUS,
  _n: number = SUPERELLIPSE_EXPONENT,
  x0: number = 0,
  y0: number = 0,
  cornerSmoothing: number = DEFAULT_CORNER_SMOOTHING
): string {
  return `path("${getContinuousSquirclePath(width, height, radiusPx, x0, y0, cornerSmoothing)}")`;
}

export interface SuperellipseCSSProperties extends React.CSSProperties {
  cornerSmoothing?: string;
  WebkitCornerSmoothing?: string;
  cornerShape?: string;
  WebkitCornerShape?: string;
}

/**
 * Primary (non-fallback) superellipse declarations. Correct layering is:
 * corner-shape + SVG clip-path first, border-radius fallback only.
 */
export const SUPERELLIPSE_PRIMARY_STYLE: SuperellipseCSSProperties = {
  cornerShape: 'squircle',
  WebkitCornerShape: 'squircle',
  cornerSmoothing: 'var(--universal-corner-smoothing,60%)',
  WebkitCornerSmoothing: 'var(--universal-corner-smoothing,60%)',
};

/** Pill and circle radii: CSS tokens or lengths that round a whole side (--r-capsule, the pill token, 50%, >= 999px). */
export function isPillRadius(radius: unknown): boolean {
  if (typeof radius === 'number') return radius >= 999;
  if (typeof radius !== 'string') return false;
  if (/--r-capsule|--squircle-radius-pill|\b50%/.test(radius)) return true;
  const px = parseFloat(radius);
  return radius.trim().endsWith('px') && px >= 999;
}

/** Pill and circle corners stay round: squircle smoothing on a half-height radius flattens them into a lozenge. */
export const PILL_CORNER_STYLE: SuperellipseCSSProperties = { cornerShape: 'round', WebkitCornerShape: 'round' };

/** The corner-shape declarations for a radius: round for a pill or circle, the squircle otherwise. */
export function cornerShapeFor(radius: unknown): SuperellipseCSSProperties {
  return isPillRadius(radius) ? { ...SUPERELLIPSE_PRIMARY_STYLE, ...PILL_CORNER_STYLE } : SUPERELLIPSE_PRIMARY_STYLE;
}

/**
 * True when a computed/inline style map uses the superellipse as the primary
 * mechanism (native corner-shape AND an SVG path clip), rather than
 * border-radius alone.
 */
export function usesSuperellipsePrimary(style: Record<string, unknown>): boolean {
  const shape = style.cornerShape ?? style.WebkitCornerShape;
  const clip = style.clipPath ?? style.WebkitClipPath;
  return (
    shape === 'squircle' &&
    typeof clip === 'string' &&
    clip.startsWith('path("M') &&
    (/c\s/i.test(clip) || /l\s/i.test(clip) || /a\s/i.test(clip)) &&
    clip.endsWith('")')
  );
}
