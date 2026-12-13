import { test, expect, type Page } from '@playwright/test';
import { appConfig as app } from './app.config';
import { settleApp, type AppTransition } from './support/appConfig';
import { captureAnimation, collectSurfaces, type Frame, type Surface } from './support/visualAudit';
import { blurLosses, colourFlashes, instantEntries, popsWithoutFade, readDialogState, type DialogFrameState } from './support/audits/motion';
import { DURATION_MS, FRAME_MS, startTransition } from './support/motionRun';

/**
 * Frame-by-frame audit of every transition in app.config.ts. A settled screenshot cannot show a blur that drops
 * for 200ms or a card that flashes bright and settles, so each transition is stepped deterministically on the
 * fake clock and every frame is checked.
 */

async function triggerAndWaitCommit(page: Page, transition: AppTransition): Promise<void> {
  const before = await page.evaluate(() => ({
    anims: document.getAnimations().length,
    layers: document.querySelectorAll('[role="dialog"], [aria-modal="true"], .page-transition-layer').length,
  }));
  await transition.trigger(page);
  // Let async UI schedulers (e.g. React concurrent startTransition) commit DOM and start animations before stepTo(16).
  await page.waitForFunction(
    (prev) =>
      document.getAnimations().length > prev.anims ||
      document.querySelectorAll('[role="dialog"], [aria-modal="true"], .page-transition-layer').length > prev.layers,
    before,
    { timeout: 300 },
  ).catch(() => undefined);
}

test.describe(`${app.name}: motion integrity`, () => {
  test('the app declares transitions to audit', () => {
    expect(app.transitions.length, 'add transitions (or navTab views) to app.config.ts').toBeGreaterThan(0);
  });

  for (const transition of app.transitions) {
    const durationMs = transition.durationMs ?? DURATION_MS;
    test.describe(transition.name, () => {
      test('keeps background blur on every frame', async ({ page }) => {
        await startTransition(page, app, transition, 'checker');
        const frames = await captureAnimation(page, app.scope, () => triggerAndWaitCommit(page, transition), { durationMs, stepMs: FRAME_MS });
        expect(frames.flatMap((f) => f.surfaces).length, 'no surfaces captured; the transition did not run').toBeGreaterThan(0);
        expect(await blurLosses(page, frames, FRAME_MS)).toEqual([]);
      });

      test.describe('flat transition invariants', () => {
        test.describe.configure({ mode: 'serial' });
        let page: Page;
        let frames: Frame<DialogFrameState>[];
        let settled: Surface[];

        test.beforeAll(async ({ browser }) => {
          page = await browser.newPage();
          await startTransition(page, app, transition, 'flat');
          const probeAt = Array.from({ length: Math.ceil(durationMs / FRAME_MS) + 1 }, (_, i) => i * FRAME_MS);
          frames = await captureAnimation(
            page,
            app.scope,
            () => triggerAndWaitCommit(page, transition),
            { durationMs, stepMs: FRAME_MS, probe: { at: probeAt, run: readDialogState } },
          );
          await settleApp(page, app);
          settled = await collectSurfaces(page, app.scope);
        });

        test.afterAll(async () => {
          await page.close();
        });

        test('every appearing surface fades in with its screen', () => {
          expect(frames.length, 'frames captured').toBeGreaterThan(1);
          expect(popsWithoutFade(frames, app.motion.glassPansInstead)).toEqual([]);
        });

        test('every appearing surface animates in instead of appearing fully formed', () => {
          expect(frames.length, 'frames captured').toBeGreaterThan(1);
          expect(instantEntries(frames)).toEqual([]);
        });

        test('never flashes a colour outside its start/end range', async () => {
          expect(settled.length, 'no surfaces on the destination screen').toBeGreaterThan(0);
          const flashes = await colourFlashes(page, frames, settled, { flat: app.backdrop.flat, exitPanPx: app.motion.exitPanPx, endMs: transition.durationMs ?? DURATION_MS });
          expect(flashes).toEqual([]);
        });
      });
    });
  }
});
