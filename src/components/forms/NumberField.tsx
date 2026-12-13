import { NumberField as BaseNumberField } from '@base-ui/react/number-field';
import { Minus, Plus } from '../../icons';

export interface NumberFieldProps {
  value?: number | null;
  defaultValue?: number;
  onValueChange?: (value: number | null) => void;
  min?: number;
  max?: number;
  step?: number;
  format?: Intl.NumberFormatOptions;
  /** Required unless the field sits inside a kit <Field> with a label. */
  'aria-label'?: string;
  name?: string;
  disabled?: boolean;
  className?: string;
}

/** Numeric stepper as a full-width field: 48px minus and plus targets at the ends of a centered, tabular value. Arrow keys step too. */
export function NumberField({ 'aria-label': ariaLabel, className = '', ...props }: NumberFieldProps) {
  return (
    <BaseNumberField.Root {...props} className={className || undefined}>
      <BaseNumberField.Group className="kit-number-group">
        <BaseNumberField.Decrement className="kit-number-step" aria-label="Decrease">
          <Minus size={16} weight="bold" aria-hidden="true" />
        </BaseNumberField.Decrement>
        <BaseNumberField.Input className="kit-number-input" aria-label={ariaLabel} />
        <BaseNumberField.Increment className="kit-number-step" aria-label="Increase">
          <Plus size={16} weight="bold" aria-hidden="true" />
        </BaseNumberField.Increment>
      </BaseNumberField.Group>
    </BaseNumberField.Root>
  );
}
