/**
 * Skeleton: placeholder shapes while content loads. The shimmer stops under prefers-reduced-motion
 * (CSS), leaving a still fill. Skeletons are hidden from assistive tech; mark the loading region
 * with aria-busy where it lives.
 */
export type SkeletonShape = 'text' | 'block' | 'circle';

export interface SkeletonProps {
  shape?: SkeletonShape;
  /** Text lines to draw; the last one is shorter. Only for shape="text". */
  lines?: number;
  /** Sizing and placement; block and circle take their size from here. */
  className?: string;
}

const SHAPE_CLASS: Record<SkeletonShape, string> = {
  text: 'shape-capsule',
  block: 'shape-squircle--tile',
  circle: 'shape-circle',
};

export function Skeleton({ shape = 'text', lines = 1, className = '' }: SkeletonProps) {
  if (shape === 'text') {
    return (
      <span className={`kit-skeleton-lines ${className}`.trim()} aria-hidden="true" data-testid="skeleton">
        {[...Array(Math.max(1, lines)).keys()].map((i) => (
          <span key={i} className={`kit-skeleton kit-skeleton--text ${SHAPE_CLASS.text}`} data-testid="skeleton-line" />
        ))}
      </span>
    );
  }
  return <span className={`kit-skeleton kit-skeleton--${shape} ${SHAPE_CLASS[shape]} ${className}`.trim()} aria-hidden="true" data-testid="skeleton" />;
}
