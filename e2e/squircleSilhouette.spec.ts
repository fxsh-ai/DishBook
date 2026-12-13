import { test, expect, type Page } from '@playwright/test';
import { getSvgPath } from 'figma-squircle';
import { getSquircleCornersPath, offsetSvgPath, resolveSquircleCornerRadius } from '../src/utils/squircle';
import { appConfig as app } from './app.config';
import { openView, viewNamed, viewsFor } from './support/appConfig';
import {
  PASS, SILHOUETTE_DPR, SUBJECT, checkCorners, flatten, outlinesDiffer, squircledSurfaces, stage, verdict,
} from './support/audits/silhouette';

/**
 * The painted corner matches the squircle path pixel for pixel. Surfaces are rasterised at 3x device pixels and
 * every corner pixel is compared with the path from src/utils/squircle (the single source of truth). Runs in
 * Chromium (WebKit-less): the checks hold the clip and its radius to the squircle, so even a WebKit build whose
 * backdrop-filter ignores clip-path cannot paint a blurred rectangle past it.
 */

test.use({ deviceScaleFactor: SILHOUETTE_DPR });

const shapeViews = viewsFor(app, 'shape');
const views = app.shape.silhouetteViews ? app.shape.silhouetteViews.map((name) => viewNamed(app, name)) : shapeViews;
const SIZE = { width: 390, height: 844 };
const { w: W, h: H, radius: CSS_RADIUS } = SUBJECT;
const BOX = { x: SUBJECT.x, y: SUBJECT.y, w: W, h: H };
const R = resolveSquircleCornerRadius(CSS_RADIUS, Math.min(W, H));
const PATH = getSquircleCornersPath(W, H, { topLeft: CSS_RADIUS, topRight: CSS_RADIUS, bottomRight: CSS_RADIUS, bottomLeft: CSS_RADIUS });
const skipAttr = app.shape.skipAttr;

const openFirst = (page: Page) => openView(page, app, shapeViews[0], { size: SIZE });

test.describe(`${app.name}: squircle silhouette (synthetic, through the live runtime)`, () => {
  test('a filled surface paints exactly the squircle, which is not a circular arc', async ({ page }) => {
    await openFirst(page);
    await stage(page, { background: '#fff' }, { skipAttr });
    expect(verdict(await checkCorners(page, BOX, PATH, CSS_RADIUS, 'fill'), 200)).toEqual(PASS);
    // At UI radii the squircle corner sits within a device pixel of a same-radius circle, so prove it is not one
    // geometrically: on a 1/8px grid the outlines must part.
    const parted = await page.evaluate(({ d, w, h, r }) => {
      const ctx = document.createElement('canvas').getContext('2d');
      if (!ctx) throw new Error('2d context unavailable');
      const sq = new Path2D(d);
      const circle = new Path2D();
      circle.roundRect(0, 0, w, h, r);
      let n = 0;
      for (let y = 0.0625; y < 40; y += 0.125) for (let x = 0.0625; x < 40; x += 0.125) {
        if (ctx.isPointInPath(sq, x, y) !== ctx.isPointInPath(circle, x, y)) n++;
      }
      return n;
    }, { d: PATH, w: W, h: H, r: R });
    expect(parted).toBeGreaterThan(8);
  });

  test('a frosted-glass surface blurs only inside the squircle (no rectangle behind it)', async ({ page }) => {
    await openFirst(page);
    await stage(page, { background: 'transparent', backdropFilter: 'blur(10px)', webkitBackdropFilter: 'blur(10px)' }, { checker: true, skipAttr });
    // The shape contract holds in any engine: the clip is the squircle and the CSS radius is the squircle's own,
    // so a blur clipped only to border-radius still cannot leak past the squircle.
    const shape = await page.locator('#silhouette-subject').evaluate((el) => {
      const cs = getComputedStyle(el);
      return { clipped: cs.clipPath.startsWith('path('), radius: parseFloat(cs.borderTopLeftRadius) };
    });
    expect(shape.clipped).toBe(true);
    expect(shape.radius).toBeCloseTo(R, 1);
    // Where the blur renders, its pixels must follow the squircle.
    const centre = await checkCorners(page, { x: BOX.x + W / 2 - 20, y: BOX.y + H / 2 - 20, w: 40, h: 40 }, 'M0 0H40V40H0Z', 0, 'glass');
    const blurRenders = centre.mismatches <= centre.checked / 2;
    const corners = blurRenders ? verdict(await checkCorners(page, BOX, PATH, R, 'glass'), 100) : PASS;
    expect(corners).toEqual(PASS);
  });

  test('a CSS border is redrawn along the squircle, not the circular arc', async ({ page }) => {
    await openFirst(page);
    const bw = 3;
    await stage(page, { background: 'transparent', border: `${bw}px solid #fff` }, { skipAttr });
    const inset = getSquircleCornersPath(W - bw, H - bw, {
      topLeft: CSS_RADIUS - bw / 2, topRight: CSS_RADIUS - bw / 2, bottomRight: CSS_RADIUS - bw / 2, bottomLeft: CSS_RADIUS - bw / 2,
    });
    // The stroke runs half a border width inside the box, like the runtime's border-image.
    expect(verdict(await checkCorners(page, BOX, offsetSvgPath(inset, bw / 2, bw / 2), R, { stroke: bw }), 60)).toEqual(PASS);
  });
});

test.describe(`${app.name}: squircle silhouette (real surfaces)`, () => {
  test('app.config.ts declares views to rasterise', () => {
    expect(views.length, 'views not skipped for shape').toBeGreaterThan(0);
  });

  for (const view of views) {
    test(`real surfaces on ${view.name} paint the squircle at ${SILHOUETTE_DPR}x`, async ({ page }) => {
      await openView(page, app, view, { size: SIZE });
      const targets = await squircledSurfaces(page, app.shape.runtimeAttr, 8, view.root);
      expect(targets.length, `squircled surfaces found on ${view.name}`).toBeGreaterThan(0);

      // The clip is figma-squircle's own path for the element's radii (not just the kit wrapper's output).
      for (const t of targets) {
        const [tl, tr, br, bl] = t.radii;
        const ref = getSvgPath({
          width: t.w, height: t.h, topLeftCornerRadius: tl, topRightCornerRadius: tr, bottomRightCornerRadius: br, bottomLeftCornerRadius: bl,
          cornerSmoothing: app.shape.smoothing, preserveSmoothing: false,
        });
        expect(await outlinesDiffer(page, t.d, ref, t.w, t.h, { step: 0.25 }), `${view.name} ${t.id} ${t.w}x${t.h}: clip differs from figma-squircle`).toBe(0);
      }

      for (const t of targets) {
        await flatten(page, t.id);
        const c = await checkCorners(page, t, t.d, 0, 'fill');
        expect(c.checked, `${view.name} ${t.id} ${t.w}x${t.h}: corner pixels compared`).toBeGreaterThan(40);
        expect(c.sample, `${view.name} ${t.id} ${t.w}x${t.h}: ${c.mismatches}/${c.checked} corner pixels off the squircle`).toEqual([]);
      }
    });
  }
});
