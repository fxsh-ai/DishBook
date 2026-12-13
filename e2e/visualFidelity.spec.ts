import * as fs from 'node:fs';
import * as path from 'node:path';
import { test, expect } from '@playwright/test';
import { appConfig as app } from './app.config';
import { canonicalGlassBorder, fidelityProblems, loadTargets, measureView } from './support/fidelity';

/**
 * Restyling guard. Each key control keeps the paint measured at a known good commit (background as seen, text
 * colour, border, shadow) and the neutral-glass rules. The targets file is written by running this spec with
 * FIDELITY_CAPTURE=1 against that commit; it is never regenerated from the tree under test to make a failure pass.
 */

const fidelity = app.fidelity;
const capturing = !!process.env.FIDELITY_CAPTURE;
const views = [...new Set((fidelity?.targets ?? []).map((t) => t.view))];

test.describe(`${app.name}: visual fidelity`, () => {
  test('app.config.ts declares fidelity targets', () => {
    expect(fidelity?.targets.length ?? 0, 'add fidelity.targets to app.config.ts').toBeGreaterThan(0);
  });

  for (const view of views) {
    test(`paint of ${view} matches the targets file`, async ({ page }) => {
      if (!fidelity) throw new Error('fidelity is not configured');
      const measured = await measureView(page, app, fidelity, view);
      const targets = loadTargets(fidelity);
      if (capturing) {
        // Read-modify-write per view: serial runs with --workers=1 when capturing.
        targets[view] = measured;
        fs.mkdirSync(path.dirname(fidelity.targetsFile), { recursive: true });
        fs.writeFileSync(fidelity.targetsFile, `${JSON.stringify(targets, null, 2)}\n`);
      }
      const glassBorder = await canonicalGlassBorder(page, fidelity.glassBorder);
      expect(fidelityProblems(measured, loadTargets(fidelity)[view], glassBorder)).toEqual([]);
    });
  }
});
