import { test, expect, type Page } from '@playwright/test';
import { demoAppConfig, type DemoFlaw } from './fixtures/demo-app/demoApp.config';
import { openView, settleApp, viewNamed, type AppConfig, type Size } from './support/appConfig';
import { gapToNav, sidewaysProblems, verticalOverflow } from './support/audits/geometry';
import { layoutProblems, titleBox, titleMisalignments, type TitleBox } from './support/audits/layout';
import { crossfadeProblems, pressProblems, sampleControlAfter } from './support/audits/controls';
import { blurLosses, colourFlashes, findColourFlashes, pageSwitchProblems, popsWithoutFade } from './support/audits/motion';
import { DURATION_MS, FRAME_MS, MOTION_SIZE, captureTransition, startTransition, transitionNamed } from './support/motionRun';
import { collectSurfaces, type Surface } from './support/visualAudit';
import { fingerprintsOf } from './support/reuse/run';
import { cluster, verdicts } from './support/reuse/cluster';
import type { Fingerprint } from './support/reuse/fingerprint';
import { installPresenceRecorder } from './support/presence/recorder';
import { recordStep } from './support/presence/explore';
import { judgeRecords, recorderOptions } from './support/presence/report';

/**
 * Proves every audit can fail: each runs against the demo app with one planted defect and must report it. The
 * clean demo passing the real specs means nothing unless the same audit catches the broken one. If a test here
 * fails, fix the audit; never the planted defect.
 */

const PHONE: Size = { width: 375, height: 667 };
const broken = (flaw: DemoFlaw): AppConfig => demoAppConfig([flaw]);
const open = (page: Page, app: AppConfig, view: string, size: Size = PHONE) => openView(page, app, viewNamed(app, view), { size });

test.describe('audit self-test: static geometry', () => {
  test('sideways overflow catches a banner wider than the screen', async ({ page }) => {
    const app = broken('overflow');
    await open(page, app, 'list');
    const problems = await sidewaysProblems(page, app.overflowExempt);
    expect(problems.some((p) => p.includes('#listPage') && p.includes('scrolls sideways')), problems.join('\n')).toBe(true);
  });

  test('one-screen fit catches a view taller than the screen', async ({ page }) => {
    const app = broken('too-tall');
    await open(page, app, 'settings');
    expect(await verticalOverflow(page, '#settingsPage')).toBeGreaterThan(0);
  });

  test('nav clearance catches content that runs under the nav', async ({ page }) => {
    const app = broken('nav-overlap');
    await open(page, app, 'settings');
    const { gap, lowest } = await gapToNav(page, '#settingsPage', app.nav.selector);
    expect(gap, lowest).toBeLessThan(app.minNavGapPx);
  });
});

test.describe('audit self-test: layout consistency', () => {
  test('title alignment catches a title that moves between views', async ({ page }) => {
    const app = broken('misaligned-title');
    const titles: TitleBox[] = [];
    for (const view of ['home', 'list', 'settings']) {
      await open(page, app, view);
      const box = await titleBox(page, viewNamed(app, view).root, app.layout.title);
      expect(box, `${view} title`).not.toBeNull();
      titles.push({ view, group: 'nav', left: box?.left ?? 0, top: box?.top ?? 0 });
    }
    const problems = titleMisalignments(titles);
    expect(problems.some((p) => p.startsWith('settings title')), problems.join('\n')).toBe(true);
  });

  test('title alignment compares nav destinations and subpages separately', () => {
    const boxes: TitleBox[] = [
      { view: 'home', group: 'nav', left: 20, top: 16 },
      { view: 'list', group: 'nav', left: 20, top: 16 },
      { view: 'detail', group: 'subpage', left: 72, top: 16 },
      { view: 'legal', group: 'subpage', left: 72, top: 16 },
    ];
    expect(titleMisalignments(boxes)).toEqual([]);
    expect(titleMisalignments([...boxes, { view: 'about', group: 'subpage', left: 60, top: 16 }])).toEqual(['about title at 60,16 but detail title at 72,16']);
  });

  test('section cards catch a card with another corner radius', async ({ page }) => {
    const app = broken('odd-card-radius');
    await open(page, app, 'home');
    const problems = await layoutProblems(page, '#homePage', app.layout, true);
    expect(problems.some((p) => p.includes('Evening review') && p.includes('corner radius')), problems.join('\n')).toBe(true);
  });

  test('field alignment catches a narrower field', async ({ page }) => {
    const app = broken('ragged-fields');
    await open(page, app, 'settings');
    const problems = await layoutProblems(page, '#settingsPage', app.layout, true);
    expect(problems.some((p) => p.includes('fields do not line up')), problems.join('\n')).toBe(true);
  });
});

