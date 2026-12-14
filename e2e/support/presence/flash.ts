import type { Page } from '@playwright/test';
import { PAGE_ENTRANCE_DURATION_MS, PAGE_ENTRANCE_REDUCED_DURATION_MS } from '../../../src/animations/pageEntranceCore';
import { PAGE_SWITCH_EXIT_MS, PAGE_SWITCH_EXIT_REDUCED_MS } from '../../../src/animations/pageSwitchCore';
import { observeUntilQuiet } from './explore';

/**
 * Flash recorder: samples every painted element once per animation frame while an action runs and
 * reports three kinds of flash that the presence recorder (which judges enters and exits) misses:
 *
 *   - flicker: an element that stays mounted jumps in opacity, background, text colour or position
 *     within one frame and jumps back within FLASH.revertMs. A smooth out-and-back (a press dip,
 *     a pulse) moves in small steps and is not a flicker.
 *   - blank-frame: the visible text in the viewport drops to almost nothing for a moment and comes
 *     back, i.e. the screen shows an empty frame between two states.
 *   - double-render: an element is painted and removed again within FLASH.transientMs, so the user
 *     sees a stray render (a fallback, a stale copy) for a frame or two.
 */
export const FLASH = {
  /** A jump only counts when the two frames are this close together; a sparser pair cannot tell a jump from a fast ease. */
  maxFrameGapMs: 34,
  revertMs: 300,
  transientMs: 200,
  opacity: 0.3,
  /** Largest per-channel RGBA difference (0-255, alpha scaled to 255). */
  colour: 48,
  positionPx: 8,
  /** Visible text below this fraction of the pre-action count is a blank frame. */
  blankFraction: 0.2,
  /** The text must come back to at least this fraction of the pre-action count. */
  recoverFraction: 0.5,
};

export type FlashDetector = 'flicker' | 'blank-frame' | 'double-render';

export interface FlashFinding {
  detector: FlashDetector;
  label: string;
  /** What jumped, e.g. "opacity 1.00 -> 0.00 -> 1.00 over 33ms". */
  detail: string;
}

interface FlashApi {
  start(): void;
  stop(): FlashFinding[];
}

declare global {
  interface Window { __flash: FlashApi }
}

const PAGE_SWITCH_TIMING = {
  exitMs: PAGE_SWITCH_EXIT_MS,
  exitReducedMs: PAGE_SWITCH_EXIT_REDUCED_MS,
  enterMs: PAGE_ENTRANCE_DURATION_MS,
  enterReducedMs: PAGE_ENTRANCE_REDUCED_DURATION_MS,
};

