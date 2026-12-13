/**
 * Universal fluid elastic sliding pill toggle switch. Base UI ToggleGroup owns the semantics: one
 * tab stop with roving focus (arrows, Home, End), Enter or Space selects, each option reports
 * aria-pressed. The track keeps its own pointer drag for the elastic thumb.
 */
import React from 'react';
import { ToggleGroup } from '@base-ui/react/toggle-group';
import { Toggle } from '@base-ui/react/toggle';
import { UI } from './uiRegistry';
import type { ToggleOption, SegmentedToggleProps } from './segmentedToggleTypes';
import { useSegmentedDrag } from './useSegmentedDrag';
import { GlassCard, UNIVERSAL_GLASS_STYLE } from './GlassCard';
import { KIT_LENS_CLASS, KIT_LENS_STYLE } from './glassOutline';
import { getNestedSquircleRadius } from '../../utils/squircle';
import type { Icon } from '../../icons';
import {
  SUPERELLIPSE_TOKEN_MD,
  resolveSuperellipseRadiusPx,
  useMeasuredSuperellipseClip,
  SuperellipseBorder,
} from './Superellipse';
import { navLayoutFor, transformOriginFor, pillTransition, maskTransition } from './segmentedToggleStyle';

export type { ToggleOption, SegmentedToggleProps };

const TOGGLE_ICON_STYLE: React.CSSProperties = { flexShrink: 0, pointerEvents: 'none', userSelect: 'none' };

function renderToggleIcon(icon: ToggleOption['icon'], selected: boolean, size: number) {
  if (!icon) return null;
  if (React.isValidElement(icon)) return icon;
  if (typeof icon === 'function' || (typeof icon === 'object' && '$$typeof' in icon)) {
    const IconComp = icon as Icon;
    return <IconComp weight={selected ? 'fill' : 'regular'} size={size} style={TOGGLE_ICON_STYLE} aria-hidden="true" />;
  }
  return icon;
}

/** Share of the accent tint mixed into the thumb while held; grows as the thumb is pressed into a wall. */
const BASE_HELD_TINT_PCT = 10;
const WALL_HELD_TINT_PCT = 8;
// Light needs the hairline on a white thumb; dark separates the thumb by fill alone, so stroke and glint drop out.
const PILL_BORDER_COLOR = 'light-dark(var(--color-border), transparent)';
const PILL_SHADOW = 'var(--kit-segment-thumb-shadow)';
// Track and thumb share the segmented tokens in navigation.css with Tabs, so both read as one control.
const TRACK_FILL = 'var(--kit-segment-track)';
const PILL_SURFACE = 'var(--kit-segment-thumb)';

