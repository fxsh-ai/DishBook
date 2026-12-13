import type { PresenceEvent, PresenceSample } from './recorder';

/** Motion thresholds for enters and exits. Never loosen them to make a run pass. */
export const THRESHOLDS = {
  windowMs: 600,
  minMotionMs: 120,
  /** Strongly eased motion can finish most of its travel in under 120ms; it still shows these many in-between frames. */
  minMidFrames: 4,
  slowMs: 700,
  opacity: 0.3,
  translatePx: 4,
  scale: 0.03,
  sizeFraction: 0.3,
  sizePx: 16,
};

export type Detector = 'popped-in' | 'popped-out' | 'too-fast' | 'too-slow' | 'exit-snaps-blur';

export interface Verdict {
  detector: Detector;
  /** Failures fail the spec; warnings are only attached and printed. */
  severity: 'failure' | 'warning';
  event: PresenceEvent;
  timeline: string;
}

type Channel = 'opacity' | 'translate' | 'scale' | 'size' | 'clip';

interface Motion { channels: Set<Channel>; spanMs: number; midFrames: number }

/**
 * Smallest per-frame change that still counts as "moving", as a fraction of the channel's range.
 * Strongly eased curves spend their last frames inside a pixel of the end value, so a coarse
 * epsilon would under-measure an honest 200ms animation to ~110ms.
 */
const MOVING_FRACTION = 0.003;

function value(s: PresenceSample, c: Channel): number {
  if (c === 'opacity') return s.opacity;
  if (c === 'scale') return Math.max(s.sx, s.sy);
  return 0;
}

/** Which channels moved meaningfully inside `samples`, and for how long the motion lasted. */
export function measureMotion(samples: PresenceSample[]): Motion {
  const channels = new Set<Channel>();
  let first = Infinity;
  let last = -Infinity;
  const mark = (c: Channel, t0: number, t1: number) => {
    channels.add(c);
    first = Math.min(first, t0);
    last = Math.max(last, t1);
  };
  if (samples.length < 2) return { channels, spanMs: 0, midFrames: 0 };

  const range = (f: (s: PresenceSample) => number) => {
    const vs = samples.map(f);
    return Math.max(...vs) - Math.min(...vs);
  };
  const changing = (f: (s: PresenceSample) => number, fraction: number) => {
    const eps = Math.max(range(f) * fraction, 1e-4);
    let a = Infinity;
    let b = -Infinity;
    for (let i = 1; i < samples.length; i++) {
      if (Math.abs(f(samples[i]) - f(samples[i - 1])) > eps) {
        a = Math.min(a, samples[i - 1].t);
        b = Math.max(b, samples[i].t);
      }
    }
    return [a, b] as const;
  };

  const opacity = (s: PresenceSample) => value(s, 'opacity');
  if (range(opacity) >= THRESHOLDS.opacity) { const [a, b] = changing(opacity, MOVING_FRACTION); mark('opacity', a, b); }

  const tx = (s: PresenceSample) => s.x;
  const ty = (s: PresenceSample) => s.y;
  const tr = Math.max(range(tx), range(ty), range((s) => s.tx), range((s) => s.ty));
  if (tr >= THRESHOLDS.translatePx) {
    const [a1, b1] = changing(tx, MOVING_FRACTION);
    const [a2, b2] = changing(ty, MOVING_FRACTION);
    mark('translate', Math.min(a1, a2), Math.max(b1, b2));
  }

  const scale = (s: PresenceSample) => value(s, 'scale');
  if (range(scale) >= THRESHOLDS.scale) { const [a, b] = changing(scale, MOVING_FRACTION); mark('scale', a, b); }

  const maxW = Math.max(...samples.map((s) => s.w));
  const maxH = Math.max(...samples.map((s) => s.h));
  const dw = range((s) => s.w);
  const dh = range((s) => s.h);
  if ((dh >= THRESHOLDS.sizePx && dh >= THRESHOLDS.sizeFraction * maxH) || (dw >= THRESHOLDS.sizePx && dw >= THRESHOLDS.sizeFraction * maxW)) {
    const [a1, b1] = changing((s) => s.w, MOVING_FRACTION);
    const [a2, b2] = changing((s) => s.h, MOVING_FRACTION);
    mark('size', Math.min(a1, a2), Math.max(b1, b2));
  }

  if (new Set(samples.map((s) => s.clip)).size > 1) {
    const [a, b] = changing((s) => (s.clip.length ? s.clip.split('').reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) % 1000003, 7) : 0), 0);
    mark('clip', a, b);
  }
  // Frames caught part-way between the channel's start and end values. An instant change has none.
  const midFrames = new Set<number>();
  const progressOf: [Channel, (s: PresenceSample) => number][] = [
    ['opacity', opacity], ['translate', ty], ['translate', tx], ['scale', scale], ['size', (s) => s.h], ['size', (s) => s.w],
  ];
  for (const [c, f] of progressOf) {
    if (!channels.has(c)) continue;
    const lo = Math.min(...samples.map(f));
    const hi = Math.max(...samples.map(f));
    if (hi - lo < 1e-6) continue;
    samples.forEach((s, i) => { const p = (f(s) - lo) / (hi - lo); if (p > 0.05 && p < 0.95) midFrames.add(i); });
  }
  return { channels, spanMs: channels.size ? last - first : 0, midFrames: midFrames.size };
}

