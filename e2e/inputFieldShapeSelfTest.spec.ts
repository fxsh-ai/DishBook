import { test, expect } from '@playwright/test';
import { appConfig as app } from './app.config';
import { openView, viewsFor } from './support/appConfig';
import { auditFields } from './support/audits/fields';

/** Proves the input-field audit can fail: planted fields on a real view must be reported, a clean one must not. */

const view = viewsFor(app, 'fields')[0];

test('reports a text input without a placeholder', async ({ page }) => {
  await openView(page, app, view);
  await page.evaluate(() => {
    document.body.insertAdjacentHTML('beforeend', '<input id="planted-bare" type="text" style="position:fixed;top:10px;left:10px;width:200px;height:30px">');
  });
  const fields = await auditFields(page);
  expect(fields.some((f) => f.missingPlaceholder && f.label.includes('input'))).toBe(true);
});

test('reports a rectangular outline and a CSS border on an input inside a squircle host', async ({ page }) => {
  await openView(page, app, view);
  await page.evaluate(() => {
    document.body.insertAdjacentHTML('beforeend', `
      <div style="position:fixed;top:60px;left:10px;width:220px;height:44px;clip-path:path('M 0 0 H 220 V 44 H 0 Z')">
        <input data-testid="planted-outline" placeholder="e.g. x" style="width:100%;height:100%;outline:2px solid #fff;border:none">
      </div>
      <div style="position:fixed;top:120px;left:10px;width:220px;height:44px;clip-path:path('M 0 0 H 220 V 44 H 0 Z')">
        <input data-testid="planted-border" placeholder="e.g. y" style="width:100%;height:100%;outline:none;border:1px solid #fff">
      </div>`);
  });
  const fields = await auditFields(page);
  expect(fields.find((f) => f.label.includes('planted-outline'))?.rectOutline).toMatch(/outline 2px/);
  expect(fields.find((f) => f.label.includes('planted-border'))?.rectOutline).toMatch(/CSS border/);
});

test('accepts a placeholder field with no outline inside a squircle host', async ({ page }) => {
  await openView(page, app, view);
  await page.evaluate(() => {
    document.body.insertAdjacentHTML('beforeend', `
      <div style="position:fixed;top:180px;left:10px;width:220px;height:44px;clip-path:path('M 0 0 H 220 V 44 H 0 Z')">
        <input data-testid="planted-clean" placeholder="e.g. z" style="width:100%;height:100%;outline:none;border:none">
      </div>`);
  });
  const clean = (await auditFields(page)).find((f) => f.label.includes('planted-clean'));
  expect(clean?.missingPlaceholder).toBe(false);
  expect(clean?.rectOutline).toBeNull();
});