export function SegmentedToggle<T extends string = string>({
  options = [],
  value,
  onChange,
  variant = 'default',
  isAttached = false,
  className = '',
  id,
  style = {},
  ariaLabel = 'Navigation Switch',
  isContentHidden = false,
  stacked = false,
  disabled = false,
}: SegmentedToggleProps<T>) {
  const isAttachedVariant = isAttached || variant === 'attached';
  const isNavVariant = variant === 'nav';
  const navLayout = navLayoutFor(stacked, isNavVariant);

  const {
    containerRef, bubbleBounds, hasSelection, borderContact, isPressed, isDragging, scaleX, scaleY, translateY,
    wallIntensity, hasMovedSignificantly, handlePointerDown, handlePointerMove, handlePointerUpOrCancel,
  } = useSegmentedDrag<T>({ options, value, onChange, disabled });

  // Base UI's roving focus starts at the first option; while focus is outside the group, the
  // selected option owns the single tab stop so Tab lands on it and arrows step from it.
  const [focusInside, setFocusInside] = React.useState(false);

  const isHeld = isPressed || isDragging;
  const isPillVisible = hasSelection;
  const containerRadiusPx = resolveSuperellipseRadiusPx(SUPERELLIPSE_TOKEN_MD);
  const pillRadiusPx = getNestedSquircleRadius(containerRadiusPx, 3);
  const baseSquircleRadius = `${pillRadiusPx}px`;
  const { ref: pillRef, clipPath: pillClipPath, box: pillBox } = useMeasuredSuperellipseClip<HTMLDivElement>({ radiusPx: pillRadiusPx });
  // Segments share the track's content box (100% minus the 3px padding each side), so the
  // bubble's percentages apply to that width, not to the padded box.
  const leftInset = `calc(3px + (100% - 6px) * ${bubbleBounds.leftPercent / 100})`;
  const rightInset = `calc(3px + (100% - 6px) * ${bubbleBounds.rightPercent / 100})`;
  const clipPathValue = `inset(3px ${rightInset} 3px ${leftInset} round ${baseSquircleRadius})`;

  // During drag the white reveal is a clip-path duplicate that cannot share the
  // pill's elastic transform, so any scale/translate would offset the reveal
  // from the bubble border. Neutralize geometry while dragging (stretch is
  // already expressed via head/tail bounds); keep it for press/hold/wall rest.
  const effScaleX = isDragging ? 1 : scaleX;
  const effScaleY = isDragging ? 1 : scaleY;
  const effTranslateY = isDragging ? 0 : translateY;

  const transformOrigin = transformOriginFor(borderContact);
  // Pressing into the wall reads through the squash in calculateSegmentThumbBounds, never a warning tint.
  const pillBackground = isHeld
    ? `color-mix(in oklch, var(--color-accent-soft) ${(BASE_HELD_TINT_PCT + WALL_HELD_TINT_PCT * wallIntensity).toFixed(0)}%, ${PILL_SURFACE})`
    : PILL_SURFACE;

  return (
    <GlassCard
      ref={containerRef as React.Ref<HTMLElement>}
      id={id}
      data-testid="segmented-toggle"
      dataUi={UI.segmentedToggle}
      className={`universal-segmented-toggle ${isNavVariant ? 'variant-nav' : ''} ${isAttachedVariant ? 'variant-attached' : ''} ${className}`.trim()}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUpOrCancel}
      onPointerCancel={handlePointerUpOrCancel}
      style={{
        ...UNIVERSAL_GLASS_STYLE,
        position: 'relative',
        display: 'flex',
        alignItems: 'center',
        width: '100%',
        borderRadius: isAttachedVariant ? `${SUPERELLIPSE_TOKEN_MD} ${SUPERELLIPSE_TOKEN_MD} 0 0` : SUPERELLIPSE_TOKEN_MD,
        padding: '3px',
        userSelect: 'none',
        WebkitUserSelect: 'none',
        outline: 'none',
        WebkitTapHighlightColor: 'transparent',
        touchAction: 'pan-y',
        cursor: disabled ? 'not-allowed' : isDragging ? 'grabbing' : 'pointer',
        opacity: disabled ? 0.5 : undefined,
        background: TRACK_FILL,
        border: 'none',
        boxShadow: 'none',
        ...style,
      }}
    >
      {/* ── Base Muted Text Layer ── */}
      <ToggleGroup
        value={[value]}
        onValueChange={(next) => {
          // Pressing the selected option would empty the group; a segmented control always keeps one.
          const picked = next[0];
          if (picked === undefined || hasMovedSignificantly.current) return;
          onChange(picked as T);
        }}
        // A finished drag leaves its flag set until the next press; keys never drag, so clear it.
        // Capture phase: Base UI fires Space's click inside the child's own keydown handler.
        onKeyDownCapture={() => { hasMovedSignificantly.current = false; }}
        onFocus={() => setFocusInside(true)}
        onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setFocusInside(false); }}
        aria-label={ariaLabel}
        disabled={disabled}
        data-testid="toggle-base-layer"
        className="toggle-text-base-layer"
        style={{
          display: 'flex',
          width: '100%',
          position: 'relative',
          pointerEvents: isDragging ? 'none' : 'auto',
          userSelect: 'none',
          WebkitUserSelect: 'none',
          outline: 'none',
          opacity: isContentHidden ? 0 : 1,
          transition: 'opacity 0.28s cubic-bezier(0.16, 1, 0.3, 1)',
        }}
      >
        {options.map((opt, index) => (
          <Toggle
            key={opt.value}
            id={opt.id}
            value={opt.value}
            {...(focusInside ? undefined : { tabIndex: opt.value === value || (!hasSelection && index === 0) ? 0 : -1 })}
            aria-label={opt.ariaLabel || opt.label}
            className="toggle-tab-btn"
            style={{
              flex: 1,
              position: 'relative',
              padding: navLayout.padding,
              border: 'none',
              background: 'transparent',
              color: 'var(--color-fg-muted)',
              fontWeight: 'var(--font-weight-medium)',
              fontSize: navLayout.fontSize,
              cursor: 'inherit',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexDirection: stacked ? 'column' : 'row',
              textAlign: 'center',
              gap: navLayout.gap,
              borderRadius: baseSquircleRadius,
              WebkitTapHighlightColor: 'transparent',
              userSelect: 'none',
              WebkitUserSelect: 'none',
              minWidth: 0,
            }}
          >
            {renderToggleIcon(opt.icon, value === opt.value, navLayout.iconSize)}
            <span style={{ letterSpacing: '-0.015em', whiteSpace: stacked ? 'normal' : 'nowrap', lineHeight: stacked ? 1.15 : navLayout.lineHeight, overflow: 'hidden', textOverflow: 'ellipsis', pointerEvents: 'none', userSelect: 'none', WebkitUserSelect: 'none', cursor: 'inherit' }}>
              {opt.label}
            </span>
          </Toggle>
        ))}
      </ToggleGroup>

      {/* ── Active Selection Bubble Indicator ── */}
      <div
        ref={pillRef}
        data-testid="toggle-sliding-pill"
        className={`${KIT_LENS_CLASS} toggle-sliding-pill`}
        style={{
          clipPath: pillClipPath,
          WebkitClipPath: pillClipPath,
          position: 'absolute',
          top: '3px',
          bottom: '3px',
          left: leftInset,
          right: rightInset,
          ...KIT_LENS_STYLE,
          background: pillBackground,
          border: 'none',
          borderRadius: baseSquircleRadius,
          transformOrigin,
          transform: `translateY(${effTranslateY}px) scaleX(${effScaleX}) scaleY(${effScaleY})`,
          boxShadow: PILL_SHADOW,
          transition: pillTransition(isDragging, hasSelection),
          opacity: isPillVisible && !isContentHidden ? 1 : 0,
          zIndex: 2,
          pointerEvents: 'none',
          outline: 'none',
          willChange: 'left, right, transform',
        }}
      >
        {/* The nav pill sits 3px inside the bar's own outline; a second stroke there reads as a doubled border. */}
        {!isNavVariant && (
          <SuperellipseBorder box={pillBox} radiusPx={pillRadiusPx} borderWidth={1} borderColor="currentColor" showGlint={false} style={{ color: PILL_BORDER_COLOR }} data-testid="toggle-pill-outline" />
        )}
      </div>

      {/* ── High-Contrast Active Text Layer Clipped to Dynamic Bubble Bounds (Turns letters crisp white as bubble passes over them) ── */}
      <div
        data-testid="toggle-active-layer"
        className="toggle-text-active-layer"
        aria-hidden="true"
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          display: 'flex',
          zIndex: 3,
          pointerEvents: 'none',
          padding: '3px',
          boxSizing: 'border-box',
          clipPath: clipPathValue,
          WebkitClipPath: clipPathValue,
          opacity: isPillVisible && !isContentHidden ? 1.0 : 0,
          transition: maskTransition(isDragging, hasSelection),
          willChange: 'clip-path',
          userSelect: 'none',
          WebkitUserSelect: 'none',
          outline: 'none',
        }}
      >
        {options.map((opt) => (
          <div
            key={opt.value}
            className="toggle-tab-btn"
            style={{
              flex: 1,
              position: 'relative',
              padding: navLayout.padding,
              color: 'var(--color-fg)',
              fontWeight: 'var(--font-weight-semibold)',
              fontSize: navLayout.fontSize,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexDirection: stacked ? 'column' : 'row',
              textAlign: 'center',
              gap: navLayout.gap,
              minWidth: 0,
              pointerEvents: 'none',
              userSelect: 'none',
              WebkitUserSelect: 'none',
              cursor: 'inherit',
              outline: 'none',
            }}
          >
            {renderToggleIcon(opt.icon, true, navLayout.iconSize)}
            <span style={{ letterSpacing: '-0.015em', whiteSpace: stacked ? 'normal' : 'nowrap', lineHeight: stacked ? 1.15 : navLayout.lineHeight, overflow: 'hidden', textOverflow: 'ellipsis', pointerEvents: 'none', userSelect: 'none', WebkitUserSelect: 'none', cursor: 'inherit' }}>
              {opt.label}
            </span>
          </div>
        ))}
      </div>
    </GlassCard>
  );
}
