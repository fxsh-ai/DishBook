import { test, expect, type Page } from '@playwright/test';
import { appConfig as app } from './app.config';
import { openView, viewsFor, type AppView } from './support/appConfig';
import { auditCurrentView, fingerprintsOf, unallowed } from './support/reuse/run';
import { cluster, verdicts } from './support/reuse/cluster';
import type { Fingerprint } from './support/reuse/fingerprint';

/**
 * Reuse census: finds UI built by hand instead of through the shared components, without being told what to
 * look for. Per view, structural detectors flag hand-built controls, rows, inputs, badges, icon boxes, dividers,
 * overlays, spinners, headers and toggles. Across views, DOM fingerprints are clustered so look-alikes built more
 * than one way (R1) or repeated with no shared component (R2) fail.
 */

const views = viewsFor(app, 'reuse');
const SIZE = { width: 430, height: 932 };
const open = (page: Page, view: AppView) => openView(page, app, view, { size: SIZE, backdrop: 'flat' });

/** Dialog views sit over an already-audited page; scope the census to the dialog so background UI is not double-counted. */
async function viewConfig(page: Page, view: AppView) {
  const isDialog = await page.locator(view.root).first().evaluate((el) => el.matches('[role="dialog"], [aria-modal="true"]')).catch(() => false);
  return isDialog ? { ...app, scope: view.root } : app;
}

test.describe(`${app.name}: reuse census per view`, () => {
  test('app.config.ts declares views for this audit', () => {
    expect(views.length, 'views not skipped for reuse').toBeGreaterThan(0);
  });

  test.describe.configure({ timeout: 180_000 });
  for (const view of views) {
    test(`${view.name} builds its UI from shared components`, async ({ page }) => {
      await open(page, view);
      const cfg = await viewConfig(page, view);
      const { findings } = await auditCurrentView(page, cfg, view.name, () => open(page, view));
      const { kept, allowed } = unallowed(findings, app.reuse.allowlist);
      if (allowed) console.warn(`${view.name}: ${allowed} allowlisted reuse finding(s)`);
      expect(kept).toEqual([]);
    });
  }
});

test.describe(`${app.name}: reuse census across views`, () => {
  test.describe.configure({ timeout: 10 * 60_000 });
  test('look-alike elements share one implementation', async ({ browser }, testInfo) => {
    const fps: Fingerprint[] = [];
    // One fresh tab per view: a shared tab keeps its storage and stacked init scripts between views.
    for (const view of views) {
      const page = await browser.newPage();
      await open(page, view);
      fps.push(...(await fingerprintsOf(page, await viewConfig(page, view), view.name)));
      await page.close();
    }
    expect(fps.length, 'fingerprints collected').toBeGreaterThan(0);
    const v = verdicts(cluster(fps), app.reuse);
    await testInfo.attach('fingerprints.json', { body: JSON.stringify(fps), contentType: 'application/json' });
    if (v.r3.length) console.warn(`R3 (shared component restyled) warnings: ${v.r3.length}\n${v.r3.join('\n')}`);
    expect([...v.r1, ...v.r2]).toEqual([]);
  });
});