export function timelineOf(ev: PresenceEvent): string {
  const t0 = ev.kind === 'enter' ? ev.at : ev.at;
  const picks = ev.samples.length > 12
    ? ev.samples.filter((_, i) => i % Math.ceil(ev.samples.length / 12) === 0 || i === ev.samples.length - 1)
    : ev.samples;
  const frames = picks.map((s) => `${Math.round(s.t - t0)}ms o=${s.opacity.toFixed(2)} s=${Math.max(s.sx, s.sy).toFixed(2)} y=${Math.round(s.y)} h=${Math.round(s.h)}`);
  return `${ev.kind} ${ev.label} @${Math.round(ev.at)}ms (${ev.samples.length} frames): ${frames.join(' | ')}${ev.kind === 'exit' ? ' | removed' : ''}`;
}

function windowed(ev: PresenceEvent): PresenceSample[] {
  if (ev.kind === 'enter') return ev.samples.filter((s) => s.t - ev.at <= THRESHOLDS.windowMs + 50);
  return ev.samples.filter((s) => ev.at - s.t <= THRESHOLDS.windowMs);
}

/** True when the last sample before an element was removed still looks fully settled. */
function yanked(samples: PresenceSample[]): boolean {
  const last = samples[samples.length - 1];
  if (!last) return false;
  // Caught mid-way through a running exit animation (the sampler can miss the frames after it): not yanked.
  if ((last.anim ?? 0) >= THRESHOLDS.minMotionMs) return false;
  const maxW = Math.max(...samples.map((s) => s.w));
  const maxH = Math.max(...samples.map((s) => s.h));
  return last.opacity >= 0.9 && Math.abs(Math.max(last.sx, last.sy) - 1) < 0.03 && last.w >= 0.9 * maxW && last.h >= 0.9 * maxH;
}

/**
 * Classifies one recorded event. Returns no verdict when the event animated properly.
 *
 * A freshly inserted wrapper can stay at opacity 1 on purpose (the crossfade
 * layers do, so descendant blur survives) while the content inside fades in.
 * An insertion therefore also passes when a large descendant (>= 30% of the
 * root's area) animates properly on its own.
 */
export function judge(ev: PresenceEvent): Verdict[] {
  const own = judgeOwn(ev);
  if (ev.kind !== 'enter' || !own.some((v) => v.detector === 'popped-in' || v.detector === 'too-fast')) return own;
  for (const px of ev.proxies ?? []) {
    const via = judgeOwn({ ...ev, label: `${ev.label} via ${px.label}`, samples: px.samples, proxies: [] });
    if (!via.some((v) => v.severity === 'failure')) return via.map((v) => ({ ...v, event: ev }));
  }
  return own;
}

/** Same-box test: two elements occupy (nearly) the same place on screen. */
function sameBox(a: PresenceEvent['box'], b: PresenceEvent['box']): boolean {
  const ix = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const iy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  return ix * iy >= 0.6 * Math.min(a.w * a.h, b.w * b.h);
}

/** A crossfade layer is replaced wholesale, and the new layer can be a different size than the old one. */
const isLayer = (e: PresenceEvent) => /(crossfade|swap)-layer/.test(e.label);

export type Suppressed = { reason: 'page-level' | 'swap-exit' | 'remount' | 'cut-short'; event: PresenceEvent };

