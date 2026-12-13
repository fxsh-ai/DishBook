import type { Page } from '@playwright/test';
import type { Box } from './renderedAudit';

export { measureBoxes, type Box } from './renderedAudit';

/**
 * Frame-capture engine for the motion audits. Every check asks the browser what it actually painted
 * (pixels, computed paint, live geometry), so it does not care how a surface was styled.
 */

export interface Surface {
  label: string;
  /** Viewport box clipped by every overflow-clipping ancestor. */
  box: Box;
  /** Product of the element's and all ancestors' opacity. */
  opacity: number;
  backdropFilter: string;
  /** Nearest ancestor that isolates backdrop sampling, and why (empty when none). */
  backdropRoot: string;
}

/**
 * Every painted translucent surface on screen inside `scope` (comma-separated roots). A surface carries
 * content or an edge; borderless, content-free gradients are fades and glows.
 */
export async function collectSurfaces(page: Page, scope: string): Promise<Surface[]> {
  return page.evaluate((roots) => {
    const alphaOf = (color: string) => {
      const parts = color.match(/rgba?\(([^)]+)\)/)?.[1].split(/[\s,/]+/).filter(Boolean) ?? [];
      return parts.length > 3 ? parseFloat(parts[3]) : 1;
    };
    const translucentFill = (cs: CSSStyleDeclaration, el: Element) => {
      const a = alphaOf(cs.backgroundColor);
      if (a > 0 && a < 1) return true;
      // The kit's Button paints its gradient fill on its own layer so enabled/disabled can crossfade.
      const fill = el.querySelector(':scope > [data-testid="button-fill"]');
      const image = fill && getComputedStyle(fill).opacity !== '0' ? getComputedStyle(fill).backgroundImage : cs.backgroundImage;
      return /gradient/.test(image) && /rgba\([^)]*,\s*0?\.\d+\)/.test(image);
    };
    const visibleBorder = (cs: CSSStyleDeclaration) => parseFloat(cs.borderTopWidth) > 0 && alphaOf(cs.borderTopColor) > 0;
    const interactive = (el: Element) =>
      el.matches('button, a[href], input, textarea, select, [role="button"], [role="tab"], [tabindex]');
    const label = (el: HTMLElement) => {
      // Phase classes (enter -> entered) change while a surface animates; they must not change its identity.
      const cls = String(el.className).trim().split(/\s+/)
        .filter((c) => c && !/^(universal|transition-anim)-|-(enter|entered|entering|exit|exiting|exited)$/.test(c)).slice(0, 3).join('.');
      const text = (el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 30);
      return `${el.tagName.toLowerCase()}${cls ? `.${cls}` : ''} "${text}"`;
    };

    const out: { label: string; box: { x: number; y: number; w: number; h: number }; opacity: number; backdropFilter: string; backdropRoot: string }[] = [];
    for (const el of Array.from(document.querySelectorAll<HTMLElement>(roots))) {
      const cs = getComputedStyle(el);
      if (cs.visibility !== 'visible' || !translucentFill(cs, el)) continue;
      if (!visibleBorder(cs) && !interactive(el) && !(el.textContent || '').trim()) continue;

      let { left, top, right, bottom } = el.getBoundingClientRect();
      let opacity = parseFloat(cs.opacity);
      let backdropRoot = '';
      for (let anc = el.parentElement; anc && anc !== document.documentElement; anc = anc.parentElement) {
        const acs = getComputedStyle(anc);
        opacity *= parseFloat(acs.opacity);
        if (!backdropRoot) {
          const why = [
            parseFloat(acs.opacity) < 1 && `opacity ${parseFloat(acs.opacity).toFixed(2)}`,
            acs.filter !== 'none' && `filter ${acs.filter}`,
            acs.backdropFilter !== 'none' && 'own backdrop-filter',
            (acs.maskImage || 'none') !== 'none' && 'mask',
            acs.mixBlendMode !== 'normal' && `mix-blend-mode ${acs.mixBlendMode}`,
          ].filter(Boolean);
          if (why.length) backdropRoot = `${label(anc as HTMLElement)} (${why.join(', ')})`;
        }
        if (acs.overflowX !== 'visible' || acs.overflowY !== 'visible' || acs.clipPath !== 'none') {
          const r = anc.getBoundingClientRect();
          left = Math.max(left, r.left); top = Math.max(top, r.top);
          right = Math.min(right, r.right); bottom = Math.min(bottom, r.bottom);
        }
      }
      left = Math.max(left, 0); top = Math.max(top, 0);
      right = Math.min(right, window.innerWidth); bottom = Math.min(bottom, window.innerHeight);
      if (right - left < 16 || bottom - top < 16 || opacity < 0.1) continue;
      out.push({ label: label(el), box: { x: left, y: top, w: right - left, h: bottom - top }, opacity, backdropFilter: cs.backdropFilter, backdropRoot });
    }
    return out;
  }, scope.split(',').map((s) => `${s.trim()} *`).join(', '));
}

