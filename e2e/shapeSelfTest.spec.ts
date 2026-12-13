import { test, expect, type Page } from '@playwright/test';
import { getSquircleCornersPath } from '../src/utils/squircle';
import { demoAppConfig, type DemoFlaw } from './fixtures/demo-app/demoApp.config';
import { openView, viewNamed, type AppConfig } from './support/appConfig';
import {
  SAFARI_CORNERS, collectPaintedShapes, outlineProblems, roundedRectViolations, sameShapeProblems, shapesOf, squircleProblems,
} from './support/audits/shape';
import { SILHOUETTE_DPR, SUBJECT, checkCorners, stage } from './support/audits/silhouette';

/**
 * Proves every shape audit can fail: each runs against the demo kit page with one planted defect and must report it.
 * If a test here fails, fix the audit; never the planted defect.
 */

const SIZE = { width: 430, height: 932 };
const broken = (flaw: DemoFlaw): AppConfig => demoAppConfig([flaw]);
const openKit = (page: Page, app: AppConfig) => openView(page, app, viewNamed(app, 'kit'), { size: SIZE, backdrop: 'flat' });

test.describe('shape self-test: squircle runtime and surface shape', () => {
  test('a page without the squircle runtime is caught painting rounded rectangles', async ({ page }) => {
    const app = broken('no-runtime');
    await openKit(page, app);
    await page.addStyleTag({ content: SAFARI_CORNERS });
    const violations = await roundedRectViolations(page, app.scope, app.shape);
    expect(violations.some((v) => v.startsWith('rounded rectangle') && v.includes('kit-note')), violations.join('\n')).toBe(true);
    const problems = squircleProblems(await collectPaintedShapes(page, app.scope, app.shape), app.shape);
    expect(problems.some((p) => p.includes('kit-note') && p.includes('rounded by CSS')), problems.join('\n')).toBe(true);
  });

  test('a surface clipped with an off-token radius is caught', async ({ page }) => {
    const app = broken('off-token-radius');
    await openKit(page, app);
    const problems = squircleProblems(await collectPaintedShapes(page, app.scope, app.shape), app.shape);
    expect(problems.some((p) => p.includes('kit-badge') && p.includes('9px is not a radius token')), problems.join('\n')).toBe(true);
  });

  test('a clip built for a stale size is caught', async ({ page }) => {
    const app = demoAppConfig();
    await openKit(page, app);
    // The card keeps the clip of a box 30px narrower than the one it now has.
    await page.locator('[data-testid="kit-card-first"]').evaluate((el) => {
      const w = el.getBoundingClientRect().width;
      el.style.width = `${w}px`;
      el.style.flex = 'none';
    });
    const { w, h } = await page.locator('[data-testid="kit-card-first"]').evaluate((el) => ({ w: (el as HTMLElement).offsetWidth, h: (el as HTMLElement).offsetHeight }));
    const stale = `path("${getSquircleCornersPath(w - 30, h, { topLeft: 28, topRight: 28, bottomRight: 28, bottomLeft: 28 })}")`;
    await page.locator('[data-testid="kit-card-first"]').evaluate((el, clip) => {
      el.setAttribute('data-squircle-skip', '');
      el.style.clipPath = clip;
      el.style.borderRadius = '28px';
    }, stale);
    const problems = squircleProblems(await collectPaintedShapes(page, app.scope, app.shape), app.shape);
    expect(problems.some((p) => p.includes('Morning focus') && p.includes('not the squircle for its')), problems.join('\n')).toBe(true);
  });

  test('a card with a CSS border over its squircle stroke is caught drawing two outlines', async ({ page }) => {
    const app = broken('double-outline');
    await openKit(page, app);
    const problems = outlineProblems(await collectPaintedShapes(page, app.scope, app.shape));
    expect(problems.some((p) => p.includes('Morning focus') && p.includes('two outlines')), problems.join('\n')).toBe(true);
  });

  test('a flip card face turned away is not a painted surface; one facing the viewer is', async ({ page }) => {
    const app = demoAppConfig();
    await openKit(page, app);
    await page.evaluate(() => {
      const face = (id: string, extra: string) =>
        `<div data-probe="${id}" style="position:absolute;inset:0;background:rgba(255,255,255,0.1);border:1px solid #fff;border-radius:20px;backface-visibility:hidden;${extra}">${id}</div>`;
      const host = document.createElement('div');
      host.innerHTML = `
        <div style="position:fixed;left:20px;top:200px;width:200px;height:120px;transform-style:preserve-3d;z-index:99999">
          ${face('probe-front', '')}${face('probe-back', 'transform:rotateY(180deg)')}
        </div>
        <div style="position:fixed;left:20px;top:360px;width:200px;height:120px;transform-style:preserve-3d;transform:rotateY(180deg);z-index:99999">
          ${face('probe-flipped-front', '')}${face('probe-flipped-back', 'transform:rotateY(180deg)')}
        </div>`;
      document.getElementById('root')?.appendChild(host);
    });
    const labels = (await collectPaintedShapes(page, app.scope, app.shape)).map((s) => s.label);
    const seen = (id: string) => labels.some((l) => l.includes(`"${id}`));
    expect(seen('probe-front'), 'unflipped front faces the viewer').toBe(true);
    expect(seen('probe-back'), 'unflipped back faces away').toBe(false);
    expect(seen('probe-flipped-front'), 'flipped front faces away').toBe(false);
    expect(seen('probe-flipped-back'), 'flipped back faces the viewer').toBe(true);
  });

  test('a pill painted with squircle corners is caught as a blend', async ({ page }) => {
    const app = demoAppConfig();
    await openKit(page, app);
    await page.evaluate(() => {
      const pill = document.createElement('div');
      pill.textContent = 'probe-pill';
      pill.setAttribute('style', 'position:fixed;left:20px;top:200px;width:120px;height:36px;background:#fff;border-radius:999px;corner-shape:squircle;z-index:99999');
      document.getElementById('root')?.appendChild(pill);
    });
    const problems = squircleProblems(await collectPaintedShapes(page, app.scope, app.shape), app.shape);
    expect(problems.some((p) => p.includes('probe-pill') && p.includes('blend of pill and squircle')), problems.join('\n')).toBe(true);
  });

  test('sibling actions with different corners are caught', async ({ page }) => {
    const app = broken('odd-action');
    const [group] = app.shape.sameShape;
    await openKit(page, app);
    const problems = sameShapeProblems(group.name, await shapesOf(page, group.selector, app.shape));
    expect(problems.some((p) => p.includes('Confirm') && p.includes('r=14')), problems.join('\n')).toBe(true);
  });
});

