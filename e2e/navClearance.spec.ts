import { test, expect } from '@playwright/test';
import { appConfig as app } from './app.config';
import { allSizes, openView, viewsFor } from './support/appConfig';
import { gapToNav } from './support/audits/geometry';

/**
 * No view's last visible content may touch the floating nav, at any supported size. Fitting without scrolling
 * is not enough: content can fit inside the page's own bottom padding and still sit under the nav.
 */

const views = viewsFor(app, 'navClearance');

test.describe(`${app.name}: content clears the nav`, () => {
  test('app.config.ts declares views for this audit', () => {
    expect(views.length, 'views not skipped for navClearance').toBeGreaterThan(0);
  });

  for (const size of allSizes(app)) {
    for (const view of views) {
      test(`${view.name} clears the nav by ${app.minNavGapPx}px at ${size.width}x${size.height}`, async ({ page }) => {
        await openView(page, app, view, { size });
        const { gap, lowest } = await gapToNav(page, view.root, app.nav.selector);
        expect(gap, `${view.name}: ${lowest} vs nav`).toBeGreaterThanOrEqual(app.minNavGapPx);
      });
    }
  }
});
