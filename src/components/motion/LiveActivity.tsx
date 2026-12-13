/**
 * LiveActivity.tsx: a dark pill that morphs between a compact summary and an expanded card, like a
 * live activity around a device notch. The compact row is always the toggle (aria-expanded); the
 * expanded body blurs in under it. Size changes use a layout spring with a little bounce; content
 * only fades. Escape collapses. Reduced motion: size snaps, the body fades.
 *
 * State helpers: ActivityTimer (live mm:ss), ActivityProgress (bar), ActivityRing (circular progress).
 */
import { AnimatePresence, LayoutGroup, motion } from 'motion/react';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { effects, instant, springs, useReducedMotionSetting } from '../../animations/motion';

export interface LiveActivityProps {
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
  /** Compact row, start side (icon or ring). */
  leading: ReactNode;
  /** Compact row, end side (timer, value). */
  trailing: ReactNode;
  /** Accessible name for the toggle, e.g. "Focus timer". */
  label: string;
  /** Expanded content. */
  children: ReactNode;
  className?: string;
}

const morph = { type: 'spring', visualDuration: 0.45, bounce: 0.22 } as const;

export function LiveActivity({ expanded, onExpandedChange, leading, trailing, label, children, className }: LiveActivityProps) {
  const reduce = useReducedMotionSetting();
  const bodyId = useId();
  const rowRef = useRef<HTMLButtonElement>(null);
  const layoutTransition = reduce ? instant : morph;

  return (
    <LayoutGroup>
      <motion.div
        layout
        transition={{ layout: layoutTransition }}
        className={`kit-island ${className ?? ''}`.trim()}
        data-expanded={expanded || undefined}
        style={{ borderRadius: expanded ? 28 : 999 }}
        onKeyDown={(event) => {
          if (!expanded || event.key !== 'Escape') return;
          // Collapse only the island, not an enclosing dialog or drawer.
          event.stopPropagation();
          // The body is about to unmount; keep focus on the toggle instead of dropping it to the page.
          rowRef.current?.focus();
          onExpandedChange(false);
        }}
      >
        <motion.button
          ref={rowRef}
          layout="position"
          transition={{ layout: layoutTransition }}
          type="button"
          className="kit-island__row"
          aria-expanded={expanded}
          aria-controls={bodyId}
          aria-label={label}
          onClick={() => onExpandedChange(!expanded)}
        >
          <span className="kit-island__leading">{leading}</span>
          <span className="kit-island__trailing">{trailing}</span>
        </motion.button>
        <AnimatePresence initial={false} mode="popLayout">
          {expanded ? (
            <motion.div
              key="body"
              id={bodyId}
              className="kit-island__body"
              initial={reduce ? { opacity: 0 } : { opacity: 0, filter: 'blur(4px)' }}
              animate={reduce ? { opacity: 1, transition: effects.gentle } : { opacity: 1, filter: 'blur(0px)', transition: effects.gentle }}
              exit={reduce ? { opacity: 0, transition: effects.snappy } : { opacity: 0, filter: 'blur(4px)', transition: effects.snappy }}
            >
              {children}
            </motion.div>
          ) : null}
        </AnimatePresence>
      </motion.div>
    </LayoutGroup>
  );
}

const SECONDS_PER_MINUTE = 60;
const MS_PER_SECOND = 1000;

function formatClock(totalSeconds: number) {
  const s = Math.max(0, Math.round(totalSeconds));
  const minutes = Math.floor(s / SECONDS_PER_MINUTE);
  const seconds = s % SECONDS_PER_MINUTE;
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}

/** Counts down to `endsAt` (epoch ms) once a second. The interval is cleared on unmount or change. */
export function ActivityTimer({ endsAt, now = Date.now }: { endsAt: number; now?: () => number }) {
  const [remaining, setRemaining] = useState(() => (endsAt - now()) / MS_PER_SECOND);
  useEffect(() => {
    let id = 0;
    const tick = () => {
      const left = (endsAt - now()) / MS_PER_SECOND;
      setRemaining(left);
      if (left <= 0) window.clearInterval(id);
    };
    id = window.setInterval(tick, MS_PER_SECOND);
    tick();
    return () => window.clearInterval(id);
  }, [endsAt, now]);
  return (
    <time className="kit-island__timer" dateTime={`PT${Math.max(0, Math.round(remaining))}S`}>
      {formatClock(remaining)}
    </time>
  );
}

export function ActivityProgress({ value, label }: { value: number; label: string }) {
  const clamped = Math.min(1, Math.max(0, value));
  return (
    <div className="kit-island__progress" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(clamped * 100)}>
      <motion.span className="kit-island__progress-fill" initial={false} animate={{ scaleX: clamped }} transition={springs.default} />
    </div>
  );
}

const RING_R = 9;
const RING_C = 2 * Math.PI * RING_R;

export function ActivityRing({ value, label }: { value: number; label: string }) {
  const clamped = Math.min(1, Math.max(0, value));
  return (
    <svg className="kit-island__ring" width="22" height="22" viewBox="0 0 22 22" role="img" aria-label={`${label} ${Math.round(clamped * 100)}%`}>
      <circle cx="11" cy="11" r={RING_R} className="kit-island__ring-track" />
      <circle
        cx="11"
        cy="11"
        r={RING_R}
        className="kit-island__ring-fill"
        strokeDasharray={RING_C}
        style={{ strokeDashoffset: RING_C * (1 - clamped) }}
      />
    </svg>
  );
}
