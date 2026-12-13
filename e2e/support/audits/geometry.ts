import type { Page } from '@playwright/test';

/**
 * Static geometry audits on an open, settled view. Each returns one line per problem, so a spec asserts
 * `toEqual([])` and a self-test asserts the planted problem is in the list.
 */

/**
 * Visible elements that stick out past the left/right edge without sitting inside their own scroller, plus
 * sideways scrollers and a sideways-scrolling document. Fixed elements and `exempt` selectors are skipped.
 */
export async function sidewaysProblems(page: Page, exempt: string[]): Promise<string[]> {
  return page.evaluate((skip) => {
    const w = window.innerWidth;
    const found: string[] = [];
    const label = (el: Element) => `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}.${String(el.className).split(' ')[0]}`;
    const exemptSel = ['canvas', ...skip].join(', ');
    document.querySelectorAll('body *').forEach((el) => {
      if (el.closest(exemptSel)) return;
      const r = el.getBoundingClientRect();
      if (!r.width || !(el as HTMLElement).offsetParent) return;
      const cs = getComputedStyle(el);
      if (cs.position === 'fixed') return;
      if (r.right > w + 1 || r.left < -1) {
        for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
          if (/(auto|scroll|hidden|clip)/.test(getComputedStyle(p).overflowX)) return;
        }
        found.push(`${label(el)} spans ${Math.round(r.left)}..${Math.round(r.right)} of ${w}`);
      }
      if (/(auto|scroll)/.test(cs.overflowX) && el.scrollWidth > el.clientWidth + 1) {
        found.push(`${label(el)} scrolls sideways (${el.scrollWidth}px of content in ${el.clientWidth}px)`);
      }
    });
    if (document.documentElement.scrollWidth > w + 1) found.push('document scrolls sideways');
    return found;
  }, exempt);
}

/**
 * How far the view's scroll container overflows its box, not counting room reserved below it
 * (`reservedVar`, a CSS custom property on :root); zero or less means the view fits one screen.
 */
export async function verticalOverflow(page: Page, root: string, reservedVar?: string): Promise<number> {
  return page.evaluate(({ sel, reservedName }) => {
    const el = document.querySelector(sel);
    if (!el) throw new Error(`${sel} not found`);
    const reserved = reservedName ? parseFloat(getComputedStyle(document.documentElement).getPropertyValue(reservedName)) || 0 : 0;
    return el.scrollHeight - el.clientHeight - reserved;
  }, { sel: root, reservedName: reservedVar ?? '' });
}

/**
 * Distance from the lowest visible content box inside `root` to the top of the nav (negative means overlap).
 * Fitting without scrolling is not enough: content can fit inside the page's own bottom padding and still
 * sit under a floating nav.
 */
export async function gapToNav(page: Page, root: string, nav: string): Promise<{ gap: number; lowest: string }> {
  return page.evaluate(({ sel, navSel }) => {
    const navBox = document.querySelector(navSel)?.getBoundingClientRect();
    const host = document.querySelector(sel);
    if (!navBox || !host) throw new Error(`${navBox ? sel : navSel} not found`);
    let lowest = 0;
    let who = '';
    for (const el of Array.from(host.querySelectorAll<HTMLElement>('*'))) {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      if (r.width === 0 || r.height === 0 || cs.visibility === 'hidden' || cs.display === 'none') continue;
      if (el.closest('[aria-hidden="true"]')) continue;
      if (r.bottom > lowest) {
        lowest = r.bottom;
        who = `${el.tagName.toLowerCase()}.${String(el.className).split(' ')[0]} "${(el.textContent || '').trim().slice(0, 24)}"`;
      }
    }
    return { gap: navBox.top - lowest, lowest: who };
  }, { sel: root, navSel: nav });
}
