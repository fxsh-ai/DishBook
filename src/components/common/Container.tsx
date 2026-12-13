import { UI, uiAttr } from './uiRegistry';
import React from 'react';
import {
  SUPERELLIPSE_EXPONENT,
  cornerShapeFor,
  clampSuperellipseExponent,
  type SuperellipseCSSProperties,
} from '../../utils/superellipse';
import { assignRef } from '../../utils/assignRef';
import {
  useMeasuredSuperellipseClip,
  SuperellipseBorder,
  SUPERELLIPSE_TOKEN_SM,
  SUPERELLIPSE_TOKEN_MD,
  SUPERELLIPSE_TOKEN_LG,
  resolveSuperellipseRadiusPx,
} from './Superellipse';


export type ContainerVariant =
  | 'header'
  | 'glass'
  | 'card'
  | 'panel'
  | 'preview'
  | 'pill'
  | 'badge'
  | 'iconBox'
  | 'circleFab';

export type ContainerElement = 'div' | 'section' | 'article' | 'header' | 'aside' | 'span';

export interface ContainerProps extends React.HTMLAttributes<HTMLElement> {
  variant?: ContainerVariant;
  as?: ContainerElement;
  radiusToken?: string;
  radiusPx?: number;
  cornerRadius?: number;
  cornerSmoothing?: number;
  exponent?: number;
  clip?: boolean;
  showBorder?: boolean;
  borderWidth?: number;
  borderColor?: string;
  borderOpacity?: number;
  blur?: string;
  children?: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
  'data-testid'?: string;
}

interface ContainerConfig {
  defaultAs: ContainerElement;
  defaultRadiusToken: string;
  background: string;
  borderColor: string;
  borderWidth?: number;
  boxShadow?: string;
  color?: string;
  styleOverrides?: React.CSSProperties;
}

const CONFIGS: Record<ContainerVariant, ContainerConfig> = {
  header: {
    defaultAs: 'header', defaultRadiusToken: SUPERELLIPSE_TOKEN_MD,
    background: 'var(--color-fill)', borderColor: 'var(--color-border)',
    styleOverrides: { padding: '0.75rem 1.25rem', display: 'flex', alignItems: 'center' },
  },
  glass: {
    defaultAs: 'div', defaultRadiusToken: SUPERELLIPSE_TOKEN_LG,
    background: 'var(--universal-glass-bg)', borderColor: 'var(--glass-edge)', boxShadow: 'var(--universal-glass-shadow)',
    styleOverrides: { padding: '0.85rem', boxSizing: 'border-box' },
  },
  // Opaque content card: the solid counterpart to GlassCard, so a page never shows through it.
  card: {
    defaultAs: 'div', defaultRadiusToken: SUPERELLIPSE_TOKEN_LG,
    background: 'var(--color-surface-raised)', borderColor: 'var(--glass-edge)', boxShadow: 'var(--shadow-sm)',
    // Nothing shows through an opaque fill, so a backdrop blur would only cost a compositing layer.
    styleOverrides: { padding: '1rem', boxSizing: 'border-box', backdropFilter: 'none', WebkitBackdropFilter: 'none' },
  },
  panel: {
    defaultAs: 'div', defaultRadiusToken: SUPERELLIPSE_TOKEN_LG,
    background: 'var(--universal-glass-bg)', borderColor: 'var(--glass-edge)', boxShadow: 'var(--universal-glass-shadow)',
    styleOverrides: { boxSizing: 'border-box' },
  },
  preview: {
    defaultAs: 'div', defaultRadiusToken: SUPERELLIPSE_TOKEN_LG,
    background: 'var(--universal-glass-bg)', borderColor: 'var(--glass-edge)',
    styleOverrides: { boxSizing: 'border-box' },
  },
  pill: {
    defaultAs: 'span',
    defaultRadiusToken: SUPERELLIPSE_TOKEN_SM,
    background: 'var(--color-fill)',
    borderColor: 'var(--glass-edge)',
    styleOverrides: {
      padding: '0.2rem 0.65rem',
      fontSize: '0.76rem',
      display: 'inline-flex',
      alignItems: 'center',
      gap: '0.35rem',
      whiteSpace: 'nowrap',
    },
  },
  badge: {
    defaultAs: 'span',
    defaultRadiusToken: SUPERELLIPSE_TOKEN_SM,
    background: 'color-mix(in oklch, var(--color-accent) 16%, transparent)',
    borderColor: 'color-mix(in oklch, var(--color-accent) 35%, transparent)',
    color: 'var(--color-accent-text)',
    styleOverrides: {
      padding: '0.15rem 0.5rem',
      fontSize: '0.68rem',
      fontWeight: 700,
      display: 'inline-flex',
      alignItems: 'center',
      gap: '0.3rem',
      whiteSpace: 'nowrap',
    },
  },
  iconBox: {
    defaultAs: 'div',
    defaultRadiusToken: SUPERELLIPSE_TOKEN_SM,
    background: 'var(--color-fill)',
    borderColor: 'var(--glass-edge)',
    styleOverrides: {
      width: '36px',
      height: '36px',
      minWidth: '36px',
      minHeight: '36px',
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      boxSizing: 'border-box',
    },
  },
  circleFab: {
    defaultAs: 'div',
    defaultRadiusToken: '50%',
    background:
      'var(--color-accent-soft)',
    borderColor: 'var(--color-accent-text)',
    borderWidth: 2,
    boxShadow: '0 0 16px color-mix(in oklch, var(--color-accent) 45%, transparent)',
    color: 'var(--color-accent-text)',
    styleOverrides: {
      width: '56px',
      height: '56px',
      minWidth: '56px',
      minHeight: '56px',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      boxSizing: 'border-box',
    },
  },
};

