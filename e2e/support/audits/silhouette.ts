import { expect, type Page } from '@playwright/test';
import type { Box } from '../visualAudit';

/**
 * Pixel-level squircle check: rasterise a surface at SILHOUETTE_DPR device pixels and compare every corner pixel
 * with the path it should paint. Pixels within a device pixel of the curve are anti-aliased and skipped; everywhere
 * else the paint must agree with the path.
 */

export const SILHOUETTE_DPR = 3;
const CORNER_CSS_PX = 22;

export interface CornerCheck {
  /** Pixels that disagree with the path (excluding the anti-aliased edge). */
  mismatches: number;
  /** Pixels compared. */
  checked: number;
  /** Pixels where a CSS circle of the same radius would disagree with the path. */
  circleDiffers: number;
  sample: string[];
}

/**
 * Screenshots the viewport and compares each device pixel in the four corner boxes of the element at `box` with
 * `d` (a path in the element's CSS px). 'fill' reads white as inside and black as outside; 'glass' reads blurred
 * grey as inside and the sharp checkerboard as outside; a stroke mode reads the stroke band.
 */
export async function checkCorners(
  page: Page,
  box: Box,
  d: string,
  circleRadius: number,
  mode: 'fill' | 'glass' | { stroke: number },
): Promise<CornerCheck> {
  // Full-viewport screenshot: clipped screenshots can be offset by a device pixel.
  const png = await page.screenshot({ animations: 'disabled' });
  return page.evaluate(
    async ({ b64, d, box, dpr, cornerPx, circleRadius, mode }) => {
      const img = new Image();
      img.src = `data:image/png;base64,${b64}`;
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('2d context unavailable');
      ctx.drawImage(img, 0, 0);
      const data = ctx.getImageData(0, 0, img.width, img.height).data;
      const path = new Path2D(d);
      const stroke = typeof mode === 'object' ? mode.stroke : 0;
      ctx.lineWidth = stroke;
      const inside = (x: number, y: number) => (stroke ? ctx.isPointInStroke(path, x, y) : ctx.isPointInPath(path, x, y));
      const r = circleRadius;
      const inCircleRect = (x: number, y: number) => {
        const cx = Math.min(Math.max(x, r), box.w - r);
        const cy = Math.min(Math.max(y, r), box.h - r);
        return (x - cx) ** 2 + (y - cy) ** 2 <= r * r && x >= 0 && y >= 0 && x <= box.w && y <= box.h;
      };
      const span = Math.min(cornerPx, box.w / 2, box.h / 2);
      const result = { mismatches: 0, checked: 0, circleDiffers: 0, sample: [] as string[] };
      const step = 1 / dpr;
      for (const [ox, oy] of [[0, 0], [box.w - span, 0], [0, box.h - span], [box.w - span, box.h - span]]) {
        // Absolute device pixels covering this corner box; x/y are the pixel centres in the element's CSS px.
        for (let py = Math.floor((box.y + oy) * dpr); py < Math.ceil((box.y + oy + span) * dpr); py++) {
          for (let px = Math.floor((box.x + ox) * dpr); px < Math.ceil((box.x + ox + span) * dpr); px++) {
            const x = (px + 0.5) / dpr - box.x;
            const y = (py + 0.5) / dpr - box.y;
            const want = inside(x, y);
            // Skip anti-aliased pixels: any neighbour within ~1 device px on the other side.
            let edge = false;
            for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, 1], [-1, 1], [1, -1]]) {
              if (inside(x + dx * step * 1.5, y + dy * step * 1.5) !== want) edge = true;
            }
            if (edge) continue;
            const i = (py * img.width + px) * 4;
            const [R, G, B] = [data[i], data[i + 1], data[i + 2]];
            let got: boolean | null;
            if (mode === 'glass') {
              // Backdrop is a black/white checkerboard: sharp outside, blurred grey inside.
              const sharp = (R < 30 && G < 30 && B < 30) || (R > 225 && G > 225 && B > 225);
              const grey = R > 60 && R < 195;
              got = grey ? true : sharp ? false : null;
            } else {
              got = R > 200 ? true : R < 55 ? false : null;
            }
            if (got === null) continue;
            result.checked++;
            if (!stroke && inCircleRect(x, y) !== want) result.circleDiffers++;
            if (got !== want) {
              result.mismatches++;
              if (result.sample.length < 6) result.sample.push(`(${x.toFixed(2)},${y.toFixed(2)}) want ${want ? 'in' : 'out'} rgb(${R},${G},${B})`);
            }
          }
        }
      }
      return result;
    },
    { b64: png.toString('base64'), d, box, dpr: SILHOUETTE_DPR, cornerPx: CORNER_CSS_PX, circleRadius, mode },
  );
}

export const SUBJECT = { x: 40, y: 40, w: 220, h: 120, radius: 24 };

/**
 * A full-viewport stage (black, or a checkerboard for glass) holding one 220x120 subject styled by `subject`. The
 * stage opts out of the squircle runtime; the subject does not. Waits for the subject's clip unless `expectClip` is
 * false.
 */
