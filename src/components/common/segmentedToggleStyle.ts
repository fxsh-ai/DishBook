/** Pure style choices for the segmented toggle: layout per variant, pill origin, and transitions. */
import type { BorderContact } from './segmentedToggleTypes';

const SLIDE_EASE = 'cubic-bezier(0.16, 1, 0.3, 1)';

export interface NavLayout {
  padding: string;
  fontSize: string;
  gap: string;
  iconSize: number;
  lineHeight?: string;
}

export function navLayoutFor(stacked: boolean, isNavVariant: boolean): NavLayout {
  if (stacked) return { padding: '0.55rem 0.2rem', fontSize: '0.75rem', gap: '0.3rem', iconSize: 20 };
  if (isNavVariant) return { padding: '0.62rem 0.15rem', fontSize: '0.78rem', gap: '0.28rem', iconSize: 16 };
  // 9px + 20px line + 9px = a 38px segment, so with the 3px track inset the control is 44px, matching Tabs.
  return { padding: '0.5625rem 0.75rem', fontSize: 'var(--text-sm)', gap: '0.35rem', iconSize: 14, lineHeight: '1.25rem' };
}

const ORIGIN_BY_CONTACT: Partial<Record<BorderContact, string>> = {
  left: 'left center',
  right: 'right center',
  top: 'center top',
  bottom: 'center bottom',
};

export function transformOriginFor(contact: BorderContact | null | undefined): string {
  return (contact && ORIGIN_BY_CONTACT[contact]) || 'center center';
}

/** Always slide (left/right/transform): the first selection grows out of the tapped slot instead of fading in place. */
export function pillTransition(isDragging: boolean, hasSelection: boolean): string {
  if (isDragging) return 'transform 0.06s ease-out, opacity 0.18s ease';
  if (!hasSelection) return 'opacity 0.24s ease';
  return `left 0.38s ${SLIDE_EASE}, right 0.38s ${SLIDE_EASE}, transform 0.32s ${SLIDE_EASE}, opacity 0.28s ease`;
}

export function maskTransition(isDragging: boolean, hasSelection: boolean): string {
  if (isDragging) return 'none';
  if (!hasSelection) return 'opacity 0.24s ease';
  return `clip-path 0.38s ${SLIDE_EASE}, -webkit-clip-path 0.38s ${SLIDE_EASE}, opacity 0.28s ease`;
}

export function segmentedTrackRadii(
  isCapsule: boolean,
  isAttachedVariant: boolean,
  _isNavVariant: boolean,
  baseSquircleRadius: string,
  mdToken: string,
) {
  return {
    trackRadiusToken: isCapsule
      ? 'var(--r-capsule)'
      : isAttachedVariant
        ? `${mdToken} ${mdToken} 0 0`
        : mdToken,
    tabRadiusToken: isCapsule ? 'var(--r-capsule)' : baseSquircleRadius,
    marginBottom: 0,
  };
}

export function segmentedContainerClasses(opts: {
  capsuleClass: string;
  isCapsule: boolean;
  isNavVariant: boolean;
  isAttachedVariant: boolean;
  isDragging: boolean;
  isInstant: boolean;
  className: string;
}): string {
  return [
    'universal-segmented-toggle',
    opts.isCapsule ? opts.capsuleClass : '',
    opts.isNavVariant ? 'variant-nav' : '',
    opts.isAttachedVariant ? 'variant-attached' : '',
    opts.isDragging ? 'universal-segmented-toggle--dragging' : '',
    opts.isInstant ? 'universal-segmented-toggle--instant' : '',
    opts.className,
  ]
    .filter(Boolean)
    .join(' ');
}
