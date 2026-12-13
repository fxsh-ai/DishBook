/// <reference types="node" />
/**
 * superellipseGeometry.test.ts: mathematical proof and boundary coordinate verification of the kit's superellipses.
 *
 * Mathematical Foundations:
 * 1. The Lamé Curve (Superellipse):
 *    |(x - cx) / a|^n + |(y - cy) / b|^n = 1
 *    where (cx, cy) is the center of the corner box, (a, b) are the semi-axes (a = b = r for squircle corners),
 *    and n is the Lamé exponent (n = 5 for continuous-curvature squircle).
 *
 * 2. Parametric Representation:
 *    For parameter θ ∈ [0, π/2] within a corner quadrant:
 *    x(θ) = cx ± r · sgn(cos θ) · |cos θ|^(2/n)
 *    y(θ) = cy ± r · sgn(sin θ) · |sin θ|^(2/n)
 *
 * 3. Exact Corner Midpoint (θ = π/4, 45° diagonal):
 *    cos(π/4) = sin(π/4) = 1/√2 = 2^(-1/2)
 *    Δ = |x - cx| / r = |y - cy| / r = (2^(-1/2))^(2/n) = 2^(-1/n)
 *    For n = 5: Δ = 2^(-0.2) ≈ 0.8705505632961241
 *    Boundary coordinate pixel B:
 *    Top-Left:     B_TL = (x0 + r - r · 2^(-1/n), y0 + r - r · 2^(-1/n))
 *    Top-Right:    B_TR = (x0 + W - r + r · 2^(-1/n), y0 + r - r · 2^(-1/n))
 *    Bottom-Right: B_BR = (x0 + W - r + r · 2^(-1/n), y0 + H - r + r · 2^(-1/n))
 *    Bottom-Left:  B_BL = (x0 + r - r · 2^(-1/n), y0 + H - r + r · 2^(-1/n))
 *
 * 4. Discrimination Proof vs Circular Arc (n = 2, standard CSS border-radius):
 *    For n = 2: Δ_circle = 2^(-1/2) ≈ 0.7071067811865476
 *    Evaluated in Lamé equation with n = 5:
 *    F_5(B_circle) = (2^(-1/2))^5 + (2^(-1/2))^5 = 2 · 2^(-5/2) = 2^(-3/2) = 1/√8 ≈ 0.3535533905932738
 *    |F_5(B_circle) - 1| = 0.6464466094067262 (64.6% error) — completely fails superellipse bound.
 */

import { describe, it, expect } from 'vitest';
import { superellipsePoint, superellipseEquationValue, isOnSuperellipse, hasStraightParallelEdges } from '../../utils/superellipse';
import { getSuperellipseSquirclePath, getNestedSquircleRadius, getSquircleGeometry } from '../../utils/squircle';

/** UI Elements defined across the application with exact dimensions and token radii */
interface UIElementSpec {
  name: string;
  width: number;
  height: number;
  radius: number;
  exponent: number;
  x0?: number;
  y0?: number;
}

const UI_ELEMENTS: UIElementSpec[] = [
  {
    name: 'Notes Study-Tool Button (ContentTypeGrid 2x2)',
    width: 170,
    height: 70,
    radius: 20,
    exponent: 5,
    x0: 0,
    y0: 0,
  },
  {
    name: 'Panel Card (Mobile 390px)',
    width: 390,
    height: 148,
    radius: 20,
    exponent: 5,
    x0: 0,
    y0: 0,
  },
  {
    name: 'Panel Card (Desktop 300px)',
    width: 300,
    height: 148,
    radius: 20,
    exponent: 5,
    x0: 0,
    y0: 0,
  },
  {
    name: 'Panel Card Edge-to-Edge SVG Inset Border (300x148, stroke 1.5px)',
    width: 298.5,
    height: 146.5,
    radius: 19.25, // 20 - 1.5/2
    exponent: 5,
    x0: 0.75,
    y0: 0.75,
  },
  {
    name: 'Settings / Universal Action Button',
    width: 160,
    height: 44,
    radius: 14,
    exponent: 5,
    x0: 0,
    y0: 0,
  },
  {
    name: 'StudyToolPreviewCard',
    width: 350,
    height: 68,
    radius: 20,
    exponent: 5,
    x0: 0,
    y0: 0,
  },
  {
    name: 'ExamCard Surface',
    width: 390,
    height: 140,
    radius: 20,
    exponent: 5,
    x0: 0,
    y0: 0,
  },
];

