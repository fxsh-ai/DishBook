import { test, expect } from '@playwright/test';
import { appConfig as app } from './app.config';
import { openView, viewNamed } from './support/appConfig';
import { expectedDelays, installStaggerSampler, sectionDelays } from './support/audits/stagger';

/**
 * Sections of a view enter one after another, `stagger.stepMs` apart in document order and capped at
 * `stagger.capSteps` steps. The computed animation-delay is sampled on every frame while the view opens.
 */

test.describe(`${app.name}: section stagger`, () => {
  test('app.config.ts declares staggered views', () => {
    expect(app.stagger.cases.length, 'add stagger.cases to app.config.ts').toBeGreaterThan(0);
  });

  for (const c of app.stagger.cases) {
    test(`${c.name} stagger in ${app.stagger.stepMs}ms apart`, async ({ page }) => {
      await installStaggerSampler(page, c.sections);
      await openView(page, app, viewNamed(app, c.view), { size: { width: 430, height: 932 }, backdrop: 'flat' });
      const delays = await sectionDelays(page);
      expect(delays.length, `${c.name}: staggered sections`).toBeGreaterThan(1);
      expect(delays, `${c.name}: entrance delays`).toEqual(expectedDelays(delays.length, app.stagger.stepMs, app.stagger.capSteps));
    });
  }
});