/** An opacity layer hint isolates the backdrop and kills the blur this surface paints. */
function blurSafeWillChange(hint: React.CSSProperties['willChange']) {
  if (typeof hint !== 'string') return hint;
  return hint.split(',').map((h) => h.trim()).filter((h) => h && h !== 'opacity').join(', ') || undefined;
}

export const Container = React.forwardRef<HTMLElement, ContainerProps>(function Container(
  {
    variant = 'glass',
    as: explicitAs,
    radiusToken: explicitToken,
    radiusPx,
    cornerRadius,
    cornerSmoothing = 1,
    exponent = SUPERELLIPSE_EXPONENT,
    clip = true,
    showBorder: explicitShowBorder,
    borderWidth: explicitBorderWidth,
    borderColor: explicitBorderColor,
    borderOpacity,
    blur = 'var(--universal-glass-blur)',
    children,
    className = '',
    style = {},
    'data-testid': explicitTestId,
    ...rest
  },
  forwardedRef
) {
  const config = CONFIGS[variant] ?? CONFIGS.glass;
  const showBorder = explicitShowBorder ?? variant !== 'card';
  const Component = explicitAs ?? config.defaultAs;
  const token = explicitToken ?? config.defaultRadiusToken;
  const resolvedBorderWidth = explicitBorderWidth ?? config.borderWidth ?? 1.5;
  const resolvedBorderColor = explicitBorderColor ?? config.borderColor;
  const resolvedRadius = cornerRadius ?? resolveSuperellipseRadiusPx(token, radiusPx);
  const isCircle = variant === 'circleFab';
  // An opaque card rounds with border-radius + corner-shape: a path clip would cut off its outer shadow ring.
  const effectiveClip = clip && !isCircle && variant !== 'card';

  const { ref: clipRef, clipPath: measuredClipPath, box } = useMeasuredSuperellipseClip<HTMLElement>({
    radiusToken: token,
    radiusPx,
    cornerRadius,
    cornerSmoothing,
    exponent,
    clip: effectiveClip,
  });

  const fallbackStyle: SuperellipseCSSProperties = {
    borderRadius: token,
    // The radius actually painted decides the corner: a circle or a style-level pill stays round.
    ...cornerShapeFor(isCircle ? '50%' : (style.borderRadius ?? token)),
  };

  const testId = explicitTestId ?? `container-${variant}`;

  // Stable identity: a fresh callback each render detaches and re-attaches the forwarded ref,
  // which restarts (and cancels) any motion animation wrapped around this component.
  const setRefs = React.useCallback((node: HTMLElement | null) => {
    clipRef.current = node;
    assignRef(forwardedRef, node);
  }, [clipRef, forwardedRef]);

  return (
    <Component
      ref={setRefs}
      data-testid={testId}
      {...uiAttr(UI.container, variant)}
      data-squircle={resolvedRadius}
      data-squircle-skip={!effectiveClip && !isCircle ? '' : undefined}
      className={`superellipse-container container-${variant} ${className}`.trim()}
      style={{
        ...fallbackStyle,
        position: (style.position as React.CSSProperties['position']) || 'relative',
        background: config.background,
        color: config.color,
        boxShadow: config.boxShadow,
        backdropFilter: blur || 'var(--universal-glass-blur)',
        WebkitBackdropFilter: blur || 'var(--universal-glass-blur)',
        ...config.styleOverrides,
        ...style,
        willChange: blurSafeWillChange(style.willChange),
        borderRadius: isCircle
          ? '50%'
          : measuredClipPath
          ? '0px'
          : (style.borderRadius ?? fallbackStyle.borderRadius),
        ...(measuredClipPath
          ? {
              clipPath: measuredClipPath,
              WebkitClipPath: measuredClipPath,
              border: 'none',
            }
          : {
              border: showBorder ? `${resolvedBorderWidth}px solid ${resolvedBorderColor}` : 'none',
            }),
      }}
      {...rest}
    >
      {children}
      {showBorder && !isCircle && (
        <SuperellipseBorder
          box={box}
          radiusToken={token}
          radiusPx={resolvedRadius}
          cornerRadius={resolvedRadius}
          cornerSmoothing={cornerSmoothing}
          exponent={clampSuperellipseExponent(exponent)}
          borderWidth={resolvedBorderWidth}
          borderColor={resolvedBorderColor}
          borderOpacity={borderOpacity}
        />
      )}
    </Component>
  );
});

