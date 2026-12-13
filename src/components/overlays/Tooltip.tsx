/**
 * Tooltip: a short label on hover or keyboard focus. Put one Tooltip.Provider near the app root so
 * moving between triggers shows the next tooltip at once (Base UI marks it data-instant).
 * Never put the only copy of important information in a tooltip: touch users rarely see it.
 */
import type { ReactElement, ReactNode } from 'react';
import { Tooltip as BaseTooltip } from '@base-ui/react/tooltip';
import { COLLISION_PADDING_PX, SIDE_OFFSET_PX } from './popupGeometry';

interface TooltipProps {
  label: ReactNode;
  /** The element that shows the tooltip; rendered through Base UI so it keeps its own props and ref. */
  children: ReactElement;
  side?: 'top' | 'bottom' | 'left' | 'right';
}

function TooltipRoot({ label, children, side = 'top' }: TooltipProps) {
  return (
    <BaseTooltip.Root>
      <BaseTooltip.Trigger render={children} />
      <BaseTooltip.Portal>
        <BaseTooltip.Positioner className="ov-tooltip-positioner" side={side} sideOffset={SIDE_OFFSET_PX} collisionPadding={COLLISION_PADDING_PX}>
          <BaseTooltip.Popup className="ov-tooltip">{label}</BaseTooltip.Popup>
        </BaseTooltip.Positioner>
      </BaseTooltip.Portal>
    </BaseTooltip.Root>
  );
}

/** @example <Tooltip.Provider><Tooltip.Root label="Share"><Button icon="share" /></Tooltip.Root></Tooltip.Provider> */
export const Tooltip = {
  Provider: BaseTooltip.Provider,
  Root: TooltipRoot,
};
