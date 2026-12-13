/**
 * Menu (opens from a button) and ContextMenu (opens on right click or long press) share one item
 * vocabulary. Base UI gives arrow keys, typeahead, Escape and focus return.
 */
import type { ReactNode } from 'react';
import { Menu as BaseMenu } from '@base-ui/react/menu';
import { ContextMenu as BaseContextMenu } from '@base-ui/react/context-menu';
import { Check } from '../../icons';
import { COLLISION_PADDING_PX, SIDE_OFFSET_PX } from './popupGeometry';

interface ItemProps {
  children: ReactNode;
  onClick?: () => void;
  /** Leading icon element. */
  icon?: ReactNode;
  /** Trailing hint such as a keyboard shortcut. */
  hint?: string;
  tone?: 'default' | 'danger';
  disabled?: boolean;
}

function MenuItem({ children, onClick, icon, hint, tone = 'default', disabled }: ItemProps) {
  return (
    <BaseMenu.Item className="ov-item" onClick={onClick} disabled={disabled} data-tone={tone}>
      {icon}
      <span className="ov-item-label">{children}</span>
      {hint ? <span className="ov-item-hint">{hint}</span> : null}
    </BaseMenu.Item>
  );
}

interface CheckItemProps {
  children: ReactNode;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}

function MenuCheckItem({ children, checked, onCheckedChange }: CheckItemProps) {
  return (
    <BaseMenu.CheckboxItem className="ov-item" checked={checked} onCheckedChange={onCheckedChange}>
      <span className="ov-item-check">
        <BaseMenu.CheckboxItemIndicator><Check size={16} weight="bold" /></BaseMenu.CheckboxItemIndicator>
      </span>
      <span className="ov-item-label">{children}</span>
    </BaseMenu.CheckboxItem>
  );
}

function Separator() {
  return <div className="ov-separator" role="separator" />;
}

function MenuGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <BaseMenu.Group>
      <BaseMenu.GroupLabel className="ov-group-label">{label}</BaseMenu.GroupLabel>
      {children}
    </BaseMenu.Group>
  );
}

interface ContentProps {
  children: ReactNode;
  align?: 'start' | 'center' | 'end';
}

function MenuContent({ children, align = 'start' }: ContentProps) {
  return (
    <BaseMenu.Portal>
      <BaseMenu.Positioner className="ov-positioner" align={align} sideOffset={SIDE_OFFSET_PX} collisionPadding={COLLISION_PADDING_PX}>
        <BaseMenu.Popup className="ov-popup" data-list="">{children}</BaseMenu.Popup>
      </BaseMenu.Positioner>
    </BaseMenu.Portal>
  );
}

function ContextMenuContent({ children }: { children: ReactNode }) {
  return (
    <BaseContextMenu.Portal>
      <BaseContextMenu.Positioner className="ov-positioner" collisionPadding={COLLISION_PADDING_PX}>
        <BaseContextMenu.Popup className="ov-popup" data-list="">{children}</BaseContextMenu.Popup>
      </BaseContextMenu.Positioner>
    </BaseContextMenu.Portal>
  );
}

/**
 * @example
 * <Menu.Root>
 *   <Menu.Trigger render={<Button>More</Button>} />
 *   <Menu.Content><Menu.Item onClick={rename}>Rename</Menu.Item></Menu.Content>
 * </Menu.Root>
 */
export const Menu = {
  Root: BaseMenu.Root,
  Trigger: BaseMenu.Trigger,
  Content: MenuContent,
  Item: MenuItem,
  CheckItem: MenuCheckItem,
  Group: MenuGroup,
  Separator,
};

/** Context menu items are Menu items: ContextMenu.Root provides the same menu context. */
export const ContextMenu = {
  Root: BaseContextMenu.Root,
  Trigger: BaseContextMenu.Trigger,
  Content: ContextMenuContent,
  Item: MenuItem,
  CheckItem: MenuCheckItem,
  Group: MenuGroup,
  Separator,
};
