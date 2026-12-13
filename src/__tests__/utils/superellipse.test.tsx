/**
 * superellipse.test.tsx — Mathematical legitimacy of the superellipse shape.
 *
 * A continuous squircle is a superellipse |x/a|^n + |y/b|^n = 1 with n ≈ 4–5.
 * `border-radius` alone can only draw n = 2 (quarter-circle) arcs, so these
 * tests assert the equation itself (within tolerance — not snapshots) and
 * that the primary shape mechanism is corner-shape + SVG clip-path, with
 * border-radius kept as fallback only.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import {
  SUPERELLIPSE_EXPONENT,
  SUPERELLIPSE_MIN_EXPONENT,
  SUPERELLIPSE_MAX_EXPONENT,
  clampSuperellipseExponent,
  superellipsePoint,
  superellipseEquationValue,
  isOnSuperellipse,
  getSuperellipsePath,
  getSuperellipseClipPath,
  hasStraightParallelEdges,
  usesSuperellipsePrimary,
} from '../../utils/superellipse';
import { Superellipse } from '../../components/common/Superellipse';


function extractMoveLineVertices(svgPath: string): Array<{ x: number; y: number }> {
  const vertices: Array<{ x: number; y: number }> = [];
  const re = /[ML]\s*(-?[\d.]+)\s+(-?[\d.]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(svgPath)) !== null) {
    vertices.push({ x: Number(m[1]), y: Number(m[2]) });
  }
  return vertices;
}

describe('superellipse mathematics (|x/a|^n + |y/b|^n = 1)', () => {
  it('defaults to an exponent inside the continuous squircle range [4, 5]', () => {
    expect(SUPERELLIPSE_EXPONENT).toBeGreaterThanOrEqual(SUPERELLIPSE_MIN_EXPONENT);
    expect(SUPERELLIPSE_EXPONENT).toBeLessThanOrEqual(SUPERELLIPSE_MAX_EXPONENT);
    expect(SUPERELLIPSE_MIN_EXPONENT).toBe(4);
    expect(SUPERELLIPSE_MAX_EXPONENT).toBe(5);
  });

  it('clamps out-of-range exponents into the continuous squircle range [4, 5]', () => {
    expect(clampSuperellipseExponent(2)).toBe(4);
    expect(clampSuperellipseExponent(10)).toBe(5);
    expect(clampSuperellipseExponent(Number.NaN)).toBe(SUPERELLIPSE_EXPONENT);
    expect(clampSuperellipseExponent(4.5)).toBe(4.5);
  });

  it.each([4, 4.5, 5])('sampled points satisfy the equation within 1e-6 for n=%s', (n) => {
    for (const [a, b] of [[100, 50], [37, 37], [200, 19]] as Array<[number, number]>) {
      for (let k = 0; k < 64; k += 1) {
        const theta = (2 * Math.PI * k) / 64;
        const p = superellipsePoint(a, b, n, theta);
        expect(isOnSuperellipse(p.x, p.y, a, b, n)).toBe(true);
        expect(superellipseEquationValue(p.x, p.y, a, b, n)).toBeCloseTo(1, 6);
      }
    }
  });

  it('every vertex of the full-shape path satisfies the equation within rounding tolerance', () => {
    const width = 200;
    const height = 100;
    const svgPath = getSuperellipsePath(width, height, 5);
    const vertices = extractMoveLineVertices(svgPath);
    expect(vertices.length).toBeGreaterThan(90);
    expect(svgPath.endsWith('Z')).toBe(true);
    for (const v of vertices) {
      const value = superellipseEquationValue(v.x, v.y, width / 2, height / 2, 5, width / 2, height / 2);
      expect(Math.abs(value - 1)).toBeLessThan(0.01);
    }
  });

  it('is squarer than a rounded rectangle (n = 2 circle corner would sit closer in)', () => {
    // Corner-box of radius r: at 45° the n = 5 superellipse pushes the corner
    // midpoint outward vs the n = 2 quarter-circle (r·cos45° ≈ 0.707r).
    const r = 20;
    const corner = superellipsePoint(r, r, 5, Math.PI / 4);
    const circleMid = r * Math.cos(Math.PI / 4);
    expect(corner.x).toBeGreaterThan(circleMid + 0.05 * r);
    expect(corner.x).toBeLessThan(r);
    // Off-curve control check: the equation verifier rejects circle points.
    expect(isOnSuperellipse(circleMid, circleMid, r, r, 5)).toBe(false);
  });

  it('generates a deterministic SVG clip-path (primary mechanism, not border-radius)', () => {
    const clip = getSuperellipseClipPath(200, 100, 20, 5);
    expect(clip.startsWith('path("M')).toBe(true);
    expect(/c\s/i.test(clip)).toBe(true);
    expect(clip.endsWith('")')).toBe(true);
    expect(getSuperellipseClipPath(200, 100, 20, 5)).toBe(clip);
    // Aspect-ratio awareness: straight parallel edges maintained regardless of width or height
    expect(hasStraightParallelEdges(clip.slice(6, -2))).toBe(true);
    const wideClip = getSuperellipseClipPath(500, 60, 20);
    const tallClip = getSuperellipseClipPath(60, 500, 20);
    expect(hasStraightParallelEdges(wideClip.slice(6, -2))).toBe(true);
    expect(hasStraightParallelEdges(tallClip.slice(6, -2))).toBe(true);
  });
});

describe('border-radius is fallback only, never the primary mechanism', () => {
  it('accepts corner-shape + SVG clip-path as the primary mechanism', () => {
    expect(
      usesSuperellipsePrimary({
        cornerShape: 'squircle',
        clipPath: getSuperellipseClipPath(200, 100, 20, 5),
      })
    ).toBe(true);
  });

  it('rejects border-radius-only styles as the primary mechanism', () => {
    expect(usesSuperellipsePrimary({ borderRadius: '20px' })).toBe(false);
    expect(
      usesSuperellipsePrimary({
        borderRadius: 'var(--universal-glass-radius,20px)',
        cornerShape: 'squircle',
      })
    ).toBe(false);
    expect(usesSuperellipsePrimary({})).toBe(false);
  });

  it('renders the Superellipse component with clip-path + corner-shape as primary', () => {
    Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get() { return 200; } });
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get() { return 100; } });
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });

    const { unmount } = render(<Superellipse data-testid="se-shape" />);
    const el = screen.getByTestId('se-shape');
    expect(el).toHaveStyle({cornerShape:'squircle'});
    expect(el.style.clipPath.startsWith('path("M')).toBe(true);
    expect(/c\s/i.test(el.style.clipPath)).toBe(true);
    // When measured clip-path is active, borderRadius is set to '0px' so the apex isn't clipped by standard border-radius.
    expect(el).toHaveStyle({borderRadius:'0px'});
    expect(
      usesSuperellipsePrimary({ cornerShape: el.style.getPropertyValue('corner-shape'), clipPath: el.style.clipPath })
    ).toBe(true);
    unmount();
  });

  it('renders the Superellipse component with token fallback before measurement', () => {
    const { unmount } = render(<Superellipse data-testid="se-fallback" clip={false} />);
    const el = screen.getByTestId('se-fallback');
    expect(el).toHaveStyle({borderRadius:'var(--r-control, 14px)'});
    unmount();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    // @ts-expect-error: test cleanup restores jsdom defaults
    delete HTMLElement.prototype.offsetWidth;
    // @ts-expect-error: test cleanup restores jsdom defaults
    delete HTMLElement.prototype.offsetHeight;
  });
});
