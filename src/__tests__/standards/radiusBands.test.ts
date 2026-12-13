import { describe, expect, it } from 'vitest';
import path from 'node:path';
import { readText } from './sourceIndex';
import { nestedRadius, RADIUS_BANDS, peerRadius, radiusFor } from '../../lib/shape';

const STYLES_DIR = path.resolve(__dirname, '../../styles');
const SHAPE_CSS = path.join(STYLES_DIR, 'modules/base/shape.css');

describe('Radius bands standard (Section R / UI-RADIUS-1..5)', () => {
  it('UI-RADIUS-2: defines --r-block: 24px and every height-band class in shape.css', () => {
    const css = readText(SHAPE_CSS);
    expect(css).toMatch(/--r-block:\s*24px\s*;/);
    expect(css).toMatch(/\.shape-capsule\b/);
    for (const band of Object.values(RADIUS_BANDS)) {
      expect(css).toContain(`.${band.className}`);
    }
  });

  it('UI-RADIUS-2: keeps non-capsule block radius at most 30% of height across every pixel height', () => {
    for (let h = 1; h <= 400; h += 1) {
      const r = radiusFor({ kind: 'block', heightPx: h });
      expect(r).toBeLessThanOrEqual(h * 0.3 + 1e-9);
    }
  });

  it('UI-RADIUS-1: uses capsule radius (height / 2) for floating bars and compact controls', () => {
    expect(radiusFor({ kind: 'bar', heightPx: 41 })).toBe(20.5);
    expect(radiusFor({ kind: 'control', heightPx: 36 })).toBe(18);
  });

  it('UI-RADIUS-3: computes concentric nested child radius as parent - inset (min 8px)', () => {
    expect(nestedRadius(24, 4)).toBe(20);
    expect(nestedRadius(20, 4)).toBe(16);
    expect(nestedRadius(14, 4)).toBe(10);
    expect(nestedRadius(10, 4)).toBe(8);
  });

  it('UI-RADIUS-4 / UI-RADIUS-5: gives peer blocks and peer sheet sections the radius band of the tallest peer', () => {
    expect(peerRadius([72, 160, 120])).toBe(RADIUS_BANDS.card.radiusPx);
    expect(peerRadius([68, 96])).toBe(RADIUS_BANDS.tile.radiusPx);
    // In-page peers stop at the card radius; the sheet radius is modal sheet chrome only.
    expect(peerRadius([140, 260])).toBe(RADIUS_BANDS.card.radiusPx);
    // Sheet peer sections (e.g. single-row Copy paired with multi-row Send to) adopt the taller peer band.
    expect(peerRadius([64, 220])).toBe(RADIUS_BANDS.card.radiusPx);
  });
});
