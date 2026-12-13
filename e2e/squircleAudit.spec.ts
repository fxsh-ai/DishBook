import { test, expect, type Page } from '@playwright/test';
import { getSvgPath } from 'figma-squircle';
import { appConfig as app } from './app.config';
import { openView, viewsFor } from './support/appConfig';
import { SAFARI_CORNERS, roundedRectViolations } from './support/audits/shape';
import { outlinesDiffer } from './support/audits/silhouette';

/**
 * Every rounded surface renders as a squircle. Runs with CSS `corner-shape` disabled so Chromium renders like
 * Safari / iPhone, which ignores corner-shape and would draw a plain rounded rectangle for anything the squircle
 * runtime missed.
 */

const views = viewsFor(app, 'shape');
const SIZE = { width: 390, height: 844 };

async function open(page: Page, view = views[0]) {
  await openView(page, app, view, { size: SIZE });
  await page.addStyleTag({ content: SAFARI_CORNERS });
}

/** Reads one RGBA pixel of a screenshot at CSS px (x, y), decoded in the page. */
async function pixelAt(page: Page, png: Buffer, x: number, y: number): Promise<number[]> {
  return page.evaluate(async ({ b64, px, py }) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2d context unavailable');
    ctx.drawImage(img, 0, 0);
    const s = devicePixelRatio;
    return Array.from(ctx.getImageData(Math.floor(px * s), Math.floor(py * s), 1, 1).data);
  }, { b64: png.toString('base64'), px: x, py: y });
}

test.describe(`${app.name}: squircle runtime`, () => {
  test('app.config.ts declares views for the shape audits', () => {
    expect(views.length, 'views not skipped for shape').toBeGreaterThan(0);
  });

  test('a small surface keeps its token radius and is clipped to the figma squircle', async ({ page }) => {
    await open(page);
    const radius = app.shape.radiusTokens[0];
    const backdrop = await pixelAt(page, await page.screenshot(), 20, 20);
    await page.evaluate((r) => {
      const b = document.createElement('div');
      b.id = 'squircle-subject';
      Object.assign(b.style, { position: 'fixed', left: '20px', top: '20px', width: '157px', height: '36px', background: '#fff', borderRadius: `${r}px`, zIndex: '2147483647' });
      document.body.appendChild(b);
    }, radius);
    const subject = page.locator('#squircle-subject');
    await expect.poll(() => subject.evaluate((el) => getComputedStyle(el).clipPath)).toMatch(/^path\(/);
    const { clip, cssRadius } = await subject.evaluate((el) => ({ clip: getComputedStyle(el).clipPath.slice(6, -2), cssRadius: getComputedStyle(el).borderTopLeftRadius }));
    expect(cssRadius).toBe(`${radius}px`);
    const ref = getSvgPath({ width: 157, height: 36, cornerRadius: radius, cornerSmoothing: app.shape.smoothing, preserveSmoothing: false });
    expect(await outlinesDiffer(page, clip, ref, 157, 36, { corner: 30 })).toBe(0);
    const png = await page.screenshot();
    const corner = await pixelAt(page, png, 20, 20);
    expect(Math.max(...[0, 1, 2].map((i) => Math.abs(corner[i] - backdrop[i]))), 'the very corner is cut away: the page shows there').toBeLessThan(8);
    expect((await pixelAt(page, png, 28, 28))[0], 'just inside the corner is painted').toBeGreaterThan(200);
  });

  test('a var() border-radius shorthand survives the squircle override and release', async ({ page }) => {
    await open(page);
    const radius = app.shape.radiusTokens[0];
    const result = await page.evaluate(async ({ r, skipAttr }) => {
      const el = document.createElement('div');
      Object.assign(el.style, { position: 'fixed', left: '10px', top: '10px', width: '40px', height: '40px', background: '#fff', zIndex: '2147483647' });
      el.style.setProperty('border-radius', `var(--e2e-unset-radius-token, ${r}px)`);
      document.body.appendChild(el);
      const frame = () => new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
      await frame();
      await frame();
      const clipped = getComputedStyle(el).clipPath.startsWith('path(');
      el.setAttribute(skipAttr, '');
      await frame();
      await frame();
      return { clipped, restored: getComputedStyle(el).borderTopLeftRadius };
    }, { r: radius, skipAttr: app.shape.skipAttr });
    expect(result).toEqual({ clipped: true, restored: `${radius}px` });
  });

  for (const view of views) {
    test(`every rounded surface on ${view.name} is a squircle (or a true pill)`, async ({ page }) => {
      await open(page, view);
      await expect.poll(() => roundedRectViolations(page, app.scope, app.shape), { timeout: 8000 }).toEqual([]);
    });
  }
});
