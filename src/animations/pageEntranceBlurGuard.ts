/**
 * pageEntranceBlurGuard.ts — Blur-safe surface partitioning and attribute lifecycle helpers
 * for page entrances (UI-BLUR-1, UI-BLUR-6).
 *
 * Ensures opacity/fade animations attach only to outermost glass surfaces or glass-free leaves,
 * never to an ancestor wrapping a backdrop-filter surface.
 */

import { PAGE_GLASS_SELECTOR } from './pageFadePartition';
import type { StaggerAssignment } from './pageEntranceStagger';

export const PAGE_ENTRANCE_PENDING_ATTR = 'data-page-entrance-pending';
export const PAGE_ENTRANCE_GROUP_ATTR = 'data-page-entrance-group';
export const LATE_CROSSFADE_ATTR = 'data-entrance-crossfade';
export const SECTION_ATTR = 'data-page-entrance-step';
export const FADE_ATTR = 'data-page-entrance-fade';
export const ACTIVE_ATTR = 'data-page-entrance-active';
export const REDUCED_ATTR = 'data-page-entrance-reduced';
export const MODE_ATTR = 'data-page-entrance-mode';
export const SETTLED_ATTR = 'data-page-entrance-settled';
export const DELAY_VAR = '--page-entrance-delay';
export const DURATION_VAR = '--page-entrance-duration';
const PRESENCE_ATTR = 'data-presence';

/**
 * Partitions an element into blur-safe fade targets: outermost glass surfaces themselves
 * plus glass-free sibling branches, never an ancestor that wraps a glass surface (UI-BLUR-1).
 */
export function collectBlurSafeFadeSurfaces(section: HTMLElement): Set<Element> {
  const targets = new Set<Element>();
  const holders = new Set<Element>([section]);

  if (section.hasAttribute(PRESENCE_ATTR)) return targets;

  if (section.matches(PAGE_GLASS_SELECTOR) || !section.querySelector(PAGE_GLASS_SELECTOR)) {
    targets.add(section);
    return targets;
  }

  for (const glass of section.querySelectorAll(PAGE_GLASS_SELECTOR)) {
    const parentGlass = glass.parentElement?.closest(PAGE_GLASS_SELECTOR);
    if ((!parentGlass || !section.contains(parentGlass)) && !glass.hasAttribute(PRESENCE_ATTR)) {
      targets.add(glass);
    }
    for (let n = glass.parentElement; n && section.contains(n) && !holders.has(n); n = n.parentElement) {
      holders.add(n);
    }
  }
  for (const presenceEl of section.querySelectorAll(`[${PRESENCE_ATTR}]`)) {
    holders.add(presenceEl);
    for (let n = presenceEl.parentElement; n && section.contains(n) && !holders.has(n); n = n.parentElement) {
      holders.add(n);
    }
  }
  for (const holder of holders) {
    if (holder !== section && holder.closest(PAGE_GLASS_SELECTOR)) continue;
    for (const child of holder.children) {
      if (!holders.has(child) && !child.matches(PAGE_GLASS_SELECTOR) && !child.hasAttribute(PRESENCE_ATTR)) {
        targets.add(child);
      }
    }
  }
  if (targets.size === 0) targets.add(section);

  return targets;
}

export function markSectionFadeSurfaces(section: HTMLElement, delayMs: number): void {
  for (const el of collectBlurSafeFadeSurfaces(section)) {
    el.setAttribute(FADE_ATTR, '');
    (el as HTMLElement).style.setProperty(DELAY_VAR, `${delayMs}ms`);
  }
}

export function markLateCrossfadeSurfaces(section: HTMLElement): void {
  for (const el of collectBlurSafeFadeSurfaces(section)) {
    el.setAttribute(LATE_CROSSFADE_ATTR, 'true');
  }
}

