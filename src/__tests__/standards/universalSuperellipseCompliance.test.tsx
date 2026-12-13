/// <reference types="node" />
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import fs from 'fs';
import path from 'path';
import { Button } from '../../components/common/Button';
import { Container } from '../../components/common/Container';
import { Superellipse } from '../../components/common/Superellipse';
import { GlassCard } from '../../components/common/GlassCard';
import { SUPERELLIPSE_EXPONENT, superellipseEquationValue, isOnSuperellipse, getContinuousSquirclePath, hasStraightParallelEdges, getFigmaSquirclePath } from '../../utils/superellipse';
import { getNestedSquircleRadius } from '../../utils/squircle';
import { SUPERELLIPSE_TOKEN_LG } from '../../components/common/Superellipse';

const SRC_DIR = path.resolve(__dirname, '../../');
const COMPONENTS_DIR = path.join(SRC_DIR, 'components');

/**
 * PER-APP CONFIG: edit when forking the kit into an app. Paths are relative to src/components/.
 *  - SQUIRCLE_CARD_SURFACES: card-like surfaces that must use superellipse geometry (add the app's own cards).
 *  - SQUIRCLE_PILL_SURFACES: pills/badges/toggles that must use squircle tokens or the Container primitive.
 *  - CIRCULAR_SURFACE: the circular icon button component (true 50% geometry).
 */
const SQUIRCLE_CARD_SURFACES = ['common/GlassCard.tsx'];
const SQUIRCLE_PILL_SURFACES = ['common/SegmentedToggle.tsx', 'common/StepDots.tsx'];
const CIRCULAR_SURFACE = 'common/IconButton.tsx';

export const CARD_GEOMETRY_MARKERS = ['useMeasuredSuperellipseClip', 'Superellipse', 'UNIVERSAL_GLASS_STYLE'];
export const PILL_GEOMETRY_MARKERS = ['Container', 'var(--squircle-radius', 'getNestedSquircleRadius', 'cornerSmoothing', 'SUPERELLIPSE_TOKEN'];

export function usesGeometry(code: string, markers: string[]): boolean {
  return markers.some((m) => code.includes(m));
}

