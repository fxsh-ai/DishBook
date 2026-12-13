/**
 * Popover: a small panel anchored to its trigger. It scales from the trigger side (Base UI sets
 * --transform-origin) and flips or shifts to stay on screen.
 */
import type { ReactNode } from 'react';
import { Popover as BasePopover } from '@base-ui/react/popover';
import { COLLISION_PADDING_PX, SIDE_OFFSET_PX } from './popupGeometry';

interface ContentProps {
  children: ReactNode;
  side?: 'top' | 'bottom' | 'left' | 'right';
  align?: 'start' | 'center' | 'end';
  className?: string;
}

function PopoverContent({ children, side = 'bottom', align = 'center', className = '' }: ContentProps) {
  return (
    <BasePopover.Portal>
      <BasePopover.Positioner
        className="ov-positioner"
        side={side}
        align={align}
        sideOffset={SIDE_OFFSET_PX}
        collisionPadding={COLLISION_PADDING_PX}
      >
        <BasePopover.Popup className={`ov-popup ${className}`.trim()} data-padded="">
          {children}
        </BasePopover.Popup>
      </BasePopover.Positioner>
    </BasePopover.Portal>
  );
}

function PopoverTitle({ children }: { children: ReactNode }) {
  return <BasePopover.Title className="ov-title">{children}</BasePopover.Title>;
}
function PopoverDescription({ children }: { children: ReactNode }) {
  return <BasePopover.Description className="ov-description">{children}</BasePopover.Description>;
}

export const Popover = {
  Root: BasePopover.Root,
  Trigger: BasePopover.Trigger,
  Close: BasePopover.Close,
  Content: PopoverContent,
  Title: PopoverTitle,
  Description: PopoverDescription,
};
