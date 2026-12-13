/**
 * Collapsible.tsx: disclosure on Base UI Collapsible. The trigger gets aria-expanded and
 * aria-controls pointing at the panel, and Enter/Space toggle it, so the trigger and body can sit
 * anywhere inside the root. The panel mounts only while open (or while closing).
 *
 * Opens on the slight bounce the accordion uses and closes without one; the body pans 8px and
 * leaf content fades (navigation.css). Nothing that can contain glass ever animates opacity: pass
 * `glass` when the body holds glass cards, so no opacity layer becomes the backdrop root and drops
 * the blur. Reduced motion: height snaps, the body still fades.
 *
 * @example
 * <CollapsibleRoot open={open} onOpenChange={setOpen}>
 *   <Collapsible>Details</Collapsible>
 *   <CollapsibleTrigger render={<Button variant="ghost" />}>Show details</CollapsibleTrigger>
 * </CollapsibleRoot>
 */
import type { ReactNode } from 'react';
import { Collapsible as BaseCollapsible } from '@base-ui/react/collapsible';
import { UI, uiAttr } from '../common/uiRegistry';

export interface CollapsibleRootProps {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  children: ReactNode;
  className?: string;
}

export function CollapsibleRoot({ open, defaultOpen, onOpenChange, children, className }: CollapsibleRootProps) {
  return (
    <BaseCollapsible.Root
      open={open}
      defaultOpen={defaultOpen}
      onOpenChange={onOpenChange ? (next) => onOpenChange(next) : undefined}
      className={className}
    >
      {children}
    </BaseCollapsible.Root>
  );
}

/** Toggles the root. Pass `render={<Button ... />}` to reuse the kit button. */
export const CollapsibleTrigger = BaseCollapsible.Trigger;

export interface CollapsibleProps {
  children: ReactNode;
  className?: string;
  id?: string;
  glass?: boolean;
}

/** The collapsing body. Must sit inside a CollapsibleRoot. */
export function Collapsible({ children, className = '', id, glass = false }: CollapsibleProps) {
  return (
    <BaseCollapsible.Panel
      id={id}
      {...uiAttr(UI.accordion)}
      className={`kit-collapsible ${className}`.trim()}
      data-glass={glass || undefined}
    >
      <div data-accordion-body="" className="kit-collapsible__body">{children}</div>
    </BaseCollapsible.Panel>
  );
}
