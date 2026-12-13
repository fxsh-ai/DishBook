/**
 * useSegmentedDrag.ts — Fluid gesture drag & tap animation hook for SegmentedToggle.
 * Features:
 * - High responsiveness with active tail relaxation when motion pauses.
 * - Strict boundary clamping with progressive linear spring squish and wall intensity tracking.
 * - Tactile hold scaling with smooth spring recovery on release.
 * - Zero layout queries inside RAF loops.
 */

import { useRef, useState, useEffect, useCallback } from 'react';
import type React from 'react';
import { BORDER_CONTACT, MOTION_DIRECTION } from '../components/common/segmentedToggleTypes';
import type { ToggleOption, BorderContact, MotionDirection } from '../components/common/segmentedToggleTypes';
import { calculateSegmentThumbBounds, calculateSqueezeScale } from '../components/common/togglePhysics';

export interface UseSegmentedDragProps<T extends string = string> {
  options: ToggleOption<T>[];
  value: T;
  onChange: (val: T) => void;
  /** Ignores new presses and drops any press or drag in progress. */
  disabled?: boolean;
}

type PointerCapture = { el: HTMLElement; pointerId: number; onLost: () => void };

/** Releases the track's pointer capture, if it still holds it. */
function releaseCapture(ref: React.MutableRefObject<PointerCapture | null>): void {
  const capture = ref.current;
  if (!capture) return;
  ref.current = null;
  capture.el.removeEventListener('lostpointercapture', capture.onLost);
  if (capture.el.hasPointerCapture?.(capture.pointerId)) capture.el.releasePointerCapture(capture.pointerId);
}

const HEAD_LERP = 0.55;
const BASE_TAIL_LERP = 0.12;
const RELAX_TAIL_LERP = 0.32;
const VERT_LERP = 0.18;
const WALL_RECOVERY_LERP = 0.45;
const DIRECTION_DEADBAND = 0.04;
const SCALE_DECOMPRESSION_LERP = 0.42;
const WALL_INTENSITY_LERP = 0.38;