export function stripFadeFromGlassAncestors(root: HTMLElement): void {
  if (root.hasAttribute('data-page-fade')) root.removeAttribute('data-page-fade');
  const isActive = root.getAttribute(ACTIVE_ATTR) === 'true';
  const isReduced = root.getAttribute(REDUCED_ATTR) === 'true' || root.getAttribute(MODE_ATTR) === 'lite';
  const fadeNodes = root.querySelectorAll<HTMLElement>(`[data-page-fade], [${FADE_ATTR}], [${LATE_CROSSFADE_ATTR}]`);
  for (const fadeEl of Array.from(fadeNodes)) {
    if (fadeEl.matches(PAGE_GLASS_SELECTOR) || fadeEl.hasAttribute('data-glass')) continue;
    if (fadeEl.querySelector(`${PAGE_GLASS_SELECTOR}, [data-glass]`)) {
      const hadEntranceFade = fadeEl.hasAttribute(FADE_ATTR);
      const hadCrossfade = fadeEl.hasAttribute(LATE_CROSSFADE_ATTR);
      const inheritedDelay = parseFloat(fadeEl.style.getPropertyValue(DELAY_VAR)) || 0;
      fadeEl.removeAttribute('data-page-fade');
      fadeEl.removeAttribute(FADE_ATTR);
      fadeEl.removeAttribute(LATE_CROSSFADE_ATTR);
      fadeEl.style.removeProperty(DELAY_VAR);
      if (hadEntranceFade && isActive) {
        markSectionFadeSurfaces(fadeEl, isReduced ? 0 : inheritedDelay);
      } else if (hadCrossfade) {
        markLateCrossfadeSurfaces(fadeEl);
      }
    }
  }
}

export function clearEntranceAttributes(
  root: HTMLElement,
  activeRoots: Set<HTMLElement>,
  clearSettled = false,
): void {
  activeRoots.delete(root);
  root.removeAttribute(ACTIVE_ATTR);
  root.removeAttribute(REDUCED_ATTR);
  root.removeAttribute(MODE_ATTR);
  root.style.removeProperty(DURATION_VAR);
  if (clearSettled) {
    root.removeAttribute(SETTLED_ATTR);
    root.querySelectorAll<HTMLElement>(`[${PAGE_ENTRANCE_GROUP_ATTR}]`).forEach((el) => {
      el.removeAttribute(PAGE_ENTRANCE_GROUP_ATTR);
    });
  }
  root.querySelectorAll<HTMLElement>(`[${SECTION_ATTR}]`).forEach((el) => {
    el.removeAttribute(SECTION_ATTR);
    el.style.removeProperty(DELAY_VAR);
  });
  root.querySelectorAll<HTMLElement>(`[${FADE_ATTR}]`).forEach((el) => {
    el.removeAttribute(FADE_ATTR);
    el.style.removeProperty(DELAY_VAR);
  });
  root.querySelectorAll<HTMLElement>(`[${LATE_CROSSFADE_ATTR}]`).forEach((el) => {
    el.removeAttribute(LATE_CROSSFADE_ATTR);
  });
}

export function applyStaggerAssignments(
  root: HTMLElement,
  assignments: readonly StaggerAssignment[],
  seenLeaves: WeakSet<Element>,
  options: { reduced: boolean; tier0: boolean; durationMs: number },
): void {
  const { reduced, tier0, durationMs } = options;
  if (reduced && tier0) root.setAttribute(REDUCED_ATTR, 'true');
  root.style.setProperty(DURATION_VAR, `${durationMs}ms`);
  for (const item of assignments) {
    seenLeaves.add(item.el);
    item.el.setAttribute(PAGE_ENTRANCE_GROUP_ATTR, String(item.rowIndex));
    if (reduced) {
      if (!item.fadeOnly) markSectionFadeSurfaces(item.el, 0);
    } else {
      if (!item.fadeOnly) {
        item.el.setAttribute(SECTION_ATTR, String(item.rowIndex));
        item.el.style.setProperty(DELAY_VAR, `${item.delayMs}ms`);
      }
      markSectionFadeSurfaces(item.el, item.delayMs);
    }
  }
}
