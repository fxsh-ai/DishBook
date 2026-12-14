/**
 * hookTeardown.test.tsx: every shared hook releases what it allocates when its component unmounts, under StrictMode.
 *
 * craftsmanship.test.ts checks teardown statically; this proves it at runtime. A tracker wraps timers, intervals,
 * animation frames, event listeners and observers; each CONFIG case renders a component using a hook (StrictMode
 * mounts, cleans up and mounts again), drives it into a state that allocates, unmounts, and must leave nothing
 * pending: a timer neither fired nor cleared, a listener added and never removed, an observer never disconnected.
 *
 * Per-app edits: change only the CONFIG block below (add one case per hook that allocates).
 */
import { StrictMode, useRef, useState, type ReactElement } from 'react';
import { act, render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useEntranceSettled } from '../../hooks/useEntranceSettled';
import { useSegmentedDrag } from '../../hooks/useSegmentedDrag';
import { useSwipeToDismiss } from '../../hooks/useSwipeToDismiss';
import { useSheetDragDismiss } from '../../hooks/useSheetDragDismiss';
import { useSwipeBack } from '../../hooks/useSwipeBack';
import { useScrollEdgeFade } from '../../hooks/useScrollEdgeFade';
import { useSwapLayers } from '../../hooks/useSwapLayers';

// ---------------------------------------------------------------- CONFIG (edit per app)
interface TeardownCase {
  hook: string;
  /** Renders a component using the hook; `drive` (optional) pushes it into an allocating state before unmount. */
  render: () => { ui: ReactElement; drive?: (rerender: (ui: ReactElement) => void) => void };
}

function SwipeHost() {
  const ref = useRef<HTMLDivElement>(null);
  useSwipeToDismiss(ref, () => undefined);
  return <div ref={ref} />;
}
function SheetDragHost() {
  const ref = useRef<HTMLDivElement>(null);
  const handlers = useSheetDragDismiss({ enabled: true, expandable: true, panelRef: ref, onDismiss: () => undefined });
  return <div ref={ref} {...handlers} />;
}
function SwipeBackHost() {
  const ref = useRef<HTMLDivElement>(null);
  useSwipeBack({ surfaceRef: ref, enabled: true, onBack: () => undefined, pageKey: 'a' });
  return <div ref={ref} />;
}
function EdgeFadeHost() {
  const ref = useScrollEdgeFade();
  return <div ref={ref} />;
}
function SwapHost({ value }: { value: string }) {
  useSwapLayers(value);
  return null;
}
function SettledHost() {
  useEntranceSettled();
  return null;
}
function DragHost() {
  const [value, setValue] = useState('a');
  useSegmentedDrag({ options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }], value, onChange: setValue });
  return null;
}

const CASES: TeardownCase[] = [
  { hook: 'useEntranceSettled', render: () => ({ ui: <SettledHost /> }) },
  { hook: 'useSegmentedDrag', render: () => ({ ui: <DragHost /> }) },
  { hook: 'useSwipeToDismiss', render: () => ({ ui: <SwipeHost /> }) },
  { hook: 'useSheetDragDismiss', render: () => ({ ui: <SheetDragHost /> }) },
  { hook: 'useSwipeBack', render: () => ({ ui: <SwipeBackHost /> }) },
  { hook: 'useScrollEdgeFade', render: () => ({ ui: <EdgeFadeHost /> }) },
  { hook: 'useSwapLayers', render: () => ({ ui: <SwapHost value="a" />, drive: (rr) => rr(<SwapHost value="b" />) }) },
];
// ----------------------------------------------------------------

type Restore = () => void;
/** React's own once-per-document listener; not owned by any hook. */
const REACT_DOCUMENT_EVENTS = new Set(['true:selectionchange']);

