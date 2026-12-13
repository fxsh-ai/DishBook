/**
 * EmptyState: what a list or screen shows when it has nothing yet. An icon, a one-line title,
 * an optional sentence of help and an optional action (usually a Button), placed below the text.
 */
import type { ReactNode } from 'react';

export interface EmptyStateProps {
  title: string;
  icon?: ReactNode;
  body?: ReactNode;
  action?: ReactNode;
  className?: string;
}

export function EmptyState({ title, icon, body, action, className = '' }: EmptyStateProps) {
  return (
    <div className={`kit-empty ${className}`.trim()}>
      {icon ? <span className="kit-empty__icon shape-circle" aria-hidden="true">{icon}</span> : null}
      <p className="kit-empty__title">{title}</p>
      {body ? <p className="kit-empty__body">{body}</p> : null}
      {action}
    </div>
  );
}
