import { test, expect, type Page } from '@playwright/test';
import { appConfig as app } from './app.config';
import { openView, viewsFor } from './support/appConfig';
import { collectPaintedShapes, outlineProblems, squircleProblems, type PaintedShape } from './support/audits/shape';

/**
 * Every painted surface has exactly one outline, and every rounded surface is the app's continuous-corner squircle:
 * the figma-squircle path at the configured smoothing that the kit's Superellipse/GlassCard/Button clip to,
 * recomputed here for the surface's real size and one of the radius tokens (or a pill). A CSS border-radius
 * (circular arcs) or CSS `corner-shape: squircle` (superellipse(2)) is a different curve.
 */

const views = viewsFor(app, 'shape');

test.describe(`${app.name}: surface shape`, () => {
  test('app.config.ts declares views for this audit', () => {
    expect(views.length, 'views not skipped for shape').toBeGreaterThan(0);
  });

  for (const view of views) {
    test.describe(view.name, () => {
      test.describe.configure({ mode: 'serial' });
      let page: Page;
      let shapes: PaintedShape[];

      test.beforeAll(async ({ browser }) => {
        page = await browser.newPage();
        await openView(page, app, view, { size: { width: 430, height: 932 }, backdrop: 'flat' });
        shapes = await collectPaintedShapes(page, app.scope, app.shape);
      });

      test.afterAll(async () => {
        await page.close();
      });

      test('every surface has exactly one outline', () => {
        expect(shapes.length, 'no painted surfaces found').toBeGreaterThan(0);
        expect(outlineProblems(shapes)).toEqual([]);
      });

      test('every rounded surface is the continuous-corner squircle', () => {
        expect(shapes.filter((s) => s.clipPath.startsWith('path(')).length, 'no squircle-clipped surfaces found').toBeGreaterThan(0);
        expect(squircleProblems(shapes, app.shape)).toEqual([]);
      });
    });
  }
});
