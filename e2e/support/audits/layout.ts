import type { Page } from '@playwright/test';
import type { LayoutSelectors } from '../appConfig';

/**
 * Simple visual mistakes a person spots at a glance, measured inside one view root:
 * - the items of one list are the same size;
 * - full-width cards in one section share their edges and corner radius;
 * - at phone width, full-width cards line up down the page;
 * - a section heading always has something under it;
 * - no card is cut off by a box that hides overflow;
 * - nothing sits under the floating button;
 * - every glass surface renders its backdrop blur;
 * - the fields of one form share their left edge and width;
 * - colour stays an accent: at most `maxHues` saturated hues on screen.
 */
export async function layoutProblems(page: Page, root: string, selectors: LayoutSelectors, narrow: boolean): Promise<string[]> {
  return page.evaluate(({ rootSel, s, narrow }) => {
    const TOL = 1.5;
    const problems: string[] = [];
    const rootEl = document.querySelector(rootSel);
    if (!rootEl) return [`${rootSel} missing`];
    const visible = (el: Element) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
    };
    const label = (el: Element) => (el.getAttribute('data-testid') || el.getAttribute('aria-label') || el.textContent || el.className.toString()).trim().replace(/\s+/g, ' ').slice(0, 40);
    const radius = (el: Element) => getComputedStyle(el).borderTopLeftRadius;
    // A card: a shared surface with rounded corners that is not inside another card or a dialog.
    const cards = (scope: Element) => [...scope.querySelectorAll(s.card)].filter((el) =>
      visible(el) && parseFloat(radius(el)) > 0 && !el.parentElement?.closest(s.card) && !el.closest('[role="dialog"]'));

    // 1. The items of one list are the same size.
    for (const list of rootEl.querySelectorAll(s.list)) {
      if (!visible(list)) continue;
      // Decoration positioned out of the flow (an outline drawn over the group) is not an item.
      const items = [...list.children].filter((c) => visible(c) && getComputedStyle(c).position !== 'absolute').map((c) => c.getBoundingClientRect());
      if (items.length < 2) continue;
      if (items.some((r) => Math.abs(r.height - items[0].height) > TOL || Math.abs(r.width - items[0].width) > TOL)) {
        problems.push(`items of different sizes in list "${label(list)}"`);
      }
    }

    // 2. Full-width cards in one section share edges and corner radius.
    for (const section of rootEl.querySelectorAll(s.section)) {
      if (!visible(section) || section.parentElement?.closest(s.section)) continue;
      const box = section.getBoundingClientRect();
      const wide = cards(section).filter((c) => c.getBoundingClientRect().width >= box.width * 0.8);
      if (wide.length < 2) continue;
      const first = wide[0];
      const fr = first.getBoundingClientRect();
      for (const c of wide.slice(1)) {
        const r = c.getBoundingClientRect();
        if (radius(c) !== radius(first)) problems.push(`"${label(c)}" has corner radius ${radius(c)}, "${label(first)}" ${radius(first)} in one section`);
        if (Math.abs(r.left - fr.left) > TOL || Math.abs(r.right - fr.right) > TOL) problems.push(`"${label(c)}" and "${label(first)}" have different edges in one section`);
      }
    }

    // 3. Down a phone-width page, full-width cards line up.
    if (narrow) {
      const pageBox = rootEl.getBoundingClientRect();
      const wide = cards(rootEl).filter((c) => c.getBoundingClientRect().width >= pageBox.width * 0.8);
      const lefts = new Set(wide.map((c) => Math.round(c.getBoundingClientRect().left)));
      const rights = new Set(wide.map((c) => Math.round(c.getBoundingClientRect().right)));
      if (lefts.size > 1 || rights.size > 1) problems.push(`full-width cards do not line up: lefts ${[...lefts]}, rights ${[...rights]}`);
    }

    // 4. A section heading always has something under it.
    for (const heading of rootEl.querySelectorAll(s.heading)) {
      if (!visible(heading)) continue;
      const section = heading.closest(s.section);
      if (!section) continue;
      const hb = heading.getBoundingClientRect();
      const below = [...section.querySelectorAll('*')].some((el) => {
        if (el === heading || heading.contains(el) || el.contains(heading) || !visible(el)) return false;
        const r = el.getBoundingClientRect();
        return r.top >= hb.bottom - TOL && r.height >= 16;
      });
      if (!below) problems.push(`heading "${label(heading)}" has nothing under it`);
    }

    // 5. No card is cut off by a box that hides its overflow (a scroll area shows part of a card on purpose).
    for (const card of cards(rootEl)) {
      const r = card.getBoundingClientRect();
      for (let a = card.parentElement; a && a !== document.body; a = a.parentElement) {
        const style = getComputedStyle(a);
        if (style.overflowY === 'visible' && style.overflowX === 'visible') continue;
        const b = a.getBoundingClientRect();
        const cut = (r.top < b.bottom - TOL && r.bottom > b.bottom + TOL) || (r.bottom > b.top + TOL && r.top < b.top - TOL);
        if (cut && style.overflowY === 'hidden') problems.push(`"${label(card)}" is cut off by its container`);
        if (cut) break;
      }
    }

    // 6. Nothing sits under the floating button.
    const fab = s.floating ? [...document.querySelectorAll(s.floating)].find((el) => visible(el)) : undefined;
    if (fab) {
      const f = fab.getBoundingClientRect();
      for (const el of [...cards(rootEl), ...rootEl.querySelectorAll('button, [role="button"], a')]) {
        if (!visible(el) || el.closest('[role="dialog"]') || fab.contains(el)) continue;
        const r = el.getBoundingClientRect();
        if (r.left < f.right - TOL && r.right > f.left + TOL && r.top < f.bottom - TOL && r.bottom > f.top + TOL) {
          problems.push(`"${label(el)}" sits under the floating button`);
          break;
        }
      }
    }

    // 7. Glass blurs: a build that keeps only the -webkit- declaration leaves Chrome with the fill and no blur.
    if (s.glass) {
      for (const el of rootEl.querySelectorAll(s.glass)) {
        if (visible(el) && getComputedStyle(el).backdropFilter === 'none') {
          problems.push(`"${label(el)}" is glass with no backdrop blur`);
          break;
        }
      }
    }

    // 8. The fields of one form share their left edge and width.
    const fields = [...rootEl.querySelectorAll(s.field)].filter(visible).map((f) => ({ f, r: f.getBoundingClientRect() }));
    for (const { f, r } of fields.slice(1)) {
      const r0 = fields[0].r;
      if (Math.abs(r.left - r0.left) > TOL || Math.abs(r.width - r0.width) > TOL) {
        problems.push(`field "${label(f)}" spans ${Math.round(r.left)}+${Math.round(r.width)}, "${label(fields[0].f)}" ${Math.round(r0.left)}+${Math.round(r0.width)}: fields do not line up`);
      }
    }

    // 9. Colour stays an accent: the saturated hues on screen form at most `maxHues` groups.
    if (s.maxHues !== undefined) {
      const parse = (c: string): [number, number, number, number] | null => {
        const m = c.match(/^rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)$/) ?? c.match(/^color\(srgb ([\d.]+) ([\d.]+) ([\d.]+)(?: \/ ([\d.]+))?\)$/);
        if (!m) return null;
        const scale = c.startsWith('color(') ? 1 : 255;
        return [Number(m[1]) / scale, Number(m[2]) / scale, Number(m[3]) / scale, m[4] === undefined ? 1 : Number(m[4])];
      };
      const hueOf = (c: string): number | null => {
        const rgb = parse(c);
        if (!rgb || rgb[3] < 0.3) return null;
        const [r, g, b] = rgb;
        const max = Math.max(r, g, b);
        const min = Math.min(r, g, b);
        const l = (max + min) / 2;
        const d = max - min;
        const sat = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
        if (sat < 0.18 || l < 0.2 || l > 0.9) return null;
        const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
        return (h * 60 + 360) % 360;
      };
      const hues: number[] = [];
      for (const el of rootEl.querySelectorAll('*')) {
        if (!visible(el)) continue;
        const style = getComputedStyle(el);
        const ownText = [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim());
        const colors = [style.backgroundColor];
        if (ownText || el instanceof SVGElement) colors.push(style.color);
        if (parseFloat(style.borderTopWidth) > 0) colors.push(style.borderTopColor);
        if (el instanceof SVGElement && style.stroke !== 'none') colors.push(style.stroke);
        for (const c of colors) {
          const h = hueOf(c);
          if (h !== null) hues.push(h);
        }
      }
      hues.sort((a, b) => a - b);
      const groups: number[] = [];
      for (const h of hues) if (groups.length === 0 || h - groups[groups.length - 1] > 25) groups.push(h); else groups[groups.length - 1] = h;
      // The circle closes: a red near 360 joins one near 0.
      if (groups.length > 1 && groups[0] + 360 - groups[groups.length - 1] <= 25) groups.pop();
      if (groups.length > s.maxHues) problems.push(`${groups.length} colour hues on screen (${groups.map((g) => Math.round(g)).join(', ')}): keep to ${s.maxHues}`);
    }
    return problems;
  }, { rootSel: root, s: selectors, narrow });
}