test.describe('shape self-test: silhouette', () => {
  test.use({ deviceScaleFactor: SILHOUETTE_DPR });
  const { w: W, h: H, radius: R } = SUBJECT;
  const BOX = { x: SUBJECT.x, y: SUBJECT.y, w: W, h: H };
  const PATH = getSquircleCornersPath(W, H, { topLeft: R, topRight: R, bottomRight: R, bottomLeft: R });

  test('a square-cornered surface is caught off the squircle', async ({ page }) => {
    const app = demoAppConfig();
    await openView(page, app, viewNamed(app, 'kit'), { size: { width: 390, height: 844 } });
    await stage(page, { background: '#fff', borderRadius: '0px' }, { skipAttr: app.shape.skipAttr, expectClip: false });
    const c = await checkCorners(page, BOX, PATH, R, 'fill');
    expect(c.mismatches, c.sample.join('\n')).toBeGreaterThan(20);
  });

  test('a surface clipped for a narrower box is caught off the squircle', async ({ page }) => {
    const app = demoAppConfig();
    await openView(page, app, viewNamed(app, 'kit'), { size: { width: 390, height: 844 } });
    const stale = getSquircleCornersPath(W - 30, H, { topLeft: R, topRight: R, bottomRight: R, bottomLeft: R });
    await stage(page, { background: '#fff', clipPath: `path("${stale}")` }, { skipAttr: app.shape.skipAttr });
    const c = await checkCorners(page, BOX, PATH, R, 'fill');
    expect(c.mismatches, c.sample.join('\n')).toBeGreaterThan(20);
  });
});
