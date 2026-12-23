import { memo, useCallback, useRef, type CSSProperties } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { MagnifyingGlass, XCircle } from '../../icons';
import { UI } from './uiRegistry';
import { TextField } from './TextField';
import { useInField } from '../forms/Field';
/**
 * SearchInput.tsx — Search field with a clear button, composed over TextField so it shares
 * the kit's single field shell (48px filled squircle, no resting edge, 2px accent ring on focus).
 */

// Stable opacity-only constants (no transform/pan inside Superellipse clip-path, never recreated on keystrokes).
const CLEAR_INITIAL = { opacity: 0 } as const;
const CLEAR_ANIMATE = { opacity: 1 } as const;
const CLEAR_EXIT = { opacity: 0, pointerEvents: 'none' as const } as const;
const CLEAR_TRANSITION = { duration: 0.08 } as const;

const ClearButton = memo(function ClearButton({ onClear }: { onClear: () => void }) {
  return (
    <motion.button
      initial={CLEAR_INITIAL}
      animate={CLEAR_ANIMATE}
      exit={CLEAR_EXIT}
      transition={CLEAR_TRANSITION}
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
});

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
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const valueRef = useRef(value);
  valueRef.current = value;

  // Stable callback keeps memoized ClearButton from re-rendering on every keystroke.
  const handleClear = useCallback(() => {
    if (!valueRef.current) return;
    onChangeRef.current('');
    inputRef.current?.focus();
  }, []);

  const showClear = value.length > 0 && !isDisabled;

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
          {showClear && <ClearButton key="clear" onClear={handleClear} />}
        </AnimatePresence>
      }
    />
  );
}
