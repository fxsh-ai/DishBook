/**
 * themePreference — the viewer's light/dark choice (system, light or dark), kept in localStorage.
 *
 * The resolved theme lands on <html data-theme="light|dark">, on `color-scheme`, and on the
 * theme-color meta tag. Stylesheets key their palette off `data-theme` only, so "system" is
 * resolved here and followed live as the OS setting changes.
 *
 * app/index.html runs the same resolution inline before first paint (THEME_STORAGE_KEY must match).
 * A choice made in settings crossfades the whole page (canvas included) through a view transition;
 * without that API, or with reduced motion, the switch is instant.
 */
import { useSyncExternalStore } from 'react';

export type Theme = 'light' | 'dark';
export type ThemeChoice = 'system' | Theme;

export interface ThemeConfig {
  /** The choice used until the viewer picks one. */
  defaultChoice: ThemeChoice;
  /** The browser chrome color for each theme (the page background). */
  themeColors: Record<Theme, string>;
}

export const THEME_STORAGE_KEY = 'theme-choice';
export const THEME_CHOICES: readonly ThemeChoice[] = ['system', 'light', 'dark'];

const DARK_QUERY = '(prefers-color-scheme: dark)';
const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';
/** Long enough to read as a calm fade rather than a flash. */
export const THEME_FADE_MS = 700;
const FADE_STYLE_ID = 'theme-fade-style';
const FADE_CLASS = 'theme-switching';
// The crossfade does the fading, so per-element color transitions are held off until it ends (else text
// briefly vanishes as each element eases from the old palette on the new background).
const FADE_CSS = `::view-transition-old(root),::view-transition-new(root){animation-duration:${THEME_FADE_MS}ms;animation-timing-function:cubic-bezier(0.4,0,0.2,1)}.${FADE_CLASS} *,.${FADE_CLASS} *::before,.${FADE_CLASS} *::after{transition:none!important}`;

type ViewTransitionDocument = Document & { startViewTransition?: (update: () => void) => { finished?: Promise<void> } };

function isThemeChoice(value: unknown): value is ThemeChoice {
  return value === 'system' || value === 'light' || value === 'dark';
}

/** The theme a choice shows, given whether the OS currently prefers dark. */
export function resolveTheme(choice: ThemeChoice, systemPrefersDark: boolean): Theme {
  if (choice === 'system') return systemPrefersDark ? 'dark' : 'light';
  return choice;
}

let config: ThemeConfig | null = null;
let current: ThemeChoice = 'system';
const listeners = new Set<() => void>();

function requireConfig(): ThemeConfig {
  if (!config) throw new Error('themePreference: call startThemePreference() before using the theme.');
  return config;
}

function apply(): void {
  const { themeColors } = requireConfig();
  const theme = resolveTheme(current, window.matchMedia(DARK_QUERY).matches);
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.style.colorScheme = theme;
  document.querySelectorAll('meta[name="theme-color"]').forEach((meta) => meta.setAttribute('content', themeColors[theme]));
  document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', theme);
}

/** Reads the stored choice, applies it, and follows OS changes. Returns the disposer. */
export function startThemePreference(next: ThemeConfig): () => void {
  config = next;
  const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
  current = isThemeChoice(stored) ? stored : next.defaultChoice;
  apply();
  const media = window.matchMedia(DARK_QUERY);
  const onSystemChange = () => {
    if (current === 'system') applyWithFade();
  };
  media.addEventListener('change', onSystemChange);
  return () => {
    media.removeEventListener('change', onSystemChange);
    config = null;
  };
}

/** Applies the current choice through a slow crossfade when the browser can, else at once. */
function applyWithFade(): void {
  const doc = document as ViewTransitionDocument;
  const before = document.documentElement.dataset.theme;
  const next = resolveTheme(current, window.matchMedia(DARK_QUERY).matches);
  if (before === next || typeof doc.startViewTransition !== 'function' || window.matchMedia(REDUCED_MOTION_QUERY).matches) {
    apply();
    return;
  }
  if (!document.getElementById(FADE_STYLE_ID)) {
    const style = document.createElement('style');
    style.id = FADE_STYLE_ID;
    style.textContent = FADE_CSS;
    document.head.appendChild(style);
  }
  const root = document.documentElement;
  const transition = doc.startViewTransition(() => {
    root.classList.add(FADE_CLASS);
    apply();
  });
  const settle = () => root.classList.remove(FADE_CLASS);
  const finished = transition?.finished;
  if (finished === undefined) settle();
  else void finished.then(settle, settle);
}

/** Stores and applies a new choice. */
export function setThemeChoice(choice: ThemeChoice): void {
  requireConfig();
  current = choice;
  window.localStorage.setItem(THEME_STORAGE_KEY, choice);
  applyWithFade();
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The viewer's current choice and a setter, for a settings control. */
export function useThemeChoice(): [ThemeChoice, (choice: ThemeChoice) => void] {
  const choice = useSyncExternalStore(subscribe, () => current, () => current);
  return [choice, setThemeChoice];
}
