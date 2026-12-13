// vitest.setup.ts – global test setup
import '@testing-library/jest-dom/vitest';
import '@testing-library/jest-dom';
import { afterEach } from 'vitest';
if (typeof window !== 'undefined' && !window.ResizeObserver) {
  window.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof window.ResizeObserver;
}

if (typeof window !== 'undefined' && !window.AnimationEvent) {
  window.AnimationEvent = class AnimationEvent extends Event {} as unknown as typeof window.AnimationEvent;
  (globalThis as unknown as { AnimationEvent: typeof window.AnimationEvent }).AnimationEvent = window.AnimationEvent;
}

// Node 25 exposes a global localStorage that is unusable without --localstorage-file and shadows jsdom's.
// Install a working in-memory Storage when the global one lacks the Storage methods.
function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (key: string) => (data.has(String(key)) ? (data.get(String(key)) as string) : null),
    key: (index: number) => Array.from(data.keys())[index] ?? null,
    removeItem: (key: string) => {
      data.delete(String(key));
    },
    setItem: (key: string, value: string) => {
      data.set(String(key), String(value));
    },
  };
}
for (const name of ['localStorage', 'sessionStorage'] as const) {
  let usable: boolean;
  try {
    usable = typeof (globalThis as unknown as Record<string, Storage | undefined>)[name]?.getItem === 'function';
  } catch {
    usable = false;
  }
  if (!usable) {
    const storage = memoryStorage();
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: storage });
    if (typeof window !== 'undefined') Object.defineProperty(window, name, { configurable: true, writable: true, value: storage });
  }
}

// Each test starts with empty browser storage, so one test's guest data or session never leaks into the next.
afterEach(() => {
  if (typeof window === 'undefined') return;
  window.localStorage.clear();
  window.sessionStorage.clear();
});
