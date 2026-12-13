import type { Page } from '@playwright/test';
import { CHECKER_PX } from '../renderedAudit';
import { measureBoxes, type Box } from '../visualAudit';
import type { BoardCandidate } from './candidates';

/**
 * Pixel tests for "is this element a board": it blurs what is behind it, reads
 * as its own surface against its surroundings (fill contrast or an edge), has
 * one edge ring, and matches its twins. All of it is measured on a screenshot
 * over the checkerboard backdrop, so it holds whatever styled the element.
 *
 * Calibration (mean luminance 0-255, checkerboard backdrop, kit glass tokens, 430x932 and 1280x900, measured on
 * the glass cards of the app the audit was built on; boardSelfTest.spec.ts re-proves each limit on the demo):
 *   boarded cards with a fill  : delta 9.0..10.0, edge 100%, leak 0..1
 *   segmented toggle           : delta 10.6..14.2;   plain GlassCard: delta 4.1..5.5, edge 92..100%
 *   planted bare card          : delta 0.2, leak 255 (the checkerboard shows through)
 *   planted twin without fill  : delta 0.0 beside a twin at 5.1 (the border is kept, so edge 77%);
 *                                interior 127.5 beside the kept twin's 132.7
 *   identical twins            : interiors within 1.9, while their (inside - ring) spread up to 5.0 with position in a list
 * MIN_BOARD_DELTA sits at the midpoint between a boarded card and the bare card, (9.0 + 0.2) / 2 = 4.6, rounded down.
 * The whole glass fill contributes only ~5 levels over the checkerboard's mean, so a twin that lost it differs by
 * ~5; real twins differ by <= 1.9, so TWIN_TOLERANCE = 3. The outside strip is one checker period wide: the
 * checkerboard is binary and a thinner strip can sit inside one cell and read pure black or white.
 */

/** Median luminance step across one checker cell (0-255). Real blur measures < 10. */
const MAX_LEAK = 30;
/** Minimum |mean luminance inside - mean luminance of the ring just outside|, 0-255. */
const MIN_BOARD_DELTA = 4.5;
/** Luminance step across the perimeter that counts as an edge sample. */
const EDGE_STEP = 6;
/** Share of perimeter samples that must show an edge for the edge to count. */
const MIN_EDGE_SHARE = 0.6;
/** Twins must agree on interior luminance within this many levels. */
const TWIN_TOLERANCE = 3;
/** Shadow a neighbouring board casts just outside its box; the outside strip of this board skips it. */
const NEIGHBOUR_SHADOW_PX = 4;
/** Below this cumulative opacity a subtree is effectively gone and blur is not required. */
const FADE_OUT_OPACITY = 0.15;
/** Leak of the bare checkerboard (#fff/#000 cells): what shows through where nothing blurs. */
const SHARP_LEAK = 255;

export interface BoardMeasure {
  leak: number;
  /** Mean luminance of the interior with text, icons and nested boards masked out. */
  inside: number | null;
  /** Mean luminance of the strip just outside (one checker period wide) the element, on unclipped sides. */
  ring: number | null;
  delta: number | null;
  /** inside - ring, keeping the sign so twins can be compared. */
  signed: number | null;
  /** Share of perimeter samples showing an edge, or null when no side is unclipped. */
  edgeShare: number | null;
  /** A second edge a few pixels inside the first. */
  doubleRing: boolean;
  /** A gradient fade overlaps the element, so its pixels (and its strip) are darkened by the overlay, not by the board. */
  underFade: boolean;
}

type BoardDetector = 'no-board' | 'board-unblurred' | 'board-inconsistent' | 'double-border';

export interface BoardFailure {
  detector: BoardDetector;
  label: string;
  path: string;
  testId: string;
  leak: number;
  delta: number | null;
  edgeShare: number | null;
  opacity: number;
}

const near = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

