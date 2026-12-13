import type { Page } from '@playwright/test';

interface Group { ids: string[]; texts: string[]; uniform: boolean; semantic: boolean }

interface GroupScope { roots: string; toggleOwners: string; choiceCardOwners: string }

/** Tags groups of look-alike sibling controls where exactly one option is styled differently (or all alike). */
async function findChoiceGroups(page: Page, scope: GroupScope): Promise<Group[]> {
  return page.evaluate(({ roots, toggleOwners, choiceCardOwners }) => {
    const sel = 'button, [role=button], [role=tab], [role=radio], a[href]';
    const sig = (el: HTMLElement) => {
      const cs = getComputedStyle(el);
      return [cs.backgroundColor, cs.color, cs.fontWeight, cs.borderTopColor, cs.boxShadow].join('|');
    };
    const shape = (el: HTMLElement) => {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return `${Math.round(r.height / 4)}|${cs.fontSize}|${cs.borderTopLeftRadius}`;
    };
    const groups: Group[] = [];
    let n = 0;
    for (const parent of Array.from(document.querySelectorAll<HTMLElement>(roots))) {
      if (parent.closest(toggleOwners)) continue;
      const kids = Array.from(parent.children).filter((c): c is HTMLElement => c instanceof HTMLElement && c.matches(sel));
      if (kids.length < 2 || kids.length > 6) continue;
      // Shared answer cards side by side are content, not segmented-toggle candidates.
      if (kids.every((k) => k.matches(choiceCardOwners))) continue;
      // An icon-only action beside a labelled control (Preview + Select) is not a choice group.
      if (new Set(kids.map((k) => (k.textContent ?? '').trim().length > 0)).size > 1) continue;
      const rects = kids.map((k) => k.getBoundingClientRect());
      if (rects.some((r) => r.width < 12 || r.height < 12 || r.bottom <= 0 || r.top >= innerHeight)) continue;
      const sameRow = rects.every((r) => Math.abs(r.top - rects[0].top) <= 4);
      const sameCol = rects.every((r) => Math.abs(r.width - rects[0].width) <= 2);
      if (!sameRow && !sameCol) continue;
      if (new Set(kids.map(shape)).size !== 1) continue;
      const counts = new Map<string, number>();
      kids.map(sig).forEach((s) => counts.set(s, (counts.get(s) ?? 0) + 1));
      const odd = [...counts.values()].filter((c) => c === 1).length;
      const uniform = counts.size === 1;
      if (!uniform && (kids.length === 2 ? counts.size !== 2 : odd !== 1 || counts.size !== 2)) continue;
      kids.forEach((k, i) => k.setAttribute('data-choice-probe', `g${n}-${i}`));
      groups.push({
        ids: kids.map((_, i) => `g${n}-${i}`),
        texts: kids.map((k) => (k.getAttribute('aria-label') || k.textContent || '').trim().slice(0, 20)),
        uniform,
        semantic: kids.some((k) => k.matches('[role=tab],[role=radio],[aria-pressed],[aria-selected]')),
      });
      n++;
    }
    return groups;
  }, scope);
}

/** Prefix on a signature whose control is disabled: unavailable, not selected. */
export const DISABLED_MARK = 'disabled|';

const signatureOf = (page: Page, id: string) =>
  page.evaluate(({ probe, mark }) => {
    const el = document.querySelector<HTMLElement>(`[data-choice-probe="${probe}"]`);
    if (!el) return '';
    const cs = getComputedStyle(el);
    const look = [cs.backgroundColor, cs.color, cs.fontWeight, cs.borderTopColor, cs.boxShadow].join('|');
    return el.matches(':disabled, [aria-disabled="true"]') ? `${mark}${look}` : look;
  }, { probe: id, mark: DISABLED_MARK });

/**
 * A single-choice group's click moves the one "selected" look onto the clicked option while every option stays
 * rendered. A click that closes the surface, navigates away (options vanish) or restyles just the clicked control
 * is not a selection, and neither is a stepper reaching its bound (a selected option is never disabled).
 */
export function selectionMoved(before: string[], after: string[], t: number): boolean {
  if (after.some((s) => s === '') || after[t] === before[t]) return false;
  if (after[t].startsWith(DISABLED_MARK)) return false;
  const count = (xs: string[], s: string) => xs.filter((x) => x === s).length;
  if (count(after, after[t]) !== 1) return false;
  const oddBefore = before.findIndex((s) => count(before, s) === 1);
  if (new Set(before).size === 1) return true;
  if (before.length === 2) return after[t] === before[1 - t] && after[1 - t] === before[t];
  // 3+ options: the previously selected option now looks like the others.
  return oddBefore !== -1 && oddBefore !== t && after.some((s, i) => i !== t && i !== oddBefore && s === after[oddBefore]);
}

/**
 * Finds hand-built single-choice groups without trusting aria: structurally identical sibling controls, one
 * styled differently, confirmed by clicking a non-selected option and watching the differing style move.
 * `reopen` restores the view after each click so state does not leak.
 */
export async function detectHandBuiltToggles(page: Page, view: string, scope: GroupScope, reopen: () => Promise<void>): Promise<string[]> {
  const total = Math.min((await findChoiceGroups(page, scope)).length, 6);
  const findings: string[] = [];
  for (let gi = 0; gi < total; gi++) {
    let g = (await findChoiceGroups(page, scope))[gi];
    if (!g) break;
    const { texts, semantic } = g;
    const first = await Promise.all(g.ids.map((id) => signatureOf(page, id)));
    const counts = new Map<string, number>();
    first.forEach((s) => counts.set(s, (counts.get(s) ?? 0) + 1));
    const targets = first.map((_, i) => i).filter((i) => g.uniform || first.length === 2 || counts.get(first[i]) !== 1);
    let confirmed = false;
    for (const t of targets) {
      g = (await findChoiceGroups(page, scope))[gi];
      if (!g) break;
      const before = await Promise.all(g.ids.map((id) => signatureOf(page, id)));
      const clicked = await page.locator(`[data-choice-probe="${g.ids[t]}"]`).click({ timeout: 2000 }).then(() => true, () => false);
      if (clicked) {
        // Park the pointer and drop focus so hover and focus styling are not mistaken for selection.
        await page.mouse.move(0, 0);
        await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
        // Let the selection's style transition finish before reading it.
        await page.evaluate(async () => {
          const finite = document.getAnimations().filter((a) => a.effect?.getComputedTiming().endTime !== Infinity);
          await Promise.all(finite.map((a) => a.finished.catch(() => undefined)));
          await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        });
        const after = await Promise.all(g.ids.map((id) => signatureOf(page, id)));
        confirmed = selectionMoved(before, after, t);
      }
      await reopen();
      if (confirmed) break;
    }
    if (!confirmed && !semantic) continue;
    findings.push(`${confirmed ? 'hand-built toggle' : 'possible hand-built toggle (not click-confirmed)'} (${texts.length} options: ${texts.join(', ')}); use the shared segmented toggle: ${view}`);
  }
  return findings;
}