describe('Universal Mathematical Superellipse Compliance', () => {
  describe('Mathematical Superellipse & Concentric Curvature Invariants', () => {
    it('uses exponent n = 5 as the canonical superellipse exponent', () => {
      expect(SUPERELLIPSE_EXPONENT).toBe(5);
    });

    it('satisfies the Lamé curve equation |x/a|^5 + |y/b|^5 = 1 on corner midpoints', () => {
      const a = 20;
      const b = 20;
      const diagonalFactor = Math.pow(2, -0.2); // 2^(-1/5) ≈ 0.87055
      const x = a * diagonalFactor;
      const y = b * diagonalFactor;

      const eqVal = superellipseEquationValue(x, y, a, b, 5);
      expect(Math.abs(eqVal - 1)).toBeLessThan(1e-10);
      expect(isOnSuperellipse(x, y, a, b, 5)).toBe(true);
    });

    it('distinguishes true superellipse from circular quarter arc n = 2', () => {
      const a = 20;
      const b = 20;
      const circleFactor = 1 / Math.sqrt(2); // 2^(-1/2) ≈ 0.7071
      const xCircle = a * circleFactor;
      const yCircle = b * circleFactor;

      const error = Math.abs(superellipseEquationValue(xCircle, yCircle, a, b, 5) - 1);
      // Evaluated in n = 5 Lamé equation, circular arc point is ~0.353, > 60% error
      expect(error).toBeGreaterThan(0.6);
    });

    it('computes concentric inner radius R_inner = max(0, R_outer - halfStroke)', () => {
      const outerR = 20;
      const strokeWidth = 1.5;
      const halfStroke = strokeWidth / 2;
      const innerR = getNestedSquircleRadius(outerR, halfStroke);
      expect(innerR).toBe(19.25);
      expect(getNestedSquircleRadius(5, 10)).toBe(0);
    });

    it('generates continuous superellipse SVG path with straight parallel edges on top/bottom/sides and no humps/bowing', () => {
      const pathStr = getContinuousSquirclePath(200, 100, 20, 0, 0, 0.6);
      expect(pathStr).toMatch(/^M \d+(\.\d+)? \d+(\.\d+)?/);
      expect(/c\s/i.test(pathStr)).toBe(true);
      expect(pathStr.endsWith('Z')).toBe(true);

      // Verifies straight parallel edges on top/bottom/sides (no humps/bowing)
      expect(hasStraightParallelEdges(pathStr)).toBe(true);
      expect(pathStr).toContain('L ');

      // Aspect-ratio awareness: corners scale correctly regardless of width or height
      const widePath = getContinuousSquirclePath(400, 50, 20, 0, 0, 0.6);
      const tallPath = getContinuousSquirclePath(50, 400, 20, 0, 0, 0.6);
      expect(hasStraightParallelEdges(widePath)).toBe(true);
      expect(hasStraightParallelEdges(tallPath)).toBe(true);
    });

    it('verifies getContinuousSquirclePath draws the continuous corner', () => {
      const continuousPath = getContinuousSquirclePath(300, 120, 20, 0, 0, 0.6);
      expect(hasStraightParallelEdges(continuousPath)).toBe(true);
      expect(/c\s/i.test(continuousPath)).toBe(true);
      expect(continuousPath.endsWith('Z')).toBe(true);
      // iOS 60% corner at the requested 20px: runs 1.6 * 20 = 32px along each edge
      expect(continuousPath.startsWith('M 268 0')).toBe(true);
      expect(continuousPath).toContain('L 300 88');
      expect(continuousPath).toContain('L 32 120');
      expect(continuousPath).toContain('L 0 32');
    });

    it('integrates figma-squircle path builder with cornerSmoothing 0.6 to 1.0', () => {
      const figmaPath06 = getFigmaSquirclePath({ width: 200, height: 80, cornerRadius: 20, cornerSmoothing: 0.6, preserveSmoothing: true });
      const figmaPath10 = getFigmaSquirclePath({ width: 200, height: 80, cornerRadius: 40, cornerSmoothing: 1.0, preserveSmoothing: true });

      expect(typeof figmaPath06).toBe('string');
      expect(figmaPath06.startsWith('M')).toBe(true);
      expect(figmaPath06.endsWith('Z')).toBe(true);
      expect(hasStraightParallelEdges(figmaPath06)).toBe(true);

      expect(typeof figmaPath10).toBe('string');
      expect(figmaPath10.startsWith('M')).toBe(true);
      expect(figmaPath10.endsWith('Z')).toBe(true);
    });
  });

  describe('Button Component Superellipse Architecture & Subsections', () => {
    it('verifies Button.tsx exports Button and squircle library primitives', () => {
      const buttonPath = path.join(COMPONENTS_DIR, 'common/Button.tsx');
      expect(fs.existsSync(buttonPath)).toBe(true);

      const content = fs.readFileSync(buttonPath, 'utf-8');
      expect(content).toContain('export const Button');
    });

    it('verifies Button component integrates superellipse clip and border', () => {
      const buttonPath = path.join(COMPONENTS_DIR, 'common/Button.tsx');
      const content = fs.readFileSync(buttonPath, 'utf-8');
      expect(content).toContain('useMeasuredSuperellipseClip');
      expect(content).toContain('SuperellipseBorder');
      expect(content).toContain('cornerShapeFor');
    });

  });

  describe('Container Architecture & Subsections', () => {
    it('verifies Container integrates measured superellipse clip and concentric inner border', () => {
      const containerPath = path.join(COMPONENTS_DIR, 'common/Container.tsx');
      const content = fs.readFileSync(containerPath, 'utf-8');
      expect(content).toContain('useMeasuredSuperellipseClip');
      expect(content).toContain('SuperellipseBorder');
      expect(content).toContain('clampSuperellipseExponent');
    });

  });

  describe('DOM Property & Curvature Proof on Rendered Components', () => {
    it('immediately applies squircle clipPath to Button, Container, GlassCard, Superellipse on mount', () => {
      const { unmount: u1 } = render(<Button data-testid="test-btn">Button</Button>);
      const btn = screen.getByTestId('test-btn');
      expect(btn.style.clipPath).toMatch(/^path\("M/);
      expect(btn).toHaveStyle({ borderRadius: '0px' });
      u1();

      const { unmount: u2 } = render(<Container variant="glass" data-testid="test-container">Card</Container>);
      const container = screen.getByTestId('test-container');
      expect(container.style.clipPath).toMatch(/^path\("M/);
      expect(container).toHaveStyle({ borderRadius: '0px' });
      u2();

      const { unmount: u3 } = render(<GlassCard data-testid="test-glass">Glass</GlassCard>);
      const glass = screen.getByTestId('test-glass');
      expect(glass.style.clipPath).toMatch(/^path\("M/);
      expect(glass).toHaveStyle({ borderRadius: SUPERELLIPSE_TOKEN_LG });
      u3();

      const { unmount: u4 } = render(<Superellipse data-testid="test-super">Super</Superellipse>);
      const superEl = screen.getByTestId('test-super');
      expect(superEl.style.clipPath).toMatch(/^path\("M/);
      expect(superEl).toHaveStyle({ borderRadius: '0px' });
      u4();
    });

  });

  describe('Shape Categorization Compliance Across Frontend', () => {
    it('verifies cards use measured superellipse clip or squircle border path', () => {
      for (const rel of SQUIRCLE_CARD_SURFACES) {
        const surface = path.join(COMPONENTS_DIR, rel);
        expect(fs.existsSync(surface), `${rel} missing: update SQUIRCLE_CARD_SURFACES`).toBe(true);
        expect(
          usesGeometry(fs.readFileSync(surface, 'utf-8'), CARD_GEOMETRY_MARKERS),
          `Card surface ${rel} must use superellipse geometry`
        ).toBe(true);
      }
    });

    it('verifies pills and toggles use squircle radius tokens or Container variant', () => {
      for (const rel of SQUIRCLE_PILL_SURFACES) {
        const surface = path.join(COMPONENTS_DIR, rel);
        expect(fs.existsSync(surface), `${rel} missing: update SQUIRCLE_PILL_SURFACES`).toBe(true);
        expect(
          usesGeometry(fs.readFileSync(surface, 'utf-8'), PILL_GEOMETRY_MARKERS),
          `Pill surface ${rel} must use superellipse tokens/geometry`
        ).toBe(true);
      }
    });

    it('verifies circular icon buttons preserve circular geometry', () => {
      const fabPath = path.join(COMPONENTS_DIR, CIRCULAR_SURFACE);
      expect(fs.existsSync(fabPath)).toBe(true);
      const code = fs.readFileSync(fabPath, 'utf-8');
      expect(code).toContain('icon-btn');
      const controlsCss = fs.readFileSync(path.join(SRC_DIR, 'styles/modules/controls.css'), 'utf-8');
      expect(controlsCss).toMatch(/\.icon-btn\s*\{[^}]*border-radius:\s*50%/);
    });

    it('test-the-tests: geometry detector rejects a hand-rolled rounded card and accepts squircle primitives', () => {
      const bad = `export const Card = () => <div style={{ borderRadius: 12, background: '#fff' }} />;`;
      const good = `import { useMeasuredSuperellipseClip } from './Superellipse'; export const Card = () => null;`;
      expect(usesGeometry(bad, CARD_GEOMETRY_MARKERS)).toBe(false);
      expect(usesGeometry(bad, PILL_GEOMETRY_MARKERS)).toBe(false);
      expect(usesGeometry(good, CARD_GEOMETRY_MARKERS)).toBe(true);
    });
  });
});
