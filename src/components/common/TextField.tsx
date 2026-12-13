/**
 * TextField.tsx — The one text field: a 48px filled squircle (sunken --color-field, no edge) with the text
 * left-aligned and vertically centered. Focus draws a 2px accent ring on the squircle edge; invalid draws it in danger.
 *
 * Both modes render Base UI's Input, so inside a kit <Field> the label, description and error wire
 * up to it automatically; outside one it is a plain control. `multiline` renders that Input as a `<textarea>`
 * in the same shell with its own vertical padding.
 */
import { forwardRef } from 'react';
import type { CSSProperties, InputHTMLAttributes, ReactNode, TextareaHTMLAttributes } from 'react';
import { Input } from '@base-ui/react/input';
import { Superellipse } from './Superellipse';

const FIELD_RADIUS = 'var(--r-control, 14px)';
/** No edge at rest; forms.css sets --text-field-edge for focus and invalid states. */
const FIELD_BORDER = 'var(--text-field-edge, transparent)';

interface FieldAdornmentProps {
  /** Leading adornment inside the field shell (e.g. a search glyph). */
  leading?: ReactNode;
  /** Trailing adornment inside the field shell (e.g. a clear button). */
  trailing?: ReactNode;
  /** Extra class on the outer field shell. */
  shellClassName?: string;
  /** Style override on the outer field shell. */
  shellStyle?: CSSProperties;
  /** Custom data-ui identity stamped on the outer shell (defaults to "text-field"). */
  dataUi?: string;
}

type SingleLineProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> & FieldAdornmentProps & { multiline?: false };
type MultilineProps = TextareaHTMLAttributes<HTMLTextAreaElement> & FieldAdornmentProps & { multiline: true };
export type TextFieldProps = SingleLineProps | MultilineProps;

export const TextField = forwardRef<HTMLInputElement | HTMLTextAreaElement, TextFieldProps>(function TextField(props, ref) {
  const { multiline, className = '', leading, trailing, shellClassName = '', shellStyle, dataUi = 'text-field', ...rest } = props;
  const controlClass = `text-field-control ${className}`.trim();
  if (multiline) {
    // Base UI lets the render element's props win, so only textarea-only attributes go there.
    const { rows = 3, placeholder = rest['aria-label'], ...inputProps } = rest as TextareaHTMLAttributes<HTMLTextAreaElement>;
    return (
      <FieldShell multiline shellClassName={shellClassName} shellStyle={shellStyle} dataUi={dataUi}>
        {leading}
        {/* Everything else goes on Input: Base UI reads id, value and disabled there to wire a surrounding <Field>. */}
        <Input
          ref={ref as React.Ref<HTMLInputElement>}
          {...(inputProps as Omit<InputHTMLAttributes<HTMLInputElement>, 'size'>)}
          className={controlClass}
          render={<textarea rows={rows} placeholder={placeholder} />}
        />
        {trailing}
      </FieldShell>
    );
  }
  return (
    <FieldShell shellClassName={shellClassName} shellStyle={shellStyle} dataUi={dataUi}>
      {leading}
      <Input
        ref={ref as React.Ref<HTMLInputElement>}
        placeholder={rest['aria-label']}
        {...(rest as Omit<InputHTMLAttributes<HTMLInputElement>, 'size'>)}
        className={controlClass}
      />
      {trailing}
    </FieldShell>
  );
});

interface FieldShellProps {
  multiline?: boolean;
  shellClassName?: string;
  shellStyle?: CSSProperties;
  dataUi: string;
  children: ReactNode;
}

function FieldShell({ multiline = false, shellClassName = '', shellStyle, dataUi, children }: FieldShellProps) {
  return (
    <Superellipse
      radiusToken={FIELD_RADIUS}
      borderColor={FIELD_BORDER}
      borderWidth={2}
      showGlint={false}
      className={`${multiline ? 'text-field text-field--multiline' : 'text-field'} ${shellClassName}`.trim()}
      style={shellStyle}
      data-ui={dataUi}
    >
      {children}
    </Superellipse>
  );
}
