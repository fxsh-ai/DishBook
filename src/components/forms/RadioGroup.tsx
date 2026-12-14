import type { ReactNode } from 'react';
import { RadioGroup as BaseRadioGroup } from '@base-ui/react/radio-group';
import { Radio as BaseRadio } from '@base-ui/react/radio';

export interface RadioOption<T extends string> {
  value: T;
  label: ReactNode;
  disabled?: boolean;
}

export interface RadioGroupProps<T extends string> {
  options: readonly RadioOption<T>[];
  value?: T;
  defaultValue?: T;
  onValueChange?: (value: T) => void;
  /** Opt-in: called on tap/click or Enter/Space so single-select steps can advance immediately. Arrow browsing never triggers it. */
  onAutoAdvance?: (value: T) => void;
  /** Names the group for screen readers; pair with a visible heading where there is one. */
  'aria-label'?: string;
  'aria-labelledby'?: string;
  name?: string;
  disabled?: boolean;
  className?: string;
}

/** Single choice from a short list. Arrow keys move the selection; the dot springs in. */
export function RadioGroup<T extends string>({
  options,
  onValueChange,
  onAutoAdvance,
  disabled,
  className = '',
  ...props
}: RadioGroupProps<T>) {
  return (
    <BaseRadioGroup
      {...props}
      disabled={disabled}
      onValueChange={(next) => onValueChange?.(next as T)}
      className={`kit-radio-group ${className}`.trim()}
    >
      {options.map((opt) => {
        const isDisabled = Boolean(disabled || opt.disabled);
        return (
          <label
            key={opt.value}
            className="kit-check-row"
            data-disabled={opt.disabled ? '' : undefined}
            onClick={
              onAutoAdvance && !isDisabled
                ? (e) => {
                    // Clicking <label> synthesizes a secondary click on the hidden <input>; ignore that duplicate.
                    if (e.target instanceof HTMLInputElement && e.detail === 0) return;
                    onAutoAdvance(opt.value);
                  }
                : undefined
            }
            onKeyDown={
              onAutoAdvance && !isDisabled
                ? (e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onValueChange?.(opt.value);
                      onAutoAdvance(opt.value);
                    }
                  }
                : undefined
            }
          >
            <BaseRadio.Root value={opt.value} disabled={opt.disabled} className="kit-radio">
              <BaseRadio.Indicator keepMounted className="kit-radio-dot" />
            </BaseRadio.Root>
            <span>{opt.label}</span>
          </label>
        );
      })}
    </BaseRadioGroup>
  );
}
