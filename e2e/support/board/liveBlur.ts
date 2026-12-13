import type { Page } from '@playwright/test';

/**
 * A glass surface whose blur is dead still paints its fill, so it can pass a threshold that only asks "does this
 * read as a board". Here each glass surface is compared with itself: its own backdrop-filter is switched off and on
 * over the checkerboard, and the pixels of its top padding band must change. When an ancestor isolates backdrop
 * sampling (opacity, filter, mask: a backdrop root) the blur has nothing to blur and switching it off changes nothing.
 */

/** Mean luminance change when a surface's own backdrop-filter is switched off; a dead blur measures ~0. */
export const MIN_BLUR_EFFECT = 2;

export interface BlurEffect { label: string; effect: number }

/** Switches each visible match of `glass` (scoped to `root` when given) off and on again, returning how much its top padding band changed. */
export async function blurEffects(page: Page, glass: string, root?: string): Promise<BlurEffect[]> {
  // A view's root may itself be the glass surface (a sheet panel), so it counts alongside its descendants.
  const surfaces = root ? page.locator(`${root}:is(${glass}), ${root} :is(${glass})`) : page.locator(glass);
  const viewport = page.viewportSize();
  const out: BlurEffect[] = [];
  const sampleClip = (b: { x: number; y: number; width: number; height: number }) => ({
    x: b.x + 24,
    y: b.y + 3,
    width: Math.max(8, Math.min(b.width * 0.4, 200)),
    height: 8,
  });
  const isOccluded = (surface: ReturnType<typeof surfaces.nth>, clip: { x: number; y: number; width: number; height: number }) =>
    surface.evaluate((el, pt) => {
      const hit = document.elementFromPoint(pt.x, pt.y);
      return !hit || !el.contains(hit);
    }, { x: clip.x + clip.width / 2, y: clip.y + clip.height / 2 });

  for (let i = 0; i < await surfaces.count(); i += 1) {
    const surface = surfaces.nth(i);
    let box = await surface.boundingBox();
    if (!box || !viewport || box.height < 30 || box.width < 80) continue;
    let clip = sampleClip(box);
    if (box.y < 0 || box.y + 12 > viewport.height || await isOccluded(surface, clip)) {
      await surface.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
      box = await surface.boundingBox();
      if (!box) continue;
      clip = sampleClip(box);
    }
    if (box.y < 0 || box.y + 12 > viewport.height || await isOccluded(surface, clip)) continue;
    const label = (await surface.innerText()).replace(/\s+/g, ' ').slice(0, 30);
    const withBlur = await page.screenshot({ clip });
    await surface.evaluate((el) => {
      (el as HTMLElement).style.setProperty('backdrop-filter', 'none', 'important');
      (el as HTMLElement).style.setProperty('-webkit-backdrop-filter', 'none', 'important');
    });
    const without = await page.screenshot({ clip });
    await surface.evaluate((el) => {
      (el as HTMLElement).style.removeProperty('backdrop-filter');
      (el as HTMLElement).style.removeProperty('-webkit-backdrop-filter');
    });
    const effect = await page.evaluate(async ([a, b]) => {
      const load = async (src: string) => {
        const img = new Image();
        img.src = `data:image/png;base64,${src}`;
        await img.decode();
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('2d context unavailable');
        ctx.drawImage(img, 0, 0);
        return ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      };
      const [pa, pb] = await Promise.all([load(a), load(b)]);
      let sum = 0;
      for (let k = 0; k < pa.length; k += 4) sum += Math.abs((pa[k] + pa[k + 1] + pa[k + 2]) - (pb[k] + pb[k + 1] + pb[k + 2])) / 3;
      return sum / (pa.length / 4);
    }, [withBlur.toString('base64'), without.toString('base64')]);
    out.push({ label, effect: Math.round(effect * 10) / 10 });
  }
  return out;
}

export const deadBlurs = (effects: BlurEffect[]): string[] => effects
  .filter((e) => e.effect < MIN_BLUR_EFFECT)
  .map((e) => `"${e.label}": turning its backdrop-filter off changes nothing (${e.effect}); an ancestor is a backdrop root and its blur is dead`);
