import { test, expect, type Page } from '@playwright/test';
import { appConfig as app } from './app.config';
import { openView, viewNamed, viewsFor, within, type AppView } from './support/appConfig';
import { installPresenceRecorder } from './support/presence/recorder';
import { exploreView } from './support/presence/explore';
import { installFlashRecorder, recordFlashes } from './support/presence/flash';
import { judgeRecords, recorderOptions } from './support/presence/report';

/**
 * Reactive presence: everything that appears or disappears because the user did something must animate in
 * and out. The explorer clicks every control in each view (never the main nav) and undoes it; the recorder
 * judges the resulting insertions and removals. Transitions must also raise no one-frame flash.
 */

const SIZE = { width: 430, height: 932 };

async function load(page: Page, view: AppView) {
  await openView(page, app, view, { size: SIZE, backdrop: 'flat' });
  await page.evaluate(() => window.__presence.start());
}

test.describe(`${app.name}: presence animation`, () => {
  test.describe.configure({ timeout: 6 * 60_000 });
  for (const view of viewsFor(app, 'presence')) {
    test(`everything ${view.name} shows or hides animates in and out`, async ({ page }, testInfo) => {
      await installPresenceRecorder(page, recorderOptions(app));
      await load(page, view);
      const result = await exploreView(page, {
        view: view.name, scope: app.scope, exclude: app.nav.selector, reopen: () => load(page, view),
        skip: app.presence.skip, maxTargets: app.presence.maxTargets,
      });
      const { failures, warnings } = judgeRecords(result.records);
      await testInfo.attach('explored.json', { body: JSON.stringify({ targets: result.targets, skipped: result.skipped, warnings }, null, 2), contentType: 'application/json' });
      if (warnings.length) console.warn(`${view.name}: ${warnings.length} presence warning(s)\n${warnings.join('\n')}`);
      expect(result.targets.length, `${view.name} has controls to explore`).toBeGreaterThan(0);
      expect(failures, 'elements that pop in or out without animating').toEqual([]);
    });
  }

  for (const transition of app.transitions) {
    test(`${transition.name} raises no flicker, blank frame or stray render`, async ({ page }) => {
      await installFlashRecorder(page, within(app.scope));
      await openView(page, app, viewNamed(app, transition.from), { size: SIZE, backdrop: 'flat' });
      const flashes = await recordFlashes(page, () => transition.trigger(page));
      expect(flashes.map((f) => `${f.detector}: ${f.label}: ${f.detail}`)).toEqual([]);
    });
  }
});