test.describe('audit self-test: control states', () => {
  test('disabled fade catches a control that snaps between enabled and disabled', async ({ page }) => {
    const app = broken('snap-disable');
    const [fade] = app.disabledFade;
    await open(page, app, fade.view);
    const samples = await sampleControlAfter(page, fade.control(page), () => fade.enable(page));
    await expect(fade.control(page)).toBeEnabled();
    const problems = crossfadeProblems(samples, fade.name);
    expect(problems.some((p) => p.includes('snapped')), problems.join('\n')).toBe(true);
  });

  test('press model catches a control that translates while held', async ({ page }) => {
    const app = broken('press-translate');
    await open(page, app, 'home', { width: 390, height: 844 });
    const { pressed, problems } = await pressProblems(page, app.press);
    expect(pressed).toBeGreaterThan(0);
    expect(problems.some((p) => p.includes('translates or skews')), problems.join('\n')).toBe(true);
  });
});

test.describe('audit self-test: motion', () => {
  test('colour flash check catches a card that flashes white while it fades in', async ({ page }) => {
    const app = broken('flash-transition');
    const transition = transitionNamed(app, 'home -> list');
    await startTransition(page, app, transition, 'flat');
    const frames = await captureTransition(page, app, transition);
    await settleApp(page, app);
    const settled = await collectSurfaces(page, app.scope);
    const flashes = await colourFlashes(page, frames, settled, { flat: app.backdrop.flat, exitPanPx: app.motion.exitPanPx, endMs: DURATION_MS });
    expect(flashes.length, 'flashes found').toBeGreaterThan(0);
  });

  test('shared-fade check catches a control that pops in opaque while its screen fades', async ({ page }) => {
    const app = broken('pop-in');
    const transition = transitionNamed(app, 'list -> home');
    await startTransition(page, app, transition, 'flat');
    const pops = popsWithoutFade(await captureTransition(page, app, transition), false);
    expect(pops.some((p) => p.includes('Show tip')), pops.join('\n')).toBe(true);
  });

  test('blur check catches a page that fades as one layer and cuts its glass blur', async ({ page }) => {
    const app = broken('blur-cut');
    const transition = transitionNamed(app, 'home -> list');
    await startTransition(page, app, transition, 'checker');
    const losses = await blurLosses(page, await captureTransition(page, app, transition), FRAME_MS);
    expect(losses.some((l) => l.includes('unblurred')), losses.join('\n')).toBe(true);
  });

  test('page switch catches a gap where neither screen is visible', async ({ page }) => {
    const app = broken('blank-switch');
    await page.clock.install();
    await openView(page, app, viewNamed(app, 'home'), { size: MOTION_SIZE, backdrop: 'flat' });
    const problems = await pageSwitchProblems(page, app, viewNamed(app, 'home'), viewNamed(app, 'list'));
    expect(problems.some((p) => p.startsWith('screen empties')), problems.join('\n')).toBe(true);
  });

  test('page switch catches a hard cut', async ({ page }) => {
    const app = broken('hard-cut');
    await page.clock.install();
    await openView(page, app, viewNamed(app, 'home'), { size: MOTION_SIZE, backdrop: 'flat' });
    const problems = await pageSwitchProblems(page, app, viewNamed(app, 'home'), viewNamed(app, 'settings'));
    expect(problems.some((p) => p.includes('hard cut')), problems.join('\n')).toBe(true);
  });

  test('colour flash check skips outside surfaces while a dialog is open but checks inside the dialog', () => {
    const bgSurface: Surface = {
      label: 'section.glass-card.hd-slot "Morning"',
      box: { x: 20, y: 80, w: 390, h: 120 },
      opacity: 1,
      backdropFilter: 'blur(20px)',
      backdropRoot: '',
    };
    const dlgSurface: Surface = {
      label: 'button.icon-btn "Close"',
      box: { x: 360, y: 320, w: 44, h: 44 },
      opacity: 1,
      backdropFilter: 'blur(20px)',
      backdropRoot: '',
    };
    const settled = [bgSurface, dlgSurface];
    const dialog = { hasDialog: true, dialogLabels: [dlgSurface.label] };
    const flashes = findColourFlashes(
      settled,
      [
        { t: 0, surfaces: [bgSurface], means: [[245, 239, 230], [200, 195, 190]] },
        { t: 16, surfaces: [bgSurface, dlgSurface], means: [[180, 174, 166], [200, 195, 190]], dialog },
        { t: 32, surfaces: [bgSurface, dlgSurface], means: [[175, 170, 162], [255, 255, 255]], dialog },
        { t: 48, surfaces: [bgSurface, dlgSurface], means: [[190, 184, 176], [200, 195, 190]], dialog },
      ],
      [[245, 239, 230], [244, 238, 227]],
      [[245, 239, 230], [244, 238, 227]],
      'rgb(244, 238, 227)',
    );
    expect(flashes.some((f) => f.includes('Morning'))).toBe(false);
    expect(flashes.some((f) => f.includes('Close'))).toBe(true);
  });
});

