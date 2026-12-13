import * as fs from 'node:fs';
import type { Locator, Page } from '@playwright/test';
import { openView, viewNamed, type AppConfig, type FidelityOptions } from './appConfig';

/**
 * Visual-fidelity guard: the computed paint of key controls and surfaces (`fidelity.targets` in app.config.ts) is
 * read in the rendered app and compared with the values measured at a known good commit (`fidelity.targetsFile`),
 * and checked against the neutral-glass rules (no saturated fill, no border beyond the shared glass border). A rule
 * a target already broke in the targets file is its design, not a restyle; any change to it still drifts.
 */

export type Rgba = [number, number, number, number];

export interface PaintStyle {
  /** Every colour painted as background: background-color plus each gradient stop. */
  backgrounds: Rgba[];
  /**
   * The fill a viewer sees at the surface's start and end (gradient direction): its own fill composited over every
   * painted ancestor down to the first opaque one. A fill moved between a card and the slab under it keeps this; a
   * restyle changes it.
   */
  seenFill: [Rgba, Rgba];
  color: Rgba;
  borderWidth: number;
  borderColor: Rgba;
  boxShadow: string;
}

/** Measured paint per view and target name, as the targets file stores it. */
export type FidelityTargets = Record<string, Record<string, PaintStyle>>;

/** Reads the first visible match of `selector`'s paint. */
export async function readPaint(page: Page, selector: string, strokeClass: string): Promise<PaintStyle> {
  const el = page.locator(selector).locator('visible=true').first();
  await el.waitFor({ timeout: 5000 }).catch(() => { throw new Error(`no visible element for ${selector}`); });
  return paintOf(el, strokeClass);
}

export function paintOf(el: Locator, strokeClass: string): Promise<PaintStyle> {
  return el.evaluate((node, stroke) => {
    const probe = document.createElement('span');
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const colorStopRe = /(?:rgba?|hsla?|oklch|oklab|lch|lab|color)\([^)]*\)|#[0-9a-f]{3,8}\b/gi;
    const parse = (c: string): [number, number, number, number] => {
      probe.style.color = '';
      probe.style.color = c;
      document.body.appendChild(probe);
      const v = getComputedStyle(probe).color;
      probe.remove();
      if (!v || v === 'transparent') return [0, 0, 0, 0];
      if (/^rgba?\(/i.test(v)) {
        const n = (v.match(/[\d.]+/g) ?? []).map(Number);
        return [n[0] ?? 0, n[1] ?? 0, n[2] ?? 0, n.length > 3 ? n[3] : 1];
      }
      // Modern color spaces (oklch, oklab, color(...)) serialize verbatim in getComputedStyle;
      // rasterize the opaque color on a 1x1 sRGB canvas so channel values are 0-255 sRGB without
      // premultiplied-alpha quantization loss, and keep the exact slash alpha when present.
      const slashAlpha = v.match(/\/\s*([\d.]+)(%?)\s*\)$/);
      const alpha = slashAlpha ? Number(slashAlpha[1]) / (slashAlpha[2] ? 100 : 1) : 1;
      if (alpha === 0) return [0, 0, 0, 0];
      if (!ctx) throw new Error('2d context unavailable for color conversion');
      const opaque = slashAlpha ? v.replace(/\/\s*[\d.]+%?\s*\)$/, ')') : v;
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = '#000';
      ctx.fillStyle = opaque;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b, aByte] = ctx.getImageData(0, 0, 1, 1).data;
      const finalAlpha = slashAlpha ? Math.round(alpha * 1000) / 1000 : Math.round((aByte / 255) * 1000) / 1000;
      return [r, g, b, finalAlpha];
    };
    const cs = getComputedStyle(node);
    const stops = cs.backgroundImage === 'none' ? [] : (cs.backgroundImage.match(colorStopRe) ?? []);
    const sides = ['top', 'right', 'bottom', 'left'].filter((s) => cs.getPropertyValue(`border-${s}-style`) !== 'none');
    const widths = sides.map((s) => parseFloat(cs.getPropertyValue(`border-${s}-width`)) || 0);
    const widest = sides[widths.indexOf(Math.max(0, ...widths))];
    let borderWidth = widths.length ? Math.max(...widths) : 0;
    let borderColor: [number, number, number, number] = widest ? parse(cs.getPropertyValue(`border-${widest}-color`)) : [0, 0, 0, 0];
    // A surface clipped to the squircle path cannot show a CSS border (the clip cuts its corners), so it draws its
    // outline as a stroke of that path in a child SVG. That stroke is its border.
    const path = stroke ? Array.from(node.children).find((c) => c.matches(`svg.${stroke}`))?.querySelector('path') : undefined;
    if (borderWidth === 0 && path) {
      const sc = getComputedStyle(path);
      borderWidth = parseFloat(sc.strokeWidth) || 0;
      const [r, g, b, a] = parse(sc.stroke);
      borderColor = [r, g, b, a * (Number.isNaN(parseFloat(sc.strokeOpacity)) ? 1 : parseFloat(sc.strokeOpacity))];
    }
    // Composite each element's own fill (colour, then its gradient's first/last stop) from the first opaque ancestor
    // up to the surface. Gradient interiors are ignored; the ends bound what the surface shows.
    type C = [number, number, number, number];
    const over = (top: C, under: C): C => {
      const a = top[3] + under[3] * (1 - top[3]);
      if (a === 0) return [0, 0, 0, 0];
      const ch = (i: number) => (top[i] * top[3] + under[i] * under[3] * (1 - top[3])) / a;
      return [ch(0), ch(1), ch(2), a];
    };
    const layersOf = (el: Element): [C[], C[]] => {
      const ecs = getComputedStyle(el);
      const own = ecs.backgroundImage === 'none' ? [] : (ecs.backgroundImage.match(colorStopRe) ?? []).map(parse);
      const base = parse(ecs.backgroundColor);
      return [[base, ...own.slice(0, 1)], [base, ...own.slice(-1)]];
    };
    const chain: Element[] = [];
    for (let el: Element | null = node; el; el = el.parentElement) {
      chain.unshift(el);
      const [start] = layersOf(el);
      if (start.some((c) => c[3] >= 1)) break;
    }
    const seenFill = [0, 1].map((end) => chain.reduce<C>((acc, el) => layersOf(el)[end].reduce((a, c) => over(c, a), acc), [0, 0, 0, 0])
      .map((v, i) => (i < 3 ? Math.round(v) : Math.round(v * 1000) / 1000)) as C) as [C, C];
    return {
      backgrounds: [parse(cs.backgroundColor), ...stops.map(parse)],
      seenFill,
      color: parse(cs.color),
      borderWidth,
      borderColor,
      boxShadow: cs.boxShadow,
    };
  }, strokeClass);
}

