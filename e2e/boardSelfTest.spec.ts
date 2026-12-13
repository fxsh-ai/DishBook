import { test, expect, type Page } from '@playwright/test';
import { demoAppConfig, type DemoFlaw } from './fixtures/demo-app/demoApp.config';
import { openView, settleApp, viewNamed, type AppConfig } from './support/appConfig';
import { startTransition, transitionNamed } from './support/motionRun';
import { collectBoardCandidates } from './support/board/candidates';
import { judgeBoards, measureBoards } from './support/board/measure';
import { boardsThroughTransition } from './support/board/motion';
import { blurEffects, deadBlurs } from './support/board/liveBlur';

/**
 * The board audits must catch planted broken boards and must not flag the correct boards beside them. Every case
 * runs on the demo kit page (real GlassCards, the kit's glass tokens) over the checkerboard. If a test here fails,
 * fix the detector, never the planted defect.
 */

const kitWith = (flaws: DemoFlaw[]): AppConfig => demoAppConfig(flaws);

async function openKit(page: Page, app: AppConfig, height = 932) {
  await openView(page, app, viewNamed(app, 'kit'), { size: { width: 430, height }, backdrop: 'checker' });
}

async function judge(page: Page, app: AppConfig, { minOpacity, scaleByOpacity = false }: { minOpacity?: number; scaleByOpacity?: boolean } = {}) {
  await settleApp(page, app);
  const { candidates, fadeBoxes } = await collectBoardCandidates(page, app, minOpacity === undefined ? {} : { minOpacity });
  const measures = await measureBoards(page, await page.screenshot(), candidates, fadeBoxes);
  return { candidates, measures, failures: judgeBoards(candidates, measures, { scaleByOpacity }) };
}

