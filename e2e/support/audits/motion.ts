import type { Page } from '@playwright/test';
import { measureBoxes, type Frame, type Surface } from '../visualAudit';
import type { AppConfig, AppView } from '../appConfig';

export interface DialogFrameState {
  hasDialog: boolean;
  dialogLabels: string[];
}

export interface FlashFrameSample {
  t: number;
  surfaces: Surface[];
  means: [number, number, number][];
  dialog?: DialogFrameState;
}

const DIALOG_SELECTOR = '[role="dialog"], [aria-modal="true"]';

/**
 * Judgements over frames captured by captureAnimation. A settled screenshot cannot show a blur that drops
 * for 200ms or a card that flashes bright and settles, so every frame of the transition is checked.
 */

/** Consecutive frames a blur loss must last to count; a single late-composited frame is not visible. */
const MIN_LOSS_FRAMES = 2;
/**
 * Blur-loss bound for a surface at cumulative opacity o. With blur intact the checker shows through only
 * where the surface is transparent: ~255(1-o). With blur lost it shows through almost fully: ~255(1-o·a),
 * a ≈ 0.05 fill. The bound sits halfway between the two.
 */
const blurLossBound = (o: number) => 255 * (1 - o) + 120 * o;
/** Per-channel step (0-255) a surface may move outside its start/end/background envelope. */
const FLASH_TOLERANCE = 12;
/** A surface arriving at this opacity or more while its screen is still at POP_SCREEN_MAX_OPACITY skipped the shared fade. */
const POP_SURFACE_MIN_OPACITY = 0.9;
const POP_SCREEN_MAX_OPACITY = 0.5;
/** A surface that appears opaque must at least be moving: it travels this far within the next few frames. */
const ENTRY_MOTION_PX = 2;
const ENTRY_MOTION_FRAMES = 6;

const overlaps = (a: Surface['box'], b: Surface['box']) => Math.abs(a.x - b.x) < a.w / 2 && Math.abs(a.y - b.y) < a.h / 2;
/** A surface is new when nothing with the same label stood at the same place before the trigger. */
const newSurfaces = <P>(frames: Frame<P>[]) => (s: Surface) => !frames[0].surfaces.some((b) => b.label === s.label && overlaps(b.box, s.box));

/** Surfaces whose backdrop blur is lost (the checkerboard shows through sharp) for MIN_LOSS_FRAMES or more in a row. */
export async function blurLosses<P>(page: Page, frames: Frame<P>[], stepMs: number): Promise<string[]> {
  const lostAt = new Map<string, { t: number; detail: string }[]>();
  for (const frame of frames) {
    const stats = await measureBoxes(page, frame.png, frame.surfaces.map((s) => s.box));
    frame.surfaces.forEach((s, i) => {
      if (stats[i].leak <= blurLossBound(s.opacity)) return;
      const detail = `leak ${stats[i].leak.toFixed(0)} at opacity ${s.opacity.toFixed(2)}${s.backdropRoot ? `, isolated by ${s.backdropRoot}` : ''}`;
      lostAt.set(s.label, [...(lostAt.get(s.label) ?? []), { t: frame.t, detail }]);
    });
  }
  return [...lostAt].flatMap(([label, hits]) => {
    const runs: { t: number; detail: string }[][] = [];
    for (const hit of hits) {
      const run = runs[runs.length - 1];
      if (run && hit.t - run[run.length - 1].t === stepMs) run.push(hit);
      else runs.push([hit]);
    }
    return runs
      .filter((run) => run.length >= MIN_LOSS_FRAMES)
      .map((run) => `${label} shows the page unblurred from t=${run[0].t}ms to t=${run[run.length - 1].t}ms (${run[0].detail})`);
  });
}

