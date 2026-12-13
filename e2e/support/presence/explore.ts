import type { Page } from '@playwright/test';
import type { PresenceEvent } from './recorder';

/** Longest the observation after an action may last. */
export const ACTION_WAIT_MS = 900;
/** The page counts as settled once nothing has changed in the DOM and no animation has run for this long. */
const QUIET_MS = 350;

/**
 * Observation window after an action: ends once the DOM has been quiet (no mutations, no running animations)
 * for QUIET_MS, or at ACTION_WAIT_MS. The quiet period outlasts staggered enters and delayed mounts, so the
 * recorder still sees each element's whole motion; a view that does nothing is released after QUIET_MS.
 */
export async function observeUntilQuiet(page: Page): Promise<void> {
  await page.evaluate(({ quiet, max }) => new Promise<void>((resolve) => {
    const start = performance.now();
    let lastChange = start;
    const touch = () => { lastChange = performance.now(); };
    const observer = new MutationObserver(touch);
    observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, characterData: true });
    let frame = 0;
    const finish = () => { observer.disconnect(); cancelAnimationFrame(frame); resolve(); };
    const check = () => {
      const now = performance.now();
      if (document.getAnimations().some((a) => a.playState === 'running' && a.effect?.getComputedTiming().endTime !== Infinity)) lastChange = now;
      if (now - lastChange >= quiet || now - start >= max) finish();
      else frame = requestAnimationFrame(check);
    };
    frame = requestAnimationFrame(check);
  }), { quiet: QUIET_MS, max: ACTION_WAIT_MS });
}

export interface PresenceRecord {
  view: string;
  trigger: string;
  phase: 'open' | 'close';
  event: PresenceEvent;
}

export interface ExploreOptions {
  view: string;
  /** Comma-separated roots the app paints into. */
  scope: string;
  /** Controls never clicked because they leave the view (the main nav). */
  exclude: string;
  /** Restores the view from scratch (open + settle). The explorer restarts recording afterwards. */
  reopen: () => Promise<void>;
  /** Controls whose click leaves the view (page switching is out of scope). */
  skip?: RegExp;
  maxTargets?: number;
}

export interface ExploreResult { records: PresenceRecord[]; targets: string[]; skipped: string[] }

/** Matched on the control's accessible label; never click a control that destroys data or the session. */
const DESTRUCTIVE = /delete|remove|clear all|sign out|log out|reset|cancel plan/i;

interface Target { key: string; label: string; kind: 'button' | 'input' }

