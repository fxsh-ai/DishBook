import { test, expect } from '@playwright/test';
import { DEMO_ORIGIN, serveDemo } from './fixtures/demo-app/demoApp.config';
import { defineApp, openView } from './support/appConfig';
import { auditCurrentView } from './support/reuse/run';
import { cluster, verdicts } from './support/reuse/cluster';
import { DISABLED_MARK, selectionMoved } from './support/reuse/interactions';

/**
 * The census must catch the duplicates planted in fixtures/demo-app/reuse-fixture.html and must not flag the real
 * shared components beside them. If this fails, fix the detector, never the fixture.
 */

const fixture = defineApp({
  name: 'reuse fixture',
  baseURL: DEMO_ORIGIN,
  startPath: '/reuse-fixture.html',
  serve: serveDemo,
  scope: '#root',
  nav: { selector: 'nav', tab: (page, name) => page.getByRole('tab', { name }) },
  views: [{ name: 'fixture', path: '/reuse-fixture.html', root: '#root' }],
});
const [view] = fixture.views;

test('planted duplicates are caught and real shared components are not', async ({ page }) => {
  const open = () => openView(page, fixture, view, { size: { width: 430, height: 932 } });
  await open();
  await expect(page.getByText('Planted Save')).toBeVisible();

  const { fingerprints, findings } = await auditCurrentView(page, fixture, 'fixture', open);
  const by = (d: string) => findings.filter((f) => f.detector === d).map((f) => f.message);

  expect(by('toggle').some((m) => m.startsWith('hand-built toggle') && m.includes('One, Two, Three')), 'hand-built toggle').toBe(true);
  expect(by('raw-control').some((m) => m.includes('Planted Save')), 'GlassCard used as a button').toBe(true);
  expect(by('list-row').length, 'repeated hand-built rows').toBeGreaterThan(0);
  expect(by('input').some((m) => m.includes('Planted raw input')), 'raw input').toBe(true);
  expect(by('badge').some((m) => m.includes('Planted badge')), 'hand-built badge').toBe(true);
  expect(by('overlay').some((m) => m.includes('Planted overlay')), 'hand-built overlay').toBe(true);
  expect(by('icon-box').some((m) => m.includes('div ""')), 'hand-built icon box').toBe(true);
  expect(by('toggle').filter((m) => m.includes('Real Keep')), 'an action pair that closes on click is not a toggle').toEqual([]);

  const real = findings.filter((f) => /Real (A|B|Save|badge|icon button|Keep|Dismiss)/.test(f.message));
  expect(real.map((f) => f.message), 'real shared components must not be flagged').toEqual([]);

  const v = verdicts(cluster(fingerprints), fixture.reuse);
  expect(v.r1.some((m) => m.includes('Planted Save') && m.includes('Real Save')), 'R1 button look-alike').toBe(true);

  // R2 needs the pattern in 2+ views: replay the same fingerprints as a second view.
  const twoViews = [...fingerprints, ...fingerprints.map((f) => ({ ...f, view: 'fixture 2' }))];
  expect(verdicts(cluster(twoViews), fixture.reuse).r2.some((m) => m.includes('Alpha')), 'R2 repeated rows across views').toBe(true);
});

test('toggle confirmation requires the selected look to move, not vanish or hover', () => {
  const on = 'on';
  const off = 'off';
  expect(selectionMoved([on, off], [off, on], 1), 'two-option swap').toBe(true);
  expect(selectionMoved([on, off], ['', ''], 1), 'options vanished (closed/navigated)').toBe(false);
  expect(selectionMoved([on, off], [on, 'hover'], 1), 'only the clicked control restyled').toBe(false);
  expect(selectionMoved([on, off, off], [off, on, off], 1), 'three-option move').toBe(true);
  expect(selectionMoved([on, off, off], [on, on, off], 1), 'old selection kept its look').toBe(false);
  expect(selectionMoved([off, off, off], [off, on, off], 1), 'uniform group gains a selection').toBe(true);
  expect(selectionMoved([off, off], [off, `${DISABLED_MARK}${off}`], 1), 'stepper hit its bound: disabled is not selected').toBe(false);
});