/** Surfaces that arrive opaque while the rest of their screen is still mostly transparent: they skip the shared fade. */
export function popsWithoutFade<P>(frames: Frame<P>[], glassPansInstead: boolean): string[] {
  const isNew = newSurfaces(frames);
  const seen = new Set<string>();
  const pops: string[] = [];
  for (const frame of frames.slice(1)) {
    const fresh = frame.surfaces.filter(isNew);
    const arriving = fresh.filter((s) => !seen.has(s.label));
    fresh.forEach((s) => seen.add(s.label));
    if (fresh.length < 3 || arriving.length === 0) continue;
    const opacities = fresh.map((s) => s.opacity).sort((a, b) => a - b);
    const median = opacities[Math.floor(opacities.length / 2)];
    if (median > POP_SCREEN_MAX_OPACITY) continue;
    for (const s of arriving) {
      if (glassPansInstead && s.backdropFilter !== 'none') continue;
      if (s.opacity >= POP_SURFACE_MIN_OPACITY) {
        pops.push(`${s.label} appears at opacity ${s.opacity.toFixed(2)} at t=${frame.t}ms while its screen is at ${median.toFixed(2)}: it skips the shared fade and paints over the outgoing screen`);
      }
    }
  }
  return pops;
}

/** Surfaces that appear fully opaque and still: no entry animation at all. */
export function instantEntries<P>(frames: Frame<P>[]): string[] {
  const isNew = newSurfaces(frames);
  const moved = (a: Surface['box'], b: Surface['box']) => [a.x - b.x, a.y - b.y, a.w - b.w, a.h - b.h].some((d) => Math.abs(d) > ENTRY_MOTION_PX);
  const seen = new Set<string>();
  const instant: string[] = [];
  frames.slice(1).forEach((frame, i) => {
    for (const s of frame.surfaces.filter(isNew)) {
      if (seen.has(s.label)) continue;
      seen.add(s.label);
      const later = frames.slice(i + 2, i + 2 + ENTRY_MOTION_FRAMES).flatMap((f) => f.surfaces.filter((o) => o.label === s.label));
      if (s.opacity >= POP_SURFACE_MIN_OPACITY && !later.some((o) => moved(s.box, o.box))) {
        instant.push(`${s.label} appears at t=${frame.t}ms fully opaque and still: it has no entry animation`);
      }
    }
  });
  return instant;
}

/**
 * While a dialog (`[role="dialog"], [aria-modal="true"]`) is present at a sampled frame, surfaces outside
 * that dialog are excluded at that frame (a modal backdrop dimming the page is intended, not a flash).
 */
export function shouldCheckFlashSurface(label: string, dialog?: DialogFrameState): boolean {
  return !dialog?.hasDialog || dialog.dialogLabels.includes(label);
}

/** Reads whether a visible dialog is open and the surface labels inside it. */
export async function readDialogState(page: Page): Promise<DialogFrameState> {
  return page.evaluate((dialogSel) => {
    const dialogs = Array.from(document.querySelectorAll<HTMLElement>(dialogSel)).filter((d) => {
      const cs = getComputedStyle(d);
      const r = d.getBoundingClientRect();
      return cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0;
    });
    if (dialogs.length === 0) return { hasDialog: false, dialogLabels: [] };
    const label = (el: HTMLElement) => {
      const cls = String(el.className).trim().split(/\s+/)
        .filter((c) => c && !/^(universal|transition-anim)-|-(enter|entered|entering|exit|exiting|exited)$/.test(c)).slice(0, 3).join('.');
      const text = (el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 30);
      return `${el.tagName.toLowerCase()}${cls ? `.${cls}` : ''} "${text}"`;
    };
    const seen = new Set<string>();
    for (const d of dialogs) {
      seen.add(label(d));
      for (const el of Array.from(d.querySelectorAll<HTMLElement>('*'))) seen.add(label(el));
    }
    return { hasDialog: true, dialogLabels: [...seen] };
  }, DIALOG_SELECTOR);
}

