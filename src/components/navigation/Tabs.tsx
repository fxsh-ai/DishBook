/**
 * Tabs.tsx: tabbed navigation on Base UI Tabs (roving focus, arrow/Home/End keys, aria wiring) with a
 * sliding indicator that follows the active tab. `Tabs` is the inline pill list; `BottomTabBar` is the
 * app-level bar with icon over label. Panels are `TabPanel`s rendered as children of either.
 */
import type { ReactNode } from 'react';
import { Tabs as BaseTabs } from '@base-ui/react/tabs';

export interface TabItem<T extends string = string> {
  value: T;
  label: string;
  /** Decorative icon; the label stays the accessible name. */
  icon?: ReactNode;
  disabled?: boolean;
}

interface TabsBaseProps<T extends string> {
  items: readonly TabItem<T>[];
  value: T;
  onValueChange: (value: T) => void;
  /** Names the tab list for assistive tech. */
  label: string;
  /** TabPanel elements, if the tabs own their content. */
  children?: ReactNode;
  className?: string;
}

function TabsFrame<T extends string>({
  items,
  value,
  onValueChange,
  label,
  children,
  className,
  variant,
}: TabsBaseProps<T> & { variant: 'inline' | 'bar' }) {
  return (
    <BaseTabs.Root
      value={value}
      onValueChange={(next) => onValueChange(next as T)}
      className={`kit-tabs kit-tabs--${variant} ${className ?? ''}`.trim()}
    >
      {/* The list stays first in DOM order for both variants; the bar variant moves it to the bottom with CSS order. */}
      <div className="kit-tabs__nav">
        <TabsList items={items} label={label} />
      </div>
      {children}
    </BaseTabs.Root>
  );
}

function TabsList<T extends string>({ items, label }: { items: readonly TabItem<T>[]; label: string }) {
  return (
    <BaseTabs.List className="kit-tabs__list" aria-label={label}>
      {items.map((item) => (
        <BaseTabs.Tab key={item.value} value={item.value} disabled={item.disabled} className="kit-tabs__tab">
          {item.icon ? (
            <span className="kit-tabs__icon" aria-hidden="true">
              {item.icon}
            </span>
          ) : null}
          <span className="kit-tabs__label" data-label={item.label}>{item.label}</span>
        </BaseTabs.Tab>
      ))}
      <BaseTabs.Indicator className="kit-tabs__indicator" />
    </BaseTabs.List>
  );
}

/** Inline pill tabs with a sliding indicator. */
export function Tabs<T extends string>(props: TabsBaseProps<T>) {
  return <TabsFrame {...props} variant="inline" />;
}

/** Bottom navigation bar: panels above, bar pinned below on a glass shell. */
export function BottomTabBar<T extends string>(props: TabsBaseProps<T>) {
  return <TabsFrame {...props} variant="bar" />;
}

export function TabPanel<T extends string>({ value, children, className }: { value: T; children: ReactNode; className?: string }) {
  return (
    <BaseTabs.Panel value={value} className={`kit-tabs__panel ${className ?? ''}`.trim()}>
      {children}
    </BaseTabs.Panel>
  );
}
