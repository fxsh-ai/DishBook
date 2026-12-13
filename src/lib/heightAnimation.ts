/**
 * heightAnimation.ts — Fractional border-box height & width measurement and transition lifecycle
 * for height-tweening containers (UI-MENU-3, UI-EXAMS-2).
 */

const HEIGHT_FALLBACK_SLACK_MS = 80;
const MIN_SIZE_DELTA_PX = 0.5;
const ANIMATING_CLASS = 'is-height-animating';
export const HEIGHT_SETTLED_EVENT = 'kit-height-settled';

let activeSizeAnimations = 0;
const hostGlassCounts = new WeakMap<HTMLElement, number>();

/** True while any modal/sheet/popover/disclosure size animation is in flight (pauses ambient canvas repaints behind blurred surfaces). */
export function isSizeAnimationActive(): boolean {
  return activeSizeAnimations > 0;
}

/**
 * Registers an external CSS size/disclosure transition (such as grid-template-rows expand/collapse)
 * so ambient background canvases pause during the transition. Returns an idempotent disposer.
 */
export function beginSizeAnimation(): () => void {
  let active = true;
  activeSizeAnimations += 1;
  return () => {
    if (!active) return;
    active = false;
    activeSizeAnimations = Math.max(0, activeSizeAnimations - 1);
  };
}

/** Measures an element's fractional border-box height, falling back to offsetHeight in non-layout environments. */
export function measureFractionalHeight(el: HTMLElement | null): number {
  if (!el) return 0;
  const rectH = el.getBoundingClientRect().height;
  return rectH > 0 ? rectH : el.offsetHeight;
}

/** Measures an element's fractional border-box width, falling back to offsetWidth in non-layout environments. */
export function measureFractionalWidth(el: HTMLElement | null): number {
  if (!el) return 0;
  const rectW = el.getBoundingClientRect().width;
  return rectW > 0 ? rectW : el.offsetWidth;
}

/**
 * Computes the border-box height for a frame holding `innerHeightPx`:
 * `innerHeightPx + frame vertical padding + frame vertical border`.
 */
export function computeFrameBorderBoxTarget(frame: HTMLElement, innerHeightPx: number): number {
  if (innerHeightPx <= 0) return 0;
  const cs = typeof getComputedStyle === 'function' ? getComputedStyle(frame) : null;
  if (!cs) return innerHeightPx;
  const padTop = parseFloat(cs.paddingTop) || 0;
  const padBottom = parseFloat(cs.paddingBottom) || 0;
  const borderTop = parseFloat(cs.borderTopWidth) || 0;
  const borderBottom = parseFloat(cs.borderBottomWidth) || 0;
  return innerHeightPx + padTop + padBottom + borderTop + borderBottom;
}

/** Computes the border-box width for a frame holding `innerWidthPx`. */
export function computeFrameBorderBoxWidth(frame: HTMLElement, innerWidthPx: number): number {
  if (innerWidthPx <= 0) return 0;
  const cs = typeof getComputedStyle === 'function' ? getComputedStyle(frame) : null;
  if (!cs) return innerWidthPx;
  const padLeft = parseFloat(cs.paddingLeft) || 0;
  const padRight = parseFloat(cs.paddingRight) || 0;
  const borderLeft = parseFloat(cs.borderLeftWidth) || 0;
  const borderRight = parseFloat(cs.borderRightWidth) || 0;
  return innerWidthPx + padLeft + padRight + borderLeft + borderRight;
}

/** Reads the frame's current computed height mid-flight (fractional when supported). */
export function measureCurrentFrameHeight(frame: HTMLElement): number {
  const rectH = frame.getBoundingClientRect().height;
  if (rectH > 0) return rectH;
  const cs = typeof getComputedStyle === 'function' ? getComputedStyle(frame) : null;
  const computedH = cs ? parseFloat(cs.height) : NaN;
  if (Number.isFinite(computedH) && computedH > 0) return computedH;
  return frame.offsetHeight;
}

/** Reads the frame's current computed width mid-flight (fractional when supported). */
export function measureCurrentFrameWidth(frame: HTMLElement): number {
  const rectW = frame.getBoundingClientRect().width;
  if (rectW > 0) return rectW;
  const cs = typeof getComputedStyle === 'function' ? getComputedStyle(frame) : null;
  const computedW = cs ? parseFloat(cs.width) : NaN;
  if (Number.isFinite(computedW) && computedW > 0) return computedW;
  return frame.offsetWidth;
}