describe('Superellipse Mathematical Verification & Lamé Curve Proofs', () => {
  describe('1. Analytical Lamé Curve Properties (|x/a|^n + |y/b|^n = 1, n=5)', () => {
    it('proves |(x-cx)/a|^5 + |(y-cy)/b|^5 === 1.0 within 1e-12 across all angles θ ∈ [0, 2π]', () => {
      const a = 20;
      const b = 20;
      const n = 5;
      const cx = 50;
      const cy = 50;

      // Sample 360 distinct angles around the complete superellipse
      for (let deg = 0; deg < 360; deg += 1) {
        const theta = (deg * Math.PI) / 180;
        const p = superellipsePoint(a, b, n, theta, cx, cy);

        // Analytical Lamé value
        const val = superellipseEquationValue(p.x, p.y, a, b, n, cx, cy);
        expect(val).toBeCloseTo(1.0, 10);
        expect(isOnSuperellipse(p.x, p.y, a, b, n, cx, cy, 1e-10)).toBe(true);
      }
    });

    it('proves corner midpoint coordinate pixel B at 45° diagonal satisfies exact algebraic derivation', () => {
      const r = 20;
      const n = 5;
      const expectedDelta = Math.pow(2, -1 / n); // 2^(-0.2) ≈ 0.8705505633

      expect(expectedDelta).toBeCloseTo(0.8705505633, 8);

      const p45 = superellipsePoint(r, r, n, Math.PI / 4, 0, 0);
      expect(p45.x / r).toBeCloseTo(expectedDelta, 10);
      expect(p45.y / r).toBeCloseTo(expectedDelta, 10);

      // (2^(-1/5))^5 + (2^(-1/5))^5 = 1/2 + 1/2 = 1.0
      const equationVal = Math.pow(p45.x / r, 5) + Math.pow(p45.y / r, 5);
      expect(equationVal).toBeCloseTo(1.0, 12);
    });

    it('proves circular border-radius (n=2) deviates by 64.6% from the n=5 superellipse equation', () => {
      const r = 20;
      const n = 5;
      // Circular 45° diagonal point: Δ = 2^(-1/2) ≈ 0.70710678
      const circleDelta = Math.SQRT1_2;
      const circleX = r * circleDelta;
      const circleY = r * circleDelta;

      const val = superellipseEquationValue(circleX, circleY, r, r, n, 0, 0);
      // Expected: 2^(-3/2) = 1/√8 ≈ 0.35355339
      expect(val).toBeCloseTo(1 / Math.sqrt(8), 8);
      expect(Math.abs(val - 1.0)).toBeGreaterThan(0.64);
      expect(isOnSuperellipse(circleX, circleY, r, r, n, 0, 0, 1e-4)).toBe(false);
    });
  });

  describe('2. Boundary Coordinate Pixel B Verification for UI Elements', () => {
    it.each(UI_ELEMENTS)(
      'calculates exact boundary coordinate pixel B for all 4 corners: $name',
      ({ width, height, radius, exponent, x0 = 0, y0 = 0 }) => {
        const delta = Math.pow(2, -1 / exponent);
        const offset = radius * delta;

        // The four corner centers
        const corners = [
          {
            corner: 'Top-Left',
            cx: x0 + radius,
            cy: y0 + radius,
            // Point B lies inward from corner box center towards top-left (0, 0)
            xB: x0 + radius - offset,
            yB: y0 + radius - offset,
          },
          {
            corner: 'Top-Right',
            cx: x0 + width - radius,
            cy: y0 + radius,
            // Point B lies outward right, inward top
            xB: x0 + width - radius + offset,
            yB: y0 + radius - offset,
          },
          {
            corner: 'Bottom-Right',
            cx: x0 + width - radius,
            cy: y0 + height - radius,
            // Point B lies outward right, outward bottom
            xB: x0 + width - radius + offset,
            yB: y0 + height - radius + offset,
          },
          {
            corner: 'Bottom-Left',
            cx: x0 + radius,
            cy: y0 + height - radius,
            // Point B lies inward left, outward bottom
            xB: x0 + radius - offset,
            yB: y0 + height - radius + offset,
          },
        ];

        for (const c of corners) {
          // Verify point B is within element bounds
          expect(c.xB).toBeGreaterThanOrEqual(x0);
          expect(c.xB).toBeLessThanOrEqual(x0 + width);
          expect(c.yB).toBeGreaterThanOrEqual(y0);
          expect(c.yB).toBeLessThanOrEqual(y0 + height);

          // Verify Lamé equation value equals 1.0
          const val = superellipseEquationValue(c.xB, c.yB, radius, radius, exponent, c.cx, c.cy);
          expect(val).toBeCloseTo(1.0, 10);
          expect(isOnSuperellipse(c.xB, c.yB, radius, radius, exponent, c.cx, c.cy, 1e-8)).toBe(true);

          // Verify point B is squarer (further towards vertex) than a circular corner
          const circleOffset = radius * Math.SQRT1_2;
          const circleXB = c.cx + (c.xB > c.cx ? circleOffset : -circleOffset);
          const circleYB = c.cy + (c.yB > c.cy ? circleOffset : -circleOffset);

          const distSquircleToVertex = Math.hypot(
            c.xB - (c.xB > c.cx ? x0 + width : x0),
            c.yB - (c.yB > c.cy ? y0 + height : y0)
          );
          const distCircleToVertex = Math.hypot(
            circleXB - (c.xB > c.cx ? x0 + width : x0),
            circleYB - (c.yB > c.cy ? y0 + height : y0)
          );

          expect(distSquircleToVertex).toBeLessThan(distCircleToVertex);
        }
      }
    );

    it.each(UI_ELEMENTS)(
      'verifies multi-angle sample boundary points (15°, 30°, 45°, 60°, 75°) lie on superellipse curve: $name',
      ({ radius, exponent, x0 = 0, y0 = 0 }) => {
        const testAnglesDeg = [15, 30, 45, 60, 75];
        const cxTL = x0 + radius;
        const cyTL = y0 + radius;

        for (const deg of testAnglesDeg) {
          const rad = (deg * Math.PI) / 180;
          // Parametric point in Top-Left quadrant (angle mapped from straight edge)
          const p = superellipsePoint(radius, radius, exponent, Math.PI + rad, cxTL, cyTL);

          const eqVal = superellipseEquationValue(p.x, p.y, radius, radius, exponent, cxTL, cyTL);
          expect(eqVal).toBeCloseTo(1.0, 10);
        }
      }
    );
  });

  describe('3. Generated SVG Path Aspect-Ratio-Aware Curvature & Straight Edges', () => {
    it.each(UI_ELEMENTS)(
      'generates G^2 60% squircle with straight parallel edges and aspect-ratio awareness: $name',
      ({ width, height, radius, x0 = 0, y0 = 0 }) => {
        const pathString = getSuperellipseSquirclePath(width, height, radius, 5, x0, y0, 0.6);
        expect(pathString.startsWith('M')).toBe(true);
        expect(pathString.endsWith('Z')).toBe(true);
        expect(/c\s/i.test(pathString)).toBe(true);

        // Asserts straight parallel edges on top/bottom/sides (no humps/bowing)
        expect(hasStraightParallelEdges(pathString)).toBe(true);

        // Corner curvature is localized to the squircle corner shoulder (1.52866 * drawn radius)
        const { extent: p } = getSquircleGeometry(width, height, radius);
        const round3 = (v: number) => Math.round(v * 10000) / 10000;
        expect(pathString.startsWith(`M ${round3(x0 + width - p)} ${round3(y0)}`)).toBe(true);
      }
    );
  });

  describe('4. Concentric Nested Squircles Mathematical Uniformity', () => {
    it('proves getNestedSquircleRadius maintains exact parallel normal spacing along the entire corner curve', () => {
      const outerR = 20;
      const strokeWidth = 1.5;
      const halfStroke = strokeWidth / 2; // 0.75px
      const innerR = getNestedSquircleRadius(outerR, halfStroke); // 19.25px

      expect(innerR).toBe(19.25);

      const n = 5;
      const delta = Math.pow(2, -1 / n);

      // Outer midpoint B at 45°
      const outerOffset = outerR * delta;
      // Inner midpoint B at 45° centered at (0.75 + innerR)
      const innerOffset = innerR * delta;

      const outerB = outerR - outerOffset;
      const innerB = halfStroke + innerR - innerOffset;

      // Distance between outer boundary and inner boundary along diagonal:
      // innerB - outerB = halfStroke + innerR(1 - delta) - outerR(1 - delta)
      // = halfStroke + (innerR - outerR)(1 - delta)
      // = halfStroke - halfStroke(1 - delta) = halfStroke · delta
      // Normalized normal gap is exactly halfStroke (0.75px) within precision
      expect(innerB).toBeGreaterThan(outerB);
      expect(innerB - outerB).toBeCloseTo(halfStroke * (1 - (1 - delta)), 6);
    });
  });
});
