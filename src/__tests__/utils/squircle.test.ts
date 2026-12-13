import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { renderHook } from '@testing-library/react';
import { getSvgPath } from 'figma-squircle';
import {
  SQUIRCLE_CORNER_EXTENT,
  SQUIRCLE_CORNER_SMOOTHING,
  getSquircleGeometry,
  getSquirclePath,
  getContinuousSuperellipsePath,
  getSquircleCornersPath,
  getSuperellipseSquirclePath,
  resolveCornerShape,
  PILL_INTENT_PX,
  SQUIRCLE_MAX_FRACTION,
} from '../../utils/squircle';
import {
  getContinuousSquirclePath,
  getFigmaSquirclePath,
  getSuperellipseClipPath,
  hasStraightParallelEdges,
} from '../../utils/superellipse';
import { useMeasuredSuperellipseClip } from '../../components/common/Superellipse';

type Pt = [number, number];
type Seg =
  | { kind: 'line'; from: Pt; to: Pt }
  | { kind: 'cubic'; p0: Pt; p1: Pt; p2: Pt; p3: Pt }
  | { kind: 'arc'; from: Pt; to: Pt; r: number };

/**
 * Parses the paths figma-squircle emits (absolute M/L, relative l/c/a, Z)
 * plus absolute C, into absolute segments.
 */
function parsePath(d: string): Seg[] {
  const tokens = d.match(/[MLlCcAaZz]|-?\d*\.?\d+(?:e-?\d+)?/g) ?? [];
  const segs: Seg[] = [];
  let i = 0;
  let cur: Pt = [0, 0];
  let start: Pt = [0, 0];
  const isNum = () => i < tokens.length && !/[A-Za-z]/.test(tokens[i]);
  const n = () => Number(tokens[i++]);
  while (i < tokens.length) {
    const cmd = tokens[i++];
    do {
      if (cmd === 'M') {
        cur = [n(), n()];
        start = cur;
      } else if (cmd === 'L' || cmd === 'l') {
        const x = n();
        const y = n();
        const to: Pt = cmd === 'L' ? [x, y] : [cur[0] + x, cur[1] + y];
        segs.push({ kind: 'line', from: cur, to });
        cur = to;
      } else if (cmd === 'C' || cmd === 'c') {
        const v = [n(), n(), n(), n(), n(), n()];
        const o = cmd === 'C' ? [0, 0] : cur;
        const p1: Pt = [o[0] + v[0], o[1] + v[1]];
        const p2: Pt = [o[0] + v[2], o[1] + v[3]];
        const p3: Pt = [o[0] + v[4], o[1] + v[5]];
        segs.push({ kind: 'cubic', p0: cur, p1, p2, p3 });
        cur = p3;
      } else if (cmd === 'a' || cmd === 'A') {
        const v = [n(), n(), n(), n(), n(), n(), n()];
        const to: Pt = cmd === 'A' ? [v[5], v[6]] : [cur[0] + v[5], cur[1] + v[6]];
        segs.push({ kind: 'arc', from: cur, to, r: v[0] });
        cur = to;
      } else if (cmd === 'Z' || cmd === 'z') {
        segs.push({ kind: 'line', from: cur, to: start });
        cur = start;
      }
    } while (isNum());
  }
  return segs;
}

const sub = (a: Pt, b: Pt): Pt => [a[0] - b[0], a[1] - b[1]];
const cross = (a: Pt, b: Pt) => a[0] * b[1] - a[1] * b[0];
const len = (a: Pt) => Math.hypot(a[0], a[1]);
const dist = (a: Pt, b: Pt) => len(sub(a, b));

function cubicAt(s: Extract<Seg, { kind: 'cubic' }>, t: number): Pt {
  const u = 1 - t;
  const [a, b, c, e] = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
  return [
    a * s.p0[0] + b * s.p1[0] + c * s.p2[0] + e * s.p3[0],
    a * s.p0[1] + b * s.p1[1] + c * s.p2[1] + e * s.p3[1],
  ];
}

