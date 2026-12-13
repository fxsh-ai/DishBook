/** Radius tokens and the px each one resolves to, shared by every superellipse surface. */

const WIDE_PRESS_ASPECT_RATIO = 3;

/** True when an interactive glass surface is wider than 3x its height (UI-PRESS-2: fill tint only, no press scale). */
export function isWidePressSurface(interactive: boolean, box: { w: number; h: number }): boolean {
  return interactive && box.w > 0 && box.h > 0 && box.w > box.h * WIDE_PRESS_ASPECT_RATIO;
}

/** Legacy small-radius alias: now the control radius, so no surface renders an off-token corner. */
export const SUPERELLIPSE_TOKEN_SM = 'var(--squircle-radius-sm, 14px)';
/** Controls: buttons, inputs, tiles, chips (--r-control). */
export const SUPERELLIPSE_TOKEN_MD = 'var(--r-control, 14px)';
/** Cards and a sheet's inner cards (--r-card). */
export const SUPERELLIPSE_TOKEN_LG = 'var(--r-card, 28px)';
/** Modals and sheets (--r-sheet). */
export const SUPERELLIPSE_TOKEN_SHEET = 'var(--r-sheet, 32px)';

/** Every radius variable resolves to one of the radius tokens, whatever fallback the caller wrote. */
const TOKEN_VAR_PX: Record<string, number> = {
  '--r-control': 14,
  '--squircle-radius-sm': 14,
  '--squircle-radius-md': 14,
  '--r-tile': 20,
  '--r-card': 28,
  '--squircle-radius-lg': 28,
  '--universal-glass-radius': 28,
  '--r-sheet': 32,
  '--squircle-radius-xl': 32,
};

function fallbackPxFromToken(radiusToken: string): number {
  const name = radiusToken.match(/var\(\s*(--[\w-]+)/)?.[1];
  const known = name ? TOKEN_VAR_PX[name] : undefined;
  if (known !== undefined) return known;
  const match = radiusToken.match(/,\s*([\d.]+)px\s*\)/);
  return match ? Number(match[1]) : 28;
}

export function resolveSuperellipseRadiusPx(radiusToken: string = SUPERELLIPSE_TOKEN_MD, radiusPx?: number): number {
  if (typeof radiusPx === 'number' && Number.isFinite(radiusPx)) return radiusPx;
  return fallbackPxFromToken(radiusToken);
}