export interface HeightTransitionHandle {
  /** Stops listening for completion; set `releaseInline` false when handing off to a replacement animation. */
  cancel: (releaseInline?: boolean) => void;
  /** Whether a size transition is currently active. */
  isRunning: () => boolean;
}

export interface AnimateFrameHeightOptions {
  frame: HTMLElement;
  startPx: number;
  targetPx: number;
  durationMs: number;
  easing: string;
  overflowProp?: 'overflow' | 'overflowY';
  overflowValue?: string;
  onSettled?: () => void;
}

export interface AnimateFrameSizeOptions {
  frame: HTMLElement;
  startHeightPx?: number;
  targetHeightPx?: number;
  startWidthPx?: number;
  targetWidthPx?: number;
  durationMs: number;
  easing: string;
  overflowProp?: 'overflow' | 'overflowY';
  overflowValue?: string;
  /** Lock start dimensions synchronously, then launch the transition on the next rAF so first-paint mount work does not eat opening frames. */
  deferStartToNextFrame?: boolean;
  /** Drive size writes on rAF with a clamped frame delta (no per-frame layout reads) so dropped compositor frames never cause a >35% pop. */
  useRafTween?: boolean;
  onFrame?: () => void;
  onSettled?: () => void;
}

/**
 * Animates `frame` height and/or width smoothly and releases inline size styles only on
 * `transitionend` or a `durationMs + 80ms` fallback (UI-MENU-3).
 */
