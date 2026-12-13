import { expect, type Locator, type Page } from '@playwright/test';
import { installBackdrop, settle } from './renderedAudit';
import { DEFAULT_REUSE_VOCABULARY, type ReuseVocabulary } from './reuse/vocabulary';

export { installBackdrop };

/**
 * The shape of e2e/app.config.ts: everything the generic rendered audits need to know about one app.
 * Only the core (name, baseURL, startPath, scope, nav, views) is required; every other field has a
 * default that matches the kit's conventions (data-ui markers, glass surfaces, scale(0.97) press).
 */

export interface Size { width: number; height: number }

/** Audits a view can opt out of, each with a written reason (`AppView.skip`). */
export type AuditName =
  | 'overflow' | 'fit' | 'navClearance' | 'layout' | 'press' | 'reuse' | 'presence'
  | 'shape' | 'board' | 'controls' | 'fields';

export interface AppView {
  /** Unique, human name; it appears in test titles and findings. */
  name: string;
  /** URL path (appended to baseURL) that opens the view directly. Defaults to `startPath`. */
  path?: string;
  /** Steps after landing on `path` that reach the view: open a sheet, pick a tab, fill a form. */
  open?: (page: Page) => Promise<void>;
  /** The view's own root, normally its scroll container. Fit, nav clearance and layout measure inside it. */
  root: string;
  /** Accessible name of the view's tab in the main nav, when the view is a nav destination. */
  navTab?: string;
  /**
   * Screen components (basenames of the *Page / *Modal / *Sheet files under src) this view walks, e.g.
   * `covers: ['SettingsPage']`. The viewCoverage standard fails when a screen is covered by no view.
   */
  covers?: string[];
  /** Data handed to `seed` before the view loads. */
  seed?: unknown;
  /** Audits this view is left out of, with the reason (e.g. `{ fit: 'long feed scrolls by design' }`). */
  skip?: Partial<Record<AuditName, string>>;
}

export interface AppTransition {
  name: string;
  /** View the transition starts from (by `AppView.name`). */
  from: string;
  /** Starts the motion; runs with the clock paused. */
  trigger: (page: Page) => Promise<void>;
  /** Capture length when the destination fills in late. */
  durationMs?: number;
}

export interface DisabledFadeCase {
  name: string;
  /** View the control lives on (by `AppView.name`); it must start disabled there. */
  view: string;
  control: (page: Page) => Locator;
  enable: (page: Page) => Promise<void>;
  disable: (page: Page) => Promise<void>;
}

export interface LayoutSelectors {
  /** The view's title; it must sit at the same place on every view. */
  title: string;
  /** Shared surfaces (cards). Cards in one section share edges and radius; none may be cut off. */
  card: string;
  /** Lists whose items must all be the same size. */
  list: string;
  /** Sections whose full-width cards are compared. */
  section: string;
  /** Section headings; each must have content under it. */
  heading: string;
  /** Form fields; the fields of one view share their left edge and width. */
  field: string;
  /** Glass surfaces; each must render a backdrop blur. */
  glass?: string;
  /** A floating button nothing may sit under. */
  floating?: string;
  /** Most saturated hues allowed on one screen (colour stays an accent). Unset: not checked. */
  maxHues?: number;
}

export interface PressModel {
  /** Everything a finger presses. */
  selector: string;
  /** Controls that press differently (tabs sliding a thumb, the nav). */
  exclude: string;
  /** Scale while held. */
  scale: number;
  /** The computed `transition-property duration` must match this while held (e.g. /^transform/). */
  transition?: RegExp;
  /** ::before / ::after animations by this name must not run on a pressed control. */
  glowAnimation: RegExp;
}

export interface Backdrop {
  /** Element whose background becomes the checkerboard or the flat colour. */
  root: string;
  /** Animated or decorative layers hidden while measuring. */
  hide: string[];
  /** The app's own root colour, used for the flat backdrop and as the colour pages fade through. */
  flat: string;
}

export interface PresenceOptions {
  /** Decorative layers whose changes are not content (canvases, glows). */
  decor: string;
  /** A page root; page switches are judged by pageSwitchMotion, not by presence. */
  page: string;
  /** Marks a page layer mid-switch: blur cut inside it belongs to the page switch. */
  pageSwitching: string;
  /** Dialog containers: a full-screen insertion inside one is a dialog, not a page swap. */
  dialog: string;
  /** Class-name pattern of wrapper layers watched so their exit frames are kept. */
  layerPattern: string;
  /** Controls the explorer must not click (they leave the view), by accessible label. */
  skip?: RegExp;
  maxTargets: number;
}

