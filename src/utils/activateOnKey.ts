import type { KeyboardEvent } from 'react';

/** Enter or Space on a clickable non-button element presses it, like a native button; keys from children are left alone. */
export function activateOnKey(e: KeyboardEvent<Element>): void {
  if (e.target !== e.currentTarget) return;
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    (e.currentTarget as HTMLElement).click();
  }
}
