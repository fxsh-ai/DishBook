/**
 * colors.ts — nelo Design System Canonical Color Palette.
 *
 * Strict single source of truth for all color tokens.
 * Enforces warm terracotta/coral accents, muted soft sage, clean dark charcoal,
 * pure glass whites, and calibrated danger reds.
 */

export const COLOR_PALETTE = {
  // Brand Warm Accents (Terracotta / Coral / Soft Orange)
  BRAND_ACCENT: '#D97757',
  BRAND_ACCENT_RGB: '217, 119, 87',
  BRAND_HIGHLIGHT: '#E58A6B',
  BRAND_HIGHLIGHT_RGB: '229, 138, 107',
  BRAND_TINT: '#4A3B34',
  BRAND_TINT_RGB: '74, 59, 52',
  BRAND_ORANGE_LIGHT: '#FF8A65',

  // Subtle Muted Sage (Soft success / completion accents)
  SAGE_MUTED: '#8A9A86',
  SAGE_MUTED_RGB: '138, 154, 134',
  SAGE_ACCENT: '#7E9072',
  SAGE_ACCENT_RGB: '126, 144, 114',

  // Dark Neutrals & Charcoal Surfaces
  BG_PRIMARY: '#231F1D',
  BG_CARD_DARK: '#16181D',
  BG_BASE: '#0F1115',

  // Text Tokens
  TEXT_PRIMARY: '#F5EFE4',
  TEXT_SECONDARY: '#BFAFA3',

  // Danger / Destructive
  DANGER_RED: '#EE3838',
  DANGER_RED_RGB: '238, 56, 56',
  DANGER_RED_BG: 'rgba(238, 56, 56, 0.12)',
  DANGER_RED_BORDER: 'rgba(238, 56, 56, 0.28)',

  // Universal Glass
  GLASS_BORDER: 'rgba(255, 255, 255, 0.08)',
  GLASS_BORDER_ENGAGED: 'rgba(217, 119, 87, 0.35)',
  GLASS_SURFACE: 'rgba(255, 255, 255, 0.04)',
} as const;

export type ColorToken = keyof typeof COLOR_PALETTE;
