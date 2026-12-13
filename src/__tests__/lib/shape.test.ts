import { describe, expect, it } from 'vitest';
import {
  RADIUS_BANDS,
  bandClass,
  nestedRadius,
  peerRadius,
  radiusBandForHeight,
  radiusFor,
  shapeClass,
  shapeFor,
} from '../../lib/shape';

describe('shape decision table', () => {
  it('returns capsule for single-line content-width elements at or below 48px tall', () => {
    expect(shapeFor({ contentWidth: true, multiline: false, heightPx: 32 })).toBe('capsule');
    expect(shapeFor({ contentWidth: true, multiline: false, heightPx: 44 })).toBe('capsule');
    expect(shapeFor({ contentWidth: true, multiline: false, heightPx: 48 })).toBe('capsule');
  });

  it('returns squircle when height exceeds 48px, content wraps, or width comes from layout', () => {
    expect(shapeFor({ contentWidth: true, multiline: false, heightPx: 49 })).toBe('squircle');
    expect(shapeFor({ contentWidth: true, multiline: true, heightPx: 44 })).toBe('squircle');
    expect(shapeFor({ contentWidth: false, multiline: false, heightPx: 44 })).toBe('squircle');
    expect(shapeFor({ contentWidth: false, multiline: true, heightPx: 88 })).toBe('squircle');
  });

  it('returns circle only for filled primary icon actions', () => {
    expect(shapeFor({ contentWidth: false, multiline: false, heightPx: 36, filledIconAction: true })).toBe('circle');
    expect(shapeFor({ contentWidth: true, multiline: false, heightPx: 72, filledIconAction: true })).toBe('circle');
  });

  it('computes concentric nested radius clamped to min 8px', () => {
    expect(nestedRadius(28, 4)).toBe(24);
    expect(nestedRadius(22, 4)).toBe(18);
    expect(nestedRadius(22, 8)).toBe(14);
    expect(nestedRadius(10, 6)).toBe(8);
  });

  it('builds the matching CSS class names', () => {
    expect(shapeClass('capsule')).toBe('shape-capsule');
    expect(shapeClass('circle')).toBe('shape-circle');
    expect(shapeClass('squircle')).toBe('shape-squircle');
    expect(shapeClass('squircle', 'control')).toBe('shape-squircle shape-squircle--control');
    expect(shapeClass('squircle', 'tile')).toBe('shape-squircle shape-squircle--tile');
    expect(shapeClass('squircle', 'card')).toBe('shape-squircle shape-squircle--card');
    expect(shapeClass('squircle', 'sheet')).toBe('shape-squircle shape-squircle--sheet');
  });
});

describe('one radius rule (Section R)', () => {
  it('exposes the four height bands and resolves block heights to tokens', () => {
    expect(RADIUS_BANDS.control.radiusPx).toBe(14);
    expect(RADIUS_BANDS.tile.radiusPx).toBe(20);
    expect(RADIUS_BANDS.card.radiusPx).toBe(24);
    expect(RADIUS_BANDS.sheet.radiusPx).toBe(32);

    expect(radiusBandForHeight(40).name).toBe('control');
    expect(radiusBandForHeight(55).name).toBe('control');
    expect(radiusBandForHeight(56).name).toBe('tile');
    expect(radiusBandForHeight(119).name).toBe('tile');
    expect(radiusBandForHeight(120).name).toBe('card');
    expect(radiusBandForHeight(239).name).toBe('card');
    // In-page surfaces stop at the card radius; the sheet radius is modal sheet chrome only.
    expect(radiusBandForHeight(240).name).toBe('card');
    expect(radiusBandForHeight(480).name).toBe('card');
  });

  it('returns height/2 for bars and single-line controls, and band capped at 30% for blocks', () => {
    expect(radiusFor({ kind: 'bar', heightPx: 41 })).toBe(20.5);
    expect(radiusFor({ kind: 'control', heightPx: 36 })).toBe(18);
    expect(radiusFor({ kind: 'control', heightPx: 48 })).toBe(24);

    // Block bands, never > 30% of height.
    expect(radiusFor({ kind: 'block', heightPx: 30 })).toBe(9);
    expect(radiusFor({ kind: 'block', heightPx: 52 })).toBe(14);
    expect(radiusFor({ kind: 'block', heightPx: 56 })).toBe(16);
    expect(radiusFor({ kind: 'block', heightPx: 80 })).toBe(20);
    expect(radiusFor({ kind: 'block', heightPx: 140 })).toBe(24);
    expect(radiusFor({ kind: 'block', heightPx: 300 })).toBe(24);
  });

  it('computes peerRadius from the tallest peer and maps bandClass', () => {
    expect(peerRadius([108, 168, 140])).toBe(24);
    expect(peerRadius([68, 92])).toBe(20);
    expect(peerRadius([50])).toBe(14);
    expect(peerRadius([])).toBe(14);

    expect(bandClass('control')).toBe('shape-band-control');
    expect(bandClass('tile')).toBe('shape-band-tile');
    expect(bandClass('card')).toBe('shape-band-card');
    expect(bandClass('sheet')).toBe('shape-band-sheet');
    expect(bandClass(150)).toBe('shape-band-card');
  });
});
