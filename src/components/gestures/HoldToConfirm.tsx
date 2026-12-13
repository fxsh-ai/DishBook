/**
 * HoldToConfirm: press and hold until the ring fills; letting go early cancels.
 * Holding Space or Enter works the same way. Assistive tech that activates with a plain click
 * (no pointer or key hold) confirms directly, so the action is never out of reach.
 */
import { useEffect, useId, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { animate, motion, useMotionValue, useTransform } from 'motion/react';
import { effects } from '../../animations/motion';
import { hapticTick, holdProgress } from './gesturePhysics';

export interface HoldToConfirmProps {
  /** Button text, e.g. "Hold to delete". */
  label: string;
  confirmedLabel?: string;
  onConfirm: () => void;
  icon?: ReactNode;
  tone?: 'accent' | 'danger';
  /** Milliseconds the press must last. */
  holdMs?: number;
  disabled?: boolean;
}

const DEFAULT_HOLD_MS = 1200;

export function HoldToConfirm({ label, confirmedLabel = 'Done', onConfirm, icon, tone = 'danger', holdMs = DEFAULT_HOLD_MS, disabled = false }: HoldToConfirmProps) {
  const progress = useMotionValue(0);
  // A zero-length round-capped stroke still paints a dot; hide the fill until it has length.
  const fillOpacity = useTransform(progress, (p) => (p > 0.001 ? 1 : 0));
  const [holding, setHolding] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const frame = useRef<number | null>(null);
  const keyHeld = useRef(false);
  const pointerHeld = useRef(false);
  const activePointer = useRef<number | null>(null);
  const release = useRef<ReturnType<typeof animate> | null>(null);
  const hintId = useId();

  const stopLoop = () => {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
  };

  useEffect(
    () => () => {
      stopLoop();
      release.current?.stop();
    },
    [],
  );

  const complete = () => {
    stopLoop();
    progress.set(1);
    setHolding(false);
    setConfirmed(true);
    hapticTick();
    onConfirm();
  };

  const start = () => {
    if (disabled || confirmed || frame.current !== null) return;
    release.current?.stop();
    setHolding(true);
    // Resume from wherever an interrupted release left the ring.
    const startedAt = performance.now() - progress.get() * holdMs;
    const tick = (now: number) => {
      const p = holdProgress(now - startedAt, holdMs);
      progress.set(p);
      if (p >= 1) complete();
      else frame.current = requestAnimationFrame(tick);
    };
    frame.current = requestAnimationFrame(tick);
  };

  const cancel = () => {
    if (frame.current === null) return;
    stopLoop();
    setHolding(false);
    release.current = animate(progress, 0, effects.snappy);
  };

  // Disabled mid-hold: stop the loop and rewind now, so re-enabling before the next frame cannot resume it.
  useEffect(() => {
    if (!disabled) return;
    keyHeld.current = false;
    pointerHeld.current = false;
    activePointer.current = null;
    cancel();
    // cancel only touches refs and stable setters; rerunning on its identity would cancel every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [disabled]);

  // Cancel or lost capture without a pointerup: no click follows, so clear the hold flag here.
  const endInterrupted = (e: PointerEvent<HTMLButtonElement>) => {
    if (e.pointerId !== activePointer.current) return;
    activePointer.current = null;
    pointerHeld.current = false;
    cancel();
  };

  return (
    <>
      <button
        type="button"
        className={`hold-confirm hold-confirm--${tone} shape-capsule`}
        data-holding={(holding && !disabled) || undefined}
        data-confirmed={confirmed || undefined}
        aria-describedby={hintId}
        disabled={disabled || confirmed}
        onPointerDown={(e) => {
          // Pointer events still reach a disabled button, so bail before capturing the pointer.
          if (disabled || e.button !== 0 || activePointer.current !== null) return;
          activePointer.current = e.pointerId;
          pointerHeld.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
          start();
        }}
        onPointerUp={(e) => {
          if (e.pointerId !== activePointer.current) return;
          // The click that follows clears pointerHeld.
          activePointer.current = null;
          cancel();
        }}
        onPointerCancel={endInterrupted}
        onLostPointerCapture={endInterrupted}
        onKeyDown={(e) => {
          if (e.key !== ' ' && e.key !== 'Enter') return;
          e.preventDefault();
          if (e.repeat) return;
          keyHeld.current = true;
          start();
        }}
        onKeyUp={(e) => {
          if (e.key !== ' ' && e.key !== 'Enter') return;
          e.preventDefault();
          keyHeld.current = false;
          cancel();
        }}
        onBlur={() => {
          keyHeld.current = false;
          cancel();
        }}
        onContextMenu={(e) => e.preventDefault()}
        onClick={() => {
          // Pointer and key holds own confirmation; a bare click is a screen reader activation.
          if (!disabled && !pointerHeld.current && !keyHeld.current) complete();
          pointerHeld.current = false;
        }}
      >
        {/* The icon sits inside the ring: one glyph that fills while held instead of a ring beside an icon. */}
        <span className="hold-confirm-glyph" aria-hidden="true">
          <svg className="hold-confirm-ring" viewBox="0 0 24 24">
            <circle className="hold-confirm-ring-track" cx="12" cy="12" r="10" />
            <motion.circle className="hold-confirm-ring-fill" cx="12" cy="12" r="10" style={{ pathLength: progress, opacity: fillOpacity }} />
          </svg>
          {icon ? <span className="hold-confirm-icon">{icon}</span> : null}
        </span>
        <span>{confirmed ? confirmedLabel : label}</span>
      </button>
      <span id={hintId} className="sr-only">
        Press and hold to confirm
      </span>
    </>
  );
}
