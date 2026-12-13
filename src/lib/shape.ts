/** Smallest gap between a nested child and its parent's edge. */
const MIN_NESTED_INSET_PX = 4;
/** Smallest radius a nested child may have. */
const MIN_NESTED_RADIUS_PX = 8;
/** Maximum share of rendered height a non-capsule block radius may occupy (prevents pill-shaped short blocks). */
const MAX_BLOCK_HEIGHT_RATIO = 0.3;

export type ShapeKind = 'capsule' | 'circle' | 'squircle';
export type SquircleSize = 'control' | 'tile' | 'card' | 'sheet';
export type RadiusKind = 'bar' | 'control' | 'block';

export const RADIUS_BANDS = {
  control: { name: 'control', maxHeightPx: 55, radiusPx: 14, token: 'var(--r-control)', className: 'shape-band-control' },
  tile: { name: 'tile', maxHeightPx: 119, radiusPx: 20, token: 'var(--r-tile)', className: 'shape-band-tile' },
  card: { name: 'card', maxHeightPx: 239, radiusPx: 24, token: 'var(--r-block)', className: 'shape-band-card' },
  sheet: { name: 'sheet', maxHeightPx: Number.POSITIVE_INFINITY, radiusPx: 32, token: 'var(--r-sheet)', className: 'shape-band-sheet' },
} as const;

export type RadiusBandKey = keyof typeof RADIUS_BANDS;

export interface ShapeInput {
  contentWidth: boolean;
  multiline: boolean;
  heightPx: number;
  filledIconAction?: boolean;
}

const CAPSULE_MAX_HEIGHT_PX = 48;

/**
 * Shape rule: a pill selects or navigates (chips, tab bar, segmented toggle, search field, badges, switch);
 * a squircle acts or holds (every button but the chip, every surface). Pills and circles are true round shapes,
 * never blended with the squircle. Squircle radius comes from the height band, capped near 30% of height;
 * peers share the tallest peer's radius; in-page surfaces never exceed the card radius.
 * This table is the geometric fallback when no role is given:
 * - `circle`: filled primary icon actions only.
 * - `capsule`: single-line elements whose width comes from content and height <= 48px.
 * - `squircle`: block-level, multi-line, layout-width, or taller (> 48px) surfaces.
 */
export function shapeFor({
  contentWidth,
  multiline,
  heightPx,
  filledIconAction = false,
}: ShapeInput): ShapeKind {
  if (filledIconAction) return 'circle';
  if (contentWidth && !multiline && heightPx <= CAPSULE_MAX_HEIGHT_PX) return 'capsule';
  return 'squircle';
}

/** Returns the height band entry for a block element of `heightPx`. */
export function radiusBandForHeight(heightPx: number): (typeof RADIUS_BANDS)[RadiusBandKey] {
  const safeHeight = Number.isFinite(heightPx) ? Math.max(0, heightPx) : 0;
  if (safeHeight <= RADIUS_BANDS.control.maxHeightPx) return RADIUS_BANDS.control;
  if (safeHeight <= RADIUS_BANDS.tile.maxHeightPx) return RADIUS_BANDS.tile;
  // In-page surfaces stop at the card radius however tall they grow; the sheet radius is for modal sheet chrome only.
  return RADIUS_BANDS.card;
}

/**
 * Resolves corner radius (px) strictly from element kind and rendered height:
 * - `bar` and single-line content-width `control` (<= 48px): capsule (`heightPx / 2`).
 * - `block` (and taller controls): squircle height band capped at 30% of height.
 */
export function radiusFor({ kind, heightPx }: { kind: RadiusKind; heightPx: number }): number {
  const safeHeight = Number.isFinite(heightPx) ? Math.max(0, heightPx) : 0;
  if (safeHeight <= 0) return 0;
  if (kind === 'bar' || (kind === 'control' && safeHeight <= CAPSULE_MAX_HEIGHT_PX)) {
    return safeHeight / 2;
  }
  const band = radiusBandForHeight(safeHeight);
  return Math.min(band.radiusPx, Math.floor(safeHeight * MAX_BLOCK_HEIGHT_RATIO));
}

/**
 * Shared corner radius for peer blocks in one column or row: resolves to the
 * band radius of the tallest peer so stacked cards align cleanly.
 */
export function peerRadius(heights: number[]): number {
  const valid = heights.filter((h) => Number.isFinite(h) && h > 0);
  if (valid.length === 0) return RADIUS_BANDS.control.radiusPx;
  return radiusFor({ kind: 'block', heightPx: Math.max(...valid) });
}

/**
 * Concentric radius for a rounded child inset inside a rounded parent:
 * `parentRadius - inset`, clamped to at least 8px (same rule as PressSurface `computeInsetRadius`).
 */
export function nestedRadius(parent: number, inset: number): number {
  const safeParent = Number.isFinite(parent) ? Math.max(0, parent) : 0;
  const safeInset = Number.isFinite(inset) ? Math.max(0, inset) : 0;
  return Math.max(MIN_NESTED_RADIUS_PX, safeParent - Math.max(MIN_NESTED_INSET_PX, safeInset));
}

/**
 * CSS class name(s) corresponding to a shape kind and optional squircle size modifier.
 */
export function shapeClass(kind: ShapeKind, size?: SquircleSize): string {
  if (kind === 'capsule') return 'shape-capsule';
  if (kind === 'circle') return 'shape-circle';
  return size ? `shape-squircle shape-squircle--${size}` : 'shape-squircle';
}

/** CSS band class name for a block element of `heightPx` (or an explicit band key). */
export function bandClass(bandOrHeight: RadiusBandKey | number): string {
  if (typeof bandOrHeight === 'string') return RADIUS_BANDS[bandOrHeight].className;
  return radiusBandForHeight(bandOrHeight).className;
}