/** Installs `window.__flash` in every document the page loads; `within` selects every element the app paints. */
export async function installFlashRecorder(page: Page, within: string): Promise<void> {
  await page.addInitScript(({ T, D, scope }: { T: typeof FLASH; D: typeof PAGE_SWITCH_TIMING; scope: string }) => {
    type Frame = { t: number; o: number; bg: number[]; c: number[]; x: number; y: number };
    type Track = { label: string; frames: Frame[] };
    const ids = new WeakMap<Element, number>();
    let nextId = 1;
    const idOf = (el: Element) => { let id = ids.get(el); if (!id) { id = nextId++; ids.set(el, id); } return id; };

    let running = false;
    let tracks = new Map<number, Track>();
    let textCounts: { t: number; n: number; switching: boolean }[] = [];
    let baselineText = 0;
    let painted = new WeakSet<Element>();
    let added = new Map<Element, number>();
    let transients: FlashFinding[] = [];
    let observer: MutationObserver | null = null;

    const rgba = (v: string): number[] => {
      const m = v.match(/[\d.]+/g);
      if (!m) return [0, 0, 0, 0];
      const [r, g, b, a = '1'] = m;
      return [Number(r), Number(g), Number(b), Number(a) * 255];
    };
    const labelOf = (el: Element) => {
      const testId = el.getAttribute('data-testid');
      const text = (el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 30);
      const cls = typeof el.className === 'string' ? el.className.split(' ').filter(Boolean).slice(0, 2).join('.') : '';
      return `${el.tagName.toLowerCase()}${testId ? `[${testId}]` : cls ? `.${cls}` : ''}${text ? ` "${text}"` : ''}`;
    };
    const hasOwnText = (el: Element) => Array.from(el.childNodes).some((n) => n.nodeType === Node.TEXT_NODE && (n.textContent || '').trim().length > 0);

    /** Opacity through every ancestor, cached for one frame. */
    const effective = (el: Element | null, cache: Map<Element, number>): number => {
      if (!el || el === document.documentElement) return 1;
      const hit = cache.get(el);
      if (hit !== undefined) return hit;
      const cs = getComputedStyle(el);
      const own = cs.visibility === 'hidden' ? 0 : parseFloat(cs.opacity);
      const v = own * effective(el.parentElement, cache);
      cache.set(el, v);
      return v;
    };

    const PAGE_SWITCH_SELECTOR =
      '.universal-page-exit, .universal-page-enter, .universal-page-holding, [data-page-switch-holding="true"], [data-page-entrance-active="true"], [data-page-entrance-pending="true"]';

    const parseCssMs = (raw: string): number | null => {
      const v = raw.trim();
      if (!v) return null;
      const num = parseFloat(v);
      if (!Number.isFinite(num) || num <= 0) return null;
      return v.endsWith('ms') ? num : v.endsWith('s') ? num * 1000 : num;
    };

    const pageSwitchBudgetMs = (): number => {
      const reduced = Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
      const cs = getComputedStyle(document.documentElement);
      const exitMs = parseCssMs(cs.getPropertyValue('--page-switch-exit-duration'))
        ?? (reduced ? D.exitReducedMs : D.exitMs);
      const tokenEnterMs = parseCssMs(cs.getPropertyValue('--page-fade-in-duration'))
        ?? parseCssMs(cs.getPropertyValue('--page-switch-enter-duration'));
      const enterMs = reduced
        ? (tokenEnterMs ?? D.enterReducedMs)
        : Math.max(tokenEnterMs ?? 0, D.enterMs);
      return exitMs + enterMs;
    };

    const sample = () => {
      const t = performance.now();
      const cache = new Map<Element, number>();
      const switching = document.querySelector(PAGE_SWITCH_SELECTOR) !== null;
      let text = 0;
      for (const el of Array.from(document.querySelectorAll(scope))) {
        if (el instanceof SVGElement && !(el instanceof SVGSVGElement)) continue;
        const r = el.getBoundingClientRect();
        if (r.width < 2 || r.height < 2 || r.bottom <= 0 || r.top >= innerHeight || r.right <= 0 || r.left >= innerWidth) continue;
        const cs = getComputedStyle(el);
        const ownText = hasOwnText(el);
        const bg = rgba(cs.backgroundColor);
        const paints = ownText || bg[3] > 8 || cs.backgroundImage !== 'none' || /^(IMG|SVG|CANVAS|INPUT|TEXTAREA|VIDEO)$/i.test(el.tagName);
        if (!paints) continue;
        const o = effective(el, cache);
        if (o > 0.1) painted.add(el);
        if (ownText && o > 0.15) text++;
        const id = idOf(el);
        let track = tracks.get(id);
        if (!track) { track = { label: labelOf(el), frames: [] }; tracks.set(id, track); }
        track.frames.push({ t, o, bg, c: ownText ? rgba(cs.color) : [0, 0, 0, 0], x: r.left, y: r.top });
      }
      textCounts.push({ t, n: text, switching });
    };

    const loop = () => {
      if (!running) return;
      sample();
      requestAnimationFrame(loop);
    };

    const dist = (a: number[], b: number[]) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));

    /** Finds a one-frame jump away from a value and a one-frame jump back to it within revertMs. */
    const flickers = (track: Track): FlashFinding[] => {
      const out: FlashFinding[] = [];
      const f = track.frames;
      // Colour and position only matter while the element can be seen; frames where it is
      // (nearly) transparent are left out of those channels instead of being read as a jump.
      const seen = (x: Frame) => x.o > T.opacity;
      const always = () => true;
      const channels: [string, (x: Frame) => number[], number, (x: Frame) => string, (x: Frame) => boolean][] = [
        ['opacity', (x) => [x.o], T.opacity, (x) => x.o.toFixed(2), always],
        ['background', (x) => x.bg, T.colour, (x) => `rgba(${x.bg.map((v, i) => (i === 3 ? (v / 255).toFixed(2) : Math.round(v))).join(',')})`, seen],
        ['colour', (x) => x.c, T.colour, (x) => `rgba(${x.c.map((v, i) => (i === 3 ? (v / 255).toFixed(2) : Math.round(v))).join(',')})`, seen],
        ['position', (x) => [x.x, x.y], T.positionPx, (x) => `${Math.round(x.x)},${Math.round(x.y)}`, seen],
      ];
      for (const [name, value, threshold, show, counts] of channels) {
        for (let i = 1; i < f.length; i++) {
          if (f[i].t - f[i - 1].t > T.maxFrameGapMs || !counts(f[i]) || !counts(f[i - 1])) continue;
          const before = value(f[i - 1]);
          if (dist(value(f[i]), before) < threshold) continue;
          for (let j = i + 1; j < f.length && f[j].t - f[i].t <= T.revertMs; j++) {
            if (f[j].t - f[j - 1].t > T.maxFrameGapMs || !counts(f[j]) || !counts(f[j - 1])) break;
            const back = dist(value(f[j]), before) < threshold / 4;
            const stepped = dist(value(f[j]), value(f[j - 1])) >= threshold;
            if (back && stepped) {
              out.push({ detector: 'flicker', label: track.label, detail: `${name} ${show(f[i - 1])} -> ${show(f[i])} -> ${show(f[j])} over ${Math.round(f[j].t - f[i].t)}ms` });
              return out;
            }
            if (back) break;
          }
        }
      }
      return out;
    };

    const blankFrames = (): FlashFinding[] => {
      if (baselineText < 3) return [];
      const maxSwitchBlankMs = pageSwitchBudgetMs();
      let i = 0;
      while (i < textCounts.length) {
        if (textCounts[i].n > baselineText * T.blankFraction) {
          i++;
          continue;
        }
        let j = i + 1;
        let allSwitching = textCounts[i].switching;
        while (j < textCounts.length && textCounts[j].n < baselineText * T.recoverFraction) {
          allSwitching = allSwitching && textCounts[j].switching;
          j++;
        }
        if (j >= textCounts.length) return [];
        const recovered = textCounts[j];
        const durationMs = recovered.t - textCounts[i].t;
        if (allSwitching && durationMs <= maxSwitchBlankMs) {
          i = j + 1;
          continue;
        }
        return [{
          detector: 'blank-frame',
          label: 'viewport',
          detail: `visible text ${baselineText} -> ${textCounts[i].n} at ${Math.round(textCounts[i].t - textCounts[0].t)}ms -> ${recovered.n} at ${Math.round(recovered.t - textCounts[0].t)}ms (${Math.round(durationMs)}ms)`,
        }];
      }
      return [];
    };

    window.__flash = {
      start() {
        tracks = new Map();
        textCounts = [];
        painted = new WeakSet();
        added = new Map();
        transients = [];
        sample();
        baselineText = textCounts[0]?.n ?? 0;
        observer = new MutationObserver((records) => {
          const now = performance.now();
          for (const rec of records) {
            rec.addedNodes.forEach((n) => { if (n instanceof Element) added.set(n, now); });
            rec.removedNodes.forEach((n) => {
              if (!(n instanceof Element) || n.isConnected) return;
              const at = added.get(n);
              if (at === undefined || now - at > T.transientMs) return;
              const shown = painted.has(n) || Array.from(n.querySelectorAll('*')).some((d) => painted.has(d));
              if (shown) transients.push({ detector: 'double-render', label: labelOf(n), detail: `painted, then removed ${Math.round(now - at)}ms after it was added` });
            });
          }
        });
        observer.observe(document.body, { childList: true, subtree: true });
        running = true;
        requestAnimationFrame(loop);
      },
      stop() {
        running = false;
        observer?.disconnect();
        observer = null;
        const out = [...transients, ...blankFrames()];
        for (const track of tracks.values()) out.push(...flickers(track));
        return out;
      },
    };
  }, { T: FLASH, D: PAGE_SWITCH_TIMING, scope: within });
}

/** Runs `action` with the flash recorder on, for the same fixed window the presence recorder uses. */
export async function recordFlashes(page: Page, action: () => Promise<void>): Promise<FlashFinding[]> {
  await page.evaluate(() => window.__flash.start());
  await action();
  await observeUntilQuiet(page);
  return page.evaluate(() => window.__flash.stop());
}