/** Exact curvature of a cubic at its start (t = 0) or end (t = 1). */
function cubicEndCurvature(s: Extract<Seg, { kind: 'cubic' }>, end: 0 | 1): number | null {
  const d1 = end === 0 ? sub(s.p1, s.p0) : sub(s.p3, s.p2);
  const d2 = end === 0 ? sub(sub(s.p2, s.p1), sub(s.p1, s.p0)) : sub(sub(s.p3, s.p2), sub(s.p2, s.p1));
  const v = len(d1);
  if (v < 1e-9) return null;
  return ((2 / 3) * Math.abs(cross(d1, d2))) / (v * v * v);
}

const segLength = (s: Seg) => (s.kind === 'cubic' ? dist(s.p0, s.p3) : dist(s.from, s.to));

/** Curvature at the start / end of each non-degenerate segment, in path order. */
function jointCurvatures(d: string): Array<{ start: number; end: number }> {
  const out: Array<{ start: number; end: number }> = [];
  for (const s of parsePath(d)) {
    if (segLength(s) < 1e-6) continue;
    if (s.kind === 'line') out.push({ start: 0, end: 0 });
    else if (s.kind === 'arc') out.push({ start: 1 / s.r, end: 1 / s.r });
    else out.push({ start: cubicEndCurvature(s, 0) ?? 0, end: cubicEndCurvature(s, 1) ?? 0 });
  }
  return out;
}

/**
 * Largest curvature jump at any joint, relative to the shape's peak
 * curvature. A rounded rectangle jumps from 0 (edge) to 1/r (arc) so it scores 1.
 * A continuous squircle scores ~0.
 */
function maxCurvatureJump(d: string): number {
  const ks = jointCurvatures(d);
  const peak = Math.max(...ks.map((k) => Math.max(k.start, k.end)));
  let jump = 0;
  ks.forEach((k, idx) => {
    const next = ks[(idx + 1) % ks.length];
    jump = Math.max(jump, Math.abs(k.end - next.start));
  });
  return jump / peak;
}

/** Dense outline samples. Arcs are only used for pill / circle ends. */
function samplePath(d: string, perCurve = 32): Pt[] {
  const out: Pt[] = [];
  for (const s of parsePath(d)) {
    if (s.kind === 'cubic') {
      for (let k = 0; k <= perCurve; k += 1) out.push(cubicAt(s, k / perCurve));
    } else if (s.kind === 'line') {
      out.push(s.from, s.to);
    } else if (segLength(s) > 1e-6) {
      const mid: Pt = [(s.from[0] + s.to[0]) / 2, (s.from[1] + s.to[1]) / 2];
      const chord = sub(s.to, s.from);
      const h = Math.sqrt(Math.max(0, s.r * s.r - (len(chord) / 2) ** 2));
      const normal: Pt = [-chord[1] / len(chord), chord[0] / len(chord)];
      const c: Pt = [mid[0] + normal[0] * h, mid[1] + normal[1] * h];
      const a0 = Math.atan2(s.from[1] - c[1], s.from[0] - c[0]);
      let a1 = Math.atan2(s.to[1] - c[1], s.to[0] - c[0]);
      if (a1 < a0) a1 += 2 * Math.PI;
      for (let k = 0; k <= perCurve; k += 1) {
        const a = a0 + ((a1 - a0) * k) / perCurve;
        out.push([c[0] + s.r * Math.cos(a), c[1] + s.r * Math.sin(a)]);
      }
    }
  }
  return out;
}

/** A CSS border-radius shape: straight edges + circular quarter arcs. */
function cssRoundedRectPath(w: number, h: number, r: number): string {
  return (
    `M ${r} 0 L ${w - r} 0 a ${r} ${r} 0 0 1 ${r} ${r} L ${w} ${h - r} a ${r} ${r} 0 0 1 ${-r} ${r} ` +
    `L ${r} ${h} a ${r} ${r} 0 0 1 ${-r} ${-r} L 0 ${r} a ${r} ${r} 0 0 1 ${r} ${-r} Z`
  );
}

/** Representative surface sizes across kit components (w, h, token radius). */
const UI_SHAPES: Array<{ name: string; w: number; h: number; r: number }> = [
  { name: '6-across format tile', w: 60, h: 60, r: 28 },
  { name: '3-across format tile', w: 110, h: 68, r: 28 },
  { name: '2x2 tool card', w: 176, h: 70, r: 20 },
  { name: 'Sign Up / Log In button', w: 157, h: 36, r: 14 },
  { name: 'settings pill button', w: 76, h: 30, r: 10 },
  { name: 'compact chip', w: 101, h: 24, r: 10 },
  { name: 'icon box', w: 40, h: 40, r: 14 },
  { name: 'bottom nav bar', w: 358, h: 43, r: 20 },
  { name: 'panel card', w: 351, h: 167, r: 20 },
  { name: 'settings group card', w: 351, h: 130, r: 20 },
];

