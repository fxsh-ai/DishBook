/**
 * Accordion.tsx: disclosure list on Base UI Accordion (button triggers, aria-expanded/controls,
 * arrow-key focus between headers). Panel height opens on a slight spring bounce and closes
 * without one; see navigation.css. Pass `glass` on an item whose body holds glass so the body never fades.
 */
import type { ReactNode } from 'react';
import { Accordion as BaseAccordion } from '@base-ui/react/accordion';
import { CaretDown, iconSizes } from '../../icons';

export interface AccordionProps<V extends string> {
  children: ReactNode;
  value?: V[];
  defaultValue?: V[];
  onValueChange?: (value: V[]) => void;
  /** Allow more than one item open at once. */
  multiple?: boolean;
  className?: string;
}

export function Accordion<V extends string>({ children, value, defaultValue, onValueChange, multiple = false, className }: AccordionProps<V>) {
  return (
    <BaseAccordion.Root
      value={value}
      defaultValue={defaultValue}
      onValueChange={onValueChange ? (next) => onValueChange(next as V[]) : undefined}
      multiple={multiple}
      className={`kit-accordion ${className ?? ''}`.trim()}
    >
      {children}
    </BaseAccordion.Root>
  );
}

export interface AccordionItemProps<V extends string> {
  value: V;
  title: ReactNode;
  children: ReactNode;
  disabled?: boolean;
  glass?: boolean;
}

export function AccordionItem<V extends string>({ value, title, children, disabled, glass = false }: AccordionItemProps<V>) {
  return (
    <BaseAccordion.Item value={value} disabled={disabled} className="kit-accordion__item">
      <BaseAccordion.Header className="kit-accordion__header">
        <BaseAccordion.Trigger className="kit-accordion__trigger">
          <span>{title}</span>
          <CaretDown className="kit-accordion__caret" size={iconSizes.sm} aria-hidden="true" />
        </BaseAccordion.Trigger>
      </BaseAccordion.Header>
      <BaseAccordion.Panel className="kit-accordion__panel" data-glass={glass || undefined}>
        <div className="kit-accordion__body">{children}</div>
      </BaseAccordion.Panel>
    </BaseAccordion.Item>
  );
}
