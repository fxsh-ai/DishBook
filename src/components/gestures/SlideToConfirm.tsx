/**
 * SlideToConfirm: drag the thumb to the end of the track to run a deliberate action.
 * Keyboard and assistive tech: the thumb is a button, so Enter or Space confirms directly.
 */
import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { animate, motion, useMotionValue, useTransform } from 'motion/react';
import { spatial, useReducedMotionSetting } from '../../animations/motion';
import { Check, CaretRight } from '../../icons';
import { hapticTick, MS_PER_S, slideConfirms, slideProgress, SLIDE_CONFIRM_AT } from './gesturePhysics';

/** The label is gone once the thumb covers this share (1 / rate) of the track. */
const LABEL_FADE_RATE = 1.6;

export interface SlideToConfirmProps {
  /** Track text, e.g. "Slide to send". Also the thumb's accessible name. */
  label: string;
  /** Shown once confirmed. */
  confirmedLabel?: string;
  onConfirm: () => void;
  tone?: 'accent' | 'danger';
  disabled?: boolean;
}

export function SlideToConfirm({ label, confirmedLabel = 'Done', onConfirm, tone = 'accent', disabled = false }: SlideToConfirmProps) {
  const trackRef = useRef<HTMLDivElement>(null);
  const thumbRef = useRef<HTMLButtonElement>(null);
  const x = useMotionValue(0);
  const reduceMotion = useReducedMotionSetting();
  const [confirmed, setConfirmed] = useState(false);
  const [armed, setArmed] = useState(false);
  const drag = useRef<{ id: number; startX: number } | null>(null);
  const animation = useRef<ReturnType<typeof animate> | null>(null);
  const travel = () => {
    const track = trackRef.current;
    const thumb = thumbRef.current;
    return track && thumb ? { track: track.clientWidth, thumb: thumb.offsetWidth + thumb.offsetLeft * 2 } : { track: 0, thumb: 0 };
  };
  const labelOpacity = useTransform(x, (v) => {
    const { track, thumb } = travel();
    return 1 - Math.min(1, slideProgress(v, track, thumb) * LABEL_FADE_RATE);
  });

  useEffect(() => () => animation.current?.stop(), []);

  const settle = (target: number) => {
    animation.current?.stop();
    if (reduceMotion) x.set(target);
    else animation.current = animate(x, target, spatial.default);
  };

  const confirm = () => {
    if (confirmed || disabled) return;
    const { track, thumb } = travel();
    settle(Math.max(0, track - thumb));
    setConfirmed(true);
    hapticTick();
    onConfirm();
  };

  const onPointerDown = (e: PointerEvent<HTMLButtonElement>) => {
    if (confirmed || disabled || e.button !== 0) return;
    animation.current?.stop();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { id: e.pointerId, startX: e.clientX - x.get() };
  };

  const onPointerMove = (e: PointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const { track, thumb } = travel();
    const next = Math.max(0, Math.min(track - thumb, e.clientX - d.startX));
    x.set(next);
    const nowArmed = slideProgress(next, track, thumb) >= SLIDE_CONFIRM_AT;
    if (nowArmed !== armed) {
      setArmed(nowArmed);
      if (nowArmed) hapticTick();
    }
  };

  const onPointerEnd = (e: PointerEvent<HTMLButtonElement>, cancelled: boolean) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    setArmed(false);
    const { track, thumb } = travel();
    if (!cancelled && !disabled && slideConfirms(slideProgress(x.get(), track, thumb), x.getVelocity() / MS_PER_S)) confirm();
    else settle(0);
  };

  return (
    <div
      ref={trackRef}
      className={`slide-confirm slide-confirm--${tone} shape-capsule`}
      data-confirmed={confirmed || undefined}
      data-armed={armed || undefined}
      data-disabled={disabled || undefined}
    >
      <motion.span className="slide-confirm-label" style={{ opacity: confirmed ? 0 : labelOpacity }} aria-hidden="true">
        {label}
      </motion.span>
      <span className="slide-confirm-done" aria-live="polite">
        {confirmed ? confirmedLabel : ''}
      </span>
      {/* The handle carries the drag offset; the button inside keeps the shared press scale. Both on one
          element would fight, since the global :active press rule overrides any inline transform. */}
      <motion.span className="slide-confirm-handle" style={{ x }}>
        <motion.button
          ref={thumbRef}
          type="button"
          className="slide-confirm-thumb shape-circle"
          aria-label={confirmed ? confirmedLabel : label}
          disabled={disabled || confirmed}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={(e) => onPointerEnd(e, false)}
          onPointerCancel={(e) => onPointerEnd(e, true)}
          onLostPointerCapture={(e) => onPointerEnd(e, true)}
          onClick={(e) => {
            // Pointer drags confirm on release; a click with no pointer travel is keyboard or assistive tech.
            if (e.detail === 0) confirm();
          }}
        >
          {confirmed ? <Check weight="bold" /> : <CaretRight weight="bold" />}
        </motion.button>
      </motion.span>
    </div>
  );
}
