/**
 * pageSwitchCore.ts — Shared sequential page-switch hand-off engine in app-kit (UI-ENTER-4).
 *
 * Enforces zero overlap between outgoing and incoming pages on every frame:
 * 1. Exit: old page fades out opacity 1 -> 0 over 120ms (Tier 3 Full), 102ms (Tier 2 Balanced x0.85),
 *    or 80ms (Tier 1 Light / Tier 0 Reduced) with --transition-ease-overlay-exit, zero translate/lift,
 *    zero scale, blur-safe via [data-page-fade].
 * 2. Hold: while old page exits, new page stays hidden (data-page-switch-holding="true",
 *    data-page-entrance-pending="true", opacity 0, start transforms applied).
 * 3. Enter: within 1 frame after old page reaches opacity 0, old page hides/unmounts and
 *    new page runs its UI-ENTER-3 group entrance (0/90/180/270ms, 10px rise, 360ms; Tier 2 x0.85;
 *    Tier 1/0 180ms opacity only).
 * 4. Interruptibility: a rapid tap during exit or entrance cancels in-flight motion and
 *    continues/starts cleanly from live opacity with no queued animations or middle-page flash.
 */

import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from 'react';
import { PAGE_FADE_ATTR, tagPageFadeSurfaces } from './pageFadePartition';

export const PAGE_SWITCH_EXIT_MS = 120;
export const PAGE_SWITCH_EXIT_REDUCED_MS = 80;
export const PAGE_SWITCH_ENTER_SETTLE_MS = 670;
export const PAGE_SWITCH_ENTER_REDUCED_SETTLE_MS = 220;
export const PAGE_SWITCH_OPACITY_EPSILON = 0.02;

export const PAGE_SWITCH_HOLDING_ATTR = 'data-page-switch-holding';
export const PAGE_EXIT_FROM_OPACITY_VAR = '--page-exit-from-opacity';
export const PAGE_EXIT_DURATION_VAR = '--page-exit-duration';
export const PAGE_EXIT_SNAPSHOT_ATTR = 'data-page-exit-snapshot';
export const PAGE_EXIT_ANIM_NAME = 'pageSurfaceOut';

const EXIT_FINISH_SAFETY_CAP_MS = 48;
const FAKE_CLOCK_GUARD_SLACK_MS = 24;

let swipeCommittedKey: string | null = null;

/** Marks a page key as already slid off-screen by an interactive swipe-back so PageTransition skips the redundant exit fade. */
export function markSwipeBackCommitted(pageKey: string | null, expectedKey?: string): void {
  if (pageKey === null && expectedKey !== undefined && swipeCommittedKey !== expectedKey) return;
  swipeCommittedKey = pageKey;
}

export function isSwipeBackCommitted(pageKey: string): boolean {
  return swipeCommittedKey !== null && swipeCommittedKey === pageKey;
}

export const PAGE_SWITCH_PHASE = {
  IDLE: 'idle',
  EXITING: 'exiting',
  ENTERING: 'entering',
} as const;

export type PageSwitchPhase = (typeof PAGE_SWITCH_PHASE)[keyof typeof PAGE_SWITCH_PHASE];

export interface PageSwitchLayerState {
  /** True while this layer is the incoming page held invisible waiting for the old page to finish exiting. */
  holding: boolean;
  /** True while this layer is the outgoing page fading out to opacity 0. */
  exiting: boolean;
}

export const ACTIVE_PAGE_LAYER_STATE: PageSwitchLayerState = Object.freeze({
  holding: false,
  exiting: false,
});

export const HOLDING_PAGE_LAYER_STATE: PageSwitchLayerState = Object.freeze({
  holding: true,
  exiting: false,
});

export const EXITING_PAGE_LAYER_STATE: PageSwitchLayerState = Object.freeze({
  holding: false,
  exiting: true,
});

export const PageSwitchLayerContext = createContext<PageSwitchLayerState>(ACTIVE_PAGE_LAYER_STATE);

export function usePageSwitchLayer(): PageSwitchLayerState {
  return useContext(PageSwitchLayerContext);
}

