/**
 * PressableCard.tsx — The one glass surface that is also a button.
 *
 * Wraps GlassCard so every tappable card (hub actions, drawer controls, form
 * actions…) shares one implementation and one identity (`data-ui`), instead of
 * each caller wiring `<GlassCard as="button">` by hand.
 */

import React from 'react';
import { GlassCard, type GlassCardProps } from './GlassCard';
import { UI } from './uiRegistry';

export type PressableCardProps = Omit<GlassCardProps, 'as' | 'dataUi'>;

export const PressableCard = React.forwardRef<HTMLElement, PressableCardProps>(function PressableCard(
  { type = 'button', flat = false, className = '', ...rest },
  ref,
) {
  // The raised surface and its hover lift live in glass.css (.pressable-card).
  const classes = flat ? className : `pressable-card ${className}`.trim();
  return <GlassCard ref={ref} as="button" type={type} flat={flat} solid={!flat} className={classes} dataUi={UI.pressableCard} {...rest} />;
});
