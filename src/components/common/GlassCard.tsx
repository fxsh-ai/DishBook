/**
 * GlassCard.tsx — Standardized reusable glassmorphic container with uniform blur & border styles.
 *
 * Plain surface only: GlassCard never renders decorative dot grids or overlays.
 */

import React from 'react';
import { useMeasuredSuperellipseClip, SuperellipseBorder, SUPERELLIPSE_TOKEN_LG, resolveSuperellipseRadiusPx } from './Superellipse';
import { UI } from './uiRegistry';
import { declaredRadius, resolveOutline } from './glassOutline';
import { PILL_CORNER_STYLE, cornerShapeFor, isPillRadius } from '../../utils/superellipse';

export interface GlassCardProps {
  isAnimating?: boolean;
  id?: string;
  as?: 'div' | 'button' | 'section' | 'article';
  children?: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
  onClick?: (e: React.MouseEvent) => void;
  onKeyDown?: (e: React.KeyboardEvent) => void;
  onMouseEnter?: (e: React.MouseEvent) => void;
  onMouseMove?: (e: React.MouseEvent) => void;
  onMouseLeave?: (e: React.MouseEvent) => void;
  onMouseDown?: (e: React.MouseEvent) => void;
  onMouseUp?: (e: React.MouseEvent) => void;
  onWheel?: (e: React.WheelEvent) => void;
  onTouchStart?: (e: React.TouchEvent) => void;
  onTouchMove?: (e: React.TouchEvent) => void;
  onTouchEnd?: (e: React.TouchEvent) => void;
  onTouchCancel?: (e: React.TouchEvent) => void;
  onPointerDown?: React.PointerEventHandler<HTMLElement>;
  onPointerMove?: React.PointerEventHandler<HTMLElement>;
  onPointerUp?: React.PointerEventHandler<HTMLElement>;
  onPointerCancel?: React.PointerEventHandler<HTMLElement>;
  role?: string;
  tabIndex?: number;
  title?: string;
  type?: 'button' | 'submit' | 'reset';
  disabled?: boolean;
  'aria-checked'?: boolean;
  'aria-label'?: string;
  'aria-current'?: React.AriaAttributes['aria-current'];
  'aria-pressed'?: boolean;
  'aria-expanded'?: boolean;
  'aria-haspopup'?: React.AriaAttributes['aria-haspopup'];
  'aria-describedby'?: string;
  'aria-valuemin'?: number;
  'aria-valuemax'?: number;
  'aria-valuenow'?: number;
  'aria-valuetext'?: string;
  'data-testid'?: string;
  /** Selection/feedback state read by CSS (e.g. a quiz answer: right or wrong). */
  'data-state'?: string;
  /** Inner padding (CSS value); the card's default is 0.85rem. */
  padding?: React.CSSProperties['padding'];
  /** A row inside a group card: no fill, blur or outline of its own, so the group's surface shows through. */
  flat?: boolean;
  /** An opaque card painted by its class (PressableCard, ListGroup): no inline glass paint and no path clip,
   *  so its outer shadow ring shows and CSS :hover rules apply. Corners use border-radius + corner-shape. */
  solid?: boolean;
  /** Set by shared components that render a GlassCard as their root (e.g. the segmented toggle). */
  dataUi?: string;
}

const defaultGlassBlur = 'var(--universal-glass-blur)';

export const UNIVERSAL_GLASS_STYLE: React.CSSProperties = {
  background: 'var(--universal-glass-bg)',
  backdropFilter: defaultGlassBlur,
  WebkitBackdropFilter: defaultGlassBlur,
  border: 'var(--universal-glass-border)',
  borderRadius: SUPERELLIPSE_TOKEN_LG,
  // @ts-expect-error: cornerSmoothing is a future CSS prop not yet in csstype
  cornerSmoothing: 'var(--universal-corner-smoothing, 100%)',
  WebkitCornerSmoothing: 'var(--universal-corner-smoothing, 100%)',
  cornerShape: 'squircle',
  WebkitCornerShape: 'squircle',
  boxShadow: 'var(--universal-glass-shadow)',
  padding: '0.85rem',
  boxSizing: 'border-box',
};