/** Propagates an enclosing page switcher's holding/exiting state into nested switchers (e.g. ViewSwap). */
export function mergePageSwitchLayer(
  parent: PageSwitchLayerState,
  own: PageSwitchLayerState,
): PageSwitchLayerState {
  if (parent.exiting || own.exiting) return EXITING_PAGE_LAYER_STATE;
  if (parent.holding || own.holding) return HOLDING_PAGE_LAYER_STATE;
  return ACTIVE_PAGE_LAYER_STATE;
}

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
}

function clampOpacity(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.max(0, Math.min(1, value));
}

function readCumulativeOpacityWithin(el: Element, boundary: Element): number {
  if (typeof getComputedStyle !== 'function') return 1;
  let op = 1;
  for (let cur: Element | null = el; cur && cur !== boundary; cur = cur.parentElement) {
    const cs = getComputedStyle(cur);
    if (cs.display === 'none' || cs.visibility === 'hidden') return 0;
    const raw = parseFloat(cs.opacity);
    if (Number.isFinite(raw)) op *= raw;
  }
  return clampOpacity(op);
}

/**
 * Snapshots live computed opacities on entering/fading elements BEFORE entrance attributes are cleared,
 * so interrupting an in-flight entrance fades smoothly from current opacity without snapping to 1.
 */
export function snapshotExitOpacities(root: HTMLElement): void {
  if (typeof getComputedStyle !== 'function') return;
  const targets = root.querySelectorAll<HTMLElement>(
    '[data-page-entrance-fade], [data-page-fade], [data-page-entrance-group]',
  );
  const snapshots: Array<{ el: HTMLElement; opacity: number }> = [];
  for (const el of targets) {
    const raw = parseFloat(getComputedStyle(el).opacity);
    snapshots.push({ el, opacity: clampOpacity(raw) });
  }
  for (const { el, opacity } of snapshots) {
    el.style.setProperty(PAGE_EXIT_FROM_OPACITY_VAR, String(opacity));
    el.setAttribute(PAGE_EXIT_SNAPSHOT_ATTR, String(opacity));
  }
}

/**
 * Partitions an outgoing page layer into blur-safe `[data-page-fade]` surfaces and preserves each surface's
 * current live opacity as `--page-exit-from-opacity` (so rapid interrupts never flash back to 1).
 * Returns the maximum live opacity across all fade targets.
 */
export function prepareLayerExit(layer: HTMLElement, durationMs: number): number {
  tagPageFadeSurfaces(layer);

  const fadeTargets = Array.from(layer.querySelectorAll<HTMLElement>(`[${PAGE_FADE_ATTR}]`));
  // Batch style reads before writes to avoid interleaved read/write forced layout thrashing.
  const measured: Array<{ el: HTMLElement; liveOpacity: number }> = [];
  let maxOpacity = 0;

  for (const el of fadeTargets) {
    const ownSnap = el.getAttribute(PAGE_EXIT_SNAPSHOT_ATTR);
    let liveOpacity: number;
    if (ownSnap !== null) {
      liveOpacity = clampOpacity(parseFloat(ownSnap));
    } else {
      const ancestorSnapEl = el.closest<HTMLElement>(`[${PAGE_EXIT_SNAPSHOT_ATTR}]`);
      if (ancestorSnapEl && layer.contains(ancestorSnapEl)) {
        liveOpacity = clampOpacity(parseFloat(ancestorSnapEl.getAttribute(PAGE_EXIT_SNAPSHOT_ATTR) || '1'));
      } else {
        liveOpacity = readCumulativeOpacityWithin(el, layer);
      }
    }
    measured.push({ el, liveOpacity });
    if (liveOpacity > maxOpacity) maxOpacity = liveOpacity;
  }

  layer.style.setProperty(PAGE_EXIT_DURATION_VAR, `${durationMs}ms`);
  for (const { el, liveOpacity } of measured) {
    el.style.setProperty(PAGE_EXIT_FROM_OPACITY_VAR, String(liveOpacity));
  }

  // Remove temporary snapshot markers now that fade targets hold their exact start opacity.
  layer.querySelectorAll<HTMLElement>(`[${PAGE_EXIT_SNAPSHOT_ATTR}]`).forEach((el) => {
    el.removeAttribute(PAGE_EXIT_SNAPSHOT_ATTR);
    if (!el.hasAttribute(PAGE_FADE_ATTR)) {
      el.style.removeProperty(PAGE_EXIT_FROM_OPACITY_VAR);
    }
  });

  // Flush style so pageSurfaceOut attaches on the commit frame instead of waiting an extra frame.
  void layer.offsetWidth;

  return fadeTargets.length === 0 ? 0 : maxOpacity;
}

