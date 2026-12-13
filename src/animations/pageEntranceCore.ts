/**
 * pageEntranceCore.ts — Shared blur-safe automatic vertical-position entrance engine
 * (UI-ENTER-3, UI-ENTER-4, UI-BLUR-1, UI-BLUR-6, UI-ENTRANCE-1..3).
 */

import { useLayoutEffect, useRef, type RefObject } from 'react';
import {
  ACTIVE_ATTR,
  LATE_CROSSFADE_ATTR,
  MODE_ATTR,
  PAGE_ENTRANCE_GROUP_ATTR,
  PAGE_ENTRANCE_PENDING_ATTR,
  REDUCED_ATTR,
  SETTLED_ATTR,
  applyStaggerAssignments,
  clearEntranceAttributes,
  collectBlurSafeFadeSurfaces,
  markLateCrossfadeSurfaces,
  stripFadeFromGlassAncestors,
} from './pageEntranceBlurGuard';
import {
  PAGE_ENTRANCE_MAX_SPAN_MS, PAGE_ENTRANCE_ROW_STEP_MS, PAGE_ENTRANCE_ROW_TOLERANCE_PX,
  collectEntranceLeaves, computeVerticalStagger, resolveViewportHeight,
} from './pageEntranceStagger';
import { PAGE_SWITCH_HOLDING_ATTR, snapshotExitOpacities, usePageSwitchLayer } from './pageSwitchCore';

export {
  PAGE_ENTRANCE_MAX_SPAN_MS, PAGE_ENTRANCE_ROW_STEP_MS, PAGE_ENTRANCE_ROW_TOLERANCE_PX,
  PAGE_ENTRANCE_PENDING_ATTR, PAGE_ENTRANCE_GROUP_ATTR, LATE_CROSSFADE_ATTR,
  collectBlurSafeFadeSurfaces, collectEntranceLeaves, computeVerticalStagger,
};
export type { DiscoveredLeaf, StaggerAssignment, VerticalStaggerResult } from './pageEntranceStagger';

export const PAGE_ENTRANCE_DURATION_MS = 480;
export const PAGE_ENTRANCE_REDUCED_DURATION_MS = 180;
export const PAGE_ENTRANCE_LITE_DURATION_MS = 180;
export const PAGE_ENTRANCE_DISTANCE_PX = 10;
export const PAGE_ENTRANCE_EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';
export const LATE_CROSSFADE_DURATION_MS = 180;
const ENTRANCE_SETTLE_BUFFER_MS = 40;
const TRANSIENT_REPLACE_WINDOW_MS = 120;

const DEFAULT_OVERLAY_HOST_SELECTOR = '[role="dialog"], [role="menu"], .modal-card, .ep-sheet, .tutor-sheet, .hd-sheet';
const DEFAULT_EXITING_LAYER_SELECTOR = '.universal-page-exit';

const activeEntranceRoots = new Set<HTMLElement>();

/** True while any top-level page is holding for or playing its initial UI-ENTER-3 entrance. */
export function isPageEntranceActive(): boolean {
  for (const root of activeEntranceRoots) {
    if (
      !root.isConnected ||
      (root.getAttribute(ACTIVE_ATTR) !== 'true' && root.getAttribute(PAGE_ENTRANCE_PENDING_ATTR) !== 'true')
    ) {
      activeEntranceRoots.delete(root);
    }
  }
  return activeEntranceRoots.size > 0;
}

export type SectionSelector = string | ((root: HTMLElement) => HTMLElement[]);

export interface PageEntranceCoreOptions {
  isActive?: boolean;
  isReduced?: boolean;
  isTier0?: boolean;
  durationScale?: number;
  overlayHostSelector?: string;
  exitingLayerSelector?: string;
}

export interface PageEntranceRootProps {
  'data-page-entrance-pending'?: 'true';
}

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
}

/**
 * Core hook coordinating automatic per-element vertical-position stagger once per page visit.
 * Returns `{ 'data-page-entrance-pending': 'true' }` synchronously before the first paint of a visit.
 */