/**
 * A translucent fill with the shared glass blur: the one place an element that is not a
 * GlassCard (a squircle field shell, a pill, a badge) takes its fill and backdrop blur.
 */
export function glassFill(background: string): React.CSSProperties {
  return { background, backdropFilter: defaultGlassBlur, WebkitBackdropFilter: defaultGlassBlur };
}

/** Flat and solid cards cancel the glass blur and border inline; their fill and shadow come from CSS. */
const UNBLURRED_STYLE: React.CSSProperties = {
  backdropFilter: 'none',
  WebkitBackdropFilter: 'none',
  border: 'none',
};

export const GlassCard = React.forwardRef<HTMLElement, GlassCardProps>(
  function GlassCard(
    {
      id,
      as: Component = 'div',
      children,
      className = '',
      style = {},
      onClick,
      onKeyDown,
      onMouseEnter,
      onMouseMove,
      onMouseLeave,
      onMouseDown,
      onMouseUp,
      onWheel,
      onTouchStart,
      onTouchMove,
      onTouchEnd,
      onTouchCancel,
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel,
      role,
      tabIndex,
      title,
      type,
      disabled,
      isAnimating: _isAnimating = false,
      'aria-checked': ariaChecked,
      'aria-label': ariaLabel,
      'aria-current': ariaCurrent,
      'aria-pressed': ariaPressed,
      'aria-expanded': ariaExpanded,
      'aria-haspopup': ariaHasPopup,
      'aria-describedby': ariaDescribedBy,
      'aria-valuemin': ariaValueMin,
      'aria-valuemax': ariaValueMax,
      'aria-valuenow': ariaValueNow,
      'aria-valuetext': ariaValueText,
      'data-testid': dataTestId,
      'data-state': dataState,
      dataUi,
      padding,
      flat = false,
      solid = false,
    },
    ref,
  ) {
    const cleanedStyle: React.CSSProperties = Object.fromEntries(
      Object.entries({
        ...style,
        ...(padding !== undefined ? { padding } : {}),
      }).filter(([_, v]) => v !== undefined)
    );

    // Flat rows (glass.css [data-surface]) and solid cards (their class) take fill and shadow from CSS, so :hover applies.
    const cssPainted = flat || solid;
    const radius = declaredRadius(cleanedStyle.borderRadius);
    const radiusToken = radius.radiusToken ?? SUPERELLIPSE_TOKEN_LG;
    const resolvedR = resolveSuperellipseRadiusPx(radiusToken, radius.radiusPx);
    const { ref: internalRef, clipPath: measuredClipPath, box } = useMeasuredSuperellipseClip<HTMLElement>({
      radiusToken,
      radiusPx: radius.radiusPx,
      clip: !cssPainted,
    });

    const effectiveClipPath = (cleanedStyle.clipPath as string) || measuredClipPath;
    // A card overridden to paint nothing (no fill, no blur) is only a layout wrapper.
    // Fading it on opacity would make it the backdrop root of every nested glass card
    // while having nothing of its own to fade, so transitions skip it (see pageTransitions.css).
    const isBoxless = flat || cleanedStyle.background === 'transparent' && cleanedStyle.backdropFilter === 'none';
    const clippedToPath = typeof effectiveClipPath === 'string' && effectiveClipPath.startsWith('path(');
    const outline = clippedToPath ? resolveOutline({ border: UNIVERSAL_GLASS_STYLE.border, ...cleanedStyle }) : null;

    // The outline sits in the card's padding box; in a card that scrolls its own content,
    // offset it by the scroll position so it stays on the visible frame.
    const hasOutline = outline !== null;
    React.useLayoutEffect(() => {
      const node = internalRef.current;
      if (!node || !hasOutline) return;
      const pin = () => {
        node.style.setProperty('--glass-outline-x', `${node.scrollLeft}px`);
        node.style.setProperty('--glass-outline-y', `${node.scrollTop}px`);
      };
      pin();
      node.addEventListener('scroll', pin, { passive: true });
      return () => node.removeEventListener('scroll', pin);
    }, [internalRef, hasOutline]);

    // Stable identity: a fresh callback each render detaches and re-attaches the forwarded ref,
    // which restarts (and cancels) any motion animation wrapped around this card.
    const setRefs = React.useCallback((node: HTMLElement | null) => {
      internalRef.current = node;
      if (typeof ref === 'function') {
        ref(node);
      } else if (ref) {
        ref.current = node;
      }
    }, [internalRef, ref]);

    // Decouple blur preservation: strip 'opacity' from willChange to prevent compositor RenderSurface isolation
    let sanitizedWillChange = cleanedStyle.willChange;
    if (sanitizedWillChange && typeof sanitizedWillChange === 'string') {
      sanitizedWillChange = sanitizedWillChange
        .replace(/,\s*opacity|opacity,\s*|opacity/g, '')
        .trim() || undefined;
    }

    const layoutStyle: React.CSSProperties = {
      position: (cleanedStyle.position as React.CSSProperties['position']) || 'relative',
      ...cleanedStyle,
      willChange: sanitizedWillChange,
    };

    return (
      <Component
        ref={setRefs}
        id={id}
        data-testid={dataTestId || 'glass-card'}
        data-state={dataState}
        data-ui={dataUi ?? UI.glassCard}
        data-ui-raw-control={(!dataUi && ((Component as string) === 'button' || (Component as string) === 'a' || onClick || role === 'button')) || undefined}
        data-glass-boxless={isBoxless || undefined}
        data-surface={flat ? 'flat' : solid ? 'solid' : undefined}
        data-squircle={clippedToPath ? resolvedR : undefined}
        data-squircle-skip={solid ? '' : undefined}
        className={`glass-card ${className}`}
        onClick={onClick}
        onKeyDown={onKeyDown}
        onMouseEnter={onMouseEnter}
        onMouseMove={onMouseMove}
        onMouseLeave={onMouseLeave}
        onMouseDown={onMouseDown}
        onMouseUp={onMouseUp}
        onWheel={onWheel}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        onTouchCancel={onTouchCancel}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        role={role}
        tabIndex={tabIndex}
        title={title}
        type={Component === 'button' ? (type || 'button') : undefined}
        disabled={disabled}
        aria-checked={ariaChecked}
        aria-label={ariaLabel}
        aria-current={ariaCurrent}
        aria-pressed={ariaPressed}
        aria-expanded={ariaExpanded}
        aria-haspopup={ariaHasPopup}
        aria-describedby={ariaDescribedBy}
        aria-valuemin={ariaValueMin}
        aria-valuemax={ariaValueMax}
        aria-valuenow={ariaValueNow}
        aria-valuetext={ariaValueText}
        style={flat ? { ...UNBLURRED_STYLE, borderRadius: 0, ...layoutStyle } : solid ? {
          ...UNBLURRED_STYLE,
          borderRadius: SUPERELLIPSE_TOKEN_LG,
          ...cornerShapeFor(cleanedStyle.borderRadius ?? SUPERELLIPSE_TOKEN_LG),
          ...layoutStyle,
        } : {
          ...UNIVERSAL_GLASS_STYLE,
          ...layoutStyle,
          backdropFilter: (cleanedStyle.backdropFilter as string) || defaultGlassBlur,
          WebkitBackdropFilter: (cleanedStyle.WebkitBackdropFilter as string) || (cleanedStyle.backdropFilter as string) || defaultGlassBlur,
          borderRadius: cleanedStyle.borderRadius ?? UNIVERSAL_GLASS_STYLE.borderRadius,
          ...(isPillRadius(cleanedStyle.borderRadius) ? PILL_CORNER_STYLE : {}),
          clipPath: effectiveClipPath,
          WebkitClipPath: effectiveClipPath,
          ...(clippedToPath ? { border: 'none' } : {}),
        }}
      >
        {children}
        {outline && (
          <SuperellipseBorder
            box={box}
            radiusToken={radiusToken}
            radiusPx={radius.radiusPx}
            borderWidth={outline.width}
            borderColor="currentColor"
            style={{ color: outline.color, transform: 'translate(var(--glass-outline-x, 0px), var(--glass-outline-y, 0px))' }}
            data-testid="glass-card-outline"
          />
        )}
      </Component>
    );
  }
);