/** Pure flash check over measured RGB samples and per-frame dialog state. */
export function findColourFlashes(
  settled: Surface[],
  samples: FlashFrameSample[],
  leavingAt: [number, number, number][],
  leavingBelow: [number, number, number][],
  flat: string,
): string[] {
  const bg = (flat.match(/\d+/g) ?? []).map(Number);
  const mounted = (surfaces: Surface[], i: number) => surfaces.some((o) => o.label === settled[i].label);
  const flashes: string[] = [];
  settled.forEach((surface, i) => {
    const checkedIndices: number[] = [];
    for (let f = 0; f < samples.length; f++) {
      const isSettledFrame = f === samples.length - 1;
      if (!isSettledFrame && !mounted(samples[f].surfaces, i)) continue;
      if (!shouldCheckFlashSurface(surface.label, samples[f].dialog)) continue;
      checkedIndices.push(f);
    }
    if (checkedIndices.length === 0) return;
    const first = samples[checkedIndices[0]].means[i];
    const last = samples[checkedIndices[checkedIndices.length - 1]].means[i];
    let worst = { over: 0, at: 0, color: first };
    for (const f of checkedIndices) {
      const color = samples[f].means[i];
      for (let ch = 0; ch < 3; ch++) {
        // Fading through the page background is a dissolve, not a flash.
        const through = [leavingAt[i][ch], leavingBelow[i][ch]].map((c) => last[ch] + c - bg[ch]);
        const ends = [first[ch], last[ch], bg[ch], leavingAt[i][ch], leavingBelow[i][ch], ...through];
        const over = Math.max(Math.min(...ends) - color[ch], color[ch] - Math.max(...ends));
        if (over > worst.over) worst = { over, at: samples[f].t, color };
      }
    }
    if (worst.over > FLASH_TOLERANCE) {
      const rgb = (c: number[]) => `rgb(${c.map(Math.round).join(',')})`;
      flashes.push(`${surface.label} flashes to ${rgb(worst.color)} at t=${worst.at}ms (from ${rgb(first)} to ${rgb(last)}, ${worst.over.toFixed(0)} outside)`);
    }
  });
  return flashes;
}

const isDialogState = (v: unknown): v is DialogFrameState =>
  !!v && typeof v === 'object' && 'hasDialog' in v && 'dialogLabels' in v;

/**
 * Destination surfaces whose colour leaves the envelope of their start, end, the page background and what
 * the leaving screen had under them (pages crossfade, so translucent glass shows the leaving screen through it).
 */
export async function colourFlashes<P = undefined>(
  page: Page,
  frames: Frame<P>[],
  settled: Surface[],
  { flat, exitPanPx, endMs }: { flat: string; exitPanPx: number; endMs: number },
): Promise<string[]> {
  const boxes = settled.map((s) => s.box);
  // An entering surface pans, so a fixed box would sample its neighbours: each frame is measured at the surface's
  // own box in that frame (same label, nearest its settled box).
  const boxIn = (surfaces: Surface[], i: number) => {
    const home = boxes[i];
    const nearest = surfaces.filter((o) => o.label === settled[i].label)
      .sort((a, b) => Math.hypot(a.box.x - home.x, a.box.y - home.y) - Math.hypot(b.box.x - home.x, b.box.y - home.y))[0];
    return nearest && nearest.box.w === home.w && nearest.box.h === home.h ? nearest.box : home;
  };
  const leaving = (dy: number) => boxes.map((b) => ({ ...b, y: b.y + dy }));
  const [series, leavingAt, leavingBelow, settledDialog] = await Promise.all([
    Promise.all([
      ...frames.map((f) => measureBoxes(page, f.png, settled.map((_, i) => boxIn(f.surfaces, i)))),
      page.screenshot().then((png) => measureBoxes(page, png, boxes)),
    ]),
    measureBoxes(page, frames[0].png, leaving(0)),
    measureBoxes(page, frames[0].png, leaving(exitPanPx)),
    readDialogState(page),
  ]);
  const samples: FlashFrameSample[] = series.map((frame, f) => {
    if (f < frames.length) {
      const fr = frames[f];
      const dialog = isDialogState(fr.probe)
        ? fr.probe
        : settledDialog.hasDialog && fr.surfaces.some((s) => settledDialog.dialogLabels.includes(s.label))
          ? settledDialog
          : undefined;
      return { t: fr.t, surfaces: fr.surfaces, means: frame.map((m) => m.mean), dialog };
    }
    return { t: endMs, surfaces: settled, means: frame.map((m) => m.mean), dialog: settledDialog };
  });
  return findColourFlashes(
    settled,
    samples,
    leavingAt.map((m) => m.mean),
    leavingBelow.map((m) => m.mean),
    flat,
  );
}