export async function stage(page: Page, subject: Record<string, string>, { checker = false, skipAttr, expectClip = true }: { checker?: boolean; skipAttr: string; expectClip?: boolean }): Promise<void> {
  await page.evaluate(({ subject, checker, s, skipAttr }) => {
    document.getElementById('silhouette-stage')?.remove();
    const host = document.createElement('div');
    host.id = 'silhouette-stage';
    host.setAttribute(skipAttr, '');
    Object.assign(host.style, {
      position: 'fixed', left: '0', top: '0', width: '100vw', height: '100vh', zIndex: '2147483647',
      background: checker ? 'repeating-conic-gradient(#000 0 25%, #fff 0 50%) 0 0 / 8px 8px' : '#000',
    });
    const el = document.createElement('div');
    el.id = 'silhouette-subject';
    Object.assign(el.style, { position: 'absolute', left: `${s.x}px`, top: `${s.y}px`, width: `${s.w}px`, height: `${s.h}px`, borderRadius: `${s.radius}px` }, subject);
    host.appendChild(el);
    document.body.appendChild(host);
  }, { subject, checker, s: SUBJECT, skipAttr });
  const clip = () => page.locator('#silhouette-subject').evaluate((el) => getComputedStyle(el).clipPath);
  if (expectClip) await expect.poll(clip).toMatch(/^path\(/);
}

/** Comparable form of a corner check: enough pixels compared, none off the path. */
export const verdict = (c: CornerCheck, minChecked: number) => ({ enoughPixels: c.checked > minChecked, offPath: c.sample, mismatches: c.mismatches });
export const PASS = { enoughPixels: true, offPath: [], mismatches: 0 };

export interface SquircledSurface { id: string; x: number; y: number; w: number; h: number; d: string; radii: number[] }

/** Up to `limit` runtime- or component-clipped surfaces fully on screen and untransformed, tagged for flattening. */
export async function squircledSurfaces(page: Page, runtimeAttr: string, limit = 8, root?: string): Promise<SquircledSurface[]> {
  return page.evaluate(({ attr, limit, root }) => {
    const out: { id: string; x: number; y: number; w: number; h: number; d: string; radii: number[] }[] = [];
    let n = 0;
    const scopeRoots: ParentNode[] = root ? Array.from(document.querySelectorAll(root)) : [document];
    const candidates = new Set<HTMLElement>();
    for (const scope of scopeRoots) {
      if (scope instanceof HTMLElement && scope.hasAttribute(attr)) candidates.add(scope);
      for (const el of Array.from(scope.querySelectorAll<HTMLElement>(`[${attr}]`))) candidates.add(el);
    }
    for (const el of candidates) {
      const r = el.getBoundingClientRect();
      const cp = getComputedStyle(el).clipPath;
      if (!cp.startsWith('path(') || r.width < 60 || r.height < 36) continue;
      if (r.top < 4 || r.left < 4 || r.bottom > innerHeight - 4 || r.right > innerWidth - 4) continue;
      if (Math.abs(r.width - el.offsetWidth) > 0.5 || Math.abs(r.height - el.offsetHeight) > 0.5) continue; // transformed
      const id = `sil-${n++}`;
      el.setAttribute('data-sil', id);
      const cs = getComputedStyle(el);
      const radii = [cs.borderTopLeftRadius, cs.borderTopRightRadius, cs.borderBottomRightRadius, cs.borderBottomLeftRadius].map(parseFloat);
      // The clip is built for the untransformed sub-pixel border box, not the rounded offset size.
      const pad = (a: string, b: string) => (cs.boxSizing === 'border-box' ? 0 : parseFloat(a) + parseFloat(b));
      const w = parseFloat(cs.width) + pad(cs.paddingLeft, cs.paddingRight) + pad(cs.borderLeftWidth, cs.borderRightWidth);
      const h = parseFloat(cs.height) + pad(cs.paddingTop, cs.paddingBottom) + pad(cs.borderTopWidth, cs.borderBottomWidth);
      out.push({ id, x: r.left, y: r.top, w, h, d: cp.slice(6, -2), radii });
    }
    return out.slice(0, limit);
  }, { attr: runtimeAttr, limit, root });
}

/** Hides everything but one tagged surface, painted solid white on black; its own label text goes transparent too. */
export async function flatten(page: Page, id: string): Promise<void> {
  await page.evaluate((sil) => {
    document.getElementById('sil-flatten')?.remove();
    const s = document.createElement('style');
    s.id = 'sil-flatten';
    s.textContent =
      'html,body{background:#000!important}' +
      '*{visibility:hidden!important;animation:none!important;transition:none!important;backdrop-filter:none!important;-webkit-backdrop-filter:none!important}' +
      `[data-sil="${sil}"]{visibility:visible!important;background:#fff!important;backdrop-filter:none!important;-webkit-backdrop-filter:none!important;box-shadow:none!important;opacity:1!important;filter:none!important;color:transparent!important;-webkit-text-fill-color:transparent!important;border-image:none!important;border-color:#fff!important;outline:none!important}` +
      `[data-sil="${sil}"]::before,[data-sil="${sil}"]::after{display:none!important}`;
    document.head.appendChild(s);
  }, id);
}

/**
 * Sample points (a `step` px grid over the corners, `corner` px deep) where two outlines disagree; a point within
 * the ~3-decimal serialisation of a computed clip-path from the reference edge is a rounding tie, not one.
 */
export async function outlinesDiffer(page: Page, a: string, b: string, w: number, h: number, { corner = 40, step = 0.125 } = {}): Promise<number> {
  return page.evaluate(({ a, b, w, h, corner, step }) => {
    const ctx = document.createElement('canvas').getContext('2d');
    if (!ctx) throw new Error('2d context unavailable');
    const [pa, pb] = [new Path2D(a), new Path2D(b)];
    const EPS = 0.01;
    let n = 0;
    for (let y = step / 2; y < h; y += step) for (let x = step / 2; x < w; x += step) {
      if (x > corner && x < w - corner && y > corner && y < h - corner) continue;
      const inA = ctx.isPointInPath(pa, x, y);
      if (inA !== ctx.isPointInPath(pb, x, y) && [[EPS, 0], [-EPS, 0], [0, EPS], [0, -EPS]].every(([dx, dy]) => ctx.isPointInPath(pb, x + dx, y + dy) !== inA)) n++;
    }
    return n;
  }, { a, b, w, h, corner, step });
}