test.describe('board self-test: board coverage', () => {
  test('a bare card, an unblurred card and a twin that lost its fill are caught; the real card is not', async ({ page }, testInfo) => {
    const app = kitWith(['bare-card', 'unblurred-card', 'twin-lost']);
    await openKit(page, app);
    const { candidates, measures, failures } = await judge(page, app);
    await testInfo.attach('candidates.json', {
      body: JSON.stringify(candidates.map((c) => ({ testId: c.testId, label: c.label, rules: c.rules, ...measures[c.idx] })), null, 2),
      contentType: 'application/json',
    });
    const ours = ['kit-card-first', 'kit-card-second', 'kit-card-unblurred', 'kit-card-bare'];
    for (const id of ours) expect(candidates.some((c) => c.testId === id), `${id} was not collected as a board candidate`).toBe(true);
    expect(failures.filter((f) => ours.includes(f.testId)).map((f) => `${f.testId}: ${f.detector}`).sort()).toEqual([
      'kit-card-bare: no-board',
      'kit-card-second: board-inconsistent',
      'kit-card-unblurred: board-unblurred',
    ]);
  });

  /**
   * Patterns that are not boards, each beside the broken board it resembles. The legit half must not be flagged (or
   * not collected at all); the planted half must still be reported. Planted into the page directly so the cases sit
   * next to each other on one screen.
   */
  test('legit non-board layouts pass, their broken look-alikes are caught', async ({ page }, testInfo) => {
    const app = kitWith([]);
    await openKit(page, app, 2000);
  await page.evaluate(() => {
    const glass = 'background: var(--universal-glass-bg); backdrop-filter: var(--universal-glass-blur); -webkit-backdrop-filter: var(--universal-glass-blur); border: var(--universal-glass-border); border-radius: 20px;';
    // What GlassCard renders when asked for no fill and no blur (it then marks itself data-glass-boxless).
    const boxless = 'background: transparent; backdrop-filter: none; -webkit-backdrop-filter: none; border: none; box-shadow: none;';
    const centred = 'display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; width: 380px; height: 120px; color: #fff;';
    const icon = '<svg width="24" height="24" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="#fff"/></svg>';
    const row = (name: string) => `<div data-testid="${name}" style="display: flex; justify-content: space-between; gap: 12px; padding: 10px 6px; border-radius: 10px; color: #fff;"><span>${name} title</span><span>row detail</span></div>`;
    const separator = '<div role="separator" style="height: 1px; background: rgba(255,255,255,0.06);"></div>';
    // List cards carry no drop shadow in the app; one would darken the backdrop of the card below it.
    const card = (id: string, extra: string) => `<div data-testid="${id}" class="glass-card" style="${glass} box-shadow: none; ${extra} display: flex; gap: 10px; align-items: center; height: 64px; padding: 0 16px; color: #fff;"><span>${id}</span><span>card detail</span></div>`;
    const panel = document.createElement('div');
    panel.setAttribute('data-testid', 'planted-layouts');
    panel.setAttribute('style', 'position: fixed; inset: 0 0 auto 0; z-index: 10000; display: flex; flex-direction: column; gap: 14px; padding: 16px 25px;');
    panel.innerHTML = `
      <div data-testid="legit-action-header" style="${centred}"><strong>Prep for a new Test</strong><button aria-label="Add" style="width: 44px; height: 44px; border-radius: 50%; border: 0; ${glass}">${icon}</button></div>
      <div data-testid="planted-bare-empty" style="${centred}">${icon}<span>Nothing saved yet</span></div>
      <div data-testid="legit-grouped-list" class="glass-card" style="${glass} padding: 6px 10px; width: 380px;">${row('legit-row-a')}${separator}${row('legit-row-b')}</div>
      <div data-testid="planted-row-list" style="padding: 6px 10px; width: 380px;">${row('planted-row-a')}${separator}${row('planted-row-b')}</div>
      <div data-testid="legit-wrapper-twins" style="display: flex; flex-direction: column; gap: 10px;">
        <div>${card('legit-wrapped-card', '')}</div>
        <div><div data-testid="legit-helper-text" style="color: rgba(255,255,255,0.65); font-size: 13px;">Helper text under a card <strong>with detail</strong></div></div>
      </div>
      <div class="glass-card" style="${glass} display: flex; gap: 12px; align-items: center; padding: 14px 16px; width: 380px; color: #fff;">
        <span>Badges</span>
        <span data-testid="legit-tinted-badge" data-ui="container" data-ui-variant="badge" style="background: rgba(217,119,87,0.16); backdrop-filter: var(--universal-glass-blur); color: #D97757; padding: 0.15rem 0.5rem; font-size: 0.68rem; font-weight: 700; border-radius: 10px;">NOTES</span>
        <span data-testid="legit-round-glass" class="glass-card" style="${glass} box-shadow: none; border-radius: 50%; width: 36px; height: 36px; padding: 0; display: flex; align-items: center; justify-content: center;">${icon}</span>
        <span data-testid="planted-round-bare" data-ui="container" data-ui-variant="pill" style="border-radius: 50%; width: 36px; height: 36px; display: flex; align-items: center; justify-content: center;">${icon}</span>
        <span data-testid="planted-bare-badge" data-ui="container" data-ui-variant="badge" style="color: #D97757; padding: 0.15rem 0.5rem; font-size: 0.68rem; font-weight: 700; border-radius: 10px;">NOTES</span>
      </div>
      <div data-testid="legit-boxless-wrapper" class="glass-card" data-ui="glass-card" data-glass-boxless="true" style="${boxless} border-radius: 0; display: flex; flex-direction: column; gap: 8px; width: 380px;">
        ${card('legit-boxed-in-wrapper', '')}
        <div data-testid="planted-boxless-card" class="glass-card" data-ui="glass-card" data-glass-boxless="true" style="${boxless} display: flex; gap: 10px; align-items: center; height: 64px; padding: 0 16px; border-radius: 20px; color: #fff;"><span>boxless card</span><span>card detail</span></div>
        <div data-testid="planted-opted-out" data-board="layout" style="display: flex; gap: 10px; align-items: center; height: 64px; padding: 0 16px; border-radius: 20px; color: #fff;"><span>opted out card</span><span>card detail</span></div>
      </div>
      <div data-testid="legit-board-list" class="glass-card" data-glass-boxless="true" style="${boxless} border-radius: 20px; display: flex; flex-direction: column; gap: 4px; width: 380px;">
        <span style="color: #D97757; font-size: 11px;">Most recent</span>
        ${card('legit-listed-card-a', '')}
        ${card('legit-listed-card-b', '')}
      </div>
      <div data-testid="legit-short-board-list" class="glass-card" data-glass-boxless="true" style="${boxless} border-radius: 20px; display: flex; flex-direction: column; gap: 4px; width: 380px; height: 190px;">
        <span style="color: #D97757; font-size: 11px;">AI recommended</span>
        ${card('legit-only-listed-card', '')}
      </div>
      <div data-testid="planted-bare-with-badge" style="display: flex; gap: 10px; align-items: center; height: 64px; width: 380px; padding: 0 16px; border-radius: 20px; color: #fff;">
        <span>bare card</span><span>with a badge</span>
        <span class="glass-card" style="${glass} padding: 2px 8px; font-size: 11px;">NEW</span>
      </div>
      <div style="position: relative; display: flex; flex-direction: column; gap: 10px; width: 380px;">
        ${card('legit-card-under-fade', '')}
        <div data-testid="planted-bare-under-fade" style="display: flex; gap: 10px; align-items: center; height: 64px; padding: 0 16px; border-radius: 16px; color: #fff;"><span>bare under fade</span><span>card detail</span></div>
        <div style="position: absolute; left: -4px; right: -4px; bottom: -4px; height: 150px; pointer-events: none; background: linear-gradient(to bottom, rgba(0,0,0,0), rgba(0,0,0,0.6));"></div>
      </div>`;
    // The fixture's own boards would sit under the planted ones and blur for them, so they are taken out.
    const root = document.getElementById('root');
    for (const child of Array.from(root?.children ?? [])) (child as HTMLElement).style.display = 'none';
    // #root paints the checker backdrop, so it keeps the viewport's height once its content is hidden.
    if (root) root.style.minHeight = '100vh';
    root?.appendChild(panel);
  });
    const { candidates, measures, failures } = await judge(page, app);
    await testInfo.attach('candidates.json', {
      body: JSON.stringify(candidates.map((c) => ({ testId: c.testId, label: c.label, rules: c.rules, ...measures[c.idx] })), null, 2),
      contentType: 'application/json',
    });

    const collected = (id: string) => candidates.some((c) => c.testId === id);
    // Layout wrappers that are not boards are not even collected.
    for (const id of ['legit-action-header', 'legit-row-a', 'legit-row-b', 'legit-helper-text', 'legit-boxless-wrapper', 'legit-board-list', 'legit-short-board-list']) {
      expect(collected(id), `${id} was collected as a board candidate`).toBe(false);
    }
    // Their look-alikes and the real boards beside them are.
    for (const id of ['planted-bare-empty', 'planted-row-a', 'planted-row-b', 'legit-grouped-list', 'legit-wrapped-card', 'legit-tinted-badge', 'planted-bare-badge', 'legit-round-glass', 'planted-round-bare', 'legit-card-under-fade', 'planted-bare-under-fade', 'legit-boxed-in-wrapper', 'planted-boxless-card', 'planted-opted-out', 'legit-listed-card-a', 'legit-listed-card-b', 'legit-only-listed-card', 'planted-bare-with-badge']) {
      expect(collected(id), `${id} was not collected as a board candidate`).toBe(true);
    }

    const ids = new Set(candidates.map((c) => c.testId).filter((id) => id.startsWith('legit-') || id.startsWith('planted-')));
    expect(failures.filter((f) => ids.has(f.testId)).map((f) => `${f.testId}: ${f.detector}`).sort()).toEqual([
      'planted-bare-badge: no-board',
      // A small board inside a bare card does not make the card a list of boards.
      'planted-bare-with-badge: no-board',
      // Leak is read inside a round button's circle and off its icon, so the box corners do not count against it.
      'planted-round-bare: no-board',
      'planted-bare-empty: no-board',
      'planted-bare-under-fade: no-board',
      // Neither the boxless mark nor an opt-out marker exempts a card-shaped element.
      'planted-boxless-card: no-board',
      'planted-opted-out: no-board',
      'planted-row-a: no-board',
      'planted-row-b: no-board',
    ].sort());
  });

  /**
   * Mid-transition frames are judged with scaleByOpacity. A board that fades on itself lets (1 - opacity) of the
   * backdrop through and must pass; the same board under a fading ancestor loses its blur (the ancestor becomes its
   * backdrop root) and must be caught at every opacity.
   */
  test('a self-fading board keeps its blur, one under a fading ancestor is caught', async ({ page }, testInfo) => {
    const app = kitWith([]);
    await openKit(page, app);
    const opacities = [0.3, 0.6, 0.9];
  await page.evaluate((levels) => {
    // A fixed thin glass, not the app's token: an app with a near-opaque fill hides a lost blur by construction, and the
    // detector under test must be proven on a fill that lets the backdrop through.
    const glass = 'background: rgba(255, 255, 255, 0.06); backdrop-filter: blur(20px) saturate(140%); -webkit-backdrop-filter: blur(20px) saturate(140%); border: 1px solid rgba(255, 255, 255, 0.13); border-radius: 20px; box-shadow: none;';
    const card = (id: string, extra: string) => `<div data-testid="${id}" class="glass-card" style="${glass} ${extra} display: flex; gap: 10px; align-items: center; height: 64px; width: 380px; padding: 0 16px; color: #fff;"><span>${id}</span><span>card detail</span></div>`;
    const panel = document.createElement('div');
    panel.setAttribute('style', 'position: fixed; inset: 0 0 auto 0; z-index: 10000; display: flex; flex-direction: column; gap: 14px; padding: 16px 25px;');
    panel.innerHTML = levels.map((o) => `
      ${card(`legit-self-fade-${o}`, `opacity: ${o};`)}
      <div style="opacity: ${o};">${card(`planted-ancestor-fade-${o}`, '')}</div>`).join('');
    const root = document.getElementById('root');
    for (const child of Array.from(root?.children ?? [])) (child as HTMLElement).style.display = 'none';
    if (root) root.style.minHeight = '100vh';
    root?.appendChild(panel);
  }, opacities);
    const { candidates, measures, failures } = await judge(page, app, { minOpacity: 0.1, scaleByOpacity: true });
    await testInfo.attach('candidates.json', {
      body: JSON.stringify(candidates.map((c) => ({ testId: c.testId, opacity: c.opacity, ...measures[c.idx] })), null, 2),
      contentType: 'application/json',
    });
    const ids = opacities.flatMap((o) => [`legit-self-fade-${o}`, `planted-ancestor-fade-${o}`]);
    expect(ids.length).toBe(opacities.length * 2);
    for (const id of ids) expect(candidates.some((c) => c.testId === id), `${id} was not collected as a board candidate`).toBe(true);
    expect(failures.filter((f) => ids.includes(f.testId)).map((f) => `${f.testId}: ${f.detector}`).sort())
      .toEqual(opacities.map((o) => `planted-ancestor-fade-${o}: board-unblurred`).sort());
  });
});

test.describe('board self-test: motion and live blur', () => {
  test.describe.configure({ timeout: 180_000 });

  test('a nav that drops its glass mid-switch is caught', async ({ page }) => {
    const app = demoAppConfig(['nav-flicker']);
    const transition = transitionNamed(app, 'home -> list');
    await startTransition(page, app, transition, 'checker');
    const { findings } = await boardsThroughTransition(page, app, transition);
    const lines = findings.map((f) => `${f.detector} ${f.label} ${f.state}`);
    expect(findings.some((f) => f.label.includes('Home List Settings') && f.detector === 'no-board'), lines.join('\n')).toBe(true);
  });

  test('a glass card whose blur an ancestor killed is caught', async ({ page }) => {
    const app = kitWith(['dead-blur']);
    await openKit(page, app);
    const dead = deadBlurs(await blurEffects(page, app.layout.glass ?? ''));
    expect(dead.some((d) => d.includes('Morning focus')), dead.join('\n')).toBe(true);
  });
});
