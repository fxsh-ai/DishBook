import { test, expect } from '@playwright/test';
import { expectNoA11yViolations } from './support/a11y';

const ACCESSIBLE = `<main><h1>Title</h1><button type="button">Save</button><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" alt="Logo"></main>`;
const BROKEN = `<main><h1>Title</h1><button type="button"></button><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw="></main>`;

test.describe('expectNoA11yViolations', () => {
  test('passes an accessible fragment', async ({ page }) => {
    await page.setContent(`<html lang="en"><head><title>t</title></head><body>${ACCESSIBLE}</body></html>`);
    await expect(expectNoA11yViolations(page)).resolves.toBeUndefined();
  });

  test('fails an unlabeled button and an image without alt', async ({ page }) => {
    await page.setContent(`<html lang="en"><head><title>t</title></head><body>${BROKEN}</body></html>`);
    const failure = await expectNoA11yViolations(page).then(
      () => null,
      (error: Error) => error.message,
    );
    expect(failure).toContain('button-name');
    expect(failure).toContain('image-alt');
  });

  test('disableRules skips the named rule', async ({ page }) => {
    await page.setContent(`<html lang="en"><head><title>t</title></head><body>${BROKEN}</body></html>`);
    await expect(expectNoA11yViolations(page, { disableRules: ['button-name', 'image-alt'] })).resolves.toBeUndefined();
  });
});
