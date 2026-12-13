import { test, expect } from '@playwright/test';
import { appConfig as app } from './app.config';
import { openView, viewNamed } from './support/appConfig';
import { sameShapeProblems, shapesOf } from './support/audits/shape';

/**
 * Visibly mismatched siblings: the actions of one step, or a row of choices, must share width, height and corner
 * radius. Each group is declared in app.config.ts (`shape.sameShape`).
 */

test.describe(`${app.name}: sibling actions share one shape`, () => {
  test('app.config.ts declares sibling groups', () => {
    expect(app.shape.sameShape.length, 'add shape.sameShape cases to app.config.ts').toBeGreaterThan(0);
  });

  for (const group of app.shape.sameShape) {
    test(`${group.name} are the same shape`, async ({ page }) => {
      await openView(page, app, viewNamed(app, group.view), { size: { width: 390, height: 844 } });
      const shapes = await shapesOf(page, group.selector, app.shape);
      expect(shapes.length, `${group.name}: actions found`).toBeGreaterThan(1);
      expect(sameShapeProblems(group.name, shapes)).toEqual([]);
    });
  }
});
