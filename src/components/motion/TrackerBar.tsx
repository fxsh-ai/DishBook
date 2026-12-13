/**
 * TrackerBar.tsx: a row of day blocks for adherence history. The summary is visible text and the
 * accessible name. The row is one tab stop: arrow keys, Home/End, hover or tap move a readout that
 * names the day and its status, so no detail lives in color or in a pointer-only tooltip. A legend
 * names each status that appears in the range.
 */
import { useId, useState, type KeyboardEvent } from 'react';

export const TRACKER_STATUS = { done: 'done', partial: 'partial', missed: 'missed', empty: 'empty' } as const;
export type TrackerStatus = (typeof TRACKER_STATUS)[keyof typeof TRACKER_STATUS];

export interface TrackerDay {
  /** Stable key, e.g. an ISO date. */
  id: string;
  /** Human label, e.g. "Mon 2 Dec". */
  label: string;
  status: TrackerStatus;
}

export interface TrackerBarProps {
  days: readonly TrackerDay[];
  /** Names the row, e.g. "Last 30 days". */
  label: string;
  statusLabels?: Record<TrackerStatus, string>;
  className?: string;
}

const LEGEND_ORDER: readonly TrackerStatus[] = ['done', 'partial', 'missed', 'empty'];

const DEFAULT_STATUS_LABELS: Record<TrackerStatus, string> = {
  done: 'Done',
  partial: 'Partly done',
  missed: 'Missed',
  empty: 'No data',
};

export function TrackerBar({ days, label, statusLabels = DEFAULT_STATUS_LABELS, className }: TrackerBarProps) {
  const [picked, setActive] = useState<number | null>(null);
  // A shorter days array (new range) drops a pick that no longer points at a day.
  const active = picked !== null && picked < days.length ? picked : null;
  const readoutId = useId();
  const done = days.filter((d) => d.status === TRACKER_STATUS.done).length;
  const summary = `${done} of ${days.length} days done`;
  const current = active === null ? null : days[active];
  const legend = LEGEND_ORDER.filter((status) => days.some((d) => d.status === status));

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (days.length === 0) return;
    const last = days.length - 1;
    const from = active ?? last;
    const next =
      event.key === 'ArrowRight' ? Math.min(from + 1, last)
      : event.key === 'ArrowLeft' ? Math.max(from - 1, 0)
      : event.key === 'Home' ? 0
      : event.key === 'End' ? last
      : event.key === 'Escape' ? null
      : undefined;
    if (next === undefined) return;
    event.preventDefault();
    setActive(next);
  };

  return (
    <figure className={`kit-tracker ${className ?? ''}`.trim()}>
      <figcaption className="kit-tracker__caption">
        <span className="kit-tracker__label">{label}</span>
        <span id={readoutId} className="kit-tracker__readout" aria-live="polite">
          {current ? `${current.label}: ${statusLabels[current.status]}` : summary}
        </span>
      </figcaption>
      <div
        className="kit-tracker__row"
        role="slider"
        tabIndex={0}
        aria-label={`${label}. Use arrow keys to read each day.`}
        aria-valuemin={0}
        aria-valuemax={Math.max(days.length - 1, 0)}
        aria-valuenow={active ?? Math.max(days.length - 1, 0)}
        aria-valuetext={current ? `${current.label}: ${statusLabels[current.status]}` : summary}
        aria-describedby={readoutId}
        onKeyDown={onKeyDown}
        onBlur={() => setActive(null)}
        onPointerLeave={() => setActive(null)}
      >
        {days.map((day, index) => (
          <span
            key={day.id}
            className="kit-tracker__day"
            data-status={day.status}
            data-active={index === active || undefined}
            onPointerEnter={() => setActive(index)}
            onPointerDown={() => setActive(index)}
          />
        ))}
      </div>
      <ul className="kit-tracker__legend">
        {legend.map((status) => (
          <li key={status} className="kit-tracker__key">
            <span className="kit-tracker__swatch" data-status={status} aria-hidden="true" />
            {statusLabels[status]}
          </li>
        ))}
      </ul>
    </figure>
  );
}