/** Clears inline exit CSS custom properties from a layer after exit completes or is cancelled. */
export function clearLayerExitStyles(layer: HTMLElement | null): void {
  if (!layer) return;
  layer.style.removeProperty(PAGE_EXIT_DURATION_VAR);
  layer.querySelectorAll<HTMLElement>(`[${PAGE_FADE_ATTR}], [${PAGE_EXIT_SNAPSHOT_ATTR}]`).forEach((el) => {
    el.style.removeProperty(PAGE_EXIT_FROM_OPACITY_VAR);
    el.removeAttribute(PAGE_EXIT_SNAPSHOT_ATTR);
  });
}

function getMaxRemainingExitMs(anims: Animation[], fallbackMs: number): number {
  let maxRem = 0;
  for (const anim of anims) {
    const ct = anim.effect?.getComputedTiming();
    const end = typeof ct?.endTime === 'number' && Number.isFinite(ct.endTime) ? ct.endTime : fallbackMs;
    const cur = typeof anim.currentTime === 'number' && Number.isFinite(anim.currentTime) ? anim.currentTime : 0;
    maxRem = Math.max(maxRem, Math.max(0, end - cur));
  }
  return maxRem;
}

function getRunningExitAnimations(layer: HTMLElement | null): Animation[] {
  if (!layer || typeof layer.getAnimations !== 'function') return [];
  return layer.getAnimations({ subtree: true }).filter((anim) => {
    const cssAnim = anim as CSSAnimation;
    return cssAnim.animationName === PAGE_EXIT_ANIM_NAME && anim.playState === 'running';
  });
}

/**
 * Waits for any still-running `pageSurfaceOut` CSS animations on the exiting layer to reach
 * opacity 0 so the old page never step-cuts while visible. Resolves immediately in jsdom or under
 * paused fake clocks where animations are not in `playState === 'running'`.
 */
export function waitForExitAnimationsToFinish(
  layer: HTMLElement | null,
  safetyCapMs = EXIT_FINISH_SAFETY_CAP_MS,
): Promise<void> {
  const running = getRunningExitAnimations(layer);
  if (running.length === 0) {
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(cap);
      resolve();
    };
    const cap = window.setTimeout(done, safetyCapMs);
    void Promise.allSettled(running.map((anim) => anim.finished)).then(done);
  });
}

export interface SequentialPageSwitchOptions {
  /** Whether to play the entrance on initial mount. Defaults to true. */
  animateInitial?: boolean;
  /** True for Tier 1 (Light) or Tier 0 (Reduced). Also checks prefers-reduced-motion. */
  isReduced?: boolean;
  /** True specifically for Tier 0 (Reduced); uses the same 80ms exit and 220ms settle as Tier 1. */
  isTier0?: boolean;
  /** Duration scale factor (1.0 on Tier 3, 0.85 on Tier 2). Defaults to 1. */
  durationScale?: number;
  /** Override exit duration in ms (defaults to 120ms Full, 102ms Balanced, 80ms Light/Reduced). */
  exitDurationMs?: number;
  /** Override enter settle duration in ms (defaults to 670ms Full, 570ms Balanced, 220ms Light/Reduced). */
  enterSettleMs?: number;
}

export interface SequentialPageSwitchResult<K extends string> {
  phase: PageSwitchPhase;
  /** Currently active visible page (entering/idle) or currently exiting page (exiting). */
  visibleKey: K;
  /** Outgoing page key during 'exiting' phase; null otherwise. */
  outgoingKey: K | null;
  /** Destination page key held during 'exiting' or active during 'entering'/'idle'. */
  targetKey: K;
  /** Effective exit duration in ms for the current motion mode. */
  exitDurationMs: number;
  /** Effective enter settle duration in ms for the current motion mode. */
  enterSettleMs: number;
  /** Monotonic sequence counter for the current exit phase. */
  exitSeq: number;
  /** Monotonic sequence counter for the current switch. */
  switchSeq: number;
}

interface InternalSwitchState<K extends string> {
  phase: PageSwitchPhase;
  visibleKey: K;
  outgoingKey: K | null;
  targetKey: K;
  exitSeq: number;
  switchSeq: number;
  interrupted: boolean;
}