test.describe('audit self-test: reuse and presence', () => {
  test('reuse census catches a card built by hand next to the shared one', async ({ browser }) => {
    const app = broken('duplicate-card');
    const fps: Fingerprint[] = [];
    for (const view of ['home', 'list']) {
      const page = await browser.newPage();
      await openView(page, app, viewNamed(app, view), { size: MOTION_SIZE, backdrop: 'flat' });
      fps.push(...(await fingerprintsOf(page, app, view)));
      await page.close();
    }
    const { r1 } = verdicts(cluster(fps), app.reuse);
    expect(r1.some((m) => m.includes('fake-card') && m.includes('glass-card')), r1.join('\n')).toBe(true);
  });

  test('reuse clustering keeps different ARIA roles separate and flags same-role look-alikes', () => {
    const fp = (overrides: Partial<Fingerprint>): Fingerprint => ({
      id: 'c0', parentId: 'p0', view: 'v1', path: 'div > input', label: 'input ""', text: '', tag: 'input',
      ui: null, uiVariant: null, rawControl: false, ownerUi: null, ownerDepth: -1, ownerVariant: null, ownerRaw: false,
      interactive: true, role: 'textbox', inputType: 'text', placeholder: '',
      x: 20, y: 100, w: 320, h: 28, radius: 0, shape: 'rect', bg: 'rgba(0,0,0,0)',
      borderW: 0, borderColor: 'rgba(0,0,0,0)', outline: 'none', shadow: 'none', blur: 0,
      fontSize: 15, fontWeight: 400, letterSpacing: 0, textTransform: 'none', color: 'rgba(0,0,0,1)',
      padX: 0, padY: 0, gap: 0, display: 'block', flexDir: 'row', position: 'static', zIndex: 0, cursor: 'pointer',
      rotatingAnimation: false, childSig: '', childCount: 0, siblingsSameSig: 1, styleSig: '', parentW: 390, parentH: 200,
      ...overrides,
    });
    const rangeSlider = fp({ id: 'c1', view: 'detail', label: 'input.slider "Amount"', inputType: 'range' });
    const explicitSlider = fp({ id: 'c2', view: 'detail2', tag: 'div', role: 'slider', inputType: '', label: 'div.slider "Amount"' });
    const sharedTextbox = fp({ id: 'c3', view: 'rate', label: 'input.text-field-control "Notes"', ownerUi: 'text-field', ownerDepth: 1 });
    const rawTextbox = fp({ id: 'c4', view: 'other', label: 'input.hand-built "Notes"' });

    expect(cluster([rangeSlider, sharedTextbox])).toEqual([]);
    expect(cluster([explicitSlider, sharedTextbox])).toEqual([]);
    expect(verdicts(cluster([rangeSlider, sharedTextbox])).r1).toEqual([]);
    expect(verdicts(cluster([explicitSlider, sharedTextbox])).r1).toEqual([]);

    const { r1 } = verdicts(cluster([rawTextbox, sharedTextbox]));
    expect(r1).toHaveLength(1);
    expect(r1[0]).toContain('raw:input');
    expect(r1[0]).toContain('text-field:');
  });

  test('presence catches a dialog that pops in and out without animating', async ({ page }) => {
    const app = broken('instant-modal');
    await installPresenceRecorder(page, recorderOptions(app));
    await open(page, app, 'home', MOTION_SIZE);
    await page.evaluate(() => window.__presence.start());
    const opened = await recordStep(page, 'home', 'Open dialog', () => page.getByRole('button', { name: 'Open dialog' }).click());
    await expect(page.getByRole('dialog')).toBeVisible();
    const closed = await recordStep(page, 'home', 'Open dialog', () => page.keyboard.press('Escape'), 'close');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    const { failures } = judgeRecords([...opened, ...closed]);
    expect(failures.some((f) => f.startsWith('popped-in')), failures.join('\n')).toBe(true);
    expect(failures.some((f) => f.startsWith('popped-out')), failures.join('\n')).toBe(true);
  });
});