/**
 * Judges the events of one step together. Three classes are not reactive elements:
 *  - page-level: the element fills most of the viewport outside a dialog (a view swap, judged by the page-switch audit instead),
 *  - remount: a removal and an insertion with identical text in the same place (React re-created the node, the user sees nothing),
 *  - cut-short: an enter removed with its container before its window ended (the container's exit is judged),
 *  - swap-exit: the old half of a swap. BlurCrossfade replaces the layer and lets the new content fade in,
 *    so the removal is judged through the insertion that replaced it.
 */
export function judgeAll(events: PresenceEvent[]): { verdicts: Verdict[]; suppressed: Suppressed[] } {
  const verdicts: Verdict[] = [];
  const suppressed: Suppressed[] = [];
  // Pairing looks at every event, page-level ones included: a small old layer is replaced by a page-sized new one.
  const live = events;
  const consumed = new Set<PresenceEvent>();
  for (const ex of live.filter((e) => e.kind === 'exit')) {
    const partner = live.find((en) => en.kind === 'enter' && !consumed.has(en) && en.parentId === ex.parentId && ex.parentId !== 0 && Math.abs(en.at - ex.at) < 150 && (sameBox(ex.box, en.box) || (isLayer(ex) && isLayer(en))));
    if (!partner) continue;
    consumed.add(ex);
    if (ex.text && ex.text === partner.text) {
      consumed.add(partner);
      suppressed.push({ reason: 'remount', event: ex }, { reason: 'remount', event: partner });
    } else {
      suppressed.push({ reason: 'swap-exit', event: ex });
    }
  }
  for (const e of live) {
    if (consumed.has(e)) continue;
    if (e.pageLevel) { suppressed.push({ reason: 'page-level', event: e }); continue; }
    if (e.cutShort) { suppressed.push({ reason: 'cut-short', event: e }); continue; }
    verdicts.push(...judge(e));
  }
  return { verdicts, suppressed };
}

/**
 * A starved sampler (a heavy backdrop-filter repaint can leave 150ms between frames) reads a 200ms CSS
 * animation as a 40ms jump. When the frames are that sparse, the animation the element carried decides:
 * a real running animation of at least the minimum duration counts as motion that lasted long enough.
 */
function sparseButAnimated(win: PresenceSample[], ev: PresenceEvent): boolean {
  if (win.length < 2) return false;
  const gaps = win.slice(1).map((s, i) => s.t - win[i].t).sort((a, b) => a - b);
  const median = gaps[Math.floor(gaps.length / 2)];
  const longest = Math.max(...win.map((s) => s.anim ?? 0));
  // An exit's last frames can be lost the same way: the node was removed 2+ frames after the last sample, while still mid-fade.
  const lostTail = ev.kind === 'exit' && ev.at - win[win.length - 1].t > 32 && win[win.length - 1].opacity > 0.05;
  return longest >= THRESHOLDS.minMotionMs && (Math.max(...gaps) > 50 || lostTail) && median <= 400;
}

/**
 * The motion cut a glass surface's blur: on some frame a fading ancestor became the surface's backdrop root
 * (see `blurCut` in the recorder). A cut present on every frame with nothing fading is a resting defect for
 * the board audit, not a transition one.
 */
function cutsBlur(win: PresenceSample[], motion: Motion): boolean {
  const measured = win.filter((s) => s.blurCut !== undefined);
  if (!measured.some((s) => s.blurCut)) return false;
  return measured.some((s) => !s.blurCut) || motion.channels.has('opacity');
}

function judgeOwn(ev: PresenceEvent): Verdict[] {
  const out: Verdict[] = [];
  const make = (detector: Detector, severity: Verdict['severity']) => out.push({ detector, severity, event: ev, timeline: timelineOf(ev) });
  const win = windowed(ev);
  if (!win.length) return out;
  const motion = measureMotion(win);

  if (!motion.channels.size) {
    // A single frame cannot prove an exit was animated; a yanked element is still at rest.
    if (ev.kind === 'enter') make('popped-in', 'failure');
    else if (yanked(win)) make('popped-out', 'failure');
    return out;
  }
  if (motion.spanMs < THRESHOLDS.minMotionMs && motion.midFrames < THRESHOLDS.minMidFrames && !sparseButAnimated(win, ev)) make('too-fast', 'failure');
  else if (motion.spanMs > THRESHOLDS.slowMs) make('too-slow', 'warning');
  if (cutsBlur(win, motion)) make('exit-snaps-blur', 'warning');
  return out;
}
