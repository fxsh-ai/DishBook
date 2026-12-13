/**
 * Superellipse.tsx — Reusable true-superellipse squircle surface.
 */
import React, { useLayoutEffect, useRef, useState } from 'react';
import { SuperellipseGlint } from './SuperellipseGlint';
import { flushSync } from 'react-dom';
import { getSvgPath, type FigmaSquircleParams } from 'figma-squircle';
import {
  SUPERELLIPSE_EXPONENT,
  cornerShapeFor,
  clampSuperellipseExponent,
  getSuperellipseClipPath,
  getSuperellipsePath,
  getContinuousSquirclePath,
  hasStraightParallelEdges,
  hasFlatHorizontalEdges,
  type SuperellipseCSSProperties,
} from '../../utils/superellipse';
import { getSuperellipseSquirclePath, getNestedSquircleRadius, getNestedCornerRequest } from '../../utils/squircle';
import { layoutBox } from '../../utils/squircleRuntime';
import { activateOnKey } from '../../utils/activateOnKey';
import { assignRef } from '../../utils/assignRef';
import {
  SUPERELLIPSE_TOKEN_SM,
  SUPERELLIPSE_TOKEN_MD,
  SUPERELLIPSE_TOKEN_LG,
  SUPERELLIPSE_TOKEN_SHEET,
  resolveSuperellipseRadiusPx,
} from './superellipseTokens';

export {
  getSvgPath, type FigmaSquircleParams, getSuperellipsePath, getContinuousSquirclePath,
  getSuperellipseClipPath, getSuperellipseSquirclePath, getNestedSquircleRadius,
  hasStraightParallelEdges, hasFlatHorizontalEdges, clampSuperellipseExponent,
};

export {
  SUPERELLIPSE_TOKEN_SM, SUPERELLIPSE_TOKEN_MD, SUPERELLIPSE_TOKEN_LG, SUPERELLIPSE_TOKEN_SHEET,
  resolveSuperellipseRadiusPx,
};

export interface MeasuredSuperellipseClipOptions {
  radiusToken?: string;
  radiusPx?: number;
  cornerRadius?: number;
  cornerSmoothing?: number;
  exponent?: number;
  clip?: boolean;
  /** Skip ResizeObserver + flushSync when neither clipPath nor SuperellipseBorder needs measured geometry. */
  measure?: boolean;
  defaultWidth?: number;
  defaultHeight?: number;
  width?: number;
  height?: number;
}

export function useMeasuredSuperellipseClip<T extends HTMLElement = HTMLDivElement>(
  options: MeasuredSuperellipseClipOptions = {}
): {
  ref: React.RefObject<T | null>;
  clipPath: string | undefined;
  box: { w: number; h: number };
  borderRadius: string;
  svgPath: string | undefined;
  figmaPath: string | undefined;
} {
  const {
    radiusToken = SUPERELLIPSE_TOKEN_MD,
    radiusPx,
    cornerRadius,
    cornerSmoothing = 1,
    clip = true,
    measure: shouldMeasure = clip,
    defaultWidth = 240,
    defaultHeight = 80,
    width: explicitW,
    height: explicitH,
  } = options;
  const ref = useRef<T | null>(null);
  const [box, setBox] = useState<{ w: number; h: number }>({
    w: explicitW ?? defaultWidth,
    h: explicitH ?? defaultHeight,
  });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !shouldMeasure) return;
    const measure = () => {
      const size = layoutBox(el);
      const w = explicitW ?? size.w;
      const h = explicitH ?? size.h;
      if (!(w > 0 && h > 0)) return;
      setBox((prev) => (prev && prev.w === w && prev.h === h ? prev : { w, h }));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    // Commit the new size before the frame paints, so the clip never lags its box: a surface that mounted
    // hidden (an inactive page layer) would otherwise paint one frame clipped to the placeholder size.
    const observer = new ResizeObserver(() => flushSync(measure));
    observer.observe(el);
    return () => observer.disconnect();
  }, [explicitW, explicitH, shouldMeasure]);

  const resolvedR = cornerRadius ?? resolveSuperellipseRadiusPx(radiusToken, radiusPx);
  const smoothing = typeof cornerSmoothing === 'number' ? cornerSmoothing : 0.6;
  const figmaPath = shouldMeasure
    ? getContinuousSquirclePath(Math.max(1, box.w), Math.max(1, box.h), resolvedR, 0, 0, smoothing)
    : undefined;

  const svgPath = figmaPath;
  const clipPath = clip ? `path("${figmaPath}")` : undefined;
  const borderRadius = clipPath ? '0px' : radiusToken;

  return { ref, clipPath, box, borderRadius, svgPath, figmaPath };
}

export interface SuperellipseBorderProps {
  box: { w: number; h: number } | null;
  radiusToken?: string;
  radiusPx?: number;
  cornerRadius?: number;
  cornerSmoothing?: number;
  exponent?: number;
  borderWidth?: number;
  borderColor?: string;
  borderOpacity?: number;
  /** The glass's top glint along the edge. Off for recessed fields and fill-only thumbs. */
  showGlint?: boolean;
  className?: string;
  style?: React.CSSProperties;
  'data-testid'?: string;
}

