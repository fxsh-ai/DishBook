import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';
import { defineApp, type AppConfig } from '../../support/appConfig';
import { kitPageScript, kitStylesheet } from './kitAssets';

/**
 * The bundled demo app (index.html in this folder) as an AppConfig. It is served straight from disk through
 * request routing, so no build or web server is needed, and every audit runs against it by default.
 * `demoAppConfig(['overflow', ...])` loads the same app with planted defects for the self-tests.
 */

export const DEMO_ORIGIN = 'http://demo-app.test';
const DIR = path.dirname(fileURLToPath(import.meta.url));
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
const served = new WeakSet<Page>();

/** Serves this folder at DEMO_ORIGIN for `page` (index.html at '/'); anything not in the folder is a 404. */
export async function serveDemo(page: Page): Promise<void> {
  if (served.has(page)) return;
  served.add(page);
  await page.route(`${DEMO_ORIGIN}/**`, async (route) => {
    const name = path.basename(new URL(route.request().url()).pathname) || 'index.html';
    // The kit page's script and stylesheet are built from the kit's src, not read from this folder.
    if (name === 'kit-page.js') return route.fulfill({ body: await kitPageScript(), contentType: TYPES['.js'] });
    if (name === 'kit.css') return route.fulfill({ body: kitStylesheet(), contentType: TYPES['.css'] });
    const file = path.join(DIR, name);
    if (!fs.existsSync(file) || !TYPES[path.extname(name)]) return route.fulfill({ status: 404, body: 'not found' });
    return route.fulfill({ body: fs.readFileSync(file), contentType: TYPES[path.extname(name)] });
  });
}

/** Defects index.html can plant, one per audit, so each self-test proves its audit fails. */
export type DemoFlaw =
  | 'overflow' | 'too-tall' | 'nav-overlap'
  | 'misaligned-title' | 'odd-card-radius' | 'ragged-fields'
  | 'snap-disable' | 'press-translate'
  | 'flash-transition' | 'pop-in' | 'blur-cut'
  | 'blank-switch' | 'hard-cut'
  | 'duplicate-card' | 'instant-modal'
  | 'nav-flicker' | 'restyled-button'
  // Planted on the kit page (kit.html, kitPage.tsx):
  | 'no-runtime' | 'off-token-radius' | 'double-outline' | 'odd-action'
  | 'bare-card' | 'unblurred-card' | 'twin-lost' | 'dead-blur'
  | 'stagger-skip' | 'dimmed-disabled' | 'blue-checkbox';

const NAV = 'nav[aria-label="Main navigation"]';
/** Paint of the demo's key controls and surfaces, measured on the clean demo (see visualFidelity.spec.ts). */
/** Why the plain pages sit out the shape audits: the kit view carries the kit's surfaces instead. */
const HAND_BUILT = 'hand-written demo HTML with CSS border-radius and no squircle runtime; the kit view renders the kit\'s own surfaces';
const FIDELITY_TARGETS_FILE = path.join(DIR, 'fidelity.targets.json');

