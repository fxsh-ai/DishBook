import { useRef, type CSSProperties } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { MagnifyingGlass, XCircle } from '../../icons';
import { UI } from './uiRegistry';
import { usePresenceMotion } from './Presence';
import { TextField } from './TextField';
import { useInField } from '../forms/Field';
/**
 * SearchInput.tsx — Search field with a clear button, composed over TextField so it shares
 * the kit's single field shell (48px filled squircle, no resting edge, 2px accent ring on focus).
 */

function ClearButton({ onClear }: { onClear: () => void }) {
  const presence = usePresenceMotion('leaf');
  return (
    <motion.button
      {...presence}
      type="button"
      aria-label="Clear search"
      onMouseDown={(e) => e.preventDefault()}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={onClear}
      className="search-input-clear"
    >
      <XCircle size={16} aria-hidden="true" />
    </motion.button>
  );
}

export interface SearchInputProps {
  value: string;
  onChange: (v: string) => void;
  /** Placeholder, and the accessible name outside a kit <Field> (inside one, the Field label names it). */
  label?: string;
  style?: CSSProperties;
  inputTestId?: string;
  disabled?: boolean;
}

export function SearchInput({ value, onChange, label = 'Search...', style, inputTestId, disabled }: SearchInputProps) {
  const inField = useInField();
  // A disabled <Field> disables the input through Base UI; the clear button must follow it.
  const isDisabled = disabled || inField?.disabled;
  const inputRef = useRef<HTMLInputElement | HTMLTextAreaElement>(null);
  const handleClear = () => {
    if (!value) return;
    onChange('');
    inputRef.current?.focus();
  };
  return (
    <TextField
      ref={inputRef}
      type="text"
      dataUi={UI.searchInput}
      shellClassName="search-input"
      shellStyle={style}
      className="search-input-control"
      data-testid={inputTestId}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      disabled={disabled}
      aria-label={inField ? undefined : label}
      placeholder={label}
      leading={<MagnifyingGlass size={16} aria-hidden="true" className="search-input-icon" />}
      trailing={
        <AnimatePresence initial={false}>
          {value && !isDisabled && <ClearButton key="clear" onClear={handleClear} />}
        </AnimatePresence>
      }
    />
  );
}
