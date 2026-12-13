import { test, expect } from '@playwright/test';
import { appConfig as app } from './app.config';
import { openView, viewsFor } from './support/appConfig';
import { blurEffects, deadBlurs } from './support/board/liveBlur';

/**
 * Every glass surface (`layout.glass`) really blurs the page behind it: switching its own backdrop-filter off over
 * the checkerboard changes what it shows. A blur killed by a backdrop-root ancestor changes nothing.
 */

const views = viewsFor(app, 'board');

test.describe(`${app.name}: glass blur is alive`, () => {
  // Serial so the closing test sees every view's count: a glass selector that matches nothing anywhere measures no
  // blur and would pass every view. A single view may hold no glass (a sheet whose panel is opaque).
  test.describe.configure({ mode: 'serial' });
  let measured = 0;
  test('app.config.ts declares glass selector and views', () => {
    expect(app.layout.glass, 'set layout.glass in app.config.ts').toBeTruthy();
    expect(views.length, 'views not skipped for board').toBeGreaterThan(0);
  });

  for (const view of views) {
    test(`glass surfaces on ${view.name} blur the backdrop`, async ({ page }) => {
      const glass = app.layout.glass ?? '';
      await openView(page, app, view, { size: { width: 430, height: 932 }, backdrop: 'checker' });
      const effects = await blurEffects(page, glass, view.root);
      measured += effects.length;
      expect(deadBlurs(effects)).toEqual([]);
    });
  }

  test('glass surfaces were measured on at least one view', () => {
    expect(measured, 'glass surfaces measured').toBeGreaterThan(0);
  });
});
