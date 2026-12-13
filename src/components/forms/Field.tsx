import { createContext, useContext, useMemo, type ComponentProps, type ReactNode } from 'react';
import { Field as BaseField } from '@base-ui/react/field';
import { Form as BaseForm } from '@base-ui/react/form';

export interface FieldProps {
  label: ReactNode;
  description?: ReactNode;
  /** A server or app error. When set the field is invalid and shows this text. */
  error?: string;
  name?: string;
  /** Client-side check; return a message to mark the field invalid. */
  validate?: ComponentProps<typeof BaseField.Root>['validate'];
  disabled?: boolean;
  /** The control: a kit TextField, NumberField or other Base UI input. */
  children: ReactNode;
  className?: string;
}

const InFieldContext = createContext<{ disabled: boolean } | null>(null);

/** Set inside a kit <Field>, whose visible label already names the control; null outside one. */
export function useInField() {
  return useContext(InFieldContext);
}

/**
 * Label, control, description and error as one unit. The label, description and error are wired to the
 * control by Base UI, so screen readers announce all three. Native constraint errors (required, pattern)
 * show here too.
 */
export function Field({ label, description, error, children, className = '', ...props }: FieldProps) {
  const fieldState = useMemo(() => ({ disabled: props.disabled ?? false }), [props.disabled]);
  return (
    <BaseField.Root {...props} invalid={error ? true : undefined} className={`kit-field ${className}`.trim()}>
      <BaseField.Label className="kit-field-label">{label}</BaseField.Label>
      <InFieldContext.Provider value={fieldState}>{children}</InFieldContext.Provider>
      <BaseField.Description className="kit-field-description" hidden={!description}>{description}</BaseField.Description>
      <BaseField.Error className="kit-field-error" match={error ? true : undefined}>
        {error}
      </BaseField.Error>
    </BaseField.Root>
  );
}

/** Form that gathers Field validation; pass `errors` keyed by field name to show server errors. */
export function Form({ className = '', ...props }: ComponentProps<typeof BaseForm>) {
  return <BaseForm {...props} className={`kit-form ${typeof className === 'string' ? className : ''}`.trim()} />;
}