export function demoAppConfig(flaws: DemoFlaw[] = []): AppConfig {
  const query = flaws.length ? `?flaw=${flaws.join(',')}` : '';
  const at = (view: string) => `/${query}#/${view}`;
  const tab = (page: Page, name: string) => page.getByRole('navigation', { name: 'Main navigation' }).getByRole('tab', { name });
  return defineApp({
    name: flaws.length ? `demo app with ${flaws.join(', ')}` : 'demo app',
    baseURL: DEMO_ORIGIN,
    startPath: at('home'),
    serve: serveDemo,
    seed: async (page, items) => {
      if (items) await page.addInitScript((list) => window.localStorage.setItem('demo.items', JSON.stringify(list)), items);
    },
    settle: async (page) => { await page.evaluate(() => document.fonts.ready.then(() => undefined)); },
    scope: '#root, #modal-root',
    nav: { selector: NAV, tab },
    views: [
      { name: 'home', path: at('home'), root: '#homePage', navTab: 'Home', skip: { shape: HAND_BUILT } },
      { name: 'list', path: at('list'), root: '#listPage', navTab: 'List', skip: { shape: HAND_BUILT } },
      { name: 'settings', path: at('settings'), root: '#settingsPage', navTab: 'Settings', skip: { shape: HAND_BUILT } },
      {
        name: 'list with many items',
        path: at('list'),
        root: '#listPage',
        seed: Array.from({ length: 9 }, (_, i) => ({ title: `Item ${i + 1}`, meta: 'Seeded' })),
        skip: { fit: 'nine rows scroll by design', navClearance: 'scrolls by design; its last row is reachable by scrolling', shape: HAND_BUILT },
      },
      {
        // The kit's own Superellipse, Button and GlassCard (kitPage.tsx), on the kit stylesheet and squircle runtime.
        name: 'kit',
        path: `/kit.html${query}`,
        root: '#kitPage',
        skip: { navClearance: 'kit.html is a standalone page of kit components with no floating nav' },
      },
    ],
    transitions: [
      { name: 'home -> list', from: 'home', trigger: async (page) => { await tab(page, 'List').click(); } },
      { name: 'list -> home', from: 'list', trigger: async (page) => { await tab(page, 'Home').click(); } },
      { name: 'home -> settings', from: 'home', trigger: async (page) => { await tab(page, 'Settings').click(); } },
      { name: 'dialog opens', from: 'home', trigger: async (page) => { await page.getByRole('button', { name: 'Open dialog' }).click(); } },
    ],
    backdrop: { root: '#root', hide: ['#backdrop'], flat: 'rgb(24, 26, 32)' },
    press: { exclude: `[role="tab"], ${NAV} *`, transition: /\btransform\b/ },
    disabledFade: [{
      name: 'Save',
      view: 'settings',
      control: (page) => page.getByRole('button', { name: 'Save' }),
      enable: (page) => page.getByLabel('Name').fill('Ada'),
      disable: (page) => page.getByLabel('Name').fill(''),
    }],
    layout: {
      title: '[data-ui="page-title"]',
      card: '[data-ui="glass-card"], [data-ui="pressable-card"]',
      list: '.list',
      section: 'section.group',
      heading: '[data-ui="section-header"]',
      field: '[data-ui="text-field"]',
      glass: '[data-ui="glass-card"]',
      maxHues: 2,
    },
    presence: { decor: '#backdrop', page: '[data-page]', pageSwitching: '.page-enter, .page-exit', dialog: '#modal-root, [role="dialog"]' },
    shape: {
      sameShape: [{ name: 'kit actions', view: 'kit', selector: '#kitPage .kit-actions > button' }],
    },
    stagger: { cases: [{ name: 'kit sections', view: 'kit', sections: '#kitPage.transition-stagger > *' }] },
    fidelity: {
      targetsFile: FIDELITY_TARGETS_FILE,
      glassBorder: 'var(--control-border)',
      targets: [
        { view: 'home', name: 'nav', selector: `${NAV} [role="tablist"]` },
        { view: 'home', name: 'today card', selector: '#homePage [data-ui="glass-card"] >> nth=0' },
        { view: 'home', name: 'start button', selector: '#startBtn' },
        { view: 'settings', name: 'export button', selector: '#exportBtn' },
        { view: 'settings', name: 'name field', selector: '#nameInput' },
        { view: 'settings', name: 'disabled save button', selector: '#saveBtn' },
        { view: 'kit', name: 'kit card', selector: '#kitPage .kit-card >> nth=0' },
        { view: 'kit', name: 'kit action button', selector: '#kitPage .kit-actions > button >> nth=0' },
        { view: 'kit', name: 'kit disabled button', selector: '#kitPage [data-testid="kit-save"]' },
        { view: 'kit', name: 'kit badge', selector: '#kitPage .kit-badge' },
      ],
    },
  });
}

export const demoApp = demoAppConfig();