/** `group` separates header kinds: nav destinations share one title position, pushed subpages (with a back control) another. */
export interface TitleBox { view: string; group: 'nav' | 'subpage'; left: number; top: number }

/** Where the view's title sits, or null when the view has no visible title. */
export async function titleBox(page: Page, root: string, title: string): Promise<{ left: number; top: number } | null> {
  return page.evaluate(({ rootSel, titleSel }) => {
    const el = [...(document.querySelector(rootSel)?.querySelectorAll(titleSel) ?? [])].find((e) => e.getBoundingClientRect().width > 0);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { left: r.left, top: r.top };
  }, { rootSel: root, titleSel: title });
}

/** Within a header kind, every view's title must sit where the first one's does: a title that moves between views reads as a jump. */
export function titleMisalignments(boxes: TitleBox[], tolerancePx = 1.5): string[] {
  const problems: string[] = [];
  for (const group of ['nav', 'subpage'] as const) {
    const [first, ...rest] = boxes.filter((b) => b.group === group);
    if (!first) continue;
    for (const b of rest) {
      if (Math.abs(b.left - first.left) <= tolerancePx && Math.abs(b.top - first.top) <= tolerancePx) continue;
      problems.push(`${b.view} title at ${Math.round(b.left)},${Math.round(b.top)} but ${first.view} title at ${Math.round(first.left)},${Math.round(first.top)}`);
    }
  }
  return problems;
}
