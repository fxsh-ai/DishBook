/**
 * useSwapLayers.ts
 *
 * Core presence primitive for ALL simultaneous content swaps.
 *
 * Problem it solves: React unmounts removed content synchronously, so the
 * outgoing element never gets a chance to fade out — it just vanishes.
 * This hook snapshots each outgoing value into an exiting list and keeps it
 * mounted until its fade-out completes, so old content visibly dissolves
 * while the incoming content fades in + pans up simultaneously.
 *
 * Rules:
 * - Exiting layers render in fixed reconciliation slots with the SAME key
 *   the incoming layer used, so React reuses the DOM subtree (scroll offsets
 *   and focus survive the handoff instead of remounting from zero).
 * - Every swap gets a unique generation id for bookkeeping.
 * - Rapid successive swaps accumulate bounded exiting layers (cap 4);
 *   each retires on its own fade-out schedule.
 * - Swapping back to a value that is still exiting cancels its exit
 *   (it becomes current again) instead of rendering it twice.
 */

import { useState, useRef, useEffect, useCallback } from 'react';
import { CHANGE_TRANSITION } from '../animations/changeTransition';

export interface ExitingLayer<T> {
  /** Unique generation id for bookkeeping. */
  id: number;
  value: T;
  /** Timestamp (same clock as Date.now) when the layer started exiting. */
  bornAt: number;
}

/** Maximum concurrent exiting layers (bounds DOM retention on flurries). */
export const MAX_EXITING_LAYERS = 4;

export interface UseSwapLayersOptions {
  /** Called synchronously when a swap is detected (before layers update). */
  onBeforeSwap?: () => void;
}

export interface UseSwapLayersResult<T> {
  current: T;
  exiting: ExitingLayer<T>[];
  /** Remove an exiting layer manually (timers retire them automatically). */
  retire: (id: number) => void;
}

/** Milliseconds until a layer's exit fade completes, from now. */
function expiryRemainingMs(layer: { bornAt: number }, now: number): number {
  return layer.bornAt + CHANGE_TRANSITION.ELEMENT_EXIT_MS - now;
}

/** Soonest expiry across layers (the next retirement to schedule). */
function soonestExpiryMs<T extends { bornAt: number }>(layers: T[], now: number): number {
  let soonest = Number.POSITIVE_INFINITY;
  for (const layer of layers) {
    const remaining = expiryRemainingMs(layer, now);
    if (remaining < soonest) soonest = remaining;
  }
  return soonest;
}

/** Drop layers whose exit fade has completed as of now. */
function dropExpiredLayers<T extends { bornAt: number }>(layers: T[], now: number): T[] {
  return layers.filter((layer) => expiryRemainingMs(layer, now) > 0);
}

export function useSwapLayers<T>(
  value: T,
  options: UseSwapLayersOptions = {}
): UseSwapLayersResult<T> {
  const { onBeforeSwap } = options;
  const [current, setCurrent] = useState<T>(value);
  const [exiting, setExiting] = useState<ExitingLayer<T>[]>([]);
  const idRef = useRef(0);
  const onBeforeSwapRef = useRef(onBeforeSwap);
  onBeforeSwapRef.current = onBeforeSwap;

  // Derive both layers synchronously during render so outgoing + incoming
  // coexist in the same commit (frame 0) — never a flash of one or none.
  if (!Object.is(value, current)) {
    onBeforeSwapRef.current?.();
    const previous = current;
    setExiting((prev) =>
      [
        // Swapping back to a still-exiting value cancels its exit.
        ...prev.filter((layer) => !Object.is(layer.value, value)),
        { id: nextLayerId(idRef), value: previous, bornAt: Date.now() },
      ].slice(-MAX_EXITING_LAYERS)
    );
    setCurrent(value);
  }

  // Retire each exiting layer on its own fade-out clock. A single effect
  // always targets the soonest expiry and re-arms, so rapid swaps never
  // cut a sibling's fade short and timers never pile up.
  useExpireLayers(exiting, setExiting);

  const retire = useCallback((id: number) => {
    setExiting((prev) => prev.filter((layer) => layer.id !== id));
  }, []);

  return { current, exiting, retire };
}

/** Monotonic generation ids (StrictMode-safe: skips are harmless). */
function nextLayerId(idRef: React.MutableRefObject<number>): number {
  idRef.current += 1;
  return idRef.current;
}

/**
 * Shared expiry clock for exiting-layer lists. Retires each layer
 * ELEMENT_EXIT_MS after its bornAt timestamp, soonest first.
 */
export function useExpireLayers<T extends { bornAt: number }>(
  exiting: T[],
  setExiting: React.Dispatch<React.SetStateAction<T[]>>
): void {
  useEffect(() => {
    if (exiting.length === 0) return;
    const waitMs = Math.max(0, soonestExpiryMs(exiting, Date.now()));
    const timer = setTimeout(() => {
      setExiting((prev) => dropExpiredLayers(prev, Date.now()));
    }, waitMs);
    return () => clearTimeout(timer);
  }, [exiting, setExiting]);
}
