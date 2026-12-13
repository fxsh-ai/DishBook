/**
 * themePreference.test.ts — stored choice, default, live system following and the applied attributes.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveTheme, setThemeChoice, startThemePreference, THEME_STORAGE_KEY } from '../../lib/themePreference';

const COLORS = { light: '#F4EEE3', dark: '#1B1816' };

let systemDark = false;
let changeListeners: Array<() => void> = [];

function setSystem(dark: boolean) {
  systemDark = dark;
  changeListeners.forEach((listener) => listener());
}

beforeEach(() => {
  systemDark = false;
  changeListeners = [];
  window.localStorage.clear();
  document.head.innerHTML = '<meta name="theme-color" content="#000"><meta name="color-scheme" content="light">';
  vi.stubGlobal('matchMedia', (query: string) => ({
    get matches() {
      return query.includes('dark') && systemDark;
    },
    addEventListener: (_: string, fn: () => void) => changeListeners.push(fn),
    removeEventListener: (_: string, fn: () => void) => {
      changeListeners = changeListeners.filter((l) => l !== fn);
    },
  }));
});

let stop: (() => void) | null = null;
afterEach(() => {
  stop?.();
  stop = null;
  vi.unstubAllGlobals();
});

describe('resolveTheme', () => {
  it('follows the OS only for the system choice', () => {
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme('dark', false)).toBe('dark');
  });
});

describe('startThemePreference', () => {
  it('applies the default when nothing is stored', () => {
    stop = startThemePreference({ defaultChoice: 'dark', themeColors: COLORS });
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(document.documentElement).toHaveStyle({ colorScheme: 'dark' });
    expect(document.querySelector('meta[name="theme-color"]')?.getAttribute('content')).toBe(COLORS.dark);
    expect(document.querySelector('meta[name="color-scheme"]')?.getAttribute('content')).toBe('dark');
  });

  it('prefers a stored choice over the default and ignores junk', () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, 'light');
    stop = startThemePreference({ defaultChoice: 'dark', themeColors: COLORS });
    expect(document.documentElement.dataset.theme).toBe('light');
    stop();
    window.localStorage.setItem(THEME_STORAGE_KEY, 'purple');
    stop = startThemePreference({ defaultChoice: 'dark', themeColors: COLORS });
    expect(document.documentElement.dataset.theme).toBe('dark');
  });

  it('follows OS changes only while the choice is system', () => {
    stop = startThemePreference({ defaultChoice: 'system', themeColors: COLORS });
    expect(document.documentElement.dataset.theme).toBe('light');
    setSystem(true);
    expect(document.documentElement.dataset.theme).toBe('dark');
    setThemeChoice('light');
    setSystem(false);
    setSystem(true);
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
  });

  it('crossfades a new choice through a view transition when the browser has one', () => {
    const start = vi.fn((update: () => void) => update());
    Object.assign(document, { startViewTransition: start });
    try {
      stop = startThemePreference({ defaultChoice: 'dark', themeColors: COLORS });
      expect(start).not.toHaveBeenCalled();
      setThemeChoice('light');
      expect(start).toHaveBeenCalledTimes(1);
      expect(document.documentElement.dataset.theme).toBe('light');
      expect(document.getElementById('theme-fade-style')?.textContent).toContain('view-transition-new(root)');
      setThemeChoice('light');
      expect(start).toHaveBeenCalledTimes(1);
    } finally {
      delete (document as { startViewTransition?: unknown }).startViewTransition;
    }
  });

  it('stops following the OS once disposed', () => {
    stop = startThemePreference({ defaultChoice: 'system', themeColors: COLORS });
    stop();
    stop = null;
    expect(changeListeners).toHaveLength(0);
  });
});
