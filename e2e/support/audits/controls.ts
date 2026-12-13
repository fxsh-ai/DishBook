import type { Locator, Page } from '@playwright/test';
import type { PressModel } from '../appConfig';

/**
 * Control-state audits: the press model (scale while held) and the disabled crossfade.
 */

interface Pressed { label: string; transform: string; glowAnimations: number; transition: string }

/**
 * Holds the pointer down on every reachable pressable control of the open view and reads it while held.
 * Each press is released off the control, so the click is cancelled and the view never navigates.
 */
async function pressEach(page: Page, press: PressModel): Promise<Pressed[]> {
  const ids = await page.evaluate(({ sel, excl }) => {
    const out: string[] = [];
    document.querySelectorAll<HTMLElement>(sel).forEach((el, i) => {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      if (r.width < 8 || r.height < 8 || cs.visibility === 'hidden' || cs.display === 'none') return;
      if (r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) return;
      if ((el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true') return;
      if (el.matches(excl) || el.closest(excl)) return;
      // Only what a finger can reach is measured: a control under a sheet cannot be pressed.
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      if (!hit || !(el === hit || el.contains(hit))) return;
      el.setAttribute('data-press-probe', String(i));
      out.push(String(i));
    });
    return out;
  }, { sel: press.selector, excl: press.exclude });

  const results: Pressed[] = [];
  for (const id of ids) {
    const el = page.locator(`[data-press-probe="${id}"]`);
    // An earlier release can move a control away (it drags a swipeable banner off screen), so once it stops
    // moving, reach is checked again at the box that is pressed.
    const box = await el
      .evaluate(async (node) => {
        let last = '';
        for (let stable = 0, frames = 0; stable < 3 && frames < 90; frames++) {
          await new Promise((resolve) => requestAnimationFrame(resolve));
          const r = node.getBoundingClientRect();
          const key = `${r.x},${r.y},${r.width},${r.height}`;
          stable = key === last ? stable + 1 : 0;
          last = key;
        }
        if (!node.isConnected) return null;
        const r = node.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return hit && (node === hit || node.contains(hit)) ? { x: r.x, y: r.y, width: r.width, height: r.height } : null;
      }, undefined, { timeout: 1500 })
      .catch(() => null);
    if (!box) continue;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    const sample = await el.evaluate(async (node, glowSource) => {
      const glowName = new RegExp(glowSource, 'i');
      // Reading the style starts the :active transition; wait for it to finish before sampling.
      void getComputedStyle(node).transform;
      await Promise.allSettled(node.getAnimations().filter((a) => a instanceof CSSTransition).map((a) => a.finished));
      const glow = document.getAnimations().filter((a) => {
        const effect = a.effect as KeyframeEffect | null;
        return effect?.target === node && !!effect.pseudoElement && glowName.test((a as CSSAnimation).animationName ?? '');
      }).length;
      return {
        label: node.getAttribute('aria-label') || node.textContent?.trim().slice(0, 24) || node.tagName,
        transform: getComputedStyle(node).transform,
        transition: `${getComputedStyle(node).transitionProperty} ${getComputedStyle(node).transitionDuration}`,
        glowAnimations: glow,
      };
    }, press.glowAnimation.source);
    await page.mouse.move(2, 2);
    await page.mouse.up();
    results.push(sample);
  }
  return results;
}

/** One press model: while held, every pressable is scale(press.scale) with no translate or skew, and no glow runs on it. */
export async function pressProblems(page: Page, press: PressModel): Promise<{ pressed: number; problems: string[] }> {
  const pressed = await pressEach(page, press);
  const problems: string[] = [];
  for (const p of pressed) {
    const m = /^matrix\(([^)]+)\)$/.exec(p.transform);
    if (!m) { problems.push(`${p.label} is not transformed while held (transform ${p.transform})`); continue; }
    const [a, b, c, d, tx, ty] = m[1].split(',').map(Number);
    if (Math.abs(a - press.scale) > 0.004 || Math.abs(d - press.scale) > 0.004) problems.push(`${p.label} scales to ${a.toFixed(3)}x${d.toFixed(3)} while held, not ${press.scale}`);
    if ([b, c, tx, ty].some((v) => Math.abs(v) > 0.01)) problems.push(`${p.label} translates or skews while held (${p.transform})`);
    if (press.transition && !press.transition.test(p.transition)) problems.push(`${p.label} press transition is "${p.transition}", expected ${press.transition}`);
    if (p.glowAnimations > 0) problems.push(`${p.label} runs ${p.glowAnimations} glow animation(s) while held`);
  }
  return { pressed: pressed.length, problems };
}

type Sample = { bg: string; color: string; border: string; opacity: string };

/**
 * Runs `trigger`, then returns the control's computed fill, text colour, border colour and opacity on every
 * animation frame for `ms` after the first frame that differs from the start (however late the change lands).
 */
export async function sampleControlAfter(page: Page, control: Locator, trigger: () => Promise<void>, ms = 400): Promise<Sample[]> {
  await control.evaluate((el) => el.setAttribute('data-fade-probe', '1'));
  await page.evaluate((windowMs) => {
    const w = window as unknown as { __fadeSamples: Sample[]; __fadeDone: boolean };
    w.__fadeSamples = [];
    w.__fadeDone = false;
    const t0 = performance.now();
    let changedAt: number | null = null;
    const key = (s: Sample) => `${s.bg}|${s.color}|${s.border}|${s.opacity}`;
    const tick = () => {
      const el = document.querySelector<HTMLElement>('[data-fade-probe]');
      if (!el) { w.__fadeDone = true; return; }
      const cs = getComputedStyle(el);
      w.__fadeSamples.push({ bg: cs.backgroundColor, color: cs.color, border: cs.borderTopColor, opacity: cs.opacity });
      const now = performance.now();
      if (changedAt === null && key(w.__fadeSamples[w.__fadeSamples.length - 1]) !== key(w.__fadeSamples[0])) changedAt = now;
      if (changedAt !== null ? now - changedAt >= windowMs : now - t0 >= windowMs * 10) w.__fadeDone = true;
      else requestAnimationFrame(tick);
    };
    // The first sample is taken now, before the trigger, so a change that lands before the next frame still has its start.
    tick();
  }, ms);
  await trigger();
  await page.waitForFunction(() => (window as unknown as { __fadeDone: boolean }).__fadeDone, undefined, { timeout: 10_000 });
  return page.evaluate(() => (window as unknown as { __fadeSamples: Sample[] }).__fadeSamples);
}

/** A control toggling between enabled and disabled must crossfade: every property that changes passes through an in-between frame. */
export function crossfadeProblems(samples: Sample[], what: string): string[] {
  const props = ['bg', 'color', 'border', 'opacity'] as const;
  const changed = props.filter((p) => samples.length > 1 && samples[0][p] !== samples[samples.length - 1][p]);
  if (changed.length === 0) return [`${what}: the control's look did not change at all`];
  return changed.flatMap((p) => {
    const values = samples.map((s) => s[p]);
    const [start, end] = [values[0], values[values.length - 1]];
    return values.some((v) => v !== start && v !== end) ? [] : [`${what}: ${p} snapped from ${start} to ${end} without an in-between frame`];
  });
}
