import { useEffect, useState, type ChangeEvent } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { TextField } from '../common/TextField';
import { effects, spatial, useReducedMotionSetting } from '../../animations/motion';

export interface RotatingPlaceholderInputProps {
  /** Example queries shown in turn while the field is empty and unfocused. The first is the native placeholder. */
  hints: readonly string[];
  /** Spoken name when not inside a kit <Field> (whose label names it); the cycling hints are decoration and hidden from screen readers. */
  'aria-label'?: string;
  value: string;
  onChange: (value: string) => void;
  /** Milliseconds each hint stays up. */
  interval?: number;
  name?: string;
  type?: 'text' | 'search' | 'email' | 'url';
  className?: string;
}

/**
 * Text field whose placeholder slowly cycles through example inputs. It pauses on focus and once the user
 * types, so the hint never moves under the cursor. Reduced motion crossfades instead of sliding.
 */
export function RotatingPlaceholderInput({
  hints,
  'aria-label': ariaLabel,
  value,
  onChange,
  interval = 3200,
  className = '',
  type = 'text',
  name,
}: RotatingPlaceholderInputProps) {
  if (hints.length === 0) throw new Error('RotatingPlaceholderInput needs at least one hint');
  const [index, setIndex] = useState(0);
  const [focused, setFocused] = useState(false);
  const reduce = useReducedMotionSetting();
  const paused = focused || value !== '' || hints.length < 2;

  useEffect(() => {
    if (paused) return;
    const id = window.setInterval(() => setIndex((i) => (i + 1) % hints.length), interval);
    return () => window.clearInterval(id);
  }, [paused, interval, hints.length]);

  const hint = hints[index % hints.length];
  const offset = reduce ? 0 : 10;

  return (
    <div className={`kit-rotating-field ${className}`.trim()}>
      <TextField
        type={type}
        name={name}
        aria-label={ariaLabel}
        placeholder={hints[0]}
        value={value}
        onChange={(e: ChangeEvent<HTMLInputElement>) => onChange(e.target.value)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
      />
      <div className="kit-rotating-hint" aria-hidden="true">
        <AnimatePresence initial={false} mode="popLayout">
          {value === '' && (
            <motion.span
              key={hint}
              initial={{ opacity: 0, y: offset }}
              animate={{ opacity: 1, y: 0, transition: { y: spatial.gentle, opacity: effects.gentle } }}
              exit={{ opacity: 0, y: -offset, transition: { y: spatial.snappy, opacity: effects.snappy } }}
            >
              {hint}
            </motion.span>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
