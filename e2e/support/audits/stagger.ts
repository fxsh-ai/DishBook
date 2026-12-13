import type { Page } from '@playwright/test';

/**
 * Section entrance stagger: the browser's computed animation-delay of every staggered section is sampled on each
 * frame while a view opens, and the largest value each section showed is judged in document order, so a delay that
 * is applied for the entrance and removed afterwards is still seen.
 */

type Sampler = { __staggerPeak: Map<Element, number> };

/** Installs the per-frame sampler before the page loads; call before opening the view. */
export async function installStaggerSampler(page: Page, sections: string): Promise<void> {
  await page.addInitScript((selector) => {
    const peak = new Map<Element, number>();
    (window as unknown as Sampler).__staggerPeak = peak;
    const tick = () => {
      document.querySelectorAll(selector).forEach((el) => {
        const delay = parseFloat(getComputedStyle(el).animationDelay) * 1000;
        peak.set(el, Math.max(peak.get(el) ?? 0, delay));
      });
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }, sections);
}

/** Largest delay each sampled section showed, in document order. */
export async function sectionDelays(page: Page): Promise<number[]> {
  return page.evaluate(() => {
    const peak = (window as unknown as Sampler).__staggerPeak;
    const items = Array.from(peak.keys()).filter((el) => el.isConnected);
    items.sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
    return items.map((el) => Math.round(peak.get(el) ?? 0));
  });
}

/** The delays a correct stagger shows: `stepMs` apart, the last `capSteps` steps shared. */
export const expectedDelays = (count: number, stepMs: number, capSteps: number): number[] =>
  Array.from({ length: count }, (_, i) => Math.min(i, capSteps) * stepMs);
