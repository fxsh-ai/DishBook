import {
  Button,
  Calendar as AriaCalendar,
  CalendarCell,
  CalendarGrid,
  Heading,
  type CalendarProps as AriaCalendarProps,
  type DateValue,
} from 'react-aria-components';
import { CaretLeft, CaretRight } from '../../icons';

export type CalendarProps<T extends DateValue> = Omit<AriaCalendarProps<T>, 'className' | 'children'> & {
  className?: string;
};

/** Month grid. Arrow keys move by day, Page Up/Down by month; dates come from @internationalized/date via React Aria. */
export function Calendar<T extends DateValue>({ className = '', ...props }: CalendarProps<T>) {
  return (
    <AriaCalendar {...props} className={`kit-calendar ${className}`.trim()}>
      <header>
        <Button slot="previous" className="kit-calendar-nav" aria-label="Previous month">
          <CaretLeft size={18} weight="bold" aria-hidden="true" />
        </Button>
        <Heading className="kit-calendar-heading" />
        <Button slot="next" className="kit-calendar-nav" aria-label="Next month">
          <CaretRight size={18} weight="bold" aria-hidden="true" />
        </Button>
      </header>
      <CalendarGrid>{(date) => <CalendarCell date={date} className="kit-calendar-cell" />}</CalendarGrid>
    </AriaCalendar>
  );
}
