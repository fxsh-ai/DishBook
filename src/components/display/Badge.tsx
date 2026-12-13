/**
 * Badge: a short status label. Soft badges tint the intent's -soft fill with its -text colour;
 * solid badges fill with the intent and use its -fg colour. Pass an icon so state never rests on colour alone.
 */
import type { ReactNode } from 'react';

export type BadgeTone = 'accent' | 'success' | 'warning' | 'danger' | 'neutral';

export interface BadgeProps {
  children: ReactNode;
  tone?: BadgeTone;
  variant?: 'soft' | 'solid';
  icon?: ReactNode;
  className?: string;
}

export function Badge({ children, tone = 'neutral', variant = 'soft', icon, className = '' }: BadgeProps) {
  return (
    <span className={`kit-badge shape-capsule ${className}`.trim()} data-tone={tone} data-variant={variant}>
      {icon ? <span className="kit-badge__icon" aria-hidden="true">{icon}</span> : null}
      {children}
    </span>
  );
}