export function useSegmentedDrag<T extends string = string>({ options, value, onChange, disabled = false }: UseSegmentedDragProps<T>) {
  const containerRef = useRef<HTMLDivElement>(null);
  const containerRectRef = useRef<{ left: number; width: number; top: number; height: number } | null>(null);
  const rafId = useRef<number | null>(null);
  const latestPointer = useRef<{ rawProgress: number; diffY: number }>({ rawProgress: 0, diffY: 0 });

  const foundIndex = options.findIndex((opt) => opt.value === value);
  const hasSelection = foundIndex !== -1;
  const activeIndex = Math.max(0, foundIndex);
  const count = options.length || 1;

  const [isPressed, setIsPressed] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [isTransitioning, setIsTransitioning] = useState(false);
  const [dragProgress, setDragProgress] = useState<number | null>(null);
  const [direction, setDirection] = useState<MotionDirection>(MOTION_DIRECTION.IDLE);
  const [borderContact, setBorderContact] = useState<BorderContact>(BORDER_CONTACT.NONE);
  const [scaleX, setScaleX] = useState(1);
  const [scaleY, setScaleY] = useState(1);
  const [translateY, setTranslateY] = useState(0);
  const [wallIntensity, setWallIntensity] = useState(0);
  const [tailProg, setTailProg] = useState(activeIndex);

  const prevIndexRef = useRef<number>(activeIndex);
  const pointerStartX = useRef<number | null>(null);
  const pointerStartY = useRef<number | null>(null);
  const startDragTime = useRef<number>(0);
  const hasMovedSignificantly = useRef(false);
  const targetProgressRef = useRef<number>(activeIndex);
  const lastTargetProgressRef = useRef<number>(activeIndex);
  const headProgressRef = useRef<number>(activeIndex);
  const tailProgressRef = useRef<number>(activeIndex);
  const captureRef = useRef<PointerCapture | null>(null);
  const currentYRef = useRef<number>(0);
  const scaleXRef = useRef<number>(1);
  const scaleYRef = useRef<number>(1);
  const wallIntensityRef = useRef<number>(0);
  const prevBorderRef = useRef<BorderContact>(BORDER_CONTACT.NONE);
  const isDraggingRef = useRef(false);

  useEffect(() => {
    let timer: NodeJS.Timeout | undefined;
    if (activeIndex !== prevIndexRef.current) {
      const dir = activeIndex > prevIndexRef.current ? MOTION_DIRECTION.RIGHT : MOTION_DIRECTION.LEFT;
      prevIndexRef.current = activeIndex;
      timer = setTimeout(() => {
        setDirection(MOTION_DIRECTION.IDLE);
        setIsTransitioning(false);
      }, 600);
      if (typeof queueMicrotask === 'function') {
        queueMicrotask(() => {
          setDirection(dir);
          setIsTransitioning(true);
        });
      }
    }
    return () => {
      if (timer) clearTimeout(timer);
    };
  }, [activeIndex]);

  const computeDragPhysics = useCallback((rawTargetProgress: number, diffY: number) => {
    const rect = containerRectRef.current;
    if (!rect || count <= 0 || rect.width <= 0) {
      return { progress: 0, border: 'none' as BorderContact, sX: 1, sY: 1, tY: 0, tail: 0, wIntensity: 0 };
    }
    const itemWidth = rect.width / count;
    const speed = Math.abs(rawTargetProgress - lastTargetProgressRef.current);
    lastTargetProgressRef.current = rawTargetProgress;

    headProgressRef.current += (rawTargetProgress - headProgressRef.current) * HEAD_LERP;

    // When pulling away from boundary walls, prevent tail from getting trapped in negative overscroll
    if (headProgressRef.current >= 0 && tailProgressRef.current < 0) {
      tailProgressRef.current = Math.max(0, tailProgressRef.current + (headProgressRef.current - tailProgressRef.current) * WALL_RECOVERY_LERP);
    } else if (headProgressRef.current <= count - 1 && tailProgressRef.current > count - 1) {
      tailProgressRef.current = Math.min(count - 1, tailProgressRef.current + (headProgressRef.current - tailProgressRef.current) * WALL_RECOVERY_LERP);
    } else {
      const tailLerp = speed < 0.015 ? RELAX_TAIL_LERP : BASE_TAIL_LERP;
      tailProgressRef.current += (headProgressRef.current - tailProgressRef.current) * tailLerp;
    }
    currentYRef.current += (diffY - currentYRef.current) * VERT_LERP;

    if (rawTargetProgress > tailProgressRef.current + DIRECTION_DEADBAND) setDirection(MOTION_DIRECTION.RIGHT);
    else if (rawTargetProgress < tailProgressRef.current - DIRECTION_DEADBAND) setDirection(MOTION_DIRECTION.LEFT);

    const bounds = calculateSegmentThumbBounds(headProgressRef.current, tailProgressRef.current, count, itemWidth, true);
    const scales = calculateSqueezeScale(bounds.stretchRatio, isPressed || isDraggingRef.current, bounds.overscrollLeft, bounds.overscrollRight, currentYRef.current);

    // Smoothly interpolate scale and wall intensity for buttery organic decompression when moving quickly from walls
    scaleXRef.current += (scales.scaleX - scaleXRef.current) * SCALE_DECOMPRESSION_LERP;
    scaleYRef.current += (scales.scaleY - scaleYRef.current) * SCALE_DECOMPRESSION_LERP;
    wallIntensityRef.current += (scales.wallIntensity - wallIntensityRef.current) * WALL_INTENSITY_LERP;

    let border: BorderContact = BORDER_CONTACT.NONE;
    if (bounds.overscrollLeft > 0.01) border = BORDER_CONTACT.LEFT;
    else if (bounds.overscrollRight > 0.01) border = BORDER_CONTACT.RIGHT;
    else if (scales.verticalContact !== BORDER_CONTACT.NONE) border = scales.verticalContact;
    else if (scaleXRef.current < 0.96 && (prevBorderRef.current === BORDER_CONTACT.LEFT || prevBorderRef.current === BORDER_CONTACT.RIGHT)) {
      // Hysteresis: retain wall transformOrigin until decompression finishes expanding from the wall
      border = prevBorderRef.current;
    }

    prevBorderRef.current = border;

    return { 
      progress: headProgressRef.current, 
      border, 
      sX: scaleXRef.current, 
      sY: scaleYRef.current, 
      tY: scales.translateY, 
      tail: tailProgressRef.current, 
      wIntensity: wallIntensityRef.current 
    };
  }, [count, isPressed]);

  const applyDragStep = useCallback((rawProgress: number, diffY: number) => {
    const { progress, border, sX, sY, tY, tail, wIntensity } = computeDragPhysics(rawProgress, diffY);
    setDragProgress(progress);
    setBorderContact(border);
    setScaleX(sX);
    setScaleY(sY);
    setTranslateY(tY);
    setWallIntensity(wIntensity);
    setTailProg(tail);
  }, [computeDragPhysics]);

  const isEngagedInDrag = (isPressed || isDragging) && dragProgress !== null;
  const currentProgress = isEngagedInDrag ? dragProgress : activeIndex;
  const clampedProgress = Math.max(0, Math.min(count - 1, currentProgress));

  useEffect(() => {
    if (!isPressed && !isDragging) {
      headProgressRef.current = clampedProgress;
      tailProgressRef.current = clampedProgress;
      targetProgressRef.current = clampedProgress;
      lastTargetProgressRef.current = clampedProgress;
    }
  }, [isPressed, isDragging, clampedProgress]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.stopPropagation();
    if (containerRef.current) {
      const outer = containerRef.current.getBoundingClientRect();
      // The segments (and the pill's percentages) live in the track's content box, inside its border and
      // padding. Map the pointer against that box, not the outer one, or the pill drifts off the finger.
      const cs = getComputedStyle(containerRef.current);
      const insetLeft = (parseFloat(cs.borderLeftWidth) || 0) + (parseFloat(cs.paddingLeft) || 0);
      const insetRight = (parseFloat(cs.borderRightWidth) || 0) + (parseFloat(cs.paddingRight) || 0);
      const rect = { left: outer.left + insetLeft, width: Math.max(1, outer.width - insetLeft - insetRight), top: outer.top, height: outer.height };
      containerRectRef.current = rect;
      const itemWidth = rect.width / (count || 1);
      const targetIndex = Math.max(0, Math.min(count - 1, Math.floor((e.clientX - rect.left) / itemWidth)));

      // Initialize progress refs to target position so subsequent motion never teleports back
      headProgressRef.current = targetIndex;
      tailProgressRef.current = targetIndex;
      targetProgressRef.current = targetIndex;
      lastTargetProgressRef.current = targetIndex;
      setTailProg(targetIndex);

      // If unselected or clicking on another option, trigger selection immediately
      if ((!hasSelection || targetIndex !== activeIndex) && options[targetIndex]) {
        onChange(options[targetIndex].value);
      }
    }
    pointerStartX.current = e.clientX;
    pointerStartY.current = e.clientY;
    startDragTime.current = performance.now();
    hasMovedSignificantly.current = false;
    isDraggingRef.current = false;
    setIsPressed(true);
    setIsDragging(false);
    // Capture on the track itself: a child label can re-render or turn pointer-events off mid-drag and drop the capture.
    const el = e.currentTarget;
    releaseCapture(captureRef);
    el.setPointerCapture?.(e.pointerId);
    // A capture lost mid-drag (element replaced, browser took the gesture) drops the press without committing.
    el.addEventListener('lostpointercapture', resetState);
    captureRef.current = { el, pointerId: e.pointerId, onLost: resetState };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (pointerStartX.current === null || pointerStartY.current === null) return;
    e.stopPropagation();
    const diffX = e.clientX - pointerStartX.current;
    const diffY = e.clientY - pointerStartY.current;

    if (!hasMovedSignificantly.current && (Math.abs(diffY) > 6 || Math.abs(diffX) > 6)) {
      hasMovedSignificantly.current = true;
      setIsDragging(true);
      isDraggingRef.current = true;
      // The pill eases from where it sits toward the finger; jumping it to the pointer here reads as a jerk.
    }

    if (hasMovedSignificantly.current) {
      const rect = containerRectRef.current;
      if (rect && count > 0 && rect.width > 0) {
        const itemWidth = rect.width / count;
        const rawProgress = (e.clientX - rect.left - itemWidth / 2) / itemWidth;
        targetProgressRef.current = rawProgress;
        latestPointer.current = { rawProgress, diffY };
        if (rafId.current === null) {
          rafId.current = requestAnimationFrame(() => {
            rafId.current = null;
            applyDragStep(latestPointer.current.rawProgress, latestPointer.current.diffY);
          });
        }
      }
    }
  };

  const resetState = () => {
    if (rafId.current !== null) { cancelAnimationFrame(rafId.current); rafId.current = null; }
    releaseCapture(captureRef);
    isDraggingRef.current = false;
    pointerStartX.current = null;
    pointerStartY.current = null;
    containerRectRef.current = null;
    setIsPressed(false);
    setIsDragging(false);
    setDragProgress(null);
    setBorderContact('none');
    setScaleX(1);
    setScaleY(1);
    setTranslateY(0);
    setWallIntensity(0);
    currentYRef.current = 0;
  };

  const handlePointerUpOrCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (pointerStartX.current === null) { resetState(); return; }
    if (hasMovedSignificantly.current) {
      const diffX = e.clientX - pointerStartX.current;
      const isSwipe = Math.abs(diffX) > 22 && performance.now() - startDragTime.current < 350;
      let targetIndex: number;

      if (isSwipe) {
        targetIndex = diffX > 0 ? Math.min(count - 1, activeIndex + 1) : Math.max(0, activeIndex - 1);
      } else if (dragProgress !== null) {
        targetIndex = Math.max(0, Math.min(count - 1, Math.round(dragProgress)));
      } else {
        targetIndex = Math.max(0, Math.min(count - 1, Math.round(targetProgressRef.current)));
      }
      const target = options[targetIndex];
      if (targetIndex !== activeIndex && target) onChange(target.value);
    }
    resetState();
  };

  // Disabling mid-press or mid-drag must not leave the pill held or dragging.
  useEffect(() => {
    if (disabled) resetState();
  }, [disabled]);

  useEffect(() => {
    window.addEventListener('pointerup', resetState);
    window.addEventListener('pointercancel', resetState);
    return () => {
      window.removeEventListener('pointerup', resetState);
      window.removeEventListener('pointercancel', resetState);
      if (rafId.current !== null) cancelAnimationFrame(rafId.current);
      releaseCapture(captureRef);
    };
  }, []);

  const itemWidth = containerRectRef.current?.width ? containerRectRef.current.width / count : 100;
  const bubbleBounds = calculateSegmentThumbBounds(
    clampedProgress,
    isDragging ? tailProg : clampedProgress,
    count,
    itemWidth,
    isDragging
  );

  return {
    containerRef,
    clampedProgress,
    bubbleBounds,
    direction,
    hasSelection,
    borderContact,
    isPressed,
    isDragging,
    isTransitioning,
    scaleX,
    scaleY,
    translateY,
    wallIntensity,
    hasMovedSignificantly,
    handlePointerDown,
    handlePointerMove,
    handlePointerUpOrCancel,
  };
}
