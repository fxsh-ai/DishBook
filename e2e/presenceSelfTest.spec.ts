import { test, expect, type Page } from '@playwright/test';
import { DEMO_ORIGIN, serveDemo } from './fixtures/demo-app/demoApp.config';
import { defineApp, openView, within } from './support/appConfig';
import { installPresenceRecorder } from './support/presence/recorder';
import { recordStep } from './support/presence/explore';
import { judgeAll, type Verdict } from './support/presence/verdict';
import { installFlashRecorder, recordFlashes } from './support/presence/flash';
import { recorderOptions } from './support/presence/report';

/**
 * The recorder must flag the instant elements planted in fixtures/demo-app/presence-fixture.html and pass the
 * animated ones; the flash recorder must flag the planted flicker, blank frame and stray render and pass a smooth
 * pulse. If this fails, fix the recorder or verdict, never the fixture and never the thresholds.
 */

const fixture = defineApp({
  name: 'presence fixture',
  baseURL: DEMO_ORIGIN,
  startPath: '/presence-fixture.html',
  serve: serveDemo,
  scope: '#root, #modal-root',
  nav: { selector: 'nav', tab: (page, name) => page.getByRole('tab', { name }) },
  views: [{ name: 'fixture', path: '/presence-fixture.html', root: '#root' }],
  presence: { decor: '', page: '[data-page]', pageSwitching: '.page-switching', dialog: '#modal-root, [role="dialog"]' },
});

test.describe('presence recorder self-test', () => {
  test.describe.configure({ mode: 'serial' });
  let page: Page;

  test.beforeAll(async ({ browser }) => {
    page = await browser.newPage();
    await installPresenceRecorder(page, recorderOptions(fixture));
    await installFlashRecorder(page, within(fixture.scope));
    await openView(page, fixture, fixture.views[0], { size: { width: 430, height: 1400 } });
    await page.evaluate(() => window.__presence.start());
  });
  test.afterAll(async () => { await page.close(); });

  async function click(id: string): Promise<Verdict[]> {
    const records = await recordStep(page, 'fixture', id, () => page.getByTestId(`trigger-${id}`).click());
    expect(records.length, `${id}: the recorder saw no change at all`).toBeGreaterThan(0);
    return judgeAll(records.map((r) => r.event)).verdicts;
  }
  const failures = (v: Verdict[]) => v.filter((x) => x.severity === 'failure').map((x) => x.detector);
  const warnings = (v: Verdict[]) => v.filter((x) => x.severity === 'warning').map((x) => x.detector);

  test('a: instant mount is flagged popped-in', async () => {
    expect(failures(await click('a'))).toContain('popped-in');
  });
  test('b: instant unmount is flagged popped-out', async () => {
    expect(failures(await click('b'))).toContain('popped-out');
  });
  test('c: animated mount passes', async () => {
    expect(failures(await click('c'))).toEqual([]);
  });
  test('d: animated exit passes', async () => {
    expect(failures(await click('d'))).toEqual([]);
  });
  test('e: display:none toggle is flagged in both directions', async () => {
    expect(failures(await click('e'))).toContain('popped-out');
    expect(failures(await click('e'))).toContain('popped-in');
  });
  test('f: accordion opens and closes with height motion', async () => {
    expect(failures(await click('f'))).toEqual([]);
    expect(failures(await click('f'))).toEqual([]);
  });
  test('g: glass inside a fading wrapper warns about blur', async () => {
    const v = await click('g');
    expect(failures(v)).toEqual([]);
    expect(warnings(v)).toContain('exit-snaps-blur');
  });
  test('h: layer swap whose content fades in by CSS keyframes passes', async () => {
    expect(failures(await click('h'))).toEqual([]);
  });
  test('i: instant layer swap is flagged popped-in', async () => {
    expect(failures(await click('i'))).toContain('popped-in');
  });
  test('j: glass fading its own opacity keeps its blur and does not warn', async () => {
    const v = await click('j');
    expect(failures(v)).toEqual([]);
    expect(warnings(v)).not.toContain('exit-snaps-blur');
  });
  test('k: an animated dialog animates in and out without cutting blur', async () => {
    const opened = await recordStep(page, 'fixture', 'k', () => page.getByTestId('trigger-k').click());
    await expect(page.getByTestId('case-k')).toBeVisible();
    const closed = await recordStep(page, 'fixture', 'k', () => page.keyboard.press('Escape'), 'close');
    await expect(page.getByTestId('case-k')).toHaveCount(0);
    expect(opened.some((r) => r.event.kind === 'enter'), 'k: the dialog entrance was not recorded').toBe(true);
    expect(closed.some((r) => r.event.kind === 'exit'), 'k: the dialog exit was not recorded').toBe(true);
    const verdicts = (records: typeof opened) => judgeAll(records.map((r) => r.event)).verdicts;
    expect([...failures(verdicts(opened)), ...warnings(verdicts(opened))], 'dialog open').toEqual([]);
    expect([...failures(verdicts(closed)), ...warnings(verdicts(closed))], 'dialog close').toEqual([]);
  });

  /** Detectors raised by clicking the case's trigger, each with its label and detail so a failure explains itself. */
  const flashes = async (id: string) => (await recordFlashes(page, () => page.getByTestId(`trigger-${id}`).click())).map((f) => `${f.detector}: ${f.label}: ${f.detail}`);
  const detectors = (found: string[]) => found.map((f) => f.split(':')[0]);

  test('l: a box that turns red for two frames is flagged flicker', async () => {
    expect(detectors(await flashes('l'))).toContain('flicker');
  });
  test('m: a smooth out-and-back opacity pulse is not a flicker', async () => {
    expect(await flashes('m')).toEqual([]);
  });
  test('n: a page hidden for two frames is flagged blank-frame', async () => {
    expect(detectors(await flashes('n'))).toContain('blank-frame');
  });
  test('o: a box painted for two frames is flagged double-render', async () => {
    expect(detectors(await flashes('o'))).toContain('double-render');
  });
  test('animated mounts and swaps raise no flash', async () => {
    expect(await flashes('c')).toEqual([]);
    expect(await flashes('h')).toEqual([]);
  });
  test('p: a swap cut short by its container exiting is judged by the container exit only', async () => {
    const records = await recordStep(page, 'fixture', 'p', () => page.getByTestId('trigger-p').click());
    const events = records.map((r) => r.event);
    expect(events.some((e) => e.kind === 'exit' && e.label.includes('transition-wrapper')), 'p: the container exit was not recorded').toBe(true);
    expect(events.some((e) => e.kind === 'enter' && e.cutShort), 'p: the swap cut short by the exit was not marked').toBe(true);
    expect(judgeAll(events).verdicts.filter((v) => v.severity === 'failure').map((v) => `${v.detector} ${v.timeline}`)).toEqual([]);
  });
  test('q: the same fade inside a page layer switching pages is left to the page switch', async () => {
    const v = await click('q');
    expect(failures(v)).toEqual([]);
    expect(warnings(v)).not.toContain('exit-snaps-blur');
  });
  test('r: removing an element that paints nothing is not judged', async () => {
    const records = await recordStep(page, 'fixture', 'r', () => page.getByTestId('trigger-r').click());
    expect(records.map((x) => x.event.label).join(' ')).not.toContain('case-r');
  });
  test('s: a sparse swap layer whose cards fade themselves is not flagged', async () => {
    expect(failures(await click('s'))).toEqual([]);
  });
  test('animated cases do not raise the blur warning', async () => {
    expect(warnings(await click('c'))).not.toContain('exit-snaps-blur');
  });
});
