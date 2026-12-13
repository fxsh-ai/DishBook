import type { Page } from '@playwright/test';
import type { ControlSurfaceOptions } from '../appConfig';

/**
 * Control surfaces: a disabled control dims its label, never its glass. The board audit skips anything mid-fade and
 * never treats a button as a board, so a control whose whole surface was dimmed would slip through it; controls are
 * audited here instead. Native checkboxes, radios, sliders and progress bars take the brand accent.
 */

export interface ControlProbe { label: string; disabled: boolean; opacity: number; blur: number; variant: string }

/** Every visible shared button that paints a surface, with its cumulative opacity and backdrop blur radius. */
export async function probeControls(page: Page, controls: ControlSurfaceOptions): Promise<ControlProbe[]> {
  return page.evaluate(({ selector, transparent }) => {
    const cumulativeOpacity = (el: Element | null) => {
      let o = 1;
      for (let n = el; n && n !== document.body; n = n.parentElement) o *= parseFloat(getComputedStyle(n).opacity);
      return o;
    };
    return Array.from(document.querySelectorAll<HTMLButtonElement>(selector))
      .filter((b) => {
        const r = b.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && getComputedStyle(b).visibility !== 'hidden';
      })
      .filter((b) => !transparent.includes(b.getAttribute('data-ui-variant') ?? ''))
      .map((b) => ({
        label: (b.getAttribute('aria-label') || b.textContent || b.id).trim().slice(0, 30),
        disabled: b.disabled,
        opacity: cumulativeOpacity(b),
        blur: parseFloat(/blur\(([\d.]+)px/.exec(getComputedStyle(b).backdropFilter)?.[1] ?? '0'),
        variant: b.getAttribute('data-ui-variant') ?? '',
      }));
  }, { selector: controls.selector, transparent: controls.transparentVariants });
}

/** Controls washed out or unblurred. */
export function controlSurfaceProblems(probes: ControlProbe[], controls: ControlSurfaceOptions): string[] {
  return probes
    .filter((c) => c.opacity < controls.minOpacity || c.blur < controls.minBlurPx)
    .map((c) => `${c.variant} "${c.label}"${c.disabled ? ' (disabled)' : ''}: opacity ${c.opacity.toFixed(2)}, blur ${c.blur}px`);
}

/** Native inputs still on the browser's default accent (blue). */
export async function defaultAccentInputs(page: Page, scope: string): Promise<string[]> {
  return page.evaluate((roots) =>
    Array.from(document.querySelectorAll<HTMLInputElement>(roots))
      .filter((el) => el.matches('input[type="checkbox"], input[type="radio"], input[type="range"], progress'))
      .filter((el) => getComputedStyle(el).accentColor === 'auto')
      .map((el) => `${el.type ?? el.tagName} ${el.className || el.id}`), scope.split(',').map((s) => `${s.trim()} *`).join(', '));
}
