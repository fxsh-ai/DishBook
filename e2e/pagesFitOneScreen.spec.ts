import { test, expect } from '@playwright/test';
import { appConfig as app } from './app.config';
import { allSizes, openView, viewsFor } from './support/appConfig';
import { verticalOverflow } from './support/audits/geometry';

/**
 * Every view fits one screen: its own scroll container does not overflow at any supported size. A view that
 * scrolls by design opts out with `skip: { fit: '<reason>' }`.
 */

const views = viewsFor(app, 'fit');

test.describe(`${app.name}: views fit one screen`, () => {
  test('app.config.ts declares views for this audit', () => {
    expect(views.length, 'views not skipped for fit').toBeGreaterThan(0);
  });

  for (const size of allSizes(app)) {
    for (const view of views) {
      test(`${view.name} needs no scrolling at ${size.width}x${size.height}`, async ({ page }) => {
        await openView(page, app, view, { size });
        expect(await verticalOverflow(page, view.root, app.reservedBottomVar), `${view.name} overflows by this many px`).toBeLessThanOrEqual(0);
      });
    }
  }
});