/** Cumulative opacity of the most visible painted leaf (text, icon, control) inside a page root; 0 when absent or held hidden. */
async function screenSample(page: Page, root: string): Promise<{ present: boolean; opacity: number; top: number; holding: boolean; translateY: number }> {
  return page.evaluate((sel) => {
    const host = document.querySelector<HTMLElement>(sel);
    if (!host) return { present: false, opacity: 0, top: 0, holding: false, translateY: 0 };
    const layer = host.closest<HTMLElement>('[data-page-layer]');
    const layerCs = layer ? getComputedStyle(layer) : null;
    const hostCs = getComputedStyle(host);
    if (layerCs?.display === 'none' || hostCs.display === 'none') {
      return { present: false, opacity: 0, top: 0, holding: false, translateY: 0 };
    }
    const holding =
      layer?.getAttribute('data-page-switch-holding') === 'true' ||
      layerCs?.visibility === 'hidden' ||
      hostCs.visibility === 'hidden' ||
      host.getAttribute('data-page-entrance-pending') === 'true';
    const cumulative = (el: Element) => {
      let o = 1;
      for (let n: Element | null = el; n && n !== document.body; n = n.parentElement) {
        const cs = getComputedStyle(n);
        if (cs.display === 'none' || cs.visibility === 'hidden') return 0;
        o *= Number(cs.opacity);
      }
      return o;
    };
    let max = 0;
    if (!holding) {
      for (const el of [host, ...Array.from(host.querySelectorAll('*'))]) {
        const r = el.getBoundingClientRect();
        if (r.width < 4 || r.height < 4 || el.children.length > 0 || getComputedStyle(el).visibility === 'hidden') continue;
        max = Math.max(max, cumulative(el));
      }
    }
    const first = Array.from(host.children).find((c) => c.getBoundingClientRect().height > 8);
    const m = layerCs && layerCs.transform !== 'none' ? new DOMMatrixReadOnly(layerCs.transform) : new DOMMatrixReadOnly();
    return { present: true, opacity: max, top: first?.getBoundingClientRect().top ?? 0, holding, translateY: m.m42 };
  }, root);
}

/** Pauses every animation at the same currentTime, so a sample is deterministic. */
const stepAnimations = (page: Page, t: number) => page.evaluate((time) => {
  for (const a of document.getAnimations()) { a.pause(); a.currentTime = time; }
}, t);

/**
 * Steps a nav page switch from `from` to `to` and checks it crossfades (legacy crossfade self-test helper).
 */
export async function pageSwitchProblems(page: Page, app: AppConfig, from: AppView, to: AppView): Promise<string[]> {
  const { durationMs, stepMs, minScreenOpacity } = app.pageSwitch;
  const problems: string[] = [];
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
  await app.nav.tab(page, to.navTab ?? to.name).click();
  await page.waitForFunction((sel) => !!document.querySelector(sel), to.root);

  await stepAnimations(page, 0);
  const inStart = await screenSample(page, to.root);
  const outStart = await screenSample(page, from.root);
  if (inStart.opacity > 0.95) {
    problems.push(`${to.name} is fully shown on the first frame (opacity ${inStart.opacity.toFixed(2)}${outStart.present ? '' : `, ${from.name} already gone`}): the switch is a hard cut`);
  }
  for (let t = 0; t <= durationMs; t += stepMs) {
    await stepAnimations(page, t);
    const [out, inc] = [await screenSample(page, from.root), await screenSample(page, to.root)];
    if (Math.max(out.opacity, inc.opacity) < minScreenOpacity) {
      problems.push(`screen empties at t=${t}ms: ${from.name} at ${out.opacity.toFixed(2)}, ${to.name} at ${inc.opacity.toFixed(2)}`);
      break;
    }
  }
  await stepAnimations(page, durationMs);
  const outEnd = await screenSample(page, from.root);
  const inEnd = await screenSample(page, to.root);
  if (outEnd.present && outEnd.opacity > 0.01) problems.push(`${from.name} is still visible (${outEnd.opacity.toFixed(2)}) ${durationMs}ms after the switch`);
  if (inEnd.opacity < 0.95) problems.push(`${to.name} is only at opacity ${inEnd.opacity.toFixed(2)} ${durationMs}ms after the switch`);

  await page.evaluate(() => {
    for (const a of document.getAnimations()) if (a.effect?.getComputedTiming().endTime !== Infinity) a.finish();
  });
  await page.clock.runFor(durationMs);
  await page.clock.resume();
  return problems;
}

