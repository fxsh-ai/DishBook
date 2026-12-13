import { test, expect } from '@playwright/test';
import { appConfig as app } from './app.config';
import { startTransition } from './support/motionRun';
import { formatFinding, saveFindings } from './support/board/audit';
import { boardsThroughTransition } from './support/board/motion';

/**
 * Boards hold through every transition in app.config.ts: a card that is a board before and after a transition stays
 * a board (a fill or an edge, over a blurred backdrop) on every sampled frame in between.
 */

test.describe(`${app.name}: boards during motion`, () => {
  test.describe.configure({ timeout: 180_000 });

  test('the app declares transitions to audit', () => {
    expect(app.transitions.length, 'add transitions (or navTab views) to app.config.ts').toBeGreaterThan(0);
  });

  for (const transition of app.transitions) {
    test(`boards hold through: ${transition.name}`, async ({ page }, testInfo) => {
      await startTransition(page, app, transition, 'checker');
      const result = await boardsThroughTransition(page, app, transition);
      expect(result.sampled, 'the capture sampled no frames: the transition did not run').toBe(7);
      expect(result.candidates, 'no board candidates on any sampled frame').toBeGreaterThan(0);
      saveFindings(testInfo, result.findings);
      expect(result.findings.map(formatFinding), 'boards that vanish or lose their blur mid-transition').toEqual([]);
    });
  }
});