export interface AppConfig {
  name: string;
  /** Origin the app is served from, e.g. 'http://localhost:4173'. */
  baseURL: string;
  /** Path a view without its own `path` loads first. */
  startPath: string;
  /** Installs request routing before the app loads (the demo serves itself this way); unset for a real server. */
  serve?: (page: Page) => Promise<void>;
  /** Seeds storage before the app loads (runs on every view open). */
  seed?: (page: Page, viewSeed: unknown) => Promise<void>;
  /** Extra wait after the kit's settle (fonts, lazy data). */
  settle?: (page: Page) => Promise<void>;
  /** Comma-separated roots the app paints into, e.g. '#root, #modal-root'. */
  scope: string;
  nav: { selector: string; tab: (page: Page, name: string) => Locator };
  views: AppView[];
  transitions: AppTransition[];
  backdrop: Backdrop;
  sizes: { phone: Size[]; desktop: Size[] };
  minNavGapPx: number;
  /** CSS custom property holding room reserved below a page (a docked sheet); subtracted when checking fit. */
  reservedBottomVar?: string;
  /** Selectors exempt from the sideways-overflow audit (an off-canvas drawer). */
  overflowExempt: string[];
  press: PressModel;
  disabledFade: DisabledFadeCase[];
  layout: LayoutSelectors;
  motion: {
    /** Glass that pans in at its own opacity instead of fading is exempt from the shared fade. */
    glassPansInstead: boolean;
    /** How far the leaving screen pans, so the flash check samples where its content moves. */
    exitPanPx: number;
  };
  pageSwitch: { durationMs: number; stepMs: number; minScreenOpacity: number };
  reuse: ReuseVocabulary & { allowlist: ReuseAllowEntry[] };
  presence: PresenceOptions;
  shape: ShapeOptions;
  stagger: StaggerOptions;
  controls: ControlSurfaceOptions;
  /** Unset: the visual-fidelity guard has nothing to hold. */
  fidelity?: FidelityOptions;
  board: BoardOptions;
}

/** Siblings that must share one shape (the actions of a dialog step, a row of choices). */
export interface SameShapeCase {
  name: string;
  /** View the group lives on (by `AppView.name`). */
  view: string;
  /** Every match on the view must have the same width, height and corner radius. */
  selector: string;
}

export interface ShapeOptions {
  /** figma-squircle corner smoothing every squircle is drawn with (0.6: the iOS corner). */
  smoothing: number;
  /** The radius tokens in px; a rounded surface uses one of them or is a pill. */
  radiusTokens: number[];
  /** Below this CSS radius an unclipped corner is square enough to leave alone. */
  minRoundedPx: number;
  /** Attribute that opts an element out of the squircle runtime. */
  skipAttr: string;
  /** Attribute the squircle runtime stamps on every element it shapes. */
  runtimeAttr: string;
  /** Attribute a component clipped to its own squircle declares its radius in (its CSS radius is zeroed). */
  radiusAttr: string;
  /** Class of the SVG that strokes a squircle outline (a component's border). */
  strokeClass: string;
  /** Pages the silhouette check rasterises (by `AppView.name`); default: every view not skipped for shape. */
  silhouetteViews?: string[];
  sameShape: SameShapeCase[];
}

/** A view whose sections stagger in when it opens. */
export interface StaggerCase {
  name: string;
  view: string;
  /** The staggered sections, in document order. */
  sections: string;
}

export interface StaggerOptions {
  /** Delay between neighbouring sections. */
  stepMs: number;
  /** Sections from this index on share the last delay. */
  capSteps: number;
  cases: StaggerCase[];
}

export interface ControlSurfaceOptions {
  /** The shared button; every visible match keeps a full-strength glass surface, enabled or disabled. */
  selector: string;
  /** `data-ui-variant`s that paint no surface by design (ghost, icon). */
  transparentVariants: string[];
  /** Least cumulative opacity a control may show. */
  minOpacity: number;
  /** Least backdrop blur radius in px. */
  minBlurPx: number;
}

