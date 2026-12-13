import { useContext } from 'react';
import {
  Button,
  DatePicker as AriaDatePicker,
  DatePickerStateContext,
  Dialog,
  FieldError,
  Group,
  Label,
  Popover,
  useLocale,
  type DatePickerProps as AriaDatePickerProps,
  type DateValue,
} from 'react-aria-components';
import { CalendarBlank } from '../../icons';
import { Calendar } from './Calendar';
import { useInField } from './Field';

export type DatePickerProps<T extends DateValue> = Omit<AriaDatePickerProps<T>, 'className' | 'children'> & {
  label: string;
  /** Shown in the field while no date is picked. */
  placeholder?: string;
  className?: string;
};

const TIME_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;

/** The picked date in the user's locale, e.g. "Sat, 6 Dec"; the year appears only when it is not this year. */
function DateValueText({ placeholder }: { placeholder: string }) {
  const state = useContext(DatePickerStateContext);
  const { locale } = useLocale();
  const value = state?.value;
  let text = placeholder;
  if (value) {
    const date = value.toDate(TIME_ZONE);
    const thisYear = new Date().getFullYear() === date.getFullYear();
    text = new Intl.DateTimeFormat(locale, {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      year: thisYear ? undefined : 'numeric',
      timeZone: TIME_ZONE,
    }).format(date);
  }
  return (
    <span className="kit-date-value" data-placeholder={value ? undefined : ''}>
      {text}
    </span>
  );
}

/**
 * Date field as one tappable control: it shows the picked date formatted for the locale and opens the
 * month grid in a popover. Arrow keys move through the grid, Enter picks, Escape closes.
 * It draws its own label and error (React Aria), so it never goes inside a kit <Field>, which would add a
 * second label and error that are not wired to it. Use `isInvalid` and `validate` for errors.
 */
export function DatePicker<T extends DateValue>({ label, placeholder = 'Select a date', className = '', ...props }: DatePickerProps<T>) {
  if (useInField()) throw new Error('DatePicker renders its own label and error; place it outside <Field>.');
  return (
    <AriaDatePicker {...props} className={`kit-date-picker ${className}`.trim()}>
      <Label className="kit-field-label">{label}</Label>
      <Group className="kit-date-group">
        <Button className="kit-date-trigger">
          <DateValueText placeholder={placeholder} />
          <CalendarBlank size={20} aria-hidden="true" className="kit-date-icon" />
        </Button>
      </Group>
      <FieldError className="kit-field-error" />
      <Popover className="kit-date-popover" placement="bottom start" offset={8} containerPadding={16}>
        <Dialog className="kit-date-dialog" aria-label={label}>
          <Calendar />
        </Dialog>
      </Popover>
    </AriaDatePicker>
  );
}
