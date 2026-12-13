import { defineApp, type AppConfig } from './support/appConfig';
import { demoApp } from './fixtures/demo-app/demoApp.config';

/**
 * The one file an app edits to point the kit's rendered audits at itself:
 *
 *   noSidewaysOverflow   nothing scrolls or sticks out sideways, every view, phone and desktop widths
 *   pagesFitOneScreen    each view fits one screen without scrolling (opt a view out with `skip.fit`)
 *   navClearance         no content sits under (or within minNavGapPx of) the floating nav
 *   motionIntegrity      transitions keep blur, fade surfaces with their screen and never flash
 *   pageSwitchMotion     nav switches crossfade and the screen never empties
 *   layoutConsistency    titles line up across views; lists, cards, fields and hues stay consistent
 *   disabledFade         controls crossfade between enabled and disabled
 *   pressModel           every pressable scales to press.scale while held, no translate, no glow
 *   reuseCensus          look-alike UI is built from the shared components, not by hand
 *   presenceAnimation    everything a control makes appear or disappear animates in and out
 *   squircleAudit        every rounded surface is a squircle under Safari-like corners (`shape`)
 *   squircleSilhouette   painted corners match the squircle path pixel for pixel at 3x
 *   surfaceShape         one outline per surface; every clip is the squircle for its size and a radius token
 *   actionShapes         sibling actions share one shape (`shape.sameShape`)
 *   sectionStagger       sections enter `stagger.stepMs` apart in order (`stagger.cases`)
 *   controlSurfaces      shared buttons keep full glass (also when disabled); native inputs use the accent
 *   boardCoverage        card-like surfaces read as boards over a checkerboard: fill or edge, blur, twins agree
 *   boardDuringMotion    boards stay boards on every sampled frame of each transition
 *   liveBlur             switching a glass surface's blur off changes what it shows (no dead blur)
 *   visualFidelity       key controls keep the paint in `fidelity.targetsFile` and the neutral-glass rules
 *
 * Out of the box this exports the bundled demo app, so every audit runs and passes in the kit itself.
 * In an app, replace `demoApp` below with your own config; `exampleAppConfig` shows the usual shape.
 * Run: E2E_NO_SERVER=1 npx playwright test e2e --project=chromium (drop E2E_NO_SERVER to let
 * playwright.config.ts start your server).
 */
export const appConfig: AppConfig = demoApp;

/**
 * A typical app served by playwright.config.ts's webServer: views reached by URL or by clicks, storage
 * seeded before load, a decorative canvas hidden while measuring.
 */
export const exampleAppConfig: AppConfig = defineApp({
  name: 'my app',
  baseURL: process.env.BASE_URL ?? 'http://localhost:4173',
  startPath: '/',
  // Where the app paints: its React root and the portal modals render into.
  scope: '#root, #modal-portal-root',
  nav: {
    selector: 'nav[aria-label="Main Navigation"]',
    tab: (page, name) => page.getByRole('navigation', { name: 'Main Navigation' }).getByRole('tab', { name }),
  },
  // Skip onboarding and seed a little data before the app reads storage.
  seed: async (page, data) => {
    await page.addInitScript((d) => {
      window.localStorage.setItem('onboarding_done', 'true');
      if (d) window.localStorage.setItem('items', JSON.stringify(d));
    }, data ?? null);
  },
  views: [
    { name: 'home', path: '/', root: '#homePage', navTab: 'Home' },
    { name: 'settings', path: '/settings', root: '#settingsPage', navTab: 'Settings' },
    {
      name: 'edit profile sheet',
      path: '/settings',
      root: '[role="dialog"]',
      open: async (page) => { await page.getByRole('button', { name: 'Edit profile' }).click(); },
      skip: { navClearance: 'a sheet covers the nav' },
    },
  ],
  backdrop: { root: '#root', hide: ['#bgCanvas'], flat: 'rgb(35, 31, 29)' },
  minNavGapPx: 8,
  disabledFade: [{
    name: 'Save profile',
    view: 'edit profile sheet',
    control: (page) => page.getByRole('button', { name: 'Save' }),
    enable: (page) => page.getByLabel('Name').fill('Ada'),
    disable: (page) => page.getByLabel('Name').fill(''),
  }],
  // Reviewed exceptions only, one element each, with the reason no shared component fits.
  reuse: { allowlist: [] },
});
