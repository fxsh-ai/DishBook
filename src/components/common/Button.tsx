import { UI, uiAttr } from './uiRegistry';
import React from 'react';
import {
  SUPERELLIPSE_EXPONENT,
  cornerShapeFor,
  clampSuperellipseExponent,
  type SuperellipseCSSProperties,
} from '../../utils/superellipse';
import {
  useMeasuredSuperellipseClip,
  SuperellipseBorder,
  SUPERELLIPSE_TOKEN_SM,
  resolveSuperellipseRadiusPx,
} from './Superellipse';
import { assignRef } from '../../utils/assignRef';
import {
  BUTTON_SIZE_PADDINGS,
  resolveButtonSurface,
  resolveButtonTheme,
  resolveButtonVariantClass,
} from './buttonTheme';

export type ButtonVariant =
  | 'traditional'
  | 'primary'
  | 'accent'
  | 'secondary'
  | 'ghost'
  | 'danger'
  /** Accent wash with accent text: the second action in a pair. */
  | 'tinted'
  /** Accent text, no fill: a low-emphasis inline action. */
  | 'plain'
  /** Danger wash with danger text: a destructive action that is not the only choice. */
  | 'destructive';

export type ButtonSize = 'sm' | 'md' | 'lg' | 'touch';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  icon?: React.ReactNode;
  iconPosition?: 'left' | 'right';
  iconRotation?: number;
  radiusToken?: string;
  radiusPx?: number;
  cornerRadius?: number;
  cornerSmoothing?: number;
  exponent?: number;
  showBorder?: boolean;
  /** A plain glyph with no surface: no fill, shadow or backdrop blur, so nothing tile-shaped shows behind it. */
  bare?: boolean;
  borderWidth?: number;
  borderColor?: string;
  borderOpacity?: number;
  active?: boolean;
  selected?: boolean;
  'data-testid'?: string;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = 'traditional',
    size = 'md',
    loading = false,
    icon,
    iconPosition = 'left',
    iconRotation,
    radiusToken: explicitToken,
    radiusPx,
    cornerRadius,
    cornerSmoothing = 1,
    exponent = SUPERELLIPSE_EXPONENT,
    showBorder = true,
    bare = false,
    borderWidth = 1.5,
    borderColor: explicitBorderColor,
    borderOpacity,
    active = false,
    selected = false,
    disabled = false,
    type = 'button',
    className = '',
    style = {},
    children,
    onClick,
    'data-testid': dataTestId,
    ...rest
  },
  forwardedRef
) {
  const isSelected = active || selected;
  const theme = resolveButtonTheme(variant, isSelected);
  const token = explicitToken ?? (size === 'sm' ? SUPERELLIPSE_TOKEN_SM : theme.defaultRadiusToken);
  const resolvedR = cornerRadius ?? resolveSuperellipseRadiusPx(token, radiusPx);

  const { ref: clipRef, clipPath: measuredClipPath, box } = useMeasuredSuperellipseClip<HTMLButtonElement>({
    radiusToken: token,
    radiusPx,
    cornerRadius,
    cornerSmoothing,
    exponent,
  });

  const variantClass = resolveButtonVariantClass(variant);
  // Disabled reads as inert: a neutral fill and ink from buttonTheme, never a fade (press.css), and no edge.
  // A transparent edge is no edge: drawing it would only add a stroke layer.
  const resolvedBorderColor = explicitBorderColor ?? theme.borderColor;
  const edged = showBorder && !disabled && resolvedBorderColor !== 'transparent';

  const { surface, surfaceless, gradientFill, color } = resolveButtonSurface(theme, {
    disabled,
    bare: bare || variant === 'plain',
    ghost: variant === 'ghost' && !isSelected,
  });
  // A small button keeps its compact look but not a compact target: it skips the clip (which also clips hit testing)
  // so its ::after can reach 44px (controls.css), and takes its squircle from corner-shape instead.
  const clipPath = size === 'sm' ? null : measuredClipPath;

  const fallbackStyle: SuperellipseCSSProperties = {
    borderRadius: token,
    ...cornerShapeFor(token),
  };

  const renderIcon = () => {
    if (!icon) return null;
    const effectiveRotation = iconRotation ?? 0;
    return (
      <span
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          transform: effectiveRotation ? `rotate(${effectiveRotation}deg)` : undefined,
          transition: 'transform 180ms ease-out',
        }}
      >
        {icon}
      </span>
    );
  };

  return (
    <button
      ref={(node: HTMLButtonElement | null) => {
        clipRef.current = node;
        assignRef(forwardedRef, node);
      }}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading}
      data-testid={dataTestId ?? `btn-${variant}`}
      {...uiAttr(UI.button, variant)}
      data-squircle={resolvedR}
      data-size={size}
      className={`btn pressable ${variantClass} ${className}`.trim()}
      onClick={onClick}
      style={{
        ...fallbackStyle,
        position: 'relative',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '0.5rem',
        boxSizing: 'border-box',
        cursor: loading ? 'progress' : disabled ? 'not-allowed' : 'pointer',
        ...surface,
        color,
        ...BUTTON_SIZE_PADDINGS[size],
        ...style,
        willChange: typeof style.willChange === 'string'
          ? style.willChange.replace(/,\s*opacity|opacity,\s*|opacity/g, '').trim() || undefined
          : style.willChange,
        borderRadius: clipPath ? '0px' : (style.borderRadius ?? fallbackStyle.borderRadius),
        ...(clipPath
          ? { clipPath, WebkitClipPath: clipPath, border: 'none' }
          : { border: edged && !surfaceless ? `1px solid ${resolvedBorderColor}` : 'none' }),
      }}
      {...rest}
    >
      <span
        aria-hidden="true"
        hidden={!gradientFill}
        data-testid="button-fill"
        style={{
          position: 'absolute',
          inset: 0,
          zIndex: -1,
          pointerEvents: 'none',
          borderRadius: 'inherit',
          background: gradientFill ?? undefined,
        }}
      />
      <span className="btn-label">
        {/* Loading keeps the label: the spinner takes the leading icon's slot. */}
        {loading && <span data-testid="button-spinner" aria-hidden="true" className="busy-spinner" />}
        {iconPosition === 'left' && !loading && renderIcon()}
        {children}
        {iconPosition === 'right' && renderIcon()}
      </span>

      {/* The squircle stroke follows the clip; an unclipped (sm) button already has its CSS border. */}
      {edged && !surfaceless && clipPath && (
        <SuperellipseBorder
          box={box}
          radiusToken={token}
          radiusPx={resolvedR}
          cornerRadius={resolvedR}
          cornerSmoothing={cornerSmoothing}
          exponent={clampSuperellipseExponent(exponent)}
          borderWidth={borderWidth}
          borderColor={resolvedBorderColor}
          borderOpacity={borderOpacity}
        />
      )}
    </button>
  );
});
