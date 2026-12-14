/**
 * The pieces of a page that fade on a page switch, tagged once per switch instead of matched by
 * `:has()` selectors: those made the browser re-check every element of both pages on each class flip.
 *
 * The layer only pans; opacity on it (or on any block holding glass) would make it the backdrop root
 * of the glass inside, which would then blur nothing. So the fade runs on
 *   - every outermost glass surface (its text fades with its box), and
 *   - every outermost block that holds no glass at all.
 */
export const PAGE_GLASS_SELECTOR =
  '.glass-card, .glass, .btn:not([data-bare="true"]), .icon-btn[data-fill="glass"], .tutor-composer-wrap, .toggle-sliding-pill, [data-glass="true"]:not(.waterfall-cascade-item):not(.waterfall-cascade), [style*="backdrop-filter"]';

export const PAGE_FADE_ATTR = 'data-page-fade';

export function tagPageFadeSurfaces(layer: Element) {
  const nextTargets = new Set<Element>();

  // Blocks that hold glass: never faded themselves.
  const holders = new Set<Element>([layer]);
  for (const glass of layer.querySelectorAll(PAGE_GLASS_SELECTOR)) {
    if (!glass.parentElement?.closest(PAGE_GLASS_SELECTOR)) nextTargets.add(glass);
    for (let n = glass.parentElement; n && !holders.has(n); n = n.parentElement) holders.add(n);
  }

  // Their glass-free children fade whole. Anything inside glass already fades with that glass.
  for (const holder of holders) {
    if (holder !== layer && holder.closest(PAGE_GLASS_SELECTOR)) continue;
    for (const child of holder.children) {
      if (!holders.has(child) && !child.matches(PAGE_GLASS_SELECTOR)) nextTargets.add(child);
    }
  }

  layer.querySelectorAll(`[${PAGE_FADE_ATTR}]`).forEach((el) => {
    if (!nextTargets.has(el)) el.removeAttribute(PAGE_FADE_ATTR);
  });
  for (const el of nextTargets) {
    if (!el.hasAttribute(PAGE_FADE_ATTR)) el.setAttribute(PAGE_FADE_ATTR, '');
  }
}
