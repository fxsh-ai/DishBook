import type React from 'react';
import { isWidePressSurface } from './superellipseTokens';
import { UI } from './uiRegistry';
import { PILL_CORNER_STYLE, isPillRadius } from '../../utils/superellipse';

const GLASS_OUTLINE = { width: 1, color: 'var(--universal-glass-border-color, rgba(var(--ink-rgb, 255, 255, 255), 0.13))' };

/** Shared sliding glass lens tokens consumed by SegmentedToggle (UI-NAV-5). */
export const KIT_LENS_INSET_PX = 4;
export const KIT_LENS_CLASS = 'kit-lens';
export const KIT_LENS_STYLE: React.CSSProperties = {
  border: 'var(--kit-lens-border, none)',
  boxShadow: 'var(--kit-lens-shadow, none)',
};

/**
 * The card is clipped to the squircle path, so its outline is drawn once as a
 * stroke of that path. A CSS border follows border-radius instead and would
 * show a second, circular-cornered outline at every corner.
 */
export function resolveOutline(style: React.CSSProperties): { width: number; color: string } | null {
  let outline: { width: number; color: string } | null = GLASS_OUTLINE;
  const { border, borderWidth, borderColor } = style;
  if (typeof border === 'number') outline = border > 0 ? { ...GLASS_OUTLINE, width: border } : null;
  else if (typeof border === 'string' && border.trim() !== 'var(--universal-glass-border)') {
    const match = border.trim().match(/^([\d.]+)px\s+(?:solid\s+)?(.+)$/);
    const [, rawWidth = '', rawColor = ''] = match ?? [];
    outline = match && Number(rawWidth) > 0 ? { width: Number(rawWidth), color: rawColor } : null;
  }
  if (outline && borderColor) outline = { ...outline, color: String(borderColor) };
  if (outline && borderWidth !== undefined) {
    const width = parseFloat(String(borderWidth));
    outline = width > 0 ? { ...outline, width } : null;
  }
  return outline;
}

/** The declared corner radius as a token or pixel value, so the clip honours it. */
export function declaredRadius(radius: React.CSSProperties['borderRadius']): { radiusToken?: string; radiusPx?: number } {
  if (typeof radius === 'number') return radius > 0 ? { radiusPx: radius } : {};
  if (typeof radius !== 'string') return {};
  const px = radius.trim().match(/^([\d.]+)px$/);
  if (px) return Number(px[1]) > 0 ? { radiusPx: Number(px[1]) } : {};
  return radius.trim().startsWith('var(') ? { radiusToken: radius.trim() } : {};
}

export function buildCleanedGlassStyle(
  style: React.CSSProperties,
  flat: boolean,
  padding: React.CSSProperties['padding'],
  flatStyle: React.CSSProperties,
): React.CSSProperties {
  return Object.fromEntries(
    Object.entries({
      ...(flat ? flatStyle : {}),
      ...style,
      ...(padding !== undefined ? { padding } : {}),
    }).filter(([, v]) => v !== undefined),
  );
}

export function sanitizeWillChange(
  willChange: React.CSSProperties['willChange'],
): React.CSSProperties['willChange'] {
  if (typeof willChange !== 'string') return willChange;
  return willChange.replace(/,\s*opacity|opacity,\s*|opacity/g, '').trim() || undefined;
}

export function resolveGlassSurfaceState(args: {
  component: 'div' | 'button' | 'section' | 'article';
  onClick?: (e: React.MouseEvent) => void;
  role?: string;
  dataUi?: string;
  flat: boolean;
  skipSquircle: boolean;
  cleanedStyle: React.CSSProperties;
  universalBorder: React.CSSProperties['border'];
  measuredClipPath: string | undefined;
  box: { w: number; h: number };
}) {
  const { component, onClick, role, dataUi, flat, skipSquircle, cleanedStyle, universalBorder, measuredClipPath, box } = args;
  const effectiveClipPath = skipSquircle ? 'none' : ((cleanedStyle.clipPath as string) || measuredClipPath);
  // A card overridden to paint nothing (no fill, no blur) is only a layout wrapper.
  const isBoxless = cleanedStyle.background === 'transparent' && cleanedStyle.backdropFilter === 'none';
  const clippedToPath = typeof effectiveClipPath === 'string' && effectiveClipPath.startsWith('path(');
  const outline = clippedToPath ? resolveOutline({ border: universalBorder, ...cleanedStyle }) : null;
  const isInteractiveSurface = component === 'button' || Boolean(onClick) || role === 'button' || dataUi === UI.pressableCard;
  const isWidePress = isWidePressSurface(isInteractiveSurface, box);
  const providesGlassRoot = !flat && !isBoxless;
  const isRawControl = (!dataUi && (component === 'button' || Boolean(onClick) || role === 'button')) || undefined;
  const pillCornerStyle = isPillRadius(cleanedStyle.borderRadius) ? PILL_CORNER_STYLE : undefined;
  return {
    effectiveClipPath,
    isBoxless,
    clippedToPath,
    outline,
    isWidePress,
    providesGlassRoot,
    isRawControl,
    pillCornerStyle,
  };
}
