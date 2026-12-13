/**
 * PullToRefresh: a scroll container that refreshes when pulled down from the top.
 * Touch uses touch events so native scrolling keeps working (the pull only claims the gesture at
 * scrollTop 0 moving down); a mouse can drag too. A focusable Refresh button covers keyboards.
 */
import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from 'react';
import { animate, motion, useMotionValue, useTransform } from 'motion/react';
import { effects, spatial, useReducedMotionSetting } from '../../animations/motion';
import { Button } from '../common/Button';
import { hapticTick, lockAxis, mouseReleased, pullDistance, pullProgress, pullTriggers } from './gesturePhysics';

export interface PullToRefreshProps {
  onRefresh: () => Promise<void>;
  children: ReactNode;
  /** Accessible name for the scroll region. */
  label: string;
  className?: string;
}

/** Raw finger travel that triggers a refresh. */
const PULL_THRESHOLD_PX = 96;
/** Where the content rests while the refresh runs, leaving room for the spinner. */
const REFRESH_REST_PX = 56;

/** Gap between the spinner and the top of the resting content. */
const INDICATOR_GAP_PX = 12;
/** Spinner scale at zero pull; it grows to full size at the threshold. */
const INDICATOR_MIN_SCALE = 0.6;
/** Spinner offset when reduced motion pins it in place. */
const INDICATOR_STILL_Y = 8;

const PHASE = { idle: 'idle', pulling: 'pulling', refreshing: 'refreshing' } as const;
type Phase = (typeof PHASE)[keyof typeof PHASE];

