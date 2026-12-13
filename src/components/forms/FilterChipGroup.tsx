/**
 * FilterChipGroup: selectable chips on Base UI ToggleGroup. `multiple` lets several stay on (filters);
 * without it picking one turns the others off. Arrow keys move between chips, Enter and Space toggle,
 * and a check mark shows the selected state so it never rests on colour alone. Each chip is 44px tall.
 */
import { ToggleGroup } from '@base-ui/react/toggle-group';
import { Toggle } from '@base-ui/react/toggle';
import type { ReactNode } from 'react';
import { Check, iconSizes } from '../../icons';

export interface FilterChipOption<T extends string> {
  value: T;
  label: string;
  icon?: ReactNode;
  disabled?: boolean;
}

export interface FilterChipGroupProps<T extends string> {
  /** Accessible name for the group. */
  label: string;
  options: readonly FilterChipOption<T>[];
  value: readonly T[];
  onValueChange: (value: T[]) => void;
  multiple?: boolean;
  disabled?: boolean;
  className?: string;
}

export function FilterChipGroup<T extends string>({ label, options, value, onValueChange, multiple = false, disabled, className = '' }: FilterChipGroupProps<T>) {
  const selected = new Set<string>(value);
  return (
    <ToggleGroup
      aria-label={label}
      value={[...value]}
      onValueChange={(next) => onValueChange(next as T[])}
      multiple={multiple}
      disabled={disabled}
      className={`kit-chip-group ${className}`.trim()}
    >
      {options.map((opt) => {
        return (
          <Toggle key={opt.value} value={opt.value} disabled={opt.disabled} className="kit-chip shape-capsule">
            {selected.has(opt.value) ? <Check size={iconSizes.sm} weight="bold" aria-hidden="true" data-testid="chip-check" /> : opt.icon ? <span className="kit-chip__icon" aria-hidden="true">{opt.icon}</span> : null}
            {opt.label}
          </Toggle>
        );
      })}
    </ToggleGroup>
  );
}