/**
 * Coordinates a strict sequential page-switch hand-off (UI-ENTER-4):
 * old page exits to opacity 0 -> old page hides/unmounts -> new page enters.
 * Rapid taps during exit retarget `targetKey` without flashing any intermediate page;
 * rapid taps during entrance snapshot live opacity and fade out smoothly before entering the next page.
 */
export function useSequentialPageSwitch<K extends string>(
  activeKey: K,
  getOutgoingLayer: () => HTMLElement | null,
  options: SequentialPageSwitchOptions = {},
): SequentialPageSwitchResult<K> {
  const {
    animateInitial = true,
    isReduced = false,
    isTier0 = false,
    durationScale = 1,
    exitDurationMs: explicitExitMs,
    enterSettleMs: explicitEnterSettleMs,
  } = options;

  const effectiveReduced = isReduced || isTier0 || prefersReducedMotion();
  const safeScale = durationScale > 0 && Number.isFinite(durationScale) ? durationScale : 1;
  const exitDurationMs =
    explicitExitMs ??
    (effectiveReduced ? PAGE_SWITCH_EXIT_REDUCED_MS : Math.round(PAGE_SWITCH_EXIT_MS * safeScale));
  const enterSettleMs =
    explicitEnterSettleMs ??
    (effectiveReduced ? PAGE_SWITCH_ENTER_REDUCED_SETTLE_MS : Math.round(PAGE_SWITCH_ENTER_SETTLE_MS * safeScale));

  const [state, setState] = useState<InternalSwitchState<K>>(() => ({
    phase: animateInitial ? PAGE_SWITCH_PHASE.ENTERING : PAGE_SWITCH_PHASE.IDLE,
    visibleKey: activeKey,
    outgoingKey: null,
    targetKey: activeKey,
    exitSeq: 0,
    switchSeq: 0,
    interrupted: false,
  }));

  // Synchronously derive transition state during render so no intermediate frame paints the wrong layer.
  if (activeKey !== state.targetKey) {
    if (state.phase === PAGE_SWITCH_PHASE.EXITING) {
      if (activeKey === state.outgoingKey) {
        // User tapped back to the page currently fading out: cancel exit and enter it cleanly.
        setState({
          phase: PAGE_SWITCH_PHASE.ENTERING,
          visibleKey: activeKey,
          outgoingKey: null,
          targetKey: activeKey,
          exitSeq: state.exitSeq + 1,
          switchSeq: state.switchSeq + 1,
          interrupted: true,
        });
      } else {
        // Retarget destination while the current outgoing page continues fading smoothly to 0.
        // Keeping exitSeq unchanged avoids resetting the in-flight exit animation.
        setState({
          ...state,
          targetKey: activeKey,
          switchSeq: state.switchSeq + 1,
        });
      }
    } else if (isSwipeBackCommitted(state.visibleKey)) {
      // Outgoing page already slid off-screen via swipe-back: mount the previous route immediately with no blank exit hold.
      setState({
        phase: PAGE_SWITCH_PHASE.ENTERING,
        visibleKey: activeKey,
        outgoingKey: null,
        targetKey: activeKey,
        exitSeq: state.exitSeq + 1,
        switchSeq: state.switchSeq + 1,
        interrupted: false,
      });
    } else {
      // Transition from idle or mid-entrance -> start exiting the currently visible page.
      setState({
        phase: PAGE_SWITCH_PHASE.EXITING,
        visibleKey: state.visibleKey,
        outgoingKey: state.visibleKey,
        targetKey: activeKey,
        exitSeq: state.exitSeq + 1,
        switchSeq: state.switchSeq + 1,
        interrupted: state.phase === PAGE_SWITCH_PHASE.ENTERING,
      });
    }
  }

  const getOutgoingLayerRef: RefObject<() => HTMLElement | null> = useRef(getOutgoingLayer);
  getOutgoingLayerRef.current = getOutgoingLayer;
  const skipExitDelayRef = useRef(false);

  // Prepare outgoing layer fade surfaces before paint on every new exit sequence.
  useLayoutEffect(() => {
    skipExitDelayRef.current = false;
    if (state.phase !== PAGE_SWITCH_PHASE.EXITING) return;
    const layer = getOutgoingLayerRef.current();
    if (!layer) return;
    const maxLiveOpacity = prepareLayerExit(layer, exitDurationMs);
    if (state.interrupted && maxLiveOpacity <= PAGE_SWITCH_OPACITY_EPSILON) {
      skipExitDelayRef.current = true;
    }
  }, [state.phase, state.exitSeq, state.interrupted, exitDurationMs]);

  // Clean up exit inline vars when returning to entering/idle.
  useLayoutEffect(() => {
    if (state.phase === PAGE_SWITCH_PHASE.EXITING) return;
    clearLayerExitStyles(getOutgoingLayerRef.current());
  }, [state.phase, state.visibleKey, state.switchSeq]);

  // Exit timer: advance to 'entering' only once the outgoing page has reached opacity 0.
  useEffect(() => {
    if (state.phase !== PAGE_SWITCH_PHASE.EXITING) return undefined;
    let cancelled = false;
    const currentExitSeq = state.exitSeq;

    const advanceToEnter = () => {
      if (cancelled) return;
      const layer = getOutgoingLayerRef.current();
      clearLayerExitStyles(layer);
      setState((prev) => {
        if (prev.phase !== PAGE_SWITCH_PHASE.EXITING || prev.exitSeq !== currentExitSeq) return prev;
        return {
          ...prev,
          phase: PAGE_SWITCH_PHASE.ENTERING,
          visibleKey: prev.targetKey,
          outgoingKey: null,
          interrupted: false,
        };
      });
    };

    if (skipExitDelayRef.current) {
      advanceToEnter();
      return () => {
        cancelled = true;
      };
    }

    const startedAt = Date.now();
    const layerAtStart = getOutgoingLayerRef.current();
    const runningAtStart = getRunningExitAnimations(layerAtStart);
    let finishCapTimer: number | undefined;

    const completeFromAnimation = () => {
      if (cancelled) return;
      // Guard against paused fake clocks (e.g. Playwright page.clock.pauseAt) where CSS animations tick while JS time is frozen.
      if (Date.now() - startedAt < Math.max(0, exitDurationMs - FAKE_CLOCK_GUARD_SLACK_MS)) return;
      const stillRunning = getRunningExitAnimations(getOutgoingLayerRef.current());
      if (stillRunning.length > 0 && getMaxRemainingExitMs(stillRunning, exitDurationMs) > 2) return;
      window.clearTimeout(timer);
      window.clearTimeout(finishCapTimer);
      advanceToEnter();
    };

    if (runningAtStart.length > 0) {
      void Promise.allSettled(runningAtStart.map((anim) => anim.finished)).then(completeFromAnimation);
    }

    const onAnimationEnd = (e: AnimationEvent) => {
      if (e.animationName !== PAGE_EXIT_ANIM_NAME) return;
      completeFromAnimation();
    };
    layerAtStart?.addEventListener('animationend', onAnimationEnd);

    const timer = window.setTimeout(() => {
      if (cancelled) return;
      const layer = getOutgoingLayerRef.current();
      const running = getRunningExitAnimations(layer);
      if (running.length === 0) {
        advanceToEnter();
        return;
      }
      const remMs = getMaxRemainingExitMs(running, exitDurationMs);
      if (remMs <= 2) {
        advanceToEnter();
        return;
      }
      const waitMs = Math.min(Math.ceil(remMs) + 2, EXIT_FINISH_SAFETY_CAP_MS);
      finishCapTimer = window.setTimeout(advanceToEnter, waitMs);
      void waitForExitAnimationsToFinish(layer, waitMs).then(() => {
        window.clearTimeout(finishCapTimer);
        advanceToEnter();
      });
    }, exitDurationMs);

    return () => {
      cancelled = true;
      layerAtStart?.removeEventListener('animationend', onAnimationEnd);
      window.clearTimeout(timer);
      window.clearTimeout(finishCapTimer);
    };
  }, [state.phase, state.exitSeq, exitDurationMs]);

  // Enter settle timer: mark transition idle after UI-ENTER-3 entrance completes.
  useEffect(() => {
    if (state.phase !== PAGE_SWITCH_PHASE.ENTERING) return undefined;
    const currentSwitchSeq = state.switchSeq;
    const timer = window.setTimeout(() => {
      setState((prev) => {
        if (prev.phase !== PAGE_SWITCH_PHASE.ENTERING || prev.switchSeq !== currentSwitchSeq) return prev;
        return { ...prev, phase: PAGE_SWITCH_PHASE.IDLE, interrupted: false };
      });
    }, enterSettleMs);

    return () => window.clearTimeout(timer);
  }, [state.phase, state.visibleKey, state.switchSeq, enterSettleMs]);

  return {
    phase: state.phase,
    visibleKey: state.visibleKey,
    outgoingKey: state.outgoingKey,
    targetKey: state.targetKey,
    exitDurationMs,
    enterSettleMs,
    exitSeq: state.exitSeq,
    switchSeq: state.switchSeq,
  };
}