export async function measureBoards(
  page: Page,
  png: Buffer,
  candidates: BoardCandidate[],
  fadeBoxes: Box[],
): Promise<BoardMeasure[]> {
  const leaks = await measureBoxes(page, png, candidates.map((c) => c.box));
  const items = candidates.map((c) => {
    const nested = candidates.filter((o) => o.ancestors.includes(c.idx)).map((o) => o.box);
    const fades = fadeBoxes.filter((f) => near(f, c.box));
    const mask = [...c.contentBoxes, ...nested, ...fades];
    // Neighbouring boards (and the shadow they cast just outside their box) must not pollute the strip outside
    // this one; its own ancestors are what it sits on, minus their text and icons.
    const avoid = candidates
      .filter((o) => o.idx !== c.idx && !c.ancestors.includes(o.idx))
      .map((o) => ({ x: o.box.x - NEIGHBOUR_SHADOW_PX, y: o.box.y - NEIGHBOUR_SHADOW_PX, w: o.box.w + 2 * NEIGHBOUR_SHADOW_PX, h: o.box.h + 2 * NEIGHBOUR_SHADOW_PX }));
    const ringMask = [...(c.parentIdx === null ? [] : candidates[c.parentIdx].contentBoxes), ...fades];
    const clip = c.parentIdx === null ? null : candidates[c.parentIdx].box;
    return { box: c.box, rect: c.rect, radius: c.radius, mask, avoid, ringMask, clip };
  });

  const stats = await page.evaluate(async ({ b64, list, checker, edgeStep }) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2d context unavailable');
    ctx.drawImage(img, 0, 0);
    const px = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    const scale = canvas.width / window.innerWidth;
    const idx = (x: number, y: number) => {
      const xi = Math.min(canvas.width - 1, Math.max(0, Math.round(x * scale)));
      const yi = Math.min(canvas.height - 1, Math.max(0, Math.round(y * scale)));
      return (yi * canvas.width + xi) * 4;
    };
    const lum = (x: number, y: number) => {
      const i = idx(x, y);
      return (px[i] + px[i + 1] + px[i + 2]) / 3;
    };
    const rgb = (x: number, y: number): [number, number, number] => {
      const i = idx(x, y);
      return [px[i], px[i + 1], px[i + 2]];
    };
    // Mean, not median: the checkerboard is binary, so only a mean reads its unblurred average (about 127).
    const meanRgb = (v: [number, number, number][]) =>
      [0, 1, 2].map((k) => v.reduce((a, c) => a + c[k], 0) / v.length) as [number, number, number];
    const lumOf = (c: [number, number, number]) => (c[0] + c[1] + c[2]) / 3;
    type B = { x: number; y: number; w: number; h: number };
    const inBox = (x: number, y: number, b: B) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h;
    const STEP = 3;
    // The outside strip spans one full checker period so an unblurred backdrop averages to its true mean.
    const CHECKER_PERIOD = checker;

    return list.map((it) => {
      const masked = (x: number, y: number) => it.mask.some((m) => inBox(x, y, m));
      const b = it.box;

      // A small board (a badge) whose text fills most of it leaves only its padding to read, so it is sampled at
      // every pixel when the coarse grid finds too little.
      const sampleInside = (step: number) => {
        const out: [number, number, number][] = [];
        for (let y = b.y + 3; y <= b.y + b.h - 3; y += step) {
          for (let x = b.x + 3; x <= b.x + b.w - 3; x += step) if (!masked(x, y)) out.push(rgb(x, y));
        }
        return out;
      };
      // Corners are skipped so the strip and edge read straight sides; a badge shorter than two 16px corners keeps
      // the middle of its sides.
      const CORNER = Math.min(16, Math.max(4, Math.floor(Math.min(b.w, b.h) / 2) - 1));
      // Leak is read only on the element's own backdrop: inside its rounded shape (a round button's box corners
      // show the page behind it) and off its text, icons and nested boards. Too few such points (a badge filled by
      // its label) fall back to the whole-box reading.
      const r = Math.min(it.radius, b.w / 2, b.h / 2);
      const inShape = (x: number, y: number) => {
        const dx = Math.max(b.x + r - x, x - (b.x + b.w - r), 0);
        const dy = Math.max(b.y + r - y, y - (b.y + b.h - r), 0);
        return dx * dx + dy * dy <= r * r;
      };
      const steps: number[] = [];
      for (let y = b.y + 3; y <= b.y + b.h - 3; y += 2) {
        for (let x = b.x + 3; x + CHECKER_PERIOD / 2 <= b.x + b.w - 3; x += 2) {
          const x2 = x + CHECKER_PERIOD / 2;
          if (!inShape(x, y) || !inShape(x2, y) || masked(x, y) || masked(x2, y)) continue;
          steps.push(Math.abs(lum(x, y) - lum(x2, y)));
        }
      }
      steps.sort((p, q) => p - q);
      const shapeLeak = steps.length >= 10 ? steps[Math.floor(steps.length / 2)] : null;

      let inside = sampleInside(STEP);
      if (inside.length < 10) inside = sampleInside(1);

      // A side is a real edge of the element only where the clipped box still agrees with the unclipped one.
      const real = {
        top: Math.abs(b.y - it.rect.y) < 1,
        bottom: Math.abs(b.y + b.h - (it.rect.y + it.rect.h)) < 1,
        left: Math.abs(b.x - it.rect.x) < 1,
        right: Math.abs(b.x + b.w - (it.rect.x + it.rect.w)) < 1,
      };
      // Point at `d` px inward (negative = outward) along one side, at position `s` along it.
      const at = (side: keyof typeof real, s: number, d: number): [number, number] => {
        if (side === 'top') return [b.x + s, b.y + d];
        if (side === 'bottom') return [b.x + s, b.y + b.h - d];
        if (side === 'left') return [b.x + d, b.y + s];
        return [b.x + b.w - d, b.y + s];
      };
      const sideLength = (side: keyof typeof real) => (side === 'top' || side === 'bottom' ? b.w : b.h);

      const ring: [number, number, number][] = [];
      let edgeHits = 0;
      let edgeTotal = 0;
      let ring1 = 0;
      let ring2 = 0;
      for (const side of ['top', 'bottom', 'left', 'right'] as const) {
        if (!real[side]) continue;
        const len = sideLength(side);
        for (let s = CORNER; s <= len - CORNER; s += STEP) {
          for (let d = -2; d >= -2 - CHECKER_PERIOD + 1; d--) {
            const [x, y] = at(side, s, d);
            if (x < 0 || y < 0 || x >= window.innerWidth || y >= window.innerHeight) continue;
            if (it.clip && !inBox(x, y, it.clip)) continue;
            if (it.avoid.some((a: B) => inBox(x, y, a))) continue;
            if (it.ringMask.some((m: B) => inBox(x, y, m))) continue;
            ring.push(rgb(x, y));
          }
          const [x0, y0] = at(side, s, 0);
          if (masked(x0, y0) || masked(...at(side, s, 5))) continue;
          const deep = lum(...at(side, s, 5));
          edgeTotal += 1;
          if (Math.max(Math.abs(lum(...at(side, s, 0)) - deep), Math.abs(lum(...at(side, s, 1)) - deep), Math.abs(lum(...at(side, s, 2)) - deep)) >= edgeStep) edgeHits += 1;
          const mid = lum(...at(side, s, 3));
          if (Math.max(Math.abs(lum(...at(side, s, 0)) - mid), Math.abs(lum(...at(side, s, 1)) - mid)) >= edgeStep) ring1 += 1;
          if (Math.abs(mid - lum(...at(side, s, 6))) >= edgeStep) ring2 += 1;
        }
      }
      const insideRgb = inside.length >= 10 ? meanRgb(inside) : null;
      const ringRgb = ring.length >= 20 ? meanRgb(ring) : null;
      const insideMean = insideRgb && lumOf(insideRgb);
      const ringMean = ringRgb && lumOf(ringRgb);
      return {
        shapeLeak,
        inside: insideMean,
        ring: ringMean,
        // The largest per-channel difference: a neutral fill moves all three channels alike (so this equals the
        // luminance step the thresholds were calibrated on), and a tinted fill (an accent badge) that keeps the
        // luminance of what it sits on still differs in hue.
        delta: insideRgb && ringRgb ? Math.max(...[0, 1, 2].map((k) => Math.abs(insideRgb[k] - ringRgb[k]))) : null,
        signedDelta: insideMean !== null && ringMean !== null ? insideMean - ringMean : null,
        edgeShare: edgeTotal >= 10 ? edgeHits / edgeTotal : null,
        doubleRing: edgeTotal >= 10 && ring1 / edgeTotal >= 0.6 && ring2 / edgeTotal >= 0.6,
      };
    });
  }, { b64: png.toString('base64'), list: items, checker: CHECKER_PX, edgeStep: EDGE_STEP });

  return stats.map((s, i) => ({
    leak: s.shapeLeak ?? leaks[i].leak,
    inside: s.inside,
    ring: s.ring,
    delta: s.delta,
    signed: s.signedDelta,
    edgeShare: s.edgeShare,
    doubleRing: s.doubleRing,
    underFade: fadeBoxes.some((f) => near(f, candidates[i].box)),
  }));
}