export function SuperellipseBorder({
  box,
  radiusToken = SUPERELLIPSE_TOKEN_MD,
  radiusPx,
  cornerRadius,
  cornerSmoothing = 1,
  exponent: _exponent = SUPERELLIPSE_EXPONENT,
  borderWidth = 1.5,
  borderColor = 'var(--universal-glass-border-color, rgba(255, 255, 255, 0.13))',
  borderOpacity,
  showGlint = true,
  className = '',
  style = {},
  'data-testid': dataTestId = 'superellipse-border-svg',
}: SuperellipseBorderProps) {
  if (!box || !(box.w > 0) || !(box.h > 0)) return null;
  const { w, h } = box;
  const resolvedR = cornerRadius ?? resolveSuperellipseRadiusPx(radiusToken, radiusPx);
  const halfStroke = borderWidth / 2;
  // Inset from the radius actually drawn, keeping the outer shape class (pill stays pill) so the
  // stroke stays concentric with the clip-path.
  const innerR = getNestedCornerRequest(resolvedR, Math.min(w, h), halfStroke);
  const path = getContinuousSquirclePath(
    Math.max(1, w - borderWidth),
    Math.max(1, h - borderWidth),
    innerR,
    halfStroke,
    halfStroke,
    cornerSmoothing
  );

  return (
    <svg
      data-testid={dataTestId}
      className={`superellipse-border-svg ${className}`.trim()}
      viewBox={`0 0 ${w} ${h}`}
      aria-hidden="true"
      style={{
        position: 'absolute',
        top: 0,
        left: 0,
        width: '100%',
        height: '100%',
        pointerEvents: 'none',
        zIndex: 2,
        // Matches the host, whose squircle clip-path does the actual shaping.
        borderRadius: 'inherit',
        ...style,
      }}
    >
      <path data-testid="superellipse-border-path" d={path} fill="none" stroke={borderColor} strokeWidth={borderWidth} strokeOpacity={borderOpacity} style={{ stroke: borderColor, transition: 'stroke var(--ui-dur) var(--ui-ease)' }} />
      {showGlint && <SuperellipseGlint path={path} height={h} strokeWidth={borderWidth} />}
    </svg>
  );
}

export interface SuperellipseProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'onClick'> {
  id?: string;
  className?: string;
  style?: React.CSSProperties;
  children?: React.ReactNode;
  radiusToken?: string;
  radiusPx?: number;
  cornerRadius?: number;
  cornerSmoothing?: number;
  asChild?: boolean;
  exponent?: number;
  clip?: boolean;
  borderColor?: string;
  borderWidth?: number;
  borderOpacity?: number;
  /** Passed to the border: the glass's top glint along the edge. */
  showGlint?: boolean;
  onClick?: (e: React.MouseEvent) => void;
  role?: string;
  'aria-label'?: string;
  'data-testid'?: string;
}

export const Superellipse = React.forwardRef<HTMLDivElement, SuperellipseProps>(
  function Superellipse(
    {
      id,
      className = '',
      style = {},
      children,
      radiusToken = SUPERELLIPSE_TOKEN_MD,
      radiusPx,
      cornerRadius,
      cornerSmoothing = 1,
      asChild: _asChild = false,
      exponent = SUPERELLIPSE_EXPONENT,
      clip = true,
      borderColor,
      borderWidth = 1.5,
      borderOpacity,
      showGlint = true,
      onClick,
      role,
      'aria-label': ariaLabel,
      'data-testid': dataTestId,
      ...restProps
    },
    ref
  ) {
    const { ref: innerRef, clipPath: measuredClipPath, box } = useMeasuredSuperellipseClip<HTMLDivElement>({
      radiusToken,
      radiusPx,
      cornerRadius,
      cornerSmoothing,
      exponent,
      clip,
      measure: clip || Boolean(borderColor),
    });

    const resolvedR = cornerRadius ?? resolveSuperellipseRadiusPx(radiusToken, radiusPx);
    const fallbackStyle: SuperellipseCSSProperties = {
      borderRadius: radiusToken,
      ...cornerShapeFor(radiusToken),
    };

    return (
      <div
        ref={(node: HTMLDivElement | null) => {
          innerRef.current = node;
          assignRef(ref, node);
        }}
        id={id}
        data-testid={dataTestId}
        className={className}
        onClick={onClick}
        onKeyDown={onClick ? activateOnKey : undefined}
        tabIndex={onClick ? 0 : undefined}
        role={role}
        aria-label={ariaLabel}
        data-squircle={resolvedR}
        style={{
          ...fallbackStyle,
          position: (style.position as React.CSSProperties['position']) || 'relative',
          ...style,
          borderRadius: measuredClipPath ? '0px' : (style.borderRadius ?? fallbackStyle.borderRadius),
          ...(measuredClipPath
            ? {
                clipPath: measuredClipPath,
                WebkitClipPath: measuredClipPath,
                ...(borderColor ? { border: 'none' } : {}),
              }
            : {}),
        }}
        {...restProps}
      >
        {children}
        {borderColor && (
          <SuperellipseBorder
            box={box}
            radiusToken={radiusToken}
            radiusPx={resolvedR}
            cornerRadius={resolvedR}
            cornerSmoothing={cornerSmoothing}
            exponent={exponent}
            borderWidth={borderWidth}
            borderColor={borderColor}
            borderOpacity={borderOpacity}
            showGlint={showGlint}
          />
        )}
      </div>
    );
  }
);
