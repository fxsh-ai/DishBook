/**
 * AnimatedList.tsx: a stack where new items drop in from above and the rest slide down to make room.
 * Entering items spring into place (spatial, slight bounce); opacity never bounces. Removed items
 * shrink out while neighbours close the gap. Reduced motion: items fade, nothing travels.
 */
import { AnimatePresence, motion } from 'motion/react';
import type { ReactNode } from 'react';
import { effects, springs, useReducedMotionSetting } from '../../animations/motion';

export interface AnimatedListProps {
  /** AnimatedListItem elements with stable keys, newest first. */
  children: ReactNode;
  label: string;
  className?: string;
}

export function AnimatedList({ children, label, className }: AnimatedListProps) {
  return (
    <ul className={`kit-animated-list ${className ?? ''}`.trim()} aria-label={label}>
      <AnimatePresence initial={false}>{children}</AnimatePresence>
    </ul>
  );
}

export function AnimatedListItem({ children, className }: { children: ReactNode; className?: string }) {
  const reduce = useReducedMotionSetting();
  return (
    <motion.li
      layout={!reduce}
      className={`kit-animated-list__item ${className ?? ''}`.trim()}
      initial={reduce ? { opacity: 0 } : { opacity: 0, y: -24, scale: 0.96 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.96 }}
      transition={{ layout: springs.bouncy, y: springs.bouncy, scale: springs.bouncy, opacity: effects.default }}
    >
      {children}
    </motion.li>
  );
}