/** One control or surface whose paint is held to the targets file. */
export interface FidelityTarget {
  /** View it is read on (by `AppView.name`). */
  view: string;
  /** Key in the targets file. */
  name: string;
  /** First visible match is read. */
  selector: string;
}

export interface FidelityOptions {
  /** JSON file of measured paint per view and target, written with FIDELITY_CAPTURE=1 at a known good commit. */
  targetsFile: string;
  targets: FidelityTarget[];
  /** CSS `border` value of the app's control edge (usually the glass border); no control may be wider or stronger. */
  glassBorder: string;
}

/** Which elements must read as boards (a fill and an edge over a blurred backdrop); see support/board/candidates.ts. */
export interface BoardOptions {
  /** `data-ui` values that are boards by identity. */
  identity: string[];
  /** Classes that make an element a board by identity. */
  identityClasses: string[];
  /** `data-ui-variant`s of `data-ui="container"` that are boards. */
  containerVariants: string[];
  /** `data-ui` values laid out like cards that are not boards (controls, chrome). */
  notABoard: string[];
  /** A segmented toggle: the toggle is the board, its segments are not. */
  toggle: string;
  /** Attribute a component sets when it renders with no fill and no blur (a layout wrapper). */
  boxlessAttr: string;
  /** Opt-out marker: reported, never honoured. */
  optOutAttr: string;
  /** Best-effort mapping from a failing label to the source that renders it (reported, never asserted). */
  sources: [RegExp, string][];
}

/** A reviewed reuse-census exception: one element label, one detector, and why no shared component fits. */
export interface ReuseAllowEntry { match: RegExp; detector: string; reason: string }

type Core = 'name' | 'baseURL' | 'startPath' | 'scope' | 'nav' | 'views';
type Nested = 'reuse' | 'presence' | 'motion' | 'pageSwitch' | 'press' | 'shape' | 'stagger' | 'controls' | 'board';
export type AppConfigInput = Pick<AppConfig, Core> & Partial<Omit<AppConfig, Core | Nested>> & {
  reuse?: Partial<AppConfig['reuse']>;
  presence?: Partial<PresenceOptions>;
  motion?: Partial<AppConfig['motion']>;
  pageSwitch?: Partial<AppConfig['pageSwitch']>;
  press?: Partial<PressModel>;
  shape?: Partial<ShapeOptions>;
  stagger?: Partial<StaggerOptions>;
  controls?: Partial<ControlSurfaceOptions>;
  board?: Partial<BoardOptions>;
};

export const PHONE_SIZES: Size[] = [
  { width: 320, height: 640 },
  { width: 375, height: 667 },
  { width: 390, height: 844 },
  { width: 430, height: 932 },
];
export const DESKTOP_SIZES: Size[] = [{ width: 1280, height: 800 }];

/** Nav-destination transitions: the first nav view to every other one and back. */
function navTransitions(views: AppView[], nav: AppConfig['nav']): AppTransition[] {
  const dest = views.filter((v) => v.navTab);
  const [first, ...rest] = dest;
  if (!first) return [];
  const go = (to: AppView) => async (page: Page) => { await nav.tab(page, to.navTab ?? to.name).click(); };
  return rest.flatMap((to) => [
    { name: `${first.name} -> ${to.name}`, from: first.name, trigger: go(to) },
    { name: `${to.name} -> ${first.name}`, from: to.name, trigger: go(first) },
  ]);
}

