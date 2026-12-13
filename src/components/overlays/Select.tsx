/**
 * Select: pick one value from a short list. The list drops below the trigger with its edges on the
 * trigger's edges, so it keeps the page gutter (item-over-trigger shifted it left by the check slot).
 */
import { useRef, type ReactNode } from 'react';
import { Select as BaseSelect } from '@base-ui/react/select';
import { CaretDown, Check } from '../../icons';
import { COLLISION_PADDING_PX, fieldSideOffset } from './popupGeometry';

export interface SelectOption<T extends string> {
  value: T;
  label: string;
}

interface SelectProps<T extends string> {
  options: SelectOption<T>[];
  value: T | null;
  onValueChange: (value: T) => void;
  placeholder: string;
  /** Accessible name when no visible <label> points at the trigger. */
  'aria-label'?: string;
  id?: string;
  /** Submits the value under this name in a native form. */
  name?: string;
  disabled?: boolean;
  className?: string;
}

export function Select<T extends string>({ options, value, onValueChange, placeholder, id, name, disabled, className = '', ...rest }: SelectProps<T>) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  return (
    <BaseSelect.Root
      items={options}
      value={value}
      onValueChange={(next) => { if (next !== null) onValueChange(next); }}
      name={name}
      disabled={disabled}
    >
      <BaseSelect.Trigger ref={triggerRef} className={`ov-field ${className}`.trim()} id={id} aria-label={rest['aria-label']}>
        <BaseSelect.Value className="ov-field-value" placeholder={placeholder} />
        <BaseSelect.Icon className="ov-field-icon"><CaretDown size={16} /></BaseSelect.Icon>
      </BaseSelect.Trigger>
      <BaseSelect.Portal>
        <BaseSelect.Positioner className="ov-positioner" alignItemWithTrigger={false} sideOffset={(data) => fieldSideOffset(data, triggerRef.current)} collisionPadding={COLLISION_PADDING_PX}>
          <BaseSelect.Popup className="ov-popup" data-list="" data-anchor-width="">
            <BaseSelect.List>
              {options.map((option) => (
                <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
              ))}
            </BaseSelect.List>
          </BaseSelect.Popup>
        </BaseSelect.Positioner>
      </BaseSelect.Portal>
    </BaseSelect.Root>
  );
}

function SelectItem({ value, children }: { value: string; children: ReactNode }) {
  return (
    <BaseSelect.Item className="ov-item" value={value}>
      <span className="ov-item-check">
        <BaseSelect.ItemIndicator><Check size={16} weight="bold" /></BaseSelect.ItemIndicator>
      </span>
      <BaseSelect.ItemText className="ov-item-label">{children}</BaseSelect.ItemText>
    </BaseSelect.Item>
  );
}
