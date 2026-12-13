import { Fragment, useId } from 'react';
import { OTPField as BaseOTPField } from '@base-ui/react/otp-field';

export interface OTPFieldProps {
  length?: number;
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  /** Fires once every slot is filled. */
  onValueComplete?: (value: string) => void;
  /** Index after which a visual separator sits, e.g. 3 for a 3-3 code. */
  groupAfter?: number;
  /** Names the whole code for screen readers. */
  'aria-label': string;
  name?: string;
  disabled?: boolean;
  className?: string;
}

/** One-time code entry. Paste fills every slot; the browser can autofill from SMS (autocomplete one-time-code). */
export function OTPField({ length = 6, groupAfter, 'aria-label': ariaLabel, className = '', ...props }: OTPFieldProps) {
  // Base UI ignores aria-label on the first slot, so it points at a hidden label instead.
  const labelId = useId();
  return (
    <BaseOTPField.Root
      {...props}
      length={length}
      autoComplete="one-time-code"
      validationType="numeric"
      inputMode="numeric"
      className={`kit-otp ${className}`.trim()}
    >
      <span id={labelId} className="sr-only">
        {`${ariaLabel}, digit 1 of ${length}`}
      </span>
      {Array.from({ length }, (_, i) => i).map((i) => (
        <Fragment key={i}>
          {groupAfter !== undefined && i === groupAfter && <span className="kit-otp-separator" aria-hidden="true" />}
          <BaseOTPField.Input
            className="kit-otp-slot"
            aria-labelledby={i === 0 ? labelId : undefined}
            aria-label={i === 0 ? undefined : `${ariaLabel}, digit ${i + 1} of ${length}`}
          />
        </Fragment>
      ))}
    </BaseOTPField.Root>
  );
}