/**
 * Decides which candidates fail. `scaleByOpacity` loosens the fill-contrast and edge
 * limits for a subtree that is mid-fade, admits the share of the backdrop a self-fading
 * board lets through, and waives blur only when the subtree is nearly gone.
 */
export function judgeBoards(
  candidates: BoardCandidate[],
  measures: BoardMeasure[],
  { scaleByOpacity = false } = {},
): BoardFailure[] {
  const failures: BoardFailure[] = [];
  const failed = new Set<number>();
  const fail = (c: BoardCandidate, m: BoardMeasure, detector: BoardDetector) => {
    failed.add(c.idx);
    failures.push({
      detector, label: c.label, path: c.path, testId: c.testId, leak: Math.round(m.leak),
      delta: m.delta === null ? null : Math.round(m.delta * 10) / 10,
      edgeShare: m.edgeShare === null ? null : Math.round(m.edgeShare * 100) / 100,
      opacity: Math.round(c.opacity * 100) / 100,
    });
  };

  for (const c of candidates) {
    const m = measures[c.idx];
    const k = scaleByOpacity ? c.opacity : 1;
    // A board fading on itself (opacity on the blurring element) composites its blurred backdrop at its opacity, so
    // (1 - opacity) of the sharp checkerboard shows through by construction. One whose blur died (an ancestor's
    // opacity made a backdrop root above it) shows almost all of it at any opacity: a translucent fill over nothing.
    const leakLimit = MAX_LEAK + (scaleByOpacity ? (1 - c.opacity) * SHARP_LEAK : 0);
    if (m.leak > leakLimit && c.opacity >= FADE_OUT_OPACITY) {
      fail(c, m, c.paintsFill ? 'board-unblurred' : 'no-board');
      continue;
    }
    // Wholly under a fade overlay, no pixel of the fill or the edge is the board's own: only its blur (above) is
    // readable. collapsedPreviewBoard.spec.ts reads those cards by switching their blur off instead.
    if (m.underFade && m.inside === null && m.edgeShare === null) continue;
    const readsAsBoard = (m.delta !== null && m.delta >= MIN_BOARD_DELTA * k) || (m.edgeShare !== null && m.edgeShare >= MIN_EDGE_SHARE);
    if (!readsAsBoard) { fail(c, m, 'no-board'); continue; }
    if (m.doubleRing) fail(c, m, 'double-border');
  }

  // Twins agree with the most boarded member of their group.
  const groups = new Map<string, BoardCandidate[]>();
  // Members under a fade overlay are left out: the overlay shifts their pixels whatever the board paints.
  // Twins sit side by side on one surface, so their interiors are compared directly. The strip outside each one is
  // not: it is a few pixels of gap whose shade depends on where in the list the twin sits (neighbours' shadows, the
  // parent's edge), which moved (inside - ring) by up to 5 levels between identical twins.
  // Twins caught mid-fade at different opacities blend different shares of the backdrop, so only equal opacities compare.
  for (const c of candidates) {
    if (!c.twinGroup || measures[c.idx].inside === null || measures[c.idx].underFade) continue;
    const key = `${c.twinGroup}@${c.opacity.toFixed(2)}`;
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }
  for (const members of groups.values()) {
    if (members.length < 2) continue;
    const signed = (c: BoardCandidate) => measures[c.idx].signed ?? 0;
    const inside = (c: BoardCandidate) => measures[c.idx].inside ?? 0;
    const reference = members.reduce((best, c) => (Math.abs(signed(c)) > Math.abs(signed(best)) ? c : best));
    for (const c of members) {
      if (c === reference || failed.has(c.idx)) continue;
      if (Math.abs(inside(c) - inside(reference)) > TWIN_TOLERANCE) fail(c, measures[c.idx], 'board-inconsistent');
    }
  }
  return failures;
}