async function enumerateTargets(page: Page, scope: string, exclude: string): Promise<Target[]> {
  return page.evaluate(({ roots, excludeSel }) => {
    const sel = 'button, [role=button], [role=tab], [role=menuitem], [role=switch], [role=checkbox], [role=option], summary, [aria-expanded], [aria-haspopup], input, textarea, select';
    const seen = new Map<string, number>();
    const out: { key: string; label: string; kind: 'button' | 'input' }[] = [];
    for (const el of Array.from(document.querySelectorAll<HTMLElement>(sel))) {
      if (!el.closest(roots) || el.closest(excludeSel)) continue;
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      if (r.width < 8 || r.height < 8 || r.bottom <= 0 || r.top >= innerHeight || r.right <= 0 || r.left >= innerWidth) continue;
      if (cs.visibility !== 'visible' || cs.display === 'none' || cs.pointerEvents === 'none') continue;
      if ((el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true') continue;
      const label = (el.getAttribute('aria-label') || el.getAttribute('title') || el.getAttribute('placeholder') || el.textContent || el.id || el.className.toString()).trim().replace(/\s+/g, ' ').slice(0, 40);
      const kind = el.matches('input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]), textarea') ? 'input' : 'button';
      const base = `${el.tagName.toLowerCase()}|${label}`;
      const n = seen.get(base) ?? 0;
      seen.set(base, n + 1);
      out.push({ key: `${base}|${n}`, label, kind });
    }
    return out;
  }, { roots: scope, excludeSel: exclude });
}

/** Tags the element for `key` so Playwright can click it with a real pointer. */
async function mark(page: Page, key: string, scope: string): Promise<boolean> {
  return page.evaluate(({ k, roots }) => {
    document.querySelectorAll('[data-presence-probe]').forEach((e) => e.removeAttribute('data-presence-probe'));
    const [tag, label, nth] = [k.split('|')[0], k.split('|').slice(1, -1).join('|'), Number(k.split('|').pop())];
    const sel = 'button, [role=button], [role=tab], [role=menuitem], [role=switch], [role=checkbox], [role=option], summary, [aria-expanded], [aria-haspopup], input, textarea, select';
    let n = 0;
    for (const el of Array.from(document.querySelectorAll<HTMLElement>(sel))) {
      if (!el.closest(roots) || el.tagName.toLowerCase() !== tag) continue;
      const l = (el.getAttribute('aria-label') || el.getAttribute('title') || el.getAttribute('placeholder') || el.textContent || el.id || el.className.toString()).trim().replace(/\s+/g, ' ').slice(0, 40);
      if (l !== label) continue;
      if (n++ === nth) { el.setAttribute('data-presence-probe', '1'); return true; }
    }
    return false;
  }, { k: key, roots: scope });
}

/** Cheap structural fingerprint: unchanged after an undo means the view is back to where it started. */
export async function signature(page: Page, scope: string): Promise<string> {
  return page.evaluate((roots) => {
    let visible = 0;
    for (const el of Array.from(document.querySelectorAll<HTMLElement>(roots.split(',').map((r) => `${r.trim()} *`).join(', ')))) {
      const r = el.getBoundingClientRect();
      if (r.width >= 12 && r.height >= 12 && r.bottom > 0 && r.top < innerHeight && getComputedStyle(el).visibility === 'visible') visible++;
    }
    const expanded = Array.from(document.querySelectorAll('[aria-expanded]')).map((e) => e.getAttribute('aria-expanded')).join('');
    const portal = Array.from(document.querySelectorAll(roots)).reduce((n, r) => n + r.childElementCount, 0);
    return `${visible}|${expanded}|${portal}|${document.querySelectorAll('[role=dialog],[role=menu],[role=listbox]').length}`;
  }, scope);
}

async function drain(page: Page, flush = true): Promise<PresenceEvent[]> {
  return page.evaluate((f) => window.__presence.drain(f), flush);
}

/** Runs `action` with recording on and returns the events it caused (enters and exits). */
export async function recordStep(page: Page, view: string, trigger: string, action: () => Promise<void>, phase: 'open' | 'close' = 'open'): Promise<PresenceRecord[]> {
  await page.evaluate(() => { window.__presence.refresh(); window.__presence.drain(false); });
  await action();
  await observeUntilQuiet(page);
  return (await drain(page)).map((event) => ({ view, trigger, phase, event }));
}

/**
 * Clicks every reactive control in the open view, then undoes the click, so
 * both the appearance and the disappearance of whatever it toggles is recorded.
 * Recording must already be started on the open view.
 */
export async function exploreView(page: Page, opts: ExploreOptions): Promise<ExploreResult> {
  const { view, scope, exclude, reopen, skip, maxTargets = 40 } = opts;
  const records: PresenceRecord[] = [];
  const skipped: string[] = [];
  const all = await enumerateTargets(page, scope, exclude);
  const targets = all.filter((t) => {
    if (DESTRUCTIVE.test(t.label) || skip?.test(t.label)) { skipped.push(`${t.label} (excluded by label)`); return false; }
    return true;
  });
  if (targets.length > maxTargets) targets.slice(maxTargets).forEach((t) => skipped.push(`${t.label} (over the ${maxTargets} target cap)`));

  const restore = async () => {
    await page.evaluate(() => window.__presence.stop());
    await reopen();
    await page.evaluate(() => window.__presence.start());
  };

  const baseline = await signature(page, scope);
  for (const target of targets.slice(0, maxTargets)) {
    if (!(await mark(page, target.key, scope))) { skipped.push(`${target.label} (not present)`); continue; }
    const probe = page.locator('[data-presence-probe="1"]');
    try {
      records.push(...await recordStep(page, view, target.label, async () => {
        if (target.kind === 'input') {
          await probe.click({ timeout: 2000 });
          await page.keyboard.type('abc', { delay: 40 });
        } else {
          await probe.click({ timeout: 2000 });
        }
      }));
    } catch {
      skipped.push(`${target.label} (click failed)`);
      await restore();
      continue;
    }

    if (target.kind === 'input') {
      records.push(...await recordStep(page, view, target.label, async () => {
        await page.keyboard.press('ControlOrMeta+a');
        await page.keyboard.press('Backspace');
      }, 'close'));
    } else {
      records.push(...await recordStep(page, view, target.label, () => page.keyboard.press('Escape'), 'close'));
    }
    if ((await signature(page, scope)) === baseline) continue;

    if (await mark(page, target.key, scope)) {
      records.push(...await recordStep(page, view, target.label, async () => { await probe.click({ timeout: 2000 }).catch(() => undefined); }, 'close'));
    }
    if ((await signature(page, scope)) === baseline) continue;

    const closer = page.locator('[aria-label*="close" i], [aria-label="Back" i], [aria-label*="dismiss" i]').locator('visible=true').last();
    if (await closer.count()) {
      records.push(...await recordStep(page, view, target.label, async () => { await closer.click({ timeout: 2000 }).catch(() => undefined); }, 'close'));
    }
    if ((await signature(page, scope)) !== baseline) await restore();
  }
  return { records, targets: targets.map((t) => t.label), skipped };
}
