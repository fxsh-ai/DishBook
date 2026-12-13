/**
 * StepDots.tsx — Progress dots for multi-step flows.
 *
 * Completed steps are solid accent dots that jump back, the current step is a wide accent pill,
 * and upcoming steps are muted dots. Each completed dot keeps its small look but takes a 44px
 * hit area (controls.css `.step-dot`), and its own dot always wins over a neighbour's hit area.
 */

import { IconButton } from './IconButton';
import { SUPERELLIPSE_TOKEN_SM } from './superellipseTokens';

/** At 10px tall the squircle token reads as a capsule: round dots, a pill for the current step. */
const DOT_STYLE = { borderRadius: SUPERELLIPSE_TOKEN_SM } as const;
/** The completed dot's drawn size; its ::after hit area reaches 44px (controls.css). */
const DOT_PX = 10;

export interface StepDotsProps {
  steps: number[];
  current: number;
  onSelectStep?: (step: number) => void;
  ariaLabel?: string;
}

export function StepDots({ steps, current, onSelectStep, ariaLabel = 'Steps' }: StepDotsProps) {
  return (
    <div className="step-dots" role="navigation" aria-label={ariaLabel}>
      {steps.map((s) => {
        const isCurrent = s === current;
        if (s < current) {
          return (
            <IconButton
              key={s}
              size={DOT_PX}
              variant="filled"
              tone="accent"
              className="step-dot"
              data-state="done"
              onClick={() => onSelectStep?.(s)}
              label={`Go back to step ${s}`}
              title={`Go back to step ${s}`}
              icon={<span aria-hidden="true" />}
            />
          );
        }
        return (
          <span
            key={s}
            className="step-dot"
            data-state={isCurrent ? 'current' : 'upcoming'}
            role="img"
            aria-label={isCurrent ? `Step ${s}, current` : `Step ${s}`}
            aria-current={isCurrent ? 'step' : undefined}
            style={DOT_STYLE}
          />
        );
      })}
    </div>
  );
}