const SEQUENTIAL_EXIT_MS = 120;
const SEQUENTIAL_OPACITY_EPS = 0.02;

/**
 * UI-ENTER-4 sequential page-switch hand-off audit:
 * - Outgoing fades monotonically 1 -> 0 over 120ms with zero translate/lift.
 * - Incoming stays held (opacity <= 0.02) until outgoing hits 0 (never both > 0.02).
 * - After 120ms, outgoing is gone and incoming settles fully opaque.
 */
export async function sequentialPageSwitchProblems(page: Page, app: AppConfig, from: AppView, to: AppView): Promise<string[]> {
  const { durationMs, stepMs } = app.pageSwitch;
  const problems: string[] = [];
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
  await app.nav.tab(page, to.navTab ?? to.name).click();
  await page.waitForFunction((sel) => !!document.querySelector(sel), to.root);

  let prevOut = 1.01;
  for (let t = 0; t <= SEQUENTIAL_EXIT_MS; t += stepMs) {
    await stepAnimations(page, t);
    const [out, inc] = [await screenSample(page, from.root), await screenSample(page, to.root)];
    if (Math.abs(out.translateY) > 0.5) {
      problems.push(`${from.name} translated ${out.translateY.toFixed(1)}px during exit at t=${t}ms (must be 0)`);
      break;
    }
    if (out.opacity > prevOut + 0.01) {
      problems.push(`${from.name} opacity was non-monotonic at t=${t}ms (${prevOut.toFixed(2)} -> ${out.opacity.toFixed(2)})`);
      break;
    }
    prevOut = out.opacity;
    if (out.opacity > SEQUENTIAL_OPACITY_EPS && inc.opacity > SEQUENTIAL_OPACITY_EPS) {
      problems.push(`rule 3 overlap at t=${t}ms: ${from.name} at ${out.opacity.toFixed(2)}, ${to.name} at ${inc.opacity.toFixed(2)}`);
      break;
    }
  }

  await stepAnimations(page, SEQUENTIAL_EXIT_MS);
  const outAtEnd = await screenSample(page, from.root);
  if (outAtEnd.present && outAtEnd.opacity > SEQUENTIAL_OPACITY_EPS) {
    problems.push(`${from.name} did not reach opacity 0 by ${SEQUENTIAL_EXIT_MS}ms (at ${outAtEnd.opacity.toFixed(2)})`);
  }

  // Advance clock past the 120ms exit so the old page unmounts and the new page starts UI-ENTER-3 entrance.
  await page.clock.runFor(SEQUENTIAL_EXIT_MS + 10);
  const outAfter = await screenSample(page, from.root);
  if (outAfter.present && outAfter.opacity > SEQUENTIAL_OPACITY_EPS) {
    problems.push(`${from.name} still visible (${outAfter.opacity.toFixed(2)}) after hand-off`);
  }

  await stepAnimations(page, durationMs);
  const inEnd = await screenSample(page, to.root);
  if (inEnd.opacity < 0.95) {
    problems.push(`${to.name} is only at opacity ${inEnd.opacity.toFixed(2)} after settle`);
  }

  await page.evaluate(() => {
    for (const a of document.getAnimations()) if (a.effect?.getComputedTiming().endTime !== Infinity) a.finish();
  });
  await page.clock.runFor(durationMs);
  await page.clock.resume();
  return problems;
}

/** Every ordered pair of nav-destination views. */
export function navPairs(app: AppConfig): [AppView, AppView][] {
  const dest = app.views.filter((v) => v.navTab);
  return dest.flatMap((a) => dest.filter((b) => b !== a).map((b) => [a, b] as [AppView, AppView]));
}

