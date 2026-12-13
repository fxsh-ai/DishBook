import type { ReactNode } from 'react';
import { Checkbox as BaseCheckbox } from '@base-ui/react/checkbox';

export interface CheckboxProps {
  checked?: boolean;
  defaultChecked?: boolean;
  onCheckedChange?: (checked: boolean) => void;
  indeterminate?: boolean;
  /** Visible label. */
  children?: ReactNode;
  /** Required when there is no visible label. */
  'aria-label'?: string;
  /** Strike the label through once checked, for task lists. */
  strikethrough?: boolean;
  disabled?: boolean;
  name?: string;
  value?: string;
  className?: string;
}

const TICK = 'M2.5 7.5 5.5 10.5 11.5 3.5';
const DASH = 'M3 7 11 7';

/**
 * Checkbox. One spring drives the box fill, then the tick draws and the optional strike-through runs
 * across the label. Reduced motion keeps the color fade and drops the scale.
 */
export function Checkbox({ children, strikethrough = false, className = '', onCheckedChange, ...props }: CheckboxProps) {
  const box = (
    <BaseCheckbox.Root
      {...props}
      onCheckedChange={(next) => onCheckedChange?.(next)}
      className={`kit-checkbox ${children ? '' : className}`.trim()}
    >
      <span className="kit-checkbox-fill" aria-hidden="true" />
      <svg className="kit-checkbox-tick" viewBox="0 0 14 14" aria-hidden="true">
        <path d={props.indeterminate ? DASH : TICK} pathLength={1} />
      </svg>
    </BaseCheckbox.Root>
  );
  if (!children) return box;
  return (
    <label
      className={`kit-check-row ${className}`.trim()}
      data-disabled={props.disabled ? '' : undefined}
    >
      {box}
      <span className="kit-check-label" data-strike={strikethrough ? '' : undefined}>
        {children}
      </span>
    </label>
  );
}
