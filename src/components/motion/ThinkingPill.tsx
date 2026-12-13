/**
 * ThinkingPill.tsx: working-state pill whose label carries a slow light sweep. The sweep is a
 * looping decoration, so reduced motion pauses it; the label and live region still announce the state.
 */
export interface ThinkingPillProps {
  label?: string;
  className?: string;
}

export function ThinkingPill({ label = 'Thinking', className }: ThinkingPillProps) {
  return (
    <span role="status" className={`kit-thinking ${className ?? ''}`.trim()}>
      <span className="kit-thinking__dot" aria-hidden="true" />
      <span className="kit-thinking__label">{label}</span>
    </span>
  );
}
