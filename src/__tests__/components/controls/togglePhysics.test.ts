/**
 * togglePhysics.test.ts — Unit tests for fluid tail, boundary compression, and squeeze physics.
 *
 * Verifies:
 * - Idle state baseline metrics (symmetric 1.0x bounds).
 * - Forward and reverse horizontal in-flight stretch ratio dynamics.
 * - Left and right border clamping invariants preventing expansion past edges.
 * - Volume conservation physics via vertical scale compression during horizontal stretch.
 * - Horizontal scale compression and progressive resistance stiffness against borders.
 * - Deadband threshold filtering and vertical deflection/scale deformations.
 * - Consolidated border clamping, stretch saturation, vertical wall physics, and squeeze scale mechanics.
 */

import { describe, it, expect } from 'vitest';
import {
  calculateSegmentThumbBounds,
  calculateSqueezeScale,
  calculateVerticalWallPhysics,
  MAX_VERTICAL_TRANSLATE_PX,
  WALL_SPAN_SQUASH,
} from '../../../components/common/togglePhysics';

describe('SegmentedToggle Tail & Squeeze Engine', () => {
  describe('calculateSegmentThumbBounds', () => {
    it('returns symmetric 1.0x bounds when idle', () => {
      const bounds = calculateSegmentThumbBounds(1, 1, 4, 100, false);
      expect(bounds.minProg).toBe(1);
      expect(bounds.maxProg).toBe(1);
      expect(bounds.leftPercent).toBe(25);
      expect(bounds.rightPercent).toBe(50);
      expect(bounds.stretchRatio).toBe(1.0);
    });

    it('smoothly stretches between leading cursor position and lagging tail in-flight', () => {
      // Dragging right: pointer at 2.0, tail lagging at 1.2
      const bounds = calculateSegmentThumbBounds(2.0, 1.2, 4, 100, true);
      expect(bounds.minProg).toBe(1.2);
      expect(bounds.maxProg).toBe(2.0);
      expect(bounds.stretchRatio).toBeGreaterThan(1.0);
      expect(bounds.overscrollLeft).toBe(0);
      expect(bounds.overscrollRight).toBe(0);
    });

    it('smoothly stretches when dragging left in-flight', () => {
      // Dragging left: pointer at 0.5, tail lagging at 1.5
      const bounds = calculateSegmentThumbBounds(0.5, 1.5, 4, 100, true);
      expect(bounds.minProg).toBe(0.5);
      expect(bounds.maxProg).toBe(1.5);
      expect(bounds.stretchRatio).toBeGreaterThan(1.0);
    });

    it('pins to the left border and squashes toward it, never expanding into next tabs', () => {
      const bounds = calculateSegmentThumbBounds(-0.8, 0, 4, 100, true);
      expect(bounds.leftPercent).toBe(0);
      // For 4 items (each 25%), the bubble keeps the wall edge and its far edge eases in (narrower than 25%).
      expect(bounds.rightPercent).toBeGreaterThan(75);
      expect(bounds.rightPercent).toBeLessThan(75 + 25 * WALL_SPAN_SQUASH + 1e-9);
      expect(bounds.overscrollLeft).toBe(0.8);
      expect(bounds.overscrollRight).toBe(0);
    });

    it('pins to the right border and squashes toward it, never expanding into previous tabs', () => {
      const bounds = calculateSegmentThumbBounds(3.8, 3.0, 4, 100, true);
      // For 4 items, index 3 keeps rightPercent = 0% and its left edge eases right.
      expect(bounds.leftPercent).toBeGreaterThan(75);
      expect(bounds.leftPercent).toBeLessThan(75 + 25 * WALL_SPAN_SQUASH + 1e-9);
      expect(bounds.rightPercent).toBe(0);
      expect(bounds.overscrollRight).toBeCloseTo(0.8, 4);
      expect(bounds.overscrollLeft).toBe(0);
    });

    it('strictly clamps position at borders without moving past edges', () => {
      const boundsNegative = calculateSegmentThumbBounds(-100, -100, 2, 200, true);
      expect(boundsNegative.minProg).toBe(0);
      expect(boundsNegative.leftPercent).toBe(0);
      expect(boundsNegative.overscrollLeft).toBe(100);

      const boundsPositive = calculateSegmentThumbBounds(100, 100, 2, 200, true);
      expect(boundsPositive.maxProg).toBe(1);
      expect(boundsPositive.rightPercent).toBe(0);
      expect(boundsPositive.overscrollRight).toBe(99);
    });

    it('applies smooth non-linear saturation on stretch span', () => {
      const moderateStretch = calculateSegmentThumbBounds(0.8, 0, 2, 200, true);
      const extremeStretch = calculateSegmentThumbBounds(5.0, 0, 2, 200, true);

      expect(moderateStretch.stretchRatio).toBeGreaterThan(1.0);
      expect(extremeStretch.stretchRatio).toBeLessThan(1.5);
    });
  });

  describe('calculateSqueezeScale', () => {
    it('preserves volume by thinning vertically when stretching horizontally in-flight', () => {
      const resting = calculateSqueezeScale(1.0, false, 0, 0, 0);
      expect(resting.scaleX).toBe(1.0);
      expect(resting.scaleY).toBe(1.0);

      const stretched = calculateSqueezeScale(1.4, false, 0, 0, 0);
      expect(stretched.scaleY).toBeLessThan(1.0); // Organic in-flight thinning
    });

    it('compresses horizontally when pushed against a border', () => {
      const wallSqueeze = calculateSqueezeScale(1.0, true, 0.8, 0, 0);
      expect(wallSqueeze.scaleX).toBeLessThan(1.0); // Visibly compresses horizontally
      expect(wallSqueeze.scaleX).toBeLessThan(0.90);
      expect(wallSqueeze.wallIntensity).toBeGreaterThan(0.5);
    });

    it('provides progressive compression stiffness as pushed further against border', () => {
      const lightPush = calculateSqueezeScale(1.0, true, 0.2, 0, 0);
      const heavyPush = calculateSqueezeScale(1.0, true, 1.2, 0, 0);
      expect(heavyPush.scaleX).toBeLessThan(lightPush.scaleX);
      expect(heavyPush.wallIntensity).toBeGreaterThan(lightPush.wallIntensity);
    });

    it('calculates linear spring squish where progressive resistance squishes less easily', () => {
      const resting = calculateSqueezeScale(1.0, false, 0, 0, 0);
      const smallOverscroll = calculateSqueezeScale(1.0, false, 0.2, 0, 0);
      const largeOverscroll = calculateSqueezeScale(1.0, false, 2.0, 0, 0);
      const extremeOverscroll = calculateSqueezeScale(1.0, false, 10.0, 0, 0);
      const held = calculateSqueezeScale(1.0, true, 0, 0, 0);

      expect(held.scaleX).toBeGreaterThan(resting.scaleX);
      expect(smallOverscroll.scaleX).toBeLessThan(resting.scaleX);
      expect(largeOverscroll.scaleX).toBeLessThan(smallOverscroll.scaleX);
      expect(extremeOverscroll.scaleX).toBeGreaterThan(0.60);
    });
  });

  describe('calculateVerticalWallPhysics', () => {
    it('returns identity when within deadband', () => {
      const result = calculateVerticalWallPhysics(4);
      expect(result.translateY).toBe(0);
      expect(result.scaleX).toBe(1);
      expect(result.scaleY).toBe(1);
      expect(result.borderContact).toBe('none');
    });

    it('compresses vertically and deflects when pushed past deadband', () => {
      const result = calculateVerticalWallPhysics(50);
      expect(result.translateY).toBeGreaterThan(0);
      expect(result.scaleY).toBeLessThan(1.0);
      expect(result.borderContact).toBe('bottom');
    });

    it('calculates vertical wall physics requiring more movement and capping deflection', () => {
      const deadband = calculateVerticalWallPhysics(5);
      expect(deadband.translateY).toBe(0);
      expect(deadband.borderContact).toBe('none');

      const upward = calculateVerticalWallPhysics(-80);
      expect(upward.translateY).toBeLessThan(0);
      expect(Math.abs(upward.translateY)).toBeLessThanOrEqual(MAX_VERTICAL_TRANSLATE_PX);
      expect(upward.borderContact).toBe('top');

      const downward = calculateVerticalWallPhysics(80);
      expect(downward.translateY).toBeGreaterThan(0);
      expect(downward.translateY).toBeLessThanOrEqual(MAX_VERTICAL_TRANSLATE_PX);
      expect(downward.borderContact).toBe('bottom');
    });
  });
});