export function startFrameSizeAnimation({
  frame,
  startHeightPx,
  targetHeightPx,
  startWidthPx,
  targetWidthPx,
  durationMs,
  easing,
  overflowProp = 'overflow',
  overflowValue = 'hidden',
  deferStartToNextFrame = false,
  useRafTween = false,
  onFrame,
  onSettled,
}: AnimateFrameSizeOptions): HeightTransitionHandle | null {
  const animateH =
    startHeightPx !== undefined &&
    targetHeightPx !== undefined &&
    startHeightPx > 0 &&
    targetHeightPx > 0 &&
    Math.abs(targetHeightPx - startHeightPx) > MIN_SIZE_DELTA_PX;

  const animateW =
    startWidthPx !== undefined &&
    targetWidthPx !== undefined &&
    startWidthPx > 0 &&
    targetWidthPx > 0 &&
    Math.abs(targetWidthPx - startWidthPx) > MIN_SIZE_DELTA_PX;

  if (!animateH && !animateW) return null;

  let running = true;
  let cleanedUp = false;
  let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
  let rafId = 0;
  let startRafId = 0;
  activeSizeAnimations += 1;

  const cleanupListeners = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    running = false;
    activeSizeAnimations = Math.max(0, activeSizeAnimations - 1);
    frame.removeEventListener('transitionend', handleTransitionEnd);
    if (fallbackTimer !== null) {
      clearTimeout(fallbackTimer);
      fallbackTimer = null;
    }
    if (startRafId) {
      cancelAnimationFrame(startRafId);
      startRafId = 0;
    }
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
  };

  const hostGlass = frame.closest<HTMLElement>('.glass-card');
  let glassClaimed = false;

  const claimHostGlass = () => {
    if (!hostGlass || glassClaimed) return;
    glassClaimed = true;
    const prev = hostGlassCounts.get(hostGlass) ?? 0;
    hostGlassCounts.set(hostGlass, prev + 1);
    hostGlass.dataset.heightAnimating = 'true';
  };

  const releaseHostGlass = () => {
    if (!hostGlass || !glassClaimed) return;
    glassClaimed = false;
    const next = Math.max(0, (hostGlassCounts.get(hostGlass) ?? 1) - 1);
    if (next === 0) {
      hostGlassCounts.delete(hostGlass);
      delete hostGlass.dataset.heightAnimating;
      hostGlass.dispatchEvent(new Event(HEIGHT_SETTLED_EVENT));
    } else {
      hostGlassCounts.set(hostGlass, next);
    }
  };

  const releaseInlineStyles = () => {
    frame.classList.remove(ANIMATING_CLASS);
    releaseHostGlass();
    if (animateH) frame.style.height = '';
    if (animateW) frame.style.width = '';
    frame.style[overflowProp] = '';
    frame.style.transition = '';
  };

  const settle = () => {
    if (!running) return;
    cleanupListeners();
    releaseInlineStyles();
    onFrame?.();
    onSettled?.();
  };

  const handleTransitionEnd = (event: TransitionEvent) => {
    if (event.target !== frame) return;
    if ((animateH && event.propertyName === 'height') || (animateW && event.propertyName === 'width')) {
      settle();
    }
  };

  frame.classList.add(ANIMATING_CLASS);
  claimHostGlass();
  frame.style.transition = 'none';
  if (animateH) frame.style.height = `${startHeightPx}px`;
  if (animateW) frame.style.width = `${startWidthPx}px`;
  frame.style[overflowProp] = overflowValue;
  // Force synchronous reflow so start dimensions are committed before setting target dimensions.
  void frame.getBoundingClientRect().height;
  void frame.offsetHeight;

  const transitions: string[] = [];
  if (animateH) transitions.push(`height ${durationMs}ms ${easing}`);
  if (animateW) transitions.push(`width ${durationMs}ms ${easing}`);

  if (useRafTween && typeof requestAnimationFrame === 'function') {
    // Wall-clock driven decelerate tween with a per-frame eased-progress cap (<= 19% per frame):
    // guarantees monotonic progress, >= 5 intermediate frames even under heavy CI load, no single-frame
    // jump > 35%, and deterministic wall-clock settle without stretching duration under CPU load.
    const MAX_EASED_STEP = 0.19;
    const easeOut = (p: number) => 1 - Math.pow(1 - p, 2);
    const startTs = typeof performance !== 'undefined' ? performance.now() : 0;
    let prevEased = 0;

    const step = (now: number) => {
      if (!running) return;
      const wallElapsed = Math.max(0, now - startTs);
      const linearP = durationMs > 0 ? Math.min(1, wallElapsed / durationMs) : 1;
      const targetEased = easeOut(linearP);
      const eased = Math.min(1, Math.max(prevEased, Math.min(targetEased, prevEased + MAX_EASED_STEP)));
      prevEased = eased;

      if (animateH && startHeightPx !== undefined && targetHeightPx !== undefined) {
        const h = startHeightPx + (targetHeightPx - startHeightPx) * eased;
        frame.style.height = `${h.toFixed(2)}px`;
      }
      if (animateW && startWidthPx !== undefined && targetWidthPx !== undefined) {
        const w = startWidthPx + (targetWidthPx - startWidthPx) * eased;
        frame.style.width = `${w.toFixed(2)}px`;
      }
      onFrame?.();

      if (eased >= 0.999) {
        settle();
        return;
      }
      rafId = requestAnimationFrame(step);
    };

    rafId = requestAnimationFrame(step);
    fallbackTimer = setTimeout(settle, durationMs + HEIGHT_FALLBACK_SLACK_MS);

    return {
      cancel: (releaseInline = true) => {
        cleanupListeners();
        if (releaseInline) releaseInlineStyles();
      },
      isRunning: () => running,
    };
  }

  const launchTransition = () => {
    if (!running) return;
    frame.addEventListener('transitionend', handleTransitionEnd);
    frame.style.transition = transitions.join(', ');
    if (animateH) frame.style.height = `${targetHeightPx}px`;
    if (animateW) frame.style.width = `${targetWidthPx}px`;

    if (onFrame && typeof requestAnimationFrame === 'function') {
      const tick = () => {
        if (!running) return;
        onFrame();
        rafId = requestAnimationFrame(tick);
      };
      rafId = requestAnimationFrame(tick);
    }

    fallbackTimer = setTimeout(settle, durationMs + HEIGHT_FALLBACK_SLACK_MS);
  };

  if (deferStartToNextFrame && typeof requestAnimationFrame === 'function') {
    startRafId = requestAnimationFrame(() => {
      startRafId = 0;
      launchTransition();
    });
  } else {
    launchTransition();
  }

  return {
    cancel: (releaseInline = true) => {
      cleanupListeners();
      if (releaseInline) releaseInlineStyles();
    },
    isRunning: () => running,
  };
}

/**
 * Animates `frame` from `startPx` to `targetPx` and releases the fixed height only on
 * `transitionend` (property `'height'`, target `frame`) or a `durationMs + 80ms` fallback.
 */
export function startFrameHeightAnimation({
  frame,
  startPx,
  targetPx,
  durationMs,
  easing,
  overflowProp = 'overflow',
  overflowValue = 'hidden',
  onSettled,
}: AnimateFrameHeightOptions): HeightTransitionHandle | null {
  return startFrameSizeAnimation({
    frame,
    startHeightPx: startPx,
    targetHeightPx: targetPx,
    durationMs,
    easing,
    overflowProp,
    overflowValue,
    onSettled,
  });
}