/** Shapes with room for the full 1.6*r corner on every side. */
const roomy = UI_SHAPES.filter(({ w, h, r }) => r * SQUIRCLE_CORNER_EXTENT <= Math.min(w, h) / 2);

describe('squircle shape: continuous corner, not a rounded rectangle', () => {
  it('uses 60% corner smoothing', () => {
    expect(SQUIRCLE_CORNER_SMOOTHING).toBe(0.6);
    expect(getSquircleGeometry(351, 167, 16)).toEqual({ radius: 16, smoothing: 0.6, extent: 16 * 1.6 });
  });

  it('the hip-bump detector flags a CSS border-radius rounded rectangle', () => {
    expect(maxCurvatureJump(cssRoundedRectPath(176, 70, 16))).toBeCloseTo(1, 6);
  });

  it('the UI has both roomy and tight shapes to check', () => {
    expect(roomy.length).toBeGreaterThanOrEqual(3);
    expect(UI_SHAPES.length - roomy.length).toBeGreaterThan(3);
  });

  it.each(UI_SHAPES)('draws figma-squircle\'s own path at the resolved shape: $name', ({ w, h, r }) => {
    const shape = resolveCornerShape(r, Math.min(w, h));
    const smoothing = shape.pill ? 0 : 0.6;
    expect(getSquirclePath(w, h, r)).toBe(getSvgPath({ width: w, height: h, cornerRadius: shape.radius, cornerSmoothing: smoothing, preserveSmoothing: false }));
  });

  it.each(roomy)('eases out of every straight edge with zero curvature (no hip bump): $name', ({ w, h, r }) => {
    const d = getSquirclePath(w, h, r);
    const cubics = parsePath(d).filter((s): s is Extract<Seg, { kind: 'cubic' }> => s.kind === 'cubic');
    const leavingEdges = cubics.filter((s) => s.p0[1] === 0 || s.p0[1] === h || s.p0[0] === 0 || s.p0[0] === w);
    expect(leavingEdges.length).toBeGreaterThanOrEqual(4);
    for (const s of leavingEdges) expect(cubicEndCurvature(s, 0)).toBeCloseTo(0, 9);
    expect(maxCurvatureJump(d)).toBeLessThan(0.35);
  });

  it('starts curving 1.6*r before the corner (a circle starts at 1*r)', () => {
    const d = getSquirclePath(200, 100, 15);
    expect(d.startsWith('M 176 0 ')).toBe(true);
    expect(d).toContain('L 200 76');
    expect(d).toContain('L 24 100');
    expect(d).toContain('L 0 24');
    expect(getSquircleGeometry(200, 100, 15).extent).toBeCloseTo(15 * SQUIRCLE_CORNER_EXTENT, 9);
  });

  it('is mirror-symmetric on both axes', () => {
    const w = 176;
    const h = 70;
    const pts = samplePath(getSquirclePath(w, h, 16));
    expect(pts.length).toBeGreaterThan(100);
    const nearest = (p: Pt) => Math.min(...pts.map((q) => dist(p, q)));
    for (const [x, y] of pts) {
      expect(nearest([w - x, y])).toBeLessThan(0.05);
      expect(nearest([x, h - y])).toBeLessThan(0.05);
    }
  });

  it.each(UI_SHAPES)('stays inside its box and touches all four sides: $name', ({ w, h, r }) => {
    const pts = samplePath(getSquirclePath(w, h, r));
    expect(pts.length).toBeGreaterThan(50);
    expect(Math.min(...pts.map((p) => p[0]))).toBeCloseTo(0, 3);
    expect(Math.max(...pts.map((p) => p[0]))).toBeCloseTo(w, 3);
    expect(Math.min(...pts.map((p) => p[1]))).toBeCloseTo(0, 3);
    expect(Math.max(...pts.map((p) => p[1]))).toBeCloseTo(h, 3);
  });
});