/** The shared glass border (`glassBorder`, a CSS border value), as a rendered element reads it. */
export async function canonicalGlassBorder(page: Page, glassBorder: string): Promise<{ width: number; color: Rgba }> {
  await page.evaluate((border) => {
    const el = document.createElement('div');
    el.setAttribute('data-glass-probe', '');
    el.style.border = border;
    document.body.appendChild(el);
  }, glassBorder);
  try {
    const { borderWidth, borderColor } = await paintOf(page.locator('[data-glass-probe]').first(), '');
    return { width: borderWidth, color: borderColor };
  } finally {
    await page.evaluate(() => document.querySelector('[data-glass-probe]')?.remove());
  }
}

/**
 * Chroma, 0-1: how far the brightest channel sits from the dimmest. HSL and HSV saturation both inflate at the ends of
 * the lightness range, so a cream surface or a translucent dark-brown ink line would read as an accent.
 */
export function saturation([r, g, b]: Rgba): number {
  return (Math.max(r, g, b) - Math.min(r, g, b)) / 255;
}

/** A colour reads as an accent when it is clearly hued and visibly painted. */
const ACCENT_SATURATION = 0.35;
const VISIBLE_ALPHA = 0.15;
const isAccent = (c: Rgba) => saturation(c) > ACCENT_SATURATION && c[3] > VISIBLE_ALPHA;

/**
 * Neutral-glass rules: a control never paints a saturated fill, and its border is at most the glass border. A rule
 * the baseline value already breaks (an accent primary button) is that control's design, left to the drift check.
 */