export function usePageEntranceCore(
  pageRef: RefObject<HTMLElement | null>,
  sectionSelector: SectionSelector = '',
  deps: readonly unknown[] = [],
  options: PageEntranceCoreOptions = {},
): PageEntranceRootProps {
  const {
    isActive = true,
    isReduced = false,
    isTier0 = false,
    durationScale = 1,
    overlayHostSelector = DEFAULT_OVERLAY_HOST_SELECTOR,
    exitingLayerSelector = DEFAULT_EXITING_LAYER_SELECTOR,
  } = options;

  const pageSwitchLayer = usePageSwitchLayer();
  const isHolding = pageSwitchLayer.holding;
  const isExiting = pageSwitchLayer.exiting;
  const effectiveActive = isActive && !isHolding && !isExiting;

  const enteredVisitRef = useRef(false);
  const enteredAtRef = useRef<number>(0);
  const settledVisitRef = useRef(false);
  const seenLeavesRef = useRef<WeakSet<Element>>(new WeakSet());
  const trackedLeavesRef = useRef<Element[]>([]);
  const settleTimerRef = useRef<number | null>(null);
  const observerRef = useRef<MutationObserver | null>(null);
  const maxDelayRef = useRef<number>(0);
  const prevActiveRef = useRef<boolean>(effectiveActive);

  if (!effectiveActive && prevActiveRef.current) {
    enteredVisitRef.current = false;
    settledVisitRef.current = false;
    seenLeavesRef.current = new WeakSet();
    trackedLeavesRef.current = [];
  }
  prevActiveRef.current = effectiveActive;

  useLayoutEffect(() => {
    const root = pageRef.current;
    if (!root) return undefined;

    const clearTimer = () => {
      if (settleTimerRef.current !== null) {
        window.clearTimeout(settleTimerRef.current);
        settleTimerRef.current = null;
      }
    };
    const disconnectObserver = () => {
      if (observerRef.current) {
        observerRef.current.disconnect();
        observerRef.current = null;
      }
    };
    const resetVisit = () => {
      enteredVisitRef.current = false;
      settledVisitRef.current = false;
      seenLeavesRef.current = new WeakSet();
      trackedLeavesRef.current = [];
    };
    const watchForLateGlass = () => {
      disconnectObserver();
      if (typeof MutationObserver === 'undefined') return;
      const obs = new MutationObserver(() => {
        if (pageRef.current) stripFadeFromGlassAncestors(pageRef.current);
      });
      obs.observe(root, { childList: true, subtree: true });
      observerRef.current = obs;
    };

    const tier0 = isTier0 || prefersReducedMotion();
    const reduced = isReduced || tier0;
    const safeScale = durationScale > 0 && Number.isFinite(durationScale) ? durationScale : 1;
    const fullDurationMs = Math.round(PAGE_ENTRANCE_DURATION_MS * safeScale);
    const fullRowStepMs = Math.round(PAGE_ENTRANCE_ROW_STEP_MS * safeScale);
    const fullMaxSpanMs = Math.round(PAGE_ENTRANCE_MAX_SPAN_MS * safeScale);
    const reducedDurationMs = tier0 ? PAGE_ENTRANCE_REDUCED_DURATION_MS : PAGE_ENTRANCE_LITE_DURATION_MS;

    if (isExiting || root.closest(exitingLayerSelector)) {
      disconnectObserver();
      clearTimer();
      snapshotExitOpacities(root);
      resetVisit();
      root.removeAttribute(PAGE_ENTRANCE_PENDING_ATTR);
      clearEntranceAttributes(root, activeEntranceRoots, true);
      return undefined;
    }

    if (root.closest(overlayHostSelector)) {
      root.removeAttribute(PAGE_ENTRANCE_PENDING_ATTR);
      disconnectObserver();
      clearEntranceAttributes(root, activeEntranceRoots, true);
      return undefined;
    }

    if (isHolding || root.closest(`[${PAGE_SWITCH_HOLDING_ATTR}="true"]`)) {
      disconnectObserver();
      clearTimer();
      resetVisit();
      clearEntranceAttributes(root, activeEntranceRoots, true);
      root.setAttribute(PAGE_ENTRANCE_PENDING_ATTR, 'true');
      root.setAttribute(MODE_ATTR, reduced ? 'lite' : 'full');
      if (reduced) root.setAttribute(REDUCED_ATTR, 'true');
      activeEntranceRoots.add(root);
      collectEntranceLeaves(root, overlayHostSelector).forEach((leaf, idx) => {
        if (!leaf.fadeOnly) leaf.el.setAttribute(PAGE_ENTRANCE_GROUP_ATTR, String(idx));
      });
      return () => {
        activeEntranceRoots.delete(root);
      };
    }

    root.removeAttribute(PAGE_ENTRANCE_PENDING_ATTR);

    if (!isActive) {
      disconnectObserver();
      clearTimer();
      resetVisit();
      clearEntranceAttributes(root, activeEntranceRoots, true);
      return undefined;
    }

    const activeDurationMs = reduced ? reducedDurationMs : fullDurationMs;
    const scheduleSettle = (totalDelayMs: number, durationMs: number) => {
      clearTimer();
      settleTimerRef.current = window.setTimeout(() => {
        settleTimerRef.current = null;
        settledVisitRef.current = true;
        disconnectObserver();
        if (pageRef.current) {
          clearEntranceAttributes(pageRef.current, activeEntranceRoots, false);
          pageRef.current.setAttribute(SETTLED_ATTR, 'true');
        }
      }, totalDelayMs + durationMs + ENTRANCE_SETTLE_BUFFER_MS);
    };

    const currentLeaves = collectEntranceLeaves(root, overlayHostSelector);
    const nowMs = typeof performance !== 'undefined' ? performance.now() : 0;
    const prevReplaced =
      enteredVisitRef.current &&
      !settledVisitRef.current &&
      currentLeaves.length > 0 &&
      trackedLeavesRef.current.length > 0 &&
      trackedLeavesRef.current.every((el) => !el.isConnected) &&
      nowMs - enteredAtRef.current <= TRANSIENT_REPLACE_WINDOW_MS;

    if (enteredVisitRef.current && !prevReplaced) {
      stripFadeFromGlassAncestors(root);
      currentLeaves.forEach((leaf) => {
        if (!seenLeavesRef.current.has(leaf.el)) {
          seenLeavesRef.current.add(leaf.el);
          trackedLeavesRef.current.push(leaf.el);
          markLateCrossfadeSurfaces(leaf.el);
        }
      });
      if (!settledVisitRef.current) {
        activeEntranceRoots.add(root);
        watchForLateGlass();
        if (settleTimerRef.current === null) scheduleSettle(maxDelayRef.current, activeDurationMs);
      }
      return () => {
        activeEntranceRoots.delete(root);
        disconnectObserver();
        clearTimer();
      };
    }

    clearEntranceAttributes(root, activeEntranceRoots, true);
    const freshLeaves = collectEntranceLeaves(root, overlayHostSelector);
    const stagger = computeVerticalStagger(
      freshLeaves,
      resolveViewportHeight(root),
      reduced ? 0 : fullMaxSpanMs,
      PAGE_ENTRANCE_ROW_TOLERANCE_PX,
      reduced ? 0 : fullRowStepMs,
    );

    enteredVisitRef.current = true;
    enteredAtRef.current = nowMs;
    settledVisitRef.current = false;
    trackedLeavesRef.current = [...stagger.animated.map((item) => item.el), ...stagger.belowFold];
    for (const el of stagger.belowFold) seenLeavesRef.current.add(el);

    root.removeAttribute('data-page-fade');
    root.setAttribute(ACTIVE_ATTR, 'true');
    root.setAttribute(MODE_ATTR, reduced ? 'lite' : 'full');
    activeEntranceRoots.add(root);

    applyStaggerAssignments(root, stagger.animated, seenLeavesRef.current, {
      reduced,
      tier0,
      durationMs: activeDurationMs,
    });
    const appliedMaxDelay = reduced ? 0 : stagger.maxDelayMs;
    maxDelayRef.current = appliedMaxDelay;
    watchForLateGlass();
    scheduleSettle(appliedMaxDelay, activeDurationMs);

    return () => {
      activeEntranceRoots.delete(root);
      disconnectObserver();
      clearTimer();
    };
    // `deps` is the caller's re-run list, forwarded like useEffect's own; the rule cannot see through the spread.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageRef, isActive, isHolding, isExiting, isReduced, isTier0, durationScale, sectionSelector, overlayHostSelector, exitingLayerSelector, ...deps]);

  return isHolding || (effectiveActive && !enteredVisitRef.current) ? { [PAGE_ENTRANCE_PENDING_ATTR]: 'true' } : {};
}

export { usePageEntranceCore as usePageEntrance };