describe('shape contract: a squircle or a pill, never in between', () => {
  it.each([
    { name: 'tab bar (999px)', r: 999, short: 64, pill: true },
    { name: 'circle button (50% of 36)', r: 18, short: 36, pill: true },
    { name: 'toggle thumb (16 on 32)', r: 16, short: 32, pill: true },
    { name: 'control at 40% snaps to pill', r: 16, short: 40, pill: true },
    { name: 'button (14 on 40)', r: 14, short: 40, pill: false },
    { name: 'icon tile (14 on 36)', r: 14, short: 36, pill: false },
    { name: 'one-row list group (28 on 55)', r: 28, short: 55, pill: false },
    { name: 'card (28 on 120)', r: 28, short: 120, pill: false },
  ])('$name', ({ r, short, pill }) => {
    const shape = resolveCornerShape(r, short);
    expect(shape.pill).toBe(pill);
    const fits = pill ? shape.radius === short / 2 : shape.radius * 2 * SQUIRCLE_CORNER_EXTENT <= short + 1e-9;
    expect(fits).toBe(true);
  });
});

describe('restrained, concentric radii', () => {
  it('keeps any designed radius whose corners leave a straight side', () => {
    for (const [w, h, r] of [[600, 400, 40], [600, 400, 32], [351, 167, 48]]) {
      expect(getSquircleGeometry(w, h, r).radius).toBe(r);
    }
  });

  it('keeps the 24px card token on a card, so its corner reads as a squircle', () => {
    expect(getSquircleGeometry(351, 130, 24).radius).toBe(24);
    expect(getSquircleGeometry(358, 158, 24).extent).toBeCloseTo(38.4, 9);
  });

  it('keeps smaller token radii untouched on surfaces with room for them', () => {
    expect(getSquircleGeometry(351, 167, 14).radius).toBe(14);
    expect(getSquircleGeometry(200, 100, 10).radius).toBe(10);
  });

  it('shrinks a squircle radius on a short box so its sides stay straight, never shortening the smoothing', () => {
    expect(getSquircleGeometry(157, 36, 10)).toEqual({ radius: 10, smoothing: 0.6, extent: 16 });
    expect(getSquircleGeometry(157, 40, 14).radius).toBe(12.5);
    expect(getSquircleGeometry(358, 55, 28).radius).toBeCloseTo(55 * SQUIRCLE_MAX_FRACTION, 9);
    for (const [w, h, r] of [[157, 40, 14], [358, 55, 28], [60, 60, 28], [101, 24, 9]]) {
      const g = getSquircleGeometry(w, h, r);
      expect(g.smoothing).toBe(0.6);
      expect(g.extent * 2).toBeLessThanOrEqual(Math.min(w, h) + 1e-9);
    }
  });

  it('gives a nested button a smaller radius than its card', () => {
    const card = getSquircleGeometry(351, 130, 20).radius;
    const button = getSquircleGeometry(157, 36, 14).radius;
    const chip = getSquircleGeometry(101, 24, 8).radius;
    expect(card).toBeGreaterThan(button);
    expect(button).toBeGreaterThan(chip);
  });

  it('draws an identical corner on a small card and a huge card with the same radius', () => {
    const corner = (w: number) => samplePath(getSquirclePath(w, 120, 16)).filter((p) => p[0] > w - 30 && p[1] < 30);
    const small = corner(200);
    const huge = corner(900);
    expect(small.length).toBeGreaterThan(20);
    expect(huge).toHaveLength(small.length);
    small.forEach((p, k) => {
      expect(huge[k][0] - 700).toBeCloseTo(p[0], 3);
      expect(huge[k][1]).toBeCloseTo(p[1], 3);
    });
  });

  it.each(UI_SHAPES)('the corner never runs past the middle of the short side: $name', ({ w, h, r }) => {
    expect(getSquircleGeometry(w, h, r).extent).toBeLessThanOrEqual(Math.min(w, h) / 2);
  });

  it.each(roomy)('the full 60% corner leaves a flat run on every side: $name', ({ w, h, r }) => {
    const g = getSquircleGeometry(w, h, r);
    expect(g.smoothing).toBe(0.6);
    expect(Math.min(w, h) - 2 * g.extent).toBeGreaterThan(0);
    expect(hasStraightParallelEdges(getSquirclePath(w, h, r))).toBe(true);
  });
});