export type PageLayerRole = 'entering' | 'idle' | 'exiting' | 'holding' | 'exited';

export interface PageLayerSpec<Node = unknown> {
  pageKey: string;
  node: Node;
  role: PageLayerRole;
}

export const PAGE_LAYER_ANIM_CLASS: Record<PageLayerRole, string> = {
  entering: 'universal-page-enter transition-anim-page-entering',
  idle: 'universal-page-entered transition-anim-page-entered',
  exiting: 'universal-page-exit transition-anim-page-exiting',
  holding: 'universal-page-holding',
  exited: 'universal-page-exited transition-anim-page-exited',
};

export const PAGE_LAYER_CONTEXT: Record<PageLayerRole, PageSwitchLayerState> = {
  entering: ACTIVE_PAGE_LAYER_STATE,
  idle: ACTIVE_PAGE_LAYER_STATE,
  exiting: EXITING_PAGE_LAYER_STATE,
  holding: HOLDING_PAGE_LAYER_STATE,
  exited: ACTIVE_PAGE_LAYER_STATE,
};

export function resolveMultiPageLayerRole(
  pageKey: string,
  phase: PageSwitchPhase,
  visibleKey: string,
  outgoingKey: string | null,
  targetKey: string,
): PageLayerRole {
  if (phase === PAGE_SWITCH_PHASE.EXITING) {
    if (pageKey === outgoingKey) return 'exiting';
    if (pageKey === targetKey) return 'holding';
    return 'exited';
  }
  if (pageKey !== visibleKey) return 'exited';
  return phase === PAGE_SWITCH_PHASE.ENTERING ? 'entering' : 'idle';
}

