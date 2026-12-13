/** SwipeRow's action trays and keyboard hint, split out to keep the row itself focused on the drag. */
import { motion, type MotionValue } from 'motion/react';
import type { ReactNode } from 'react';
import type { SwipeSide } from './gesturePhysics';

export interface SwipeAction {
  id: string;
  label: string;
  icon?: ReactNode;
  tone: 'accent' | 'danger' | 'warning' | 'neutral';
  onAction: () => void;
}

export function keyboardHint(leading: SwipeAction[], trailing: SwipeAction[]) {
  const list = (actions: SwipeAction[]) => actions.map((a) => a.label).join(', ');
  return [leading.length ? `Arrow Right for ${list(leading)}` : '', trailing.length ? `Arrow Left for ${list(trailing)}` : ''].filter(Boolean).join('. ');
}

interface SwipeActionsProps {
  side: SwipeSide;
  actions: SwipeAction[];
  reveal: MotionValue<number>;
  commitId?: string;
  armed: boolean;
  open: boolean;
  onRun: (action: SwipeAction) => void;
}

/** One side's action tray. Inert until that side is open, so Tab never lands on hidden buttons. */
export function SwipeActions({ side, actions, reveal, commitId, armed, open, onRun }: SwipeActionsProps) {
  if (!actions.length) return null;
  return (
    <motion.div
      className={`swipe-row-actions swipe-row-actions--${side}`}
      data-side={side}
      data-armed={armed ? 'true' : undefined}
      style={{ width: reveal }}
      inert={!open}
    >
      {actions.map((a) => (
        <button
          key={a.id}
          type="button"
          className={`swipe-row-action swipe-row-action--${a.tone}`}
          data-commit={a.id === commitId ? 'true' : undefined}
          onClick={() => onRun(a)}
        >
          {a.icon ? <span className="swipe-row-action-icon" aria-hidden="true">{a.icon}</span> : null}
          <span className="swipe-row-action-label">{a.label}</span>
        </button>
      ))}
    </motion.div>
  );
}
