import { test, expect } from '@playwright/test';
import { appConfig as app } from './app.config';
import { openView } from './support/appConfig';
import { navPairs, sequentialPageSwitchProblems } from './support/audits/motion';
import { MOTION_SIZE } from './support/motionRun';

/**
 * UI-ENTER-4 sequential page switches: the outgoing screen fades smoothly 1 -> 0 over 120ms with no
 * lift/scale while the incoming screen stays held hidden (opacity <= 0.02); once outgoing hits 0,
 * outgoing hides and incoming enters via UI-ENTER-3. Animations are paused at explicit times so
 * every sample is deterministic.
 */

const pairs = navPairs(app);

test.describe(`${app.name}: page switch motion`, () => {
  test('the app has at least two nav destinations', () => {
    expect(pairs.length, 'give two or more views a navTab in app.config.ts').toBeGreaterThan(0);
  });

  for (const [from, to] of pairs) {
    test(`UI-ENTER-4: ${from.name} -> ${to.name} hands off sequentially without overlap`, async ({ page }) => {
      await page.clock.install();
      await openView(page, app, from, { size: MOTION_SIZE, backdrop: 'flat' });
      expect(await sequentialPageSwitchProblems(page, app, from, to)).toEqual([]);
    });
  }
});
