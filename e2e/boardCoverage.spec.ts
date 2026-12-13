import { test, expect } from '@playwright/test';
import { appConfig as app } from './app.config';
import { openView, viewsFor } from './support/appConfig';
import { auditState, formatFinding, saveFindings } from './support/board/audit';

/**
 * Board coverage: every card-like surface paints a fill and an edge, blurs what is behind it, and matches its twins,
 * on every view over a checkerboard backdrop. Which elements must be boards is decided from their role in the layout
 * (support/board/candidates.ts, tuned by `board` in app.config.ts), never from whether they paint anything today. A
 * failing run is the inventory of boards still to fix; never loosen the detectors or exclusions to get it green.
 */

const views = viewsFor(app, 'board');
const SIZES = [{ name: 'phone', width: 430, height: 932 }, ...app.sizes.desktop.map((s) => ({ name: 'desktop', ...s }))];

test.describe(`${app.name}: board coverage`, () => {
  test('app.config.ts declares views for this audit', () => {
    expect(views.length, 'views not skipped for board').toBeGreaterThan(0);
  });

  for (const size of SIZES) {
    for (const view of views) {
      test(`${view.name} at ${size.width}x${size.height}`, async ({ page }, testInfo) => {
        await openView(page, app, view, { size, backdrop: 'checker' });
        const result = await auditState(page, app, { view: view.name, state: 'default', viewport: size.name });
        await testInfo.attach('candidates.json', { body: JSON.stringify(result.table, null, 2), contentType: 'application/json' });
        if (result.optOuts.length) await testInfo.attach('opt-outs.json', { body: JSON.stringify(result.optOuts, null, 2), contentType: 'application/json' });
        saveFindings(testInfo, result.findings);
        expect(result.candidateCount, 'the audit found no board candidates: it is not exercising the view').toBeGreaterThan(0);
        expect(result.findings.map(formatFinding), 'surfaces that are not boards').toEqual([]);
      });
    }
  }
});
