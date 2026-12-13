/**
 * StatusMark.tsx: one mark for an action's lifecycle. idle = faint ring, loading = spinning arc,
 * success = ring closes then a check draws, error = ring closes then a cross draws. The label is the
 * accessible name and changes with the state, so the outcome never depends on color or motion alone.
 * Reduced motion: the arc stops spinning and marks fade in instead of drawing.
 */
export type StatusMarkState = 'idle' | 'loading' | 'success' | 'error';

export interface StatusMarkProps {
  state: StatusMarkState;
  /** Accessible description of the current state, e.g. "Saving", "Saved". */
  label: string;
  /** Pixel size of the mark. */
  size?: number;
  className?: string;
}

const R = 10;
const CIRCUMFERENCE = 2 * Math.PI * R;

export function StatusMark({ state, label, size = 24, className }: StatusMarkProps) {
  return (
    <span role="status" className={`kit-status ${className ?? ''}`.trim()} data-state={state}>
      <svg className="kit-status__svg" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
        <circle className="kit-status__track" cx="12" cy="12" r={R} />
        <circle
          className="kit-status__ring"
          cx="12"
          cy="12"
          r={R}
          pathLength={CIRCUMFERENCE}
          strokeDasharray={CIRCUMFERENCE}
        />
        <path className="kit-status__check" d="M7.5 12.5l3 3 6-6.5" pathLength={1} />
        <path className="kit-status__cross" d="M8.5 8.5l7 7M15.5 8.5l-7 7" pathLength={1} />
      </svg>
      <span className="sr-only">{label}</span>
    </span>
  );
}
