/**
 * Progress: a labelled bar on Base UI Progress. A number between min and max fills the track;
 * null shows the indeterminate sweep, which holds still under prefers-reduced-motion (CSS). The
 * formatted value sits beside the label and is empty while indeterminate.
 */
import { Progress as BaseProgress } from '@base-ui/react/progress';

export interface ProgressProps {
  /** Visible label naming what is in progress. */
  label: string;
  /** Current value, or null while the total is unknown. */
  value: number | null;
  min?: number;
  max?: number;
  className?: string;
}

export function Progress({ label, value, min = 0, max = 100, className = '' }: ProgressProps) {
  return (
    <BaseProgress.Root value={value} min={min} max={max} className={`kit-progress ${className}`.trim()}>
      <div className="kit-progress__header">
        <BaseProgress.Label className="kit-progress__label">{label}</BaseProgress.Label>
        <BaseProgress.Value className="kit-progress__value" />
      </div>
      <BaseProgress.Track className="kit-progress__track shape-capsule">
        <BaseProgress.Indicator className="kit-progress__indicator shape-capsule" />
      </BaseProgress.Track>
    </BaseProgress.Root>
  );
}
