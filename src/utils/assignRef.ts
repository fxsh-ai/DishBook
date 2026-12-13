import type { ForwardedRef } from 'react';

/** Points a forwarded ref (callback or object) at a node; components that also keep their own ref call this from theirs. */
export function assignRef<T>(ref: ForwardedRef<T>, node: T | null): void {
  if (typeof ref === 'function') ref(node);
  else if (ref) ref.current = node;
}
