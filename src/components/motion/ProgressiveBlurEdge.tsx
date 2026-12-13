/**
 * ProgressiveBlurEdge.tsx: blur that ramps up toward one edge, for content scrolling under a nav or
 * tab bar. Stacked backdrop-filter layers, each masked to a band, approximate a blur gradient.
 * Static by design: nothing here animates (an animated ancestor would break the backdrop).
 */
export interface ProgressiveBlurEdgeProps {
  /** Which edge of the positioned parent the blur hugs. */
  edge: 'top' | 'bottom';
  className?: string;
}

const LAYERS = [1, 2, 4, 8] as const;

export function ProgressiveBlurEdge({ edge, className }: ProgressiveBlurEdgeProps) {
  return (
    <div className={`kit-blur-edge kit-blur-edge--${edge} ${className ?? ''}`.trim()} aria-hidden="true">
      {LAYERS.map((px, index) => (
        <div key={px} className="kit-blur-edge__layer" data-layer={index} />
      ))}
    </div>
  );
}
