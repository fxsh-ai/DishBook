import { test, expect } from '@playwright/test';
import { appConfig as app } from './app.config';
import { openView, viewsFor } from './support/appConfig';
import { controlSurfaceProblems, defaultAccentInputs, probeControls } from './support/audits/controlSurfaces';

/**
 * Every visible shared button keeps a full-strength glass surface (a disabled one dims its label, not its blur) and
 * really blurs the backdrop behind it; native inputs use the brand accent, not the browser's blue.
 */

const views = viewsFor(app, 'controls');

test.describe(`${app.name}: control surfaces`, () => {
  test('app.config.ts declares views for this audit', () => {
    expect(views.length, 'views not skipped for controls').toBeGreaterThan(0);
  });

  for (const view of views) {
    test(`controls keep full glass and the brand accent: ${view.name}`, async ({ page }) => {
      await openView(page, app, view, { size: { width: 390, height: 844 }, backdrop: 'checker' });
      const probes = await probeControls(page, app.controls);
      expect(probes.length, `${view.name}: shared controls found`).toBeGreaterThan(0);
      expect(controlSurfaceProblems(probes, app.controls), 'controls washed out or unblurred').toEqual([]);
      expect(await defaultAccentInputs(page, app.scope), 'inputs with the default blue accent').toEqual([]);
    });
  }
});
