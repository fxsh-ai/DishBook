import { test, expect } from '@playwright/test';
import { appConfig as app } from './app.config';
import { allSizes, openView, viewsFor } from './support/appConfig';
import { sidewaysProblems } from './support/audits/geometry';

/**
 * Nothing may sit past the left or right edge of the screen or scroll sideways, on any view, at phone and
 * desktop widths. Selectors in `overflowExempt` (an off-canvas drawer) are skipped.
 */

const views = viewsFor(app, 'overflow');

test.describe(`${app.name}: no sideways overflow`, () => {
  test('app.config.ts declares views for this audit', () => {
    expect(views.length, 'views not skipped for overflow').toBeGreaterThan(0);
  });

  for (const size of allSizes(app)) {
    for (const view of views) {
      test(`${view.name} stays inside the screen at ${size.width}x${size.height}`, async ({ page }) => {
        await openView(page, app, view, { size });
        expect(await sidewaysProblems(page, app.overflowExempt)).toEqual([]);
      });
    }
  }
});