/** Wraps the allocation APIs; `leaks()` lists everything still held. Call `restore()` when done. */
export function trackAllocations(ignoreTarget?: EventTarget): { leaks: () => string[]; restore: Restore } {
  const restores: Restore[] = [];
  const timers = new Map<unknown, string>();
  const listeners = new Map<string, { target: object; type: string; label: string }>();
  const observers = new Set<{ name: string; live: boolean }>();
  const w = window as unknown as Record<string, unknown>;

  const patch = (obj: Record<string, unknown>, key: string, make: (orig: (...a: unknown[]) => unknown) => (...a: unknown[]) => unknown) => {
    const orig = obj[key] as (...a: unknown[]) => unknown;
    obj[key] = make(orig);
    restores.push(() => {
      obj[key] = orig;
    });
  };

  for (const [setKey, clearKey] of [['setTimeout', 'clearTimeout'], ['setInterval', 'clearInterval'], ['requestAnimationFrame', 'cancelAnimationFrame']] as const) {
    const once = setKey !== 'setInterval';
    patch(w, setKey, (orig) => function (this: unknown, cb: unknown, ...rest: unknown[]) {
      const handle: { id?: unknown } = {};
      const wrapped = (...args: unknown[]) => {
        if (once) timers.delete(handle.id);
        return typeof cb === 'function' ? (cb as (...a: unknown[]) => unknown)(...args) : undefined;
      };
      handle.id = orig.call(this, wrapped, ...rest);
      timers.set(handle.id, setKey);
      return handle.id;
    });
    patch(w, clearKey, (orig) => function (this: unknown, id: unknown) {
      timers.delete(id);
      return orig.call(this, id);
    });
  }

  const ids = new WeakMap<object, number>();
  let next = 0;
  const idOf = (o: object) => {
    if (!ids.has(o)) ids.set(o, next++);
    return ids.get(o);
  };
  const keyOf = (target: object, type: string, fn: unknown, opts: unknown) => {
    const capture = typeof opts === 'boolean' ? opts : Boolean((opts as { capture?: boolean } | undefined)?.capture);
    return `${idOf(target)}:${type}:${typeof fn === 'object' || typeof fn === 'function' ? idOf(fn as object) : 'x'}:${capture}`;
  };
  // vitest copies window's methods onto the global object, so the global's own copies are patched as well.
  const targets = [EventTarget.prototype as unknown as Record<string, unknown>];
  if (Object.prototype.hasOwnProperty.call(w, 'addEventListener')) targets.push(w);
  for (const t of targets) {
    patch(t, 'addEventListener', (orig) => function (this: object, type: unknown, fn: unknown, opts: unknown) {
      const self = this ?? window;
      if (fn) listeners.set(keyOf(self, String(type), fn, opts), { target: self, type: String(type), label: `${(self as { nodeName?: string }).nodeName ?? 'window'} "${String(type)}" listener` });
      return orig.call(self, type, fn, opts);
    });
    patch(t, 'removeEventListener', (orig) => function (this: object, type: unknown, fn: unknown, opts: unknown) {
      const self = this ?? window;
      if (fn) listeners.delete(keyOf(self, String(type), fn, opts));
      return orig.call(self, type, fn, opts);
    });
  }

  for (const name of ['ResizeObserver', 'MutationObserver', 'IntersectionObserver']) {
    const Orig = w[name] as (new (...a: unknown[]) => { disconnect?: () => void; observe?: (...a: unknown[]) => void }) | undefined;
    class Tracked {
      private inner: { disconnect?: () => void; observe?: (...a: unknown[]) => void } | null;
      private rec = { name, live: false };
      constructor(...args: unknown[]) {
        this.inner = Orig ? new Orig(...args) : null;
        observers.add(this.rec);
      }
      observe(...args: unknown[]) {
        this.rec.live = true;
        this.inner?.observe?.(...args);
      }
      unobserve() {}
      takeRecords() {
        return [];
      }
      disconnect() {
        this.rec.live = false;
        this.inner?.disconnect?.();
      }
    }
    w[name] = Tracked;
    restores.push(() => {
      w[name] = Orig;
    });
  }

  return {
    leaks: () => [
      ...[...timers.values()].map((kind) => `pending ${kind}`),
      ...[...listeners.values()].filter((l) => l.target !== ignoreTarget && !REACT_DOCUMENT_EVENTS.has(`${l.target === document}:${l.type}`)).map((l) => l.label),
      ...[...observers].filter((o) => o.live).map((o) => `connected ${o.name}`),
    ],
    restore: () => restores.reverse().forEach((r) => r()),
  };
}

/** Renders, drives, unmounts under StrictMode; returns what is still held. */
export function leaksAfterUnmount(make: TeardownCase['render']): string[] {
  // React attaches its own delegated listeners to the root container; those belong to React, not the hook.
  const container = document.body.appendChild(document.createElement('div'));
  const tracker = trackAllocations(container);
  try {
    const { ui, drive } = make();
    const view = render(<StrictMode>{ui}</StrictMode>, { container });
    if (drive) act(() => drive((next) => view.rerender(<StrictMode>{next}</StrictMode>)));
    view.unmount();
    return tracker.leaks();
  } finally {
    tracker.restore();
    container.remove();
  }
}

describe('Hook teardown: shared hooks release everything on unmount', () => {
  it.each(CASES.map((c) => [c.hook, c] as const))('%s leaves no timer, listener or observer behind', (_hook, c) => {
    expect(leaksAfterUnmount(c.render)).toEqual([]);
  });
});

describe('Hook teardown: tracker fails on leaky hooks (test-the-tests)', () => {
  function LeakyTimer() {
    useState(() => window.setTimeout(() => undefined, 10_000));
    return null;
  }
  function LeakyListener() {
    useState(() => window.addEventListener('resize', () => undefined));
    return null;
  }
  function LeakyObserver() {
    const ref = useRef<HTMLDivElement>(null);
    useState(() => new ResizeObserver(() => undefined).observe(document.body));
    return <div ref={ref} />;
  }
  function Clean() {
    useState(() => {
      const id = window.setTimeout(() => undefined, 10_000);
      window.clearTimeout(id);
      const fn = () => undefined;
      window.addEventListener('resize', fn);
      window.removeEventListener('resize', fn);
      const ro = new ResizeObserver(() => undefined);
      ro.observe(document.body);
      ro.disconnect();
    });
    return null;
  }

  it('flags a pending timer, a kept listener and a connected observer', () => {
    expect(leaksAfterUnmount(() => ({ ui: <LeakyTimer /> }))).toContain('pending setTimeout');
    expect(leaksAfterUnmount(() => ({ ui: <LeakyListener /> }))).toEqual(expect.arrayContaining([expect.stringContaining('"resize" listener')]));
    expect(leaksAfterUnmount(() => ({ ui: <LeakyObserver /> }))).toContain('connected ResizeObserver');
  });

  it('passes allocations that are released, and restores the patched APIs', () => {
    const { setTimeout: st, ResizeObserver: RO } = window;
    const add = EventTarget.prototype.addEventListener;
    expect(leaksAfterUnmount(() => ({ ui: <Clean /> }))).toEqual([]);
    expect(window.setTimeout).toBe(st);
    expect(window.ResizeObserver).toBe(RO);
    expect(EventTarget.prototype.addEventListener).toBe(add);
  });
});