describe('pills and circles', () => {
  it('turns pill intent on a square into a true circle', () => {
    const d = getSquirclePath(56, 56, PILL_INTENT_PX);
    const pts = samplePath(d);
    expect(pts.length).toBeGreaterThan(100);
    for (const p of pts) expect(dist(p, [28, 28])).toBeCloseTo(28, 2);
    expect(getContinuousSuperellipsePath(56, 56)).toBe(d);
  });

  it('turns a radius of half the height into a capsule with semicircular ends', () => {
    const pts = samplePath(getSquirclePath(200, 36, 18)).filter((p) => p[0] < 18);
    expect(pts.length).toBeGreaterThan(20);
    for (const p of pts) expect(dist(p, [18, 18])).toBeCloseTo(18, 2);
  });

  it('clamps pill intent to the capsule', () => {
    expect(getSquirclePath(30, 20, 999)).toBe(getSquirclePath(30, 20, 10));
    expect(getSuperellipseSquirclePath(30, 20, 999)).toBe(getSuperellipseSquirclePath(30, 20, 10));
  });

  it('supports per-corner radii (e.g. a sheet rounded only on top)', () => {
    const d = getSquircleCornersPath(200, 80, { topLeft: 20, topRight: 20, bottomRight: 0, bottomLeft: 0 });
    const pts = samplePath(d);
    expect(pts.length).toBeGreaterThan(20);
    expect(pts.some((p) => p[0] === 200 && p[1] === 80)).toBe(true);
    expect(pts.some((p) => p[0] === 0 && p[1] === 80)).toBe(true);
    expect(d.startsWith('M 168 0')).toBe(true);
  });
});

describe('one universal shape', () => {
  it('every generator emits the same path for the same box', () => {
    const ref = getSquirclePath(170, 70, 20, 0.6, 3, 4);
    expect(getSuperellipseSquirclePath(170, 70, 20, 5, 3, 4)).toBe(ref);
    expect(getContinuousSquirclePath(170, 70, 20, 3, 4)).toBe(ref);
    expect(getSuperellipseClipPath(170, 70, 20, 5, 3, 4)).toBe(`path("${ref}")`);
    expect(getFigmaSquirclePath({ width: 170, height: 70, cornerRadius: 20, cornerSmoothing: 0.6 })).toBe(getSquirclePath(170, 70, 20));
    expect(getSquircleCornersPath(170, 70, { topLeft: 20, topRight: 20, bottomRight: 20, bottomLeft: 20 })).toBe(
      getSquirclePath(170, 70, 20)
    );
  });

  it('the measured clip-path hook (Container, Button, GlassCard, cards) uses the same path', () => {
    const { result } = renderHook(() => useMeasuredSuperellipseClip({ width: 60, height: 60, cornerRadius: 28 }));
    expect(result.current.clipPath).toBe(`path("${getSquirclePath(60, 60, 28)}")`);
  });

  it('no component draws its own squircle with figma-squircle', () => {
    const root = path.resolve(__dirname, '../../components');
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.tsx?$/.test(entry.name) && /\bgetSvgPath\s*\(/.test(fs.readFileSync(full, 'utf8'))) {
          offenders.push(path.relative(root, full));
        }
      }
    };
    walk(root);
    expect(offenders).toEqual([]);
  });

  it.each([
    { width: 0, height: 0, expected: 'M 0 0 H 0 V 0 H 0 Z' },
    { width: -10, height: 20, expected: 'M 0 0 H -10 V 20 H 0 Z' },
    { width: 20, height: -10, expected: 'M 0 0 H 20 V -10 H 0 Z' },
  ])('falls back to a plain rect for degenerate boxes ($width x $height)', ({ width, height, expected }) => {
    expect(getSquirclePath(width, height, 20)).toBe(expected);
  });

  it('offsets the whole outline by (x0, y0)', () => {
    const base = samplePath(getSquirclePath(200, 100, 20));
    const moved = samplePath(getSquirclePath(200, 100, 20, 0.6, 10, 15));
    expect(moved).toHaveLength(base.length);
    moved.forEach((p, k) => {
      expect(p[0]).toBeCloseTo(base[k][0] + 10, 3);
      expect(p[1]).toBeCloseTo(base[k][1] + 15, 3);
    });
  });
});
