import { test, expect } from '@playwright/test';
import { appConfig as app } from './app.config';
import { openView, viewNamed } from './support/appConfig';
import { crossfadeProblems, sampleControlAfter } from './support/audits/controls';

/**
 * A control that toggles between enabled and disabled must crossfade, not snap: every frame of its fill, text
 * colour, border colour and opacity is sampled for 400ms after each toggle.
 */

test.describe(`${app.name}: disabled state crossfades`, () => {
  test('the app declares at least one control that turns disabled', () => {
    expect(app.disabledFade.length, 'add a disabledFade case to app.config.ts').toBeGreaterThan(0);
  });

  for (const fade of app.disabledFade) {
    test(`${fade.name} crossfades to enabled and back to disabled`, async ({ page }) => {
      await openView(page, app, viewNamed(app, fade.view), { size: { width: 390, height: 844 } });
      const control = fade.control(page);
      await expect(control).toBeDisabled();

      const on = await sampleControlAfter(page, control, () => fade.enable(page));
      await expect(control).toBeEnabled();
      expect(crossfadeProblems(on, `${fade.name} enabling`)).toEqual([]);

      const off = await sampleControlAfter(page, control, () => fade.disable(page));
      await expect(control).toBeDisabled();
      expect(crossfadeProblems(off, `${fade.name} disabling`)).toEqual([]);
    });
  }
});