export function resolveOutletLayers<Node>(input: {
  activePage: string;
  outlet: Node;
  phase: PageSwitchPhase;
  visibleKey: string;
  outgoingKey: string | null;
  targetKey: string;
  cachedOutlets: Record<string, Node>;
}): PageLayerSpec<Node | null>[] {
  const { activePage, outlet, phase, visibleKey, outgoingKey, targetKey, cachedOutlets } = input;
  if (phase === PAGE_SWITCH_PHASE.EXITING && outgoingKey !== null) {
    const out: PageLayerSpec<Node | null>[] = [
      { pageKey: outgoingKey, node: cachedOutlets[outgoingKey] ?? null, role: 'exiting' },
    ];
    if (targetKey !== outgoingKey) {
      out.push({
        pageKey: targetKey,
        node: targetKey === activePage ? outlet : cachedOutlets[targetKey] ?? null,
        role: 'holding',
      });
    }
    return out;
  }
  return [
    {
      pageKey: visibleKey,
      node: visibleKey === activePage ? outlet : cachedOutlets[visibleKey] ?? outlet,
      role: phase === PAGE_SWITCH_PHASE.ENTERING ? 'entering' : 'idle',
    },
  ];
}

export function syncPageOutletCache<Node>(
  prev: Record<string, Node>,
  activePage: string,
  outlet: Node,
  phase: PageSwitchPhase,
  visibleKey: string,
  outgoingKey: string | null,
): Record<string, Node> {
  if (phase !== PAGE_SWITCH_PHASE.EXITING) {
    return { [visibleKey]: visibleKey === activePage ? outlet : prev[visibleKey] ?? outlet };
  }
  const next: Record<string, Node> = { [activePage]: outlet };
  if (outgoingKey && outgoingKey !== activePage && prev[outgoingKey] !== undefined) {
    next[outgoingKey] = prev[outgoingKey];
  }
  if (visibleKey !== activePage && prev[visibleKey] !== undefined) {
    next[visibleKey] = prev[visibleKey];
  }
  return next;
}