export function neutralityProblems(name: string, s: PaintStyle, glassBorder: { width: number; color: Rgba }, baseline?: PaintStyle): string[] {
  const broken = (p: PaintStyle) => ({
    fill: p.backgrounds.find(isAccent),
    width: p.borderWidth > glassBorder.width + 0.5,
    colour: p.borderWidth > 0 && (isAccent(p.borderColor) || p.borderColor[3] > glassBorder.color[3] + 0.05),
  });
  const now = broken(s);
  const head = baseline ? broken(baseline) : { fill: undefined, width: false, colour: false };
  const problems: string[] = [];
  if (now.fill && !head.fill) problems.push(`${name}: accent background rgba(${now.fill.join(', ')})`);
  if (now.width && !head.width) problems.push(`${name}: border ${s.borderWidth}px is wider than the glass border (${glassBorder.width}px)`);
  if (now.colour && !head.colour) {
    problems.push(`${name}: border colour rgba(${s.borderColor.join(', ')}) is stronger than the glass border rgba(${glassBorder.color.join(', ')})`);
  }
  return problems;
}

/** Colour channels may drift by this much (anti-aliasing of token maths); alpha by ALPHA_TOLERANCE. */
const CHANNEL_TOLERANCE = 8;
const ALPHA_TOLERANCE = 0.05;

const sameColour = (a: Rgba, b: Rgba) =>
  a.slice(0, 3).every((v, i) => Math.abs(v - b[i]) <= CHANNEL_TOLERANCE || (a[3] === 0 && b[3] === 0)) && Math.abs(a[3] - b[3]) <= ALPHA_TOLERANCE;
const fmt = (c: Rgba) => `rgba(${c.join(', ')})`;

/** Differences from the measured paint in the targets file. */
export function driftProblems(name: string, actual: PaintStyle, expected: PaintStyle): string[] {
  const problems: string[] = [];
  if (actual.seenFill.some((c, i) => !sameColour(c, expected.seenFill[i]))) {
    problems.push(`${name}: background seen as ${actual.seenFill.map(fmt).join(' -> ')} (targets ${expected.seenFill.map(fmt).join(' -> ')})`);
  }
  if (!sameColour(actual.color, expected.color)) problems.push(`${name}: colour ${fmt(actual.color)} (targets ${fmt(expected.color)})`);
  if (Math.abs(actual.borderWidth - expected.borderWidth) > 0.5) problems.push(`${name}: border width ${actual.borderWidth}px (targets ${expected.borderWidth}px)`);
  if (actual.borderWidth > 0 && !sameColour(actual.borderColor, expected.borderColor)) {
    problems.push(`${name}: border colour ${fmt(actual.borderColor)} (targets ${fmt(expected.borderColor)})`);
  }
  // A ring shadow is a border by another name.
  if (actual.boxShadow !== expected.boxShadow) problems.push(`${name}: box-shadow ${actual.boxShadow} (targets ${expected.boxShadow})`);
  return problems;
}

/** Every neutrality and drift problem of the paint measured on one view, against the targets file. */
export function fidelityProblems(
  measured: Record<string, PaintStyle>,
  expected: Record<string, PaintStyle> | undefined,
  glassBorder: { width: number; color: Rgba },
): string[] {
  return Object.entries(measured).flatMap(([name, style]) => {
    const target = expected?.[name];
    if (!target) return [`${name}: no measured paint in the targets file (capture it with FIDELITY_CAPTURE=1 at a known good commit)`];
    return [...neutralityProblems(name, style, glassBorder, target), ...driftProblems(name, style, target)];
  });
}

/** The targets file, or an empty record when it has not been captured yet. */
export function loadTargets(fidelity: FidelityOptions): FidelityTargets {
  return fs.existsSync(fidelity.targetsFile) ? JSON.parse(fs.readFileSync(fidelity.targetsFile, 'utf8')) as FidelityTargets : {};
}

/** Opens `view` and reads the paint of each target declared on it. */
export async function measureView(page: Page, app: AppConfig, fidelity: FidelityOptions, view: string): Promise<Record<string, PaintStyle>> {
  await openView(page, app, viewNamed(app, view), { size: { width: 430, height: 932 } });
  const measured: Record<string, PaintStyle> = {};
  for (const t of fidelity.targets.filter((x) => x.view === view)) measured[t.name] = await readPaint(page, t.selector, app.shape.strokeClass);
  return measured;
}