export interface Frame<Probe = undefined> {
  t: number;
  png: Buffer;
  surfaces: Surface[];
  /** What `probe.run` read on this frame, for the frame times listed in `probe.at`. */
  probe?: Probe;
}

/** An extra page read taken on the exact DOM state of a screenshot, for the listed frame times only. */
export interface FrameProbe<Probe> {
  at: number[];
  run: (page: Page) => Promise<Probe>;
}

/**
 * Steps an animation deterministically and captures every frame.
 *
 * JS motion (requestAnimationFrame, timers, animation libraries) runs on Playwright's paused fake clock;
 * every CSS/WAAPI animation is paused and set to the same virtual time each step, including ones the
 * trigger creates. Requires `page.clock.install()` before navigation.
 */
export async function captureAnimation<Probe = undefined>(
  page: Page,
  scope: string,
  trigger: () => Promise<void>,
  { durationMs = 900, stepMs = 16, probe }: { durationMs?: number; stepMs?: number; probe?: FrameProbe<Probe> } = {},
): Promise<Frame<Probe>[]> {
  // The fake clock keeps flowing until paused, so aim a little ahead of "now".
  // Under parallel load the page can pass that mark before the pause lands; aim further ahead and retry.
  for (let lead = 50; ; lead *= 4) {
    const now = await page.evaluate(() => Date.now());
    try {
      await page.clock.pauseAt(now + lead);
      break;
    } catch (error) {
      if (lead > 5000 || !/fast-forward to the past/.test(String(error))) throw error;
    }
  }
  // A trigger may reload the page, so the stepper is also an init script, and the last step is kept in
  // sessionStorage: animations of the reloaded document count as born at that step.
  const installStepper = () => {
    const born = new WeakMap<Animation, number>();
    const stored = window.sessionStorage.getItem('e2e_previous_step');
    let previousStep: number | null = stored === null ? null : Number(stored);
    (window as unknown as { __stepAnimations: (t: number) => void }).__stepAnimations = (t: number) => {
      for (const a of document.getAnimations()) {
        // Animations running before capture keep their progress. Anything created since the previous step is
        // treated as born at that step, so how long the browser took to commit it does not shift its timeline.
        if (!born.has(a)) born.set(a, previousStep === null ? t - Number(a.currentTime ?? 0) : previousStep);
        a.pause();
        a.currentTime = t - (born.get(a) ?? t);
      }
      previousStep = t;
      window.sessionStorage.setItem('e2e_previous_step', String(t));
    };
  };
  await page.evaluate(() => window.sessionStorage.removeItem('e2e_previous_step'));
  await page.addInitScript(installStepper);
  await page.evaluate(installStepper);
  const stepTo = (t: number) =>
    page.evaluate((v) => (window as unknown as { __stepAnimations: (t: number) => void }).__stepAnimations(v), t);

  const frames: Frame<Probe>[] = [];
  // A framework can commit on its own real-time scheduler, so the DOM can change between the screenshot and
  // the surface read. A frame counts only when the surfaces read before and after the screenshot agree. An
  // animation that commit started after the step runs in real time, so each retry steps again to pause it.
  const snap = async (t: number) => {
    for (let attempt = 0; attempt < 5; attempt++) {
      if (attempt > 0) await stepTo(t);
      const before = await collectSurfaces(page, scope);
      const png = await page.screenshot();
      const probed = probe?.at.includes(t) ? await probe.run(page) : undefined;
      const after = await collectSurfaces(page, scope);
      if (JSON.stringify(before) === JSON.stringify(after)) {
        frames.push({ t, png, surfaces: after, probe: probed });
        return;
      }
    }
    throw new Error(`DOM kept changing while capturing frame t=${t}ms`);
  };

  await stepTo(0);
  await snap(0);
  await trigger();
  for (let t = stepMs; t <= durationMs; t += stepMs) {
    await page.clock.runFor(stepMs);
    await stepTo(t);
    await snap(t);
  }

  await page.evaluate(() => {
    for (const a of document.getAnimations()) {
      const end = a.effect?.getComputedTiming().endTime ?? Infinity;
      // play() on a finished animation rewinds it; finish() keeps its end state.
      if (end !== Infinity && Number(a.currentTime) >= Number(end)) a.finish();
      else a.play();
    }
  });
  await page.clock.resume();
  return frames;
}