/** Fills every optional field with the kit default. */
export function defineApp(input: AppConfigInput): AppConfig {
  return {
    ...input,
    transitions: input.transitions ?? navTransitions(input.views, input.nav),
    backdrop: input.backdrop ?? { root: 'body', hide: [], flat: 'rgb(0, 0, 0)' },
    sizes: input.sizes ?? { phone: PHONE_SIZES, desktop: DESKTOP_SIZES },
    minNavGapPx: input.minNavGapPx ?? 8,
    overflowExempt: input.overflowExempt ?? [],
    press: {
      selector: 'button, [role="button"], [data-ui="pressable-card"]',
      exclude: '[role="tab"]',
      scale: 0.97,
      glowAnimation: /glow|orbit|burst/i,
      ...input.press,
    },
    disabledFade: input.disabledFade ?? [],
    layout: input.layout ?? {
      title: '[data-ui="page-title"]',
      card: '[data-ui="glass-card"], [data-ui="pressable-card"]',
      list: 'ul, ol, [role="list"]',
      section: 'section',
      heading: '[data-ui="section-header"]',
      field: '[data-ui="text-field"]',
      glass: '[data-ui="glass-card"]',
    },
    motion: { glassPansInstead: false, exitPanPx: 16, ...input.motion },
    pageSwitch: { durationMs: 900, stepMs: 20, minScreenOpacity: 0.4, ...input.pageSwitch },
    reuse: { ...DEFAULT_REUSE_VOCABULARY, allowlist: [], ...input.reuse },
    presence: {
      decor: 'canvas',
      page: '[data-page]',
      pageSwitching: '.page-enter, .page-exit',
      dialog: '[role="dialog"]',
      layerPattern: 'layer|swap|crossfade',
      maxTargets: 40,
      ...input.presence,
    },
    shape: {
      smoothing: 0.6,
      radiusTokens: [14, 20, 28, 32],
      minRoundedPx: 6,
      skipAttr: 'data-squircle-skip',
      runtimeAttr: 'data-squircle-auto',
      radiusAttr: 'data-squircle',
      strokeClass: 'superellipse-border-svg',
      sameShape: [],
      ...input.shape,
    },
    stagger: { stepMs: 40, capSteps: 6, cases: [], ...input.stagger },
    controls: {
      selector: 'button[data-ui="button"]',
      transparentVariants: ['ghost', 'plain'],
      minOpacity: 0.95,
      minBlurPx: 8,
      ...input.controls,
    },
    board: {
      identity: ['glass-card', 'pressable-card', 'modal', 'empty-state', 'segmented-toggle'],
      identityClasses: ['glass-card'],
      containerVariants: ['glass', 'card', 'panel', 'preview', 'badge', 'pill'],
      notABoard: [
        'button', 'icon-button', 'back-button', 'inline-button', 'search-input',
        'input', 'page-title', 'section-header', 'modal-footer', 'modal-form-field', 'modal-callout', 'modal-scroll-list',
        'accordion',
      ],
      toggle: '[data-ui="segmented-toggle"]',
      boxlessAttr: 'data-glass-boxless',
      optOutAttr: 'data-board',
      sources: [],
      ...input.board,
    },
  };
}

/** Every phone and desktop size, phones first. */
export const allSizes = (app: AppConfig): Size[] => [...app.sizes.phone, ...app.sizes.desktop];

export function viewNamed(app: AppConfig, name: string): AppView {
  const view = app.views.find((v) => v.name === name);
  if (!view) throw new Error(`${app.name}: no view named "${name}" (have ${app.views.map((v) => v.name).join(', ')})`);
  return view;
}

/** The views an audit covers: every view not skipped for it. */
export const viewsFor = (app: AppConfig, audit: AuditName): AppView[] => app.views.filter((v) => !v.skip?.[audit]);

/** `'#a, #b'` -> `'#a *, #b *'`: every element the app paints. */
export const within = (scope: string): string => scope.split(',').map((s) => `${s.trim()} *`).join(', ');

/** The kit's settle (every finite animation done) plus the app's own hook. */
export async function settleApp(page: Page, app: AppConfig): Promise<void> {
  await settle(page);
  await app.settle?.(page);
}

export interface OpenOptions {
  size?: Size;
  /** Replaces decorative backdrops before the view opens (blur and colour audits). */
  backdrop?: 'checker' | 'flat';
  /** Skip the final settle (motion audits settle themselves). */
  unsettled?: boolean;
}

/**
 * Loads a view from scratch: routes, seed, a fresh document at its path, backdrop, its open steps, settle.
 * A fresh document every time, so state from an earlier open never leaks into this one.
 */
export async function openView(page: Page, app: AppConfig, view: AppView, options: OpenOptions = {}): Promise<void> {
  if (options.size) await page.setViewportSize(options.size);
  await app.serve?.(page);
  await app.seed?.(page, view.seed);
  if (page.url() !== 'about:blank') await page.goto('about:blank');
  await page.goto(`${app.baseURL}${view.path ?? app.startPath}`);
  if (options.backdrop) await installBackdrop(page, app.backdrop, options.backdrop);
  await view.open?.(page);
  await expect(page.locator(view.root).first(), `${app.name}: ${view.name} root ${view.root}`).toBeVisible();
  if (!options.unsettled) await settleApp(page, app);
}
