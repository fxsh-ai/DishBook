import { test, expect } from '@playwright/test';
import { appConfig as app } from './app.config';
import { openView, viewsFor } from './support/appConfig';
import { pressProblems } from './support/audits/controls';

/**
 * One press model: while held, every pressable control scales to `press.scale` with no translate or skew, and
 * no glow animation runs on it. Each press is released off the control, so nothing navigates.
 */

const views = viewsFor(app, 'press');

test.describe(`${app.name}: press model`, () => {
  for (const view of views) {
    test(`every control on ${view.name} presses to scale ${app.press.scale}`, async ({ page }) => {
      await openView(page, app, view, { size: { width: 390, height: 844 }, backdrop: 'flat' });
      const { pressed, problems } = await pressProblems(page, app.press);
      expect(pressed, `${view.name} exposes pressable controls`).toBeGreaterThan(0);
      expect(problems).toEqual([]);
    });
  }
});
