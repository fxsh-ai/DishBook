import type { CSSProperties } from 'react';
import { SUPERELLIPSE_TOKEN_MD } from './Superellipse';

import type { ButtonVariant, ButtonSize } from './Button';

export interface VariantTheme {
  background: string;
  color: string;
  borderColor: string;
  boxShadow?: string;
  defaultRadiusToken: string;
}

const FALLBACK_THEME: VariantTheme = {
  background: 'var(--color-fill)',
  color: 'var(--color-fg)',
  borderColor: 'var(--color-border)',
  defaultRadiusToken: SUPERELLIPSE_TOKEN_MD,
};

export const BUTTON_THEMES: Record<string, VariantTheme> = {
  traditional: {
    background: 'var(--color-fill)',
    color: 'var(--color-fg)',
    borderColor: 'var(--color-border)',
    defaultRadiusToken: SUPERELLIPSE_TOKEN_MD,
  },
  primary: {
    background: 'var(--color-accent)',
    color: 'var(--color-accent-fg)',
    borderColor: 'transparent',
    boxShadow: 'var(--shadow-sm)',
    defaultRadiusToken: SUPERELLIPSE_TOKEN_MD,
  },
  accent: {
    background: 'var(--color-accent)',
    color: 'var(--color-accent-fg)',
    borderColor: 'transparent',
    boxShadow: 'var(--shadow-md)',
    defaultRadiusToken: SUPERELLIPSE_TOKEN_MD,
  },
  /* A borderless tinted fill: no stroke, no shadow. Hover and press step up the fill ramp (press.css). */
  secondary: {
    background: 'var(--color-fill)',
    color: 'var(--color-fg)',
    borderColor: 'transparent',
    defaultRadiusToken: SUPERELLIPSE_TOKEN_MD,
  },
  ghost: {
    background: 'transparent',
    color: 'var(--color-fg)',
    borderColor: 'transparent',
    defaultRadiusToken: SUPERELLIPSE_TOKEN_MD,
  },
  /* A solid destructive fill, shaped like primary: no stroke, so it never reads as a badge. */
  danger: {
    background: 'var(--color-danger)',
    color: 'var(--color-danger-fg)',
    borderColor: 'transparent',
    defaultRadiusToken: SUPERELLIPSE_TOKEN_MD,
  },
  tinted: {
    background: 'var(--color-accent-soft)',
    color: 'var(--color-accent-text)',
    borderColor: 'transparent',
    defaultRadiusToken: SUPERELLIPSE_TOKEN_MD,
  },
  plain: {
    background: 'transparent',
    color: 'var(--color-accent-text)',
    borderColor: 'transparent',
    defaultRadiusToken: SUPERELLIPSE_TOKEN_MD,
  },
  destructive: {
    background: 'var(--color-danger-soft)',
    color: 'var(--color-danger-text)',
    borderColor: 'transparent',
    defaultRadiusToken: SUPERELLIPSE_TOKEN_MD,
  },
};

export const BUTTON_SIZE_PADDINGS: Record<ButtonSize, CSSProperties> = {
  // sm draws 34px and reaches 44px through its ::after hit area (controls.css).
  sm: { padding: '0.4rem 0.85rem', fontSize: '0.85rem', minHeight: '34px' },
  md: { padding: '0.7rem 1.25rem', fontSize: '0.9375rem', minHeight: '44px' },
  lg: { padding: '0.85rem 1.75rem', fontSize: '1.0625rem', minHeight: '48px' },
  touch: { padding: '0.55rem 1.1rem', fontSize: '0.92rem', minHeight: '44px' },
};

/** A named theme; an unknown name falls back to the primary theme. */
function theme(name: string): VariantTheme {
  return BUTTON_THEMES[name] ?? BUTTON_THEMES.primary ?? FALLBACK_THEME;
}

export function resolveButtonTheme(
  variant: ButtonVariant,
  isActive?: boolean
): VariantTheme {
  const base = theme(variant);
  // A pressed/selected quiet control reads as accent-tinted, not as a second primary.
  if (isActive && (variant === 'traditional' || variant === 'secondary' || variant === 'ghost')) {
    return {
      ...base,
      background: 'var(--color-accent-soft)',
      color: 'var(--color-accent-text)',
      borderColor: 'var(--color-accent)',
    };
  }
  return base;
}

export function resolveButtonVariantClass(variant: ButtonVariant): string {
  if (variant === 'primary') return 'primary-btn';
  if (variant === 'secondary') return 'secondary-btn';
  return `btn-${variant}`;
}

const DISABLED_INK = 'var(--color-fg-disabled)';

/** Fills that can be see-through (the neutral fill is translucent in dark mode); only these get a backdrop blur. */
const TRANSLUCENT_FILLS = new Set(['var(--color-fill)', 'var(--color-fill-disabled)']);

/**
 * One disabled rule for every variant: a filled variant (hued, neutral or gradient) becomes the thin neutral
 * --color-fill-disabled, so it never reads as a pale version of its hue or as an enabled secondary button;
 * a fill-free variant stays fill-free.
 */
function disabledFill(background: string): string {
  return background === 'transparent' ? background : 'var(--color-fill-disabled)';
}

export interface ButtonSurface {
  surface: CSSProperties;
  surfaceless: boolean;
  /** A gradient cannot interpolate with a flat color, so it paints on its own layer (null when disabled). */
  gradientFill: string | null;
  color: string;
}

/**
 * The button's fill, blur and label color. Disabled is the neutral disabled fill (disabledFill) with disabled ink and
 * drops the shadow, so it never reads as a pale hover or loading state of its variant. Loading is not disabled here: it keeps its hue.
 * A bare button or a ghost paints no surface: no fill, blur, edge or glint.
 */
export function resolveButtonSurface(theme: VariantTheme, opts: { disabled: boolean; bare: boolean; ghost: boolean }): ButtonSurface {
  const gradientFill = !opts.disabled && theme.background.includes('gradient') ? theme.background : null;
  const surfaceless = opts.bare || opts.ghost;
  const color = opts.disabled ? DISABLED_INK : theme.color;
  if (surfaceless) {
    return { surfaceless, gradientFill, color, surface: { background: 'transparent', boxShadow: 'none', backdropFilter: 'none', WebkitBackdropFilter: 'none' } };
  }
  const flat = opts.disabled ? disabledFill(theme.background) : theme.background;
  const blur = TRANSLUCENT_FILLS.has(flat) ? 'var(--universal-glass-blur)' : 'none';
  return {
    surfaceless,
    gradientFill,
    color,
    surface: {
      background: gradientFill ? 'transparent' : flat,
      boxShadow: opts.disabled ? 'none' : theme.boxShadow,
      backdropFilter: blur,
      WebkitBackdropFilter: blur,
    },
  };
}
