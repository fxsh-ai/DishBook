/**
 * pageEntranceStagger.ts — Automatic per-element leaf discovery and vertical-position
 * stagger calculation for page entrances (UI-ENTER-3, UI-BLUR-1, UI-BLUR-6).
 *
 * Every visible above-the-fold leaf item (rows, cards, buttons, headings, chips — never
 * layout wrappers) receives:
 *   delay = min(rowIndex * rowStepMs, maxSpanMs)
 * Items sharing a visual row (|top delta| < 8px) receive the exact same delay.
 * Items below the fold (top >= viewportHeight) receive no delay and no animation.
 */

import { PAGE_GLASS_SELECTOR } from './pageFadePartition';

export const PAGE_ENTRANCE_ROW_STEP_MS = 60;
export const PAGE_ENTRANCE_MAX_SPAN_MS = 720;
export const PAGE_ENTRANCE_ROW_TOLERANCE_PX = 8;

const MIN_VISIBLE_DIMENSION_PX = 1;
const MIN_MULTI_ROW_GROUP_SIZE = 2;
const SUBPIXEL_TOP_EPSILON_PX = 0.5;
const FALLBACK_VIEWPORT_HEIGHT_PX = 800;
const PRESENCE_ATTR = 'data-presence';

const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'NOSCRIPT', 'LINK', 'META', 'SVG', 'AUDIO', 'VIDEO']);
const ATOMIC_LEAF_TAGS = new Set(['H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'P', 'BUTTON', 'A', 'INPUT', 'TEXTAREA', 'SELECT', 'LABEL', 'IMG', 'HR']);
const INLINE_ONLY_TAGS = new Set(['SPAN', 'I', 'B', 'STRONG', 'EM', 'SMALL', 'CODE', 'SVG', 'BR', 'WBR', 'MARK', 'SUB', 'SUP', 'TIME', 'ABBR']);

const LIST_GROUP_SELECTOR = '.list-group';
const LIST_ROW_SELECTOR = '.list-row';
const DECORATIVE_SKIP_SELECTOR = '.superellipse-border-svg, .sr-only, [data-entrance-ignore="true"]';
const ATOMIC_LEAF_SELECTOR =
  '[role="button"], [role="checkbox"], [role="tab"], [role="switch"], [role="radio"], [data-ui="pressable-card"], [data-ui="button"], [data-ui="segmented-toggle"], [data-ui="text-field"], .btn, .text-field, .ui-title, .ui-meta';

export interface DiscoveredLeaf {
  el: HTMLElement;
  /** True for non-first rows inside a ListGroup glass card: fade opacity only so the outer card owns translateY. */
  fadeOnly: boolean;
  /** Enclosing ListGroup when fadeOnly is true. */
  parentGroup?: HTMLElement;
}

export interface StaggerAssignment {
  el: HTMLElement;
  top: number;
  rowIndex: number;
  delayMs: number;
  fadeOnly: boolean;
}

export interface VerticalStaggerResult {
  animated: StaggerAssignment[];
  belowFold: HTMLElement[];
  maxDelayMs: number;
}

function isHiddenInput(el: HTMLElement): boolean {
  if (el.tagName !== 'INPUT') return false;
  const type = (el.getAttribute('type') || '').toLowerCase();
  return type === 'hidden' || type === 'file';
}

function isSkippedElement(el: HTMLElement, overlayHostSelector: string, checkVisibility: boolean): boolean {
  if (SKIP_TAGS.has(el.tagName) || isHiddenInput(el)) return true;
  if (el.hasAttribute(PRESENCE_ATTR) || el.matches(DECORATIVE_SKIP_SELECTOR) || el.matches(overlayHostSelector)) {
    return true;
  }
  const style = typeof getComputedStyle === 'function' ? getComputedStyle(el) : null;
  return Boolean(style && (style.display === 'none' || (checkVisibility && style.visibility === 'hidden')));
}

function directVisibleChildren(el: HTMLElement, overlayHostSelector: string, checkVisibility: boolean): HTMLElement[] {
  const result: HTMLElement[] = [];
  for (const child of Array.from(el.children)) {
    if (child instanceof HTMLElement && !isSkippedElement(child, overlayHostSelector, checkVisibility)) {
      result.push(child);
    }
  }
  return result;
}

/**
 * Walks `root` top-down and collects visible leaf items (rows, cards, buttons, headings, chips)
 * without selecting layout wrappers or breaking nested-glass rules.
 */
export function collectEntranceLeaves(root: HTMLElement, overlayHostSelector: string): DiscoveredLeaf[] {
  const leaves: DiscoveredLeaf[] = [];
  const rootStyle = typeof getComputedStyle === 'function' ? getComputedStyle(root) : null;
  const checkVisibility = !rootStyle || rootStyle.visibility !== 'hidden';

  const visit = (el: HTMLElement): void => {
    if (isSkippedElement(el, overlayHostSelector, checkVisibility)) return;

    if (el.matches(LIST_GROUP_SELECTOR)) {
      leaves.push({ el, fadeOnly: false });
      const rowChildren = directVisibleChildren(el, overlayHostSelector, checkVisibility);
      if (rowChildren.length >= MIN_MULTI_ROW_GROUP_SIZE) {
        for (const row of rowChildren) leaves.push({ el: row, fadeOnly: true, parentGroup: el });
      }
      return;
    }

    if (
      el.matches(PAGE_GLASS_SELECTOR) ||
      ATOMIC_LEAF_TAGS.has(el.tagName) ||
      el.matches(ATOMIC_LEAF_SELECTOR) ||
      el.matches(LIST_ROW_SELECTOR)
    ) {
      leaves.push({ el, fadeOnly: false });
      return;
    }

    if (el.tagName === 'LI') {
      const hasComplexChild = Boolean(
        el.querySelector(`${LIST_GROUP_SELECTOR}, ${PAGE_GLASS_SELECTOR}, ${ATOMIC_LEAF_SELECTOR}`),
      );
      if (!hasComplexChild) {
        leaves.push({ el, fadeOnly: false });
        return;
      }
    }

    const children = directVisibleChildren(el, overlayHostSelector, checkVisibility);
    if (children.length === 0) {
      if ((el.textContent || '').trim().length > 0) leaves.push({ el, fadeOnly: false });
      return;
    }

    const allInlineLeaf = children.every(
      (child) =>
        INLINE_ONLY_TAGS.has(child.tagName) &&
        !child.matches(ATOMIC_LEAF_SELECTOR) &&
        !child.matches(PAGE_GLASS_SELECTOR),
    );
    if (allInlineLeaf) {
      leaves.push({ el, fadeOnly: false });
      return;
    }

    for (const child of children) visit(child);
  };

  for (const child of Array.from(root.children)) {
    if (child instanceof HTMLElement) visit(child);
  }
  return leaves;
}

export function resolveViewportHeight(root: HTMLElement): number {
  const winH = typeof window !== 'undefined' ? window.innerHeight : 0;
  if (winH > 0) return winH;
  const rootRect = root.getBoundingClientRect();
  return rootRect.height > 0 ? rootRect.height : FALLBACK_VIEWPORT_HEIGHT_PX;
}

/**
 * Assigns per-element vertical-position stagger delays:
 *   delay = min(rowIndex * rowStepMs, maxSpanMs)
 * - Visual rows within `rowTolerancePx` (default 8px) share one delay.
 * - Each subsequent visual row steps by `rowStepMs` (default 60ms), capped at `maxSpanMs` (default 720ms).
 * - Items below the fold (`top >= viewportHeight`) get no delay and no animation.
 * - In layout-less test environments (all zero rects), falls back to reading order.
 */
export function computeVerticalStagger(
  leaves: readonly DiscoveredLeaf[],
  viewportHeight: number,
  maxSpanMs: number = PAGE_ENTRANCE_MAX_SPAN_MS,
  rowTolerancePx: number = PAGE_ENTRANCE_ROW_TOLERANCE_PX,
  rowStepMs: number = PAGE_ENTRANCE_ROW_STEP_MS,
): VerticalStaggerResult {
  if (leaves.length === 0) return { animated: [], belowFold: [], maxDelayMs: 0 };

  const safeViewportH = viewportHeight > 0 ? viewportHeight : FALLBACK_VIEWPORT_HEIGHT_PX;
  const safeMaxSpan = Math.max(0, maxSpanMs);
  const safeRowStep = Math.max(0, rowStepMs);
  const measured = leaves.map((leaf, order) => ({ ...leaf, order, rect: leaf.el.getBoundingClientRect() }));

  const hasGeometry = measured.some(
    (m) => m.rect.width >= MIN_VISIBLE_DIMENSION_PX || m.rect.height >= MIN_VISIBLE_DIMENSION_PX,
  );
  if (!hasGeometry) {
    const animated: StaggerAssignment[] = measured.map((m, idx) => ({
      el: m.el,
      top: idx,
      rowIndex: idx,
      delayMs: Math.min(safeMaxSpan, Math.round(idx * safeRowStep)),
      fadeOnly: m.fadeOnly,
    }));
    const maxDelayMs = animated.reduce((acc, item) => Math.max(acc, item.delayMs), 0);
    return { animated, belowFold: [], maxDelayMs };
  }

  const groupTopByEl = new Map<HTMLElement, number>();
  for (const m of measured) {
    if (!m.fadeOnly) groupTopByEl.set(m.el, m.rect.top);
  }

  const aboveFold: typeof measured = [];
  const belowFold: HTMLElement[] = [];
  for (const m of measured) {
    if (m.rect.width < MIN_VISIBLE_DIMENSION_PX && m.rect.height < MIN_VISIBLE_DIMENSION_PX) continue;
    if (m.rect.top >= safeViewportH) {
      belowFold.push(m.el);
      continue;
    }
    if (m.rect.bottom <= 0) continue;
    if (m.fadeOnly && m.parentGroup) {
      const groupTop = groupTopByEl.get(m.parentGroup);
      if (groupTop === undefined || groupTop >= safeViewportH) continue;
      if (Math.abs(m.rect.top - groupTop) < rowTolerancePx) continue;
    }
    aboveFold.push(m);
  }

  aboveFold.sort((a, b) => {
    const dt = a.rect.top - b.rect.top;
    return Math.abs(dt) >= SUBPIXEL_TOP_EPSILON_PX ? dt : a.order - b.order;
  });

  const firstItem = aboveFold[0];
  if (!firstItem) return { animated: [], belowFold, maxDelayMs: 0 };

  const firstTop = firstItem.rect.top;
  const animated: StaggerAssignment[] = [];
  let rowIndex = 0;
  let rowAnchorTop = firstTop;
  let maxDelayMs = 0;

  for (const [i, item] of aboveFold.entries()) {
    if (i > 0 && Math.abs(item.rect.top - rowAnchorTop) >= rowTolerancePx) {
      rowIndex += 1;
      rowAnchorTop = item.rect.top;
    }
    const delayMs = Math.min(safeMaxSpan, Math.round(rowIndex * safeRowStep));
    if (delayMs > maxDelayMs) maxDelayMs = delayMs;
    animated.push({ el: item.el, top: item.rect.top, rowIndex, delayMs, fadeOnly: item.fadeOnly });
  }

  return { animated, belowFold, maxDelayMs };
}