export function PullToRefresh({ onRefresh, children, label, className = '' }: PullToRefreshProps) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const y = useMotionValue(0);
  const progress = useMotionValue(0);
  const reduceMotion = useReducedMotionSetting();
  const [phase, setPhase] = useState<Phase>(PHASE.idle);
  const [armed, setArmed] = useState(false);
  const [status, setStatus] = useState('');
  const indicatorY = useTransform(y, (v) => v - REFRESH_REST_PX + INDICATOR_GAP_PX);
  const indicatorScale = useTransform(progress, (p) => INDICATOR_MIN_SCALE + p * (1 - INDICATOR_MIN_SCALE));

  const refreshing = useRef(false);

  const runRefresh = () => {
    // A ref, not phase: two releases can land before React commits the refreshing phase.
    if (refreshing.current) return;
    refreshing.current = true;
    setPhase(PHASE.refreshing);
    setStatus('Refreshing');
    progress.set(1);
    if (reduceMotion) y.set(0);
    else animate(y, REFRESH_REST_PX, spatial.snappy);
    void onRefresh().then(
      () => settleAfterRefresh('Updated'),
      (error: unknown) => {
        settleAfterRefresh('Could not refresh');
        // The caller owns the failure; surface it instead of swallowing it.
        reportError(error);
      },
    );
  };
  const settleAfterRefresh = (message: string) => {
    refreshing.current = false;
    if (!scrollerRef.current) return;
    setPhase(PHASE.idle);
    setStatus(message);
    animate(progress, 0, effects.default);
    if (reduceMotion) y.set(0);
    else animate(y, 0, spatial.default);
  };
  // The native listeners subscribe once; these read the latest render's values when they fire.
  const onPullRelease = useEffectEvent(runRefresh);
  const readLive = useEffectEvent(() => ({ reduceMotion, refreshing: phase === PHASE.refreshing }));

  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    let start: { x: number; y: number } | null = null;
    let pulling = false;
    let wasArmed = false;
    let mouseId: number | null = null;

    const begin = (x0: number, y0: number) => {
      if (readLive().refreshing || scroller.scrollTop > 0) return;
      start = { x: x0, y: y0 };
      pulling = false;
    };
    /** Returns true when the pull owns this move (caller then blocks native scroll). */
    const move = (x1: number, y1: number): boolean => {
      if (!start) return false;
      const dx = x1 - start.x;
      const dy = y1 - start.y;
      if (!pulling) {
        const axis = lockAxis(dx, dy);
        if (!axis) return false;
        if (axis === 'x' || dy < 0 || scroller.scrollTop > 0) {
          start = null;
          return false;
        }
        pulling = true;
        setPhase(PHASE.pulling);
      }
      const raw = Math.max(0, dy);
      y.set(pullDistance(raw, PULL_THRESHOLD_PX, readLive().reduceMotion));
      progress.set(pullProgress(raw, PULL_THRESHOLD_PX));
      const nowArmed = pullTriggers(raw, PULL_THRESHOLD_PX);
      if (nowArmed !== wasArmed) {
        wasArmed = nowArmed;
        setArmed(nowArmed);
        if (nowArmed) hapticTick();
      }
      return true;
    };
    const end = (cancelled: boolean) => {
      const didPull = pulling;
      start = null;
      pulling = false;
      if (!didPull) return;
      const trigger = wasArmed && !cancelled;
      wasArmed = false;
      setArmed(false);
      if (trigger) {
        onPullRelease();
        return;
      }
      setPhase(PHASE.idle);
      animate(progress, 0, effects.snappy);
      if (readLive().reduceMotion) y.set(0);
      else animate(y, 0, spatial.default);
    };

    const onTouchStart = (e: TouchEvent) => {
      const t = e.touches.length === 1 ? e.touches[0] : undefined;
      if (t) begin(t.clientX, t.clientY);
    };
    const onTouchMove = (e: TouchEvent) => {
      const t = e.touches.length === 1 ? e.touches[0] : undefined;
      if (t && move(t.clientX, t.clientY) && e.cancelable) e.preventDefault();
    };
    // Only the last finger lifting ends the pull.
    const onTouchEnd = (e: TouchEvent) => {
      if (e.touches.length === 0) end(false);
    };
    const onTouchCancel = () => end(true);

    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || e.button !== 0) return;
      mouseId = e.pointerId;
      begin(e.clientX, e.clientY);
    };
    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerId !== mouseId) return;
      // The button came up outside the scroller before capture: drop the stale press.
      if (mouseReleased(e)) {
        mouseId = null;
        end(true);
        return;
      }
      if (move(e.clientX, e.clientY) && !scroller.hasPointerCapture(e.pointerId)) scroller.setPointerCapture(e.pointerId);
    };
    const onPointerEnd = (e: PointerEvent) => {
      if (e.pointerId !== mouseId) return;
      mouseId = null;
      end(e.type !== 'pointerup');
    };

    scroller.addEventListener('touchstart', onTouchStart, { passive: true });
    scroller.addEventListener('touchmove', onTouchMove, { passive: false });
    scroller.addEventListener('touchend', onTouchEnd);
    scroller.addEventListener('touchcancel', onTouchCancel);
    scroller.addEventListener('pointerdown', onPointerDown);
    scroller.addEventListener('pointermove', onPointerMove);
    scroller.addEventListener('pointerup', onPointerEnd);
    scroller.addEventListener('pointercancel', onPointerEnd);
    scroller.addEventListener('lostpointercapture', onPointerEnd);
    return () => {
      scroller.removeEventListener('touchstart', onTouchStart);
      scroller.removeEventListener('touchmove', onTouchMove);
      scroller.removeEventListener('touchend', onTouchEnd);
      scroller.removeEventListener('touchcancel', onTouchCancel);
      scroller.removeEventListener('pointerdown', onPointerDown);
      scroller.removeEventListener('pointermove', onPointerMove);
      scroller.removeEventListener('pointerup', onPointerEnd);
      scroller.removeEventListener('pointercancel', onPointerEnd);
      scroller.removeEventListener('lostpointercapture', onPointerEnd);
      y.stop();
      progress.stop();
    };
  }, [y, progress]);

  return (
    <div className={`pull-refresh ${className}`.trim()} data-phase={phase} data-armed={armed || undefined}>
      <motion.div className="pull-refresh-indicator shape-circle" style={{ y: reduceMotion ? INDICATOR_STILL_Y : indicatorY, scale: reduceMotion ? 1 : indicatorScale, opacity: progress }} aria-hidden="true">
        <svg viewBox="0 0 24 24">
          <circle className="pull-refresh-track" cx="12" cy="12" r="9" />
          <motion.circle className="pull-refresh-arc" cx="12" cy="12" r="9" style={{ pathLength: phase === PHASE.refreshing ? 0.3 : progress }} />
        </svg>
      </motion.div>
      <div className="pull-refresh-keyboard">
        <Button variant="secondary" size="sm" onClick={runRefresh} disabled={phase === PHASE.refreshing}>
          Refresh
        </Button>
      </div>
      <div ref={scrollerRef} className="pull-refresh-scroller" role="region" aria-label={label} aria-busy={phase === PHASE.refreshing}>
        <motion.div className="pull-refresh-content" style={{ y }}>
          {children}
        </motion.div>
      </div>
      <span className="sr-only" aria-live="polite">
        {status}
      </span>
    </div>
  );
}
