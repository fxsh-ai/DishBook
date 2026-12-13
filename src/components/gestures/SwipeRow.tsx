/**
 * SwipeRow: a row that slides to reveal leading and trailing actions. A long swipe runs the
 * outermost action on that side. Keyboard: focus the row, Arrow Left/Right reveals a side and
 * moves focus to its first action, Escape closes.
 */
import { useEffect, useEffectEvent, useId, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from 'react';
import { animate, motion, useMotionValue, useTransform } from 'motion/react';
import { spatial, useReducedMotionSetting } from '../../animations/motion';
import { keyboardHint, SwipeActions, type SwipeAction } from './SwipeActions';
import {
  hapticTick,
  initialSwipeState,
  isPastFullSwipe,
  lockAxis,
  mouseReleased,
  MS_PER_S,
  resistSwipe,
  resolveSwipeRelease,
  swipeRestOffset,
  swipeSideFor,
  type SwipeOutcome,
  type SwipeSide,
} from './gesturePhysics';

export type { SwipeAction };

export interface SwipeRowProps {
  /** Accessible name for the row (what the actions apply to). */
  label: string;
  children: ReactNode;
  /** Revealed by dragging right; the first one runs on a full swipe. */
  leadingActions?: SwipeAction[];
  /** Revealed by dragging left; the last one runs on a full swipe. */
  trailingActions?: SwipeAction[];
  /** Start with one side's actions revealed, e.g. to show a demo row's affordance at rest. */
  defaultOpenSide?: SwipeSide;
  className?: string;
}

/** Width of one revealed action button. */
const ACTION_PX = 76;

export function SwipeRow({ label, children, leadingActions = [], trailingActions = [], defaultOpenSide, className = '' }: SwipeRowProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const leadingWidth = leadingActions.length * ACTION_PX;
  const trailingWidth = trailingActions.length * ACTION_PX;
  const initial = initialSwipeState(defaultOpenSide, leadingWidth, trailingWidth);
  const x = useMotionValue(initial.offset);
  const reduceMotion = useReducedMotionSetting();
  const [openSide, setOpenSide] = useState<SwipeSide | null>(initial.openSide);
  const [armedSide, setArmedSide] = useState<SwipeSide | null>(null);
  const hintId = useId();

  const commitLeading = leadingActions[0];
  const commitTrailing = trailingActions[trailingActions.length - 1];

  const leadingReveal = useTransform(x, (v) => Math.max(0, v));
  const trailingReveal = useTransform(x, (v) => Math.max(0, -v));

  const drag = useRef<{ id: number; startX: number; startY: number; from: number; axis: 'x' | 'y' | null; moved: boolean } | null>(null);
  const animation = useRef<ReturnType<typeof animate> | null>(null);

  const suppressClick = useRef(false);
  const focusFrame = useRef(0);

  useEffect(() => () => {
    animation.current?.stop();
    cancelAnimationFrame(focusFrame.current);
  }, []);

  const settle = (target: number) => {
    animation.current?.stop();
    if (reduceMotion) {
      x.set(target);
      return Promise.resolve();
    }
    animation.current = animate(x, target, spatial.default);
    return animation.current.finished;
  };

  const rowWidth = () => rootRef.current?.getBoundingClientRect().width ?? 0;

  const apply = (outcome: SwipeOutcome) => {
    setArmedSide(null);
    if (outcome.kind === 'commit') {
      const action = outcome.side === 'leading' ? commitLeading : commitTrailing;
      setOpenSide(null);
      void settle(swipeRestOffset(outcome, leadingWidth, trailingWidth, rowWidth())).then(() => {
        action?.onAction();
        void settle(0);
      });
      return;
    }
    setOpenSide(outcome.kind === 'open' ? outcome.side : null);
    void settle(swipeRestOffset(outcome, leadingWidth, trailingWidth, rowWidth()));
  };

  // A tap anywhere outside an open row closes it, like a list in Mail.
  const closeOnOutsideTap = useEffectEvent((e: globalThis.PointerEvent) => {
    if (!rootRef.current?.contains(e.target as Node)) apply({ kind: 'closed' });
  });
  useEffect(() => {
    if (!openSide) return;
    document.addEventListener('pointerdown', closeOnOutsideTap);
    return () => document.removeEventListener('pointerdown', closeOnOutsideTap);
  }, [openSide]);

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || (drag.current && drag.current.id !== e.pointerId) || (!leadingWidth && !trailingWidth)) return;
    suppressClick.current = false;
    animation.current?.stop();
    drag.current = { id: e.pointerId, startX: e.clientX, startY: e.clientY, from: x.get(), axis: null, moved: false };
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.startX;
    if (!d.axis) {
      // A mouse released outside the row before the axis locked sent no pointerup here; drop that press.
      if (mouseReleased(e)) {
        drag.current = null;
        return;
      }
      d.axis = lockAxis(dx, e.clientY - d.startY);
      if (d.axis === 'y') {
        drag.current = null;
        return;
      }
      if (!d.axis) return;
      e.currentTarget.setPointerCapture(e.pointerId);
    }
    d.moved = true;
    const width = rowWidth();
    // Reduced motion: no rubber band past the actions; the drag itself still follows the finger.
    const next = resistSwipe(d.from + dx, leadingWidth, trailingWidth, width, Boolean(commitLeading), Boolean(commitTrailing), !reduceMotion);
    x.set(next);
    const side = swipeSideFor(next);
    const canCommit = Boolean(side && { leading: commitLeading, trailing: commitTrailing }[side]);
    const nowArmed = canCommit && isPastFullSwipe(next, width) ? side : null;
    if (nowArmed !== armedSide) {
      setArmedSide(nowArmed);
      if (nowArmed) hapticTick();
    }
  };

  const finish = (e: PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    if (!d.moved) return;
    suppressClick.current = !cancelled;
    if (cancelled) {
      apply(openSide ? { kind: 'open', side: openSide } : { kind: 'closed' });
      return;
    }
    apply(
      resolveSwipeRelease({
        offset: x.get(),
        velocity: x.getVelocity() / MS_PER_S,
        rowWidth: rowWidth(),
        leadingWidth,
        trailingWidth,
        canCommitLeading: Boolean(commitLeading),
        canCommitTrailing: Boolean(commitTrailing),
        openSide,
      }),
    );
  };

  // A drag ends with a click on whatever was under the finger; swallow it so the row does not also activate.
  const onClickCapture = (e: MouseEvent) => {
    // detail 0 is a keyboard or assistive-tech click, never the tail of a drag.
    if (!suppressClick.current || e.detail === 0) return;
    suppressClick.current = false;
    e.stopPropagation();
    e.preventDefault();
  };

  const focusFirstAction = (side: SwipeSide) => {
    cancelAnimationFrame(focusFrame.current);
    focusFrame.current = requestAnimationFrame(() => rootRef.current?.querySelector<HTMLButtonElement>(`[data-side="${side}"] button`)?.focus());
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape' && openSide) {
      e.preventDefault();
      apply({ kind: 'closed' });
      contentRef.current?.focus();
      return;
    }
    if (e.target !== contentRef.current) return;
    const side: SwipeSide | null = e.key === 'ArrowLeft' ? 'trailing' : e.key === 'ArrowRight' ? 'leading' : null;
    if (!side || (side === 'leading' ? !leadingWidth : !trailingWidth)) return;
    e.preventDefault();
    apply({ kind: 'open', side });
    focusFirstAction(side);
  };

  const runAction = (action: SwipeAction) => {
    apply({ kind: 'closed' });
    contentRef.current?.focus();
    action.onAction();
  };

  return (
    // Keys bubble here from the focusable row content and its revealed action buttons.
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions
    <div ref={rootRef} className={`swipe-row ${className}`.trim()} onKeyDown={onKeyDown}>
      <SwipeActions side="leading" actions={leadingActions} reveal={leadingReveal} commitId={commitLeading?.id} armed={armedSide === 'leading'} open={openSide === 'leading'} onRun={runAction} />
      <SwipeActions side="trailing" actions={trailingActions} reveal={trailingReveal} commitId={commitTrailing?.id} armed={armedSide === 'trailing'} open={openSide === 'trailing'} onRun={runAction} />
      <motion.div
        ref={contentRef}
        className="swipe-row-content"
        style={{ x }}
        tabIndex={0}
        role="group"
        aria-label={label}
        aria-describedby={hintId}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(e) => finish(e, false)}
        onPointerCancel={(e) => finish(e, true)}
        onLostPointerCapture={(e) => finish(e, true)}
        onClickCapture={onClickCapture}
      >
        {children}
      </motion.div>
      <span id={hintId} className="sr-only">
        {keyboardHint(leadingActions, trailingActions)}
      </span>
    </div>
  );
}
