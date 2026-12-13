import type { Page } from '@playwright/test';

/** One frame of an observed element. Opacity is cumulative through every ancestor. */
export interface PresenceSample {
  t: number;
  opacity: number;
  /** The element's own transform/scale/translate, flattened. */
  tx: number;
  ty: number;
  sx: number;
  sy: number;
  x: number;
  y: number;
  w: number;
  h: number;
  clip: string;
  /** Longest finite running animation (ms) that moves opacity/transform/size/clip on this element; 0 when none. */
  anim: number;
  /**
   * A visible backdrop-filter surface in the element (or the element itself) sits under an ancestor whose
   * opacity is below 1, nearer than the surface's static backdrop root. Opacity < 1 makes that ancestor
   * the backdrop root, so the surface blurs only what is painted inside it, not the page: its blur is cut.
   * Only measured on per-frame samples; undefined on snapshot samples.
   */
  blurCut?: boolean;
}

export interface PresenceEvent {
  kind: 'enter' | 'exit';
  label: string;
  path: string;
  /** performance.now() of the DOM change that created the event. */
  at: number;
  /** The element, or something inside it, paints a backdrop-filter surface. */
  glass: boolean;
  samples: PresenceSample[];
  /** React components that rendered the element, innermost first (from the fiber's debug owner chain). */
  owners: string[];
  /** Largest descendants of an inserted element, sampled alongside it (a crossfade layer stays opaque while its content fades). */
  proxies: { label: string; samples: PresenceSample[] }[];
  /** Id of the parent element, so Node can pair a removal with the insertion that replaced it. */
  parentId: number;
  /** Trimmed text content and box at the moment of the change, to recognise a remount of identical content. */
  text: string;
  box: { x: number; y: number; w: number; h: number };
  /** The element fills most of the viewport outside any dialog: a page or view swap, not a reactive element. */
  pageLevel: boolean;
  /**
   * An enter whose element was removed with a container around it before its window ended. Its frames
   * stop when the container goes, so it is not judged; the container's own exit is.
   */
  cutShort?: boolean;
}

export interface PresenceApi {
  start(): void;
  stop(): void;
  /** Snapshots every visible element so an element removed instantly still has a "before" frame. */
  refresh(): void;
  /** Returns finished events and (when `flush`) finalises enters still being tracked. */
  drain(flush: boolean): PresenceEvent[];
}

declare global {
  interface Window { __presence: PresenceApi }
}

/** Where the app paints and which of its parts are not reactive content (built from AppConfig by `recorderOptions`). */
export interface RecorderOptions {
  /** Every element the app paints, e.g. '#root *, #modal-root *'. */
  within: string;
  /** Decorative layers (canvases, glows). */
  decor: string;
  /** A page root; page swaps are judged by the page-switch audit. */
  page: string;
  /** A page layer mid-switch. */
  pageSwitching: string;
  /** Dialog containers. */
  dialog: string;
  /** Class-name pattern of wrapper layers watched so their exit frames are kept. */
  layerPattern: string;
}

/**
 * Installs the DOM recorder before any app code runs. It watches insertions,
 * removals and render-state flips, and samples the opacity / transform / box /
 * clip of the elements involved every animation frame, so a node that is
 * removed after an exit animation still carries its frames.
 */
export async function installPresenceRecorder(page: Page, options: RecorderOptions): Promise<void> {
  await page.addInitScript((O: RecorderOptions) => {
    const TRACK_MS = 1200;
    const WATCH_MS = 1500;
    const KEEP_MS = 2500;
    const MIN = 12;
    const ATTRS = ['class', 'style', 'hidden', 'aria-hidden', 'open', 'data-state'];

    let running = false;
    let rafId = 0;
    let refreshTimer = 0;
    const done: PresenceEvent[] = [];
    interface Track { el: Element; kind: 'enter' | 'exit'; at: number; glass: boolean; label: string; path: string; owners: string[]; parentId: number; text: string; box: { x: number; y: number; w: number; h: number }; pageLevel: boolean; proxies: Element[] }
    const parentIds = new WeakMap<Node, number>();
    let nextParentId = 1;
    const idOf = (n: Node | null) => {
      if (!n) return 0;
      let id = parentIds.get(n);
      if (!id) { id = nextParentId++; parentIds.set(n, id); }
      return id;
    };
    const lastParent = new WeakMap<Element, Node | null>();

    const ownerCache = new WeakMap<Element, string[]>();
    function cachedOwners(el: Element): string[] {
      let o = ownerCache.get(el);
      if (!o) { o = ownersOf(el); if (o.length) ownerCache.set(el, o); }
      return o;
    }
    function ownersOf(el: Element): string[] {
      const key = Object.keys(el).find((k) => k.startsWith('__reactFiber$'));
      if (!key) return [];
      const out: string[] = [];
      const f = (el as unknown as Record<string, { _debugOwner?: unknown; return?: unknown; type?: unknown }>)[key] as { _debugOwner?: unknown; return?: unknown; type?: unknown } | null;
      const nameOf = (type: unknown): string => {
        const t = type as { displayName?: string; name?: string; render?: { name?: string }; type?: unknown } | string | null;
        if (!t || typeof t === 'string') return '';
        return t.displayName || t.name || t.render?.name || (t.type ? nameOf(t.type) : '') || '';
      };
      // The debug owner is the component whose render created the element; fall back to the nearest function ancestor.
      let cur = f;
      for (let i = 0; cur && i < 40 && out.length < 6; i++) {
        const owner = (cur._debugOwner ?? null) as typeof f;
        const n = nameOf(cur.type);
        if (typeof cur.type !== 'string' && n && !out.includes(n)) out.push(n);
        cur = owner ?? ((cur.return ?? null) as typeof f);
      }
      return out;
    }
    const pending = new Map<Element, Track>();
    const series = new WeakMap<Element, PresenceSample[]>();
    const rendered = new WeakMap<Element, boolean>();
    const watchUntil = new Map<Element, number>();
    const exited = new WeakSet<Element>();
    const live = new Set<Element>();
    const glassCache = new WeakMap<Element, boolean>();
    /** Elements taken out of the DOM themselves, as opposed to with a removed ancestor. */
    const removedItself = new WeakSet<Element>();

    const isDecor = (el: Element) =>
      el.closest('[aria-hidden="true"]') !== null || el.closest(['canvas, svg.superellipse-border-svg', O.decor].filter(Boolean).join(', ')) !== null;
    const isPage = (el: Element) => el.matches(O.page) || el.querySelector(O.page) !== null;

    function labelOf(el: Element): string {
      const h = el as HTMLElement;
      const id = h.getAttribute('data-testid') || h.getAttribute('data-ui') || h.id || h.getAttribute('aria-label') || h.getAttribute('role') || '';
      const cls = (typeof h.className === 'string' ? h.className : '').split(/\s+/).filter(Boolean).slice(0, 3).join('.');
      const text = (h.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 24);
      return `${el.tagName.toLowerCase()}${id ? `[${id}]` : ''}${cls ? `.${cls}` : ''}${text ? ` "${text}"` : ''}`;
    }
    function pathOf(el: Element): string {
      const parts: string[] = [];
      let cur: Element | null = el;
      for (let i = 0; cur && i < 5 && cur !== document.body; i++, cur = cur.parentElement) {
        const c = (typeof (cur as HTMLElement).className === 'string' ? (cur as HTMLElement).className : '').split(/\s+/).filter(Boolean)[0];
        parts.unshift(`${cur.tagName.toLowerCase()}${c ? `.${c}` : ''}`);
      }
      return parts.join(' > ');
    }
    function cumulativeOpacity(el: Element): number {
      let o = 1;
      for (let cur: Element | null = el; cur; cur = cur.parentElement) o *= parseFloat(getComputedStyle(cur).opacity || '1');
      return o;
    }
    function hasGlass(el: Element): boolean {
      const glass = (e: Element) => {
        const cs = getComputedStyle(e);
        return (cs.backdropFilter && cs.backdropFilter !== 'none') || ((cs as unknown as Record<string, string>).webkitBackdropFilter ?? 'none') !== 'none';
      };
      if (glass(el)) return true;
      const kids = el.querySelectorAll('*');
      for (let i = 0; i < Math.min(kids.length, 80); i++) if (glass(kids[i])) return true;
      return false;
    }
    /** Backdrop-root triggers other than opacity (Filter Effects 2): these root the surface at rest too. */
    function isStaticRoot(cs: CSSStyleDeclaration): boolean {
      const any = cs as unknown as Record<string, string>;
      return Boolean((cs.backdropFilter && cs.backdropFilter !== 'none') || (any.webkitBackdropFilter ?? 'none') !== 'none'
        || (cs.filter && cs.filter !== 'none') || (cs.clipPath && cs.clipPath !== 'none')
        || (cs.maskImage && cs.maskImage !== 'none') || (cs.mixBlendMode && cs.mixBlendMode !== 'normal'));
    }
    /**
     * True when some visible glass surface in `el` has an ancestor with opacity < 1 that is nearer than the
     * surface's nearest static backdrop root. A surface that fades its own opacity keeps its blur (opacity on
     * the surface applies after its backdrop is sampled), and fading at or beyond the static root changes nothing.
     */
    const PAGE_SWITCHING = O.pageSwitching;
    function blurCutIn(el: Element): boolean {
      const surfaces: Element[] = [];
      const isGlass = (e: Element) => {
        const cs = getComputedStyle(e);
        return (cs.backdropFilter && cs.backdropFilter !== 'none') || ((cs as unknown as Record<string, string>).webkitBackdropFilter ?? 'none') !== 'none';
      };
      if (isGlass(el)) surfaces.push(el);
      const kids = el.querySelectorAll('*');
      for (let i = 0; i < Math.min(kids.length, 80); i++) if (isGlass(kids[i])) surfaces.push(kids[i]);
      for (const g of surfaces) {
        if (cumulativeOpacity(g) <= 0.05) continue;
        for (let a = g.parentElement; a && a !== document.documentElement; a = a.parentElement) {
          const cs = getComputedStyle(a);
          // Already the surface's backdrop root at rest: fading it does not change what the surface blurs.
          if (isStaticRoot(cs)) break;
          // A page layer mid-switch: the cut belongs to the page navigation, which is not audited here.
          if (parseFloat(cs.opacity || '1') < 0.99) { if (a.closest(PAGE_SWITCHING)) break; return true; }
        }
      }
      return false;
    }
    const motionProps = /^(opacity|transform|translate|scale|rotate|height|width|clipPath|clip-path|maxHeight|max-height|gridTemplateRows|inset|top|left|bottom|right|offset)$/;
    const animMotion = new WeakMap<Animation, number>();
    function runningAnim(el: Element): number {
      let best = 0;
      for (const a of el.getAnimations()) {
        if (a.playState === 'finished' || a.playState === 'idle') continue;
        let d = animMotion.get(a);
        if (d === undefined) {
          d = 0;
          const eff = a.effect as KeyframeEffect | null;
          const t = eff?.getComputedTiming();
          if (eff && t && Number.isFinite(Number(t.duration)) && t.iterations !== Infinity) {
            const props = new Set<string>();
            for (const k of eff.getKeyframes()) for (const key of Object.keys(k)) props.add(key);
            if (Array.from(props).some((k) => motionProps.test(k))) d = Number(t.duration) * (t.iterations ?? 1);
          }
          animMotion.set(a, d);
        }
        best = Math.max(best, d);
      }
      return best;
    }
    /**
     * Whether an element paints anything itself: text, fills, borders, shadows, glass, media or
     * pseudo-element content. Read once per element while it is on screen; a detached element can no
     * longer be read, so a removal is judged on what it painted while it was shown.
     */
    const selfPaintsCache = new WeakMap<Element, boolean>();
    function readSelfPaints(e: Element): boolean {
      const cs = getComputedStyle(e);
      if (cs.display === 'none' || cs.visibility === 'hidden') return false;
      if (/^(IMG|SVG|svg|CANVAS|VIDEO|INPUT|TEXTAREA|SELECT|IFRAME|PICTURE)$/.test(e.tagName)) return true;
      for (const n of Array.from(e.childNodes)) if (n.nodeType === 3 && (n.textContent ?? '').trim()) return true;
      const visible = (c: string) => !!c && c !== 'transparent' && !/rgba\([^)]*,\s*0\)$/.test(c);
      if (visible(cs.backgroundColor) || cs.backgroundImage !== 'none') return true;
      if (parseFloat(cs.borderTopWidth) + parseFloat(cs.borderBottomWidth) + parseFloat(cs.borderLeftWidth) + parseFloat(cs.borderRightWidth) > 0) return true;
      if (cs.boxShadow && cs.boxShadow !== 'none') return true;
      if ((cs.backdropFilter && cs.backdropFilter !== 'none') || (cs.filter && cs.filter !== 'none')) return true;
      for (const pseudo of ['::before', '::after']) { const c = getComputedStyle(e, pseudo).content; if (c && c !== 'none' && c !== 'normal') return true; }
      return false;
    }
    function selfPaints(e: Element): boolean | undefined {
      const known = selfPaintsCache.get(e);
      if (known !== undefined) return known;
      if (!e.isConnected) return undefined;
      const v = readSelfPaints(e);
      selfPaintsCache.set(e, v);
      return v;
    }
    /** Whether anything in the subtree paints. An element nothing was read for counts as painting. */
    function paintsSomething(root: Element): boolean {
      for (const e of [root, ...Array.from(root.querySelectorAll('*')).slice(0, 400)]) if (selfPaints(e) !== false) return true;
      return false;
    }
    /** Area of what `root` paints: its own and its descendants' text, fills, borders, glass and media. */
    const paintedCache = new WeakMap<Element, { at: number; area: number }>();
    function paintedArea(root: Element, box: DOMRect): number {
      // Reading a whole subtree every frame would starve the sampler; what a subtree paints changes far
      // more slowly than the frames, so it is re-read every 250ms.
      const cached = paintedCache.get(root);
      if (cached && performance.now() - cached.at < 250) return cached.area;
      let area = 0;
      for (const e of [root, ...Array.from(root.querySelectorAll('*')).slice(0, 400)]) {
        if (selfPaints(e) === false) continue;
        if (e !== root && e.closest('svg') && e.tagName !== 'svg') continue;
        const r = e === root ? box : e.getBoundingClientRect();
        area += r.width * r.height;
      }
      const result = Math.max(1, area);
      paintedCache.set(root, { at: performance.now(), area: result });
      return result;
    }
    /**
     * A wrapper such as a crossfade layer stays at opacity 1 on purpose while the content inside it fades.
     * When animated descendants hold at least half of what the wrapper paints (text, fills, glass, media;
     * empty layout space paints nothing), the wrapper's visible opacity is the most visible of them, so the
     * wrapper reads as fading with its content. Returns the factor, and the longest running motion
     * animation among the descendants.
     */
    function innerOf(el: Element, box: DOMRect): { factor: number; anim: number } {
      const targets = new Set<Element>();
      let anim = 0;
      for (const a of el.getAnimations({ subtree: true })) {
        const eff = a.effect as KeyframeEffect | null;
        const t = eff?.target;
        if (!eff || !t || t === el || !el.contains(t)) continue;
        const timing = eff.getComputedTiming();
        if (!Number.isFinite(Number(timing.duration)) || timing.iterations === Infinity) continue;
        const props = new Set<string>();
        for (const k of eff.getKeyframes()) for (const key of Object.keys(k)) props.add(key);
        if (!Array.from(props).some((k) => motionProps.test(k))) continue;
        targets.add(t);
        if (a.playState !== 'finished' && a.playState !== 'idle') anim = Math.max(anim, Number(timing.duration) * (timing.iterations ?? 1));
      }
      if (!targets.size) return { factor: 1, anim: 0 };
      const roots = Array.from(targets).filter((t) => { for (let p = t.parentElement; p && p !== el; p = p.parentElement) if (targets.has(p)) return false; return true; });
      let best = 0;
      for (const t of roots) {
        let rel = 1;
        for (let c: Element | null = t; c && c !== el; c = c.parentElement) rel *= parseFloat(getComputedStyle(c).opacity || '1');
        best = Math.max(best, rel);
      }
      const painted = paintedArea(el, box);
      let covered = 0;
      for (const t of roots) covered += paintedArea(t, t.getBoundingClientRect());
      return covered >= 0.5 * painted ? { factor: best, anim } : { factor: 1, anim: 0 };
    }
    function sampleOf(el: Element, deep = false): PresenceSample {
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      let tx = 0, ty = 0, sx = 1, sy = 1;
      if (cs.transform && cs.transform !== 'none') {
        const m = new DOMMatrixReadOnly(cs.transform);
        tx = m.e; ty = m.f; sx = Math.hypot(m.a, m.b); sy = Math.hypot(m.c, m.d);
      }
      if (cs.scale && cs.scale !== 'none') {
        const [a, b] = cs.scale.split(' ').map(parseFloat);
        sx *= a; sy *= Number.isNaN(b) ? a : b;
      }
      if (cs.translate && cs.translate !== 'none') {
        const [a, b] = cs.translate.split(' ').map(parseFloat);
        tx += a || 0; ty += b || 0;
      }
      const inner = deep ? innerOf(el, r) : { factor: 1, anim: 0 };
      return { t: performance.now(), opacity: cumulativeOpacity(el) * inner.factor, tx, ty, sx, sy, x: r.x, y: r.y, w: r.width, h: r.height, clip: cs.clipPath, anim: Math.max(runningAnim(el), inner.anim), ...(deep ? { blurCut: blurCutIn(el) } : {}) };
    }
    function isRendered(el: Element): boolean {
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') return false;
      if (el.closest('[hidden]')) return false;
      const r = el.getBoundingClientRect();
      if (r.width < MIN || r.height < MIN) return false;
      return cumulativeOpacity(el) > 0.02;
    }
    function inViewport(s: PresenceSample) {
      return s.x + s.w > 0 && s.y + s.h > 0 && s.x < innerWidth && s.y < innerHeight;
    }
    function push(el: Element, s: PresenceSample) {
      let ring = series.get(el);
      if (!ring) { ring = []; series.set(el, ring); }
      ring.push(s);
      while (ring.length > 2 && s.t - ring[0].t > KEEP_MS) ring.shift();
    }
    function finish(tr: Track) {
      pending.delete(tr.el);
      const samples = (series.get(tr.el) ?? []).filter((s) => s.t >= tr.at - 1 || tr.kind === 'exit');
      // Judged on the largest frame: an element that grows from 0 height is still a real one.
      if (!samples.some((s) => s.w >= MIN && s.h >= MIN && inViewport(s))) return;
      const proxies = tr.proxies.map((px) => ({ label: labelOf(px), samples: (series.get(px) ?? []).filter((s) => s.t >= tr.at - 1) })).filter((p) => p.samples.length > 1);
      const cutShort = tr.kind === 'enter' && !tr.el.isConnected && !removedItself.has(tr.el);
      done.push({ kind: tr.kind, label: tr.label, path: tr.path, at: tr.at, glass: tr.glass, samples: samples.slice(), owners: tr.owners, proxies, parentId: tr.parentId, text: tr.text, box: tr.box, pageLevel: tr.pageLevel, cutShort });
    }
    function relevant(el: Element): boolean {
      if (!(el instanceof HTMLElement) && !(el instanceof SVGElement)) return false;
      if (isDecor(el) || isPage(el)) return false;
      // Pointer-feedback ripple: a short finite CSS effect injected and removed by script, not content.
      if (el.classList.contains('ripple')) return false;
      // Glyph swaps (play/pause, chevrons, checkmarks) belong to their control's state, not to content presence.
      if (el instanceof SVGElement) {
        const r = el.getBoundingClientRect();
        if (el.tagName.toLowerCase() === 'svg' && r.width <= 40 && r.height <= 40) return false;
      }
      if (el.getAnimations().some((a) => a.effect?.getComputedTiming().iterations === Infinity)) return false;
      return true;
    }
    function begin(el: Element, kind: 'enter' | 'exit') {
      const first = series.get(el)?.[series.get(el)!.length - 1];
      const s = kind === 'enter' ? sampleOf(el, true) : first;
      if (!s || !relevant(el)) return;
      // An element that paints nothing (an invisible hit area, an empty spacer) has nothing to animate.
      if (!paintsSomething(el)) return;
      if (kind === 'enter') {
        rendered.set(el, true);
        series.set(el, [s]);
      }
      const box = { x: s.x, y: s.y, w: s.w, h: s.h };
      // A removed element has no ancestors left; where it sat is its last parent.
      const anchor = el.isConnected ? el : lastParent.get(el);
      const inDialog = el.matches(O.dialog) || (anchor instanceof Element && anchor.closest(O.dialog) !== null);
      const pageLevel = !inDialog && box.w * box.h >= 0.55 * innerWidth * innerHeight;
      let proxies: Element[] = [];
      if (kind === 'enter') {
        const area = Math.max(1, box.w * box.h);
        proxies = Array.from(el.querySelectorAll('*'))
          .slice(0, 400)
          .map((d) => ({ d, r: d.getBoundingClientRect() }))
          .filter(({ r }) => r.width * r.height >= 0.3 * area && r.width >= MIN && r.height >= MIN)
          .sort((a, b) => b.r.width * b.r.height - a.r.width * a.r.height)
          .slice(0, 6)
          .map(({ d }) => d);
      }
      pending.set(el, {
        el, kind, at: performance.now(), glass: kind === 'enter' ? hasGlass(el) : (glassCache.get(el) ?? false), label: labelOf(el), path: pathOf(el),
        owners: kind === 'exit' ? (ownerCache.get(el) ?? ((lastParent.get(el) instanceof Element ? cachedOwners(lastParent.get(el) as Element) : []))) : cachedOwners(el), parentId: idOf(kind === 'enter' ? el.parentNode : (lastParent.get(el) ?? el.parentNode)),
        text: (el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 160), box, pageLevel, proxies,
      });
      for (const px of proxies) { watchUntil.set(px, performance.now() + TRACK_MS); live.add(px); push(px, sampleOf(px)); }
      watchUntil.set(el, performance.now() + TRACK_MS);
      live.add(el);
      if (kind === 'enter') exited.delete(el);
    }

    function refresh() {
      let n = 0;
      for (const el of Array.from(document.querySelectorAll(O.within))) {
        if (n > 1500) break;
        const r = el.getBoundingClientRect();
        const isOn = r.width >= MIN && r.height >= MIN && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
        if (!isOn) { rendered.set(el, false); continue; }
        rendered.set(el, isRendered(el));
        if (rendered.get(el)) { push(el, sampleOf(el)); cachedOwners(el); lastParent.set(el, el.parentNode); selfPaintsCache.set(el, readSelfPaints(el)); n++; }
      }
    }

    function onMutations(records: MutationRecord[]) {
      if (!running) return;
      const now = performance.now();
      const added = new Set<Element>();
      for (const rec of records) {
        if (rec.type === 'childList') {
          rec.addedNodes.forEach((n) => { if (n instanceof Element && n.isConnected) added.add(n); });
        }
      }
      for (const rec of records) {
        if (rec.type === 'childList') {
          rec.removedNodes.forEach((n) => {
            if (!(n instanceof Element) || n.isConnected) return;
            if (added.has(n)) return;
            removedItself.add(n);
            const pend = pending.get(n);
            if (pend?.kind === 'enter') finish(pend);
            if (exited.has(n)) return;
            if (!series.get(n)?.length) return;
            lastParent.set(n, rec.target);
            begin(n, 'exit');
            const tr = pending.get(n);
            if (tr) { exited.add(n); finish(tr); }
          });
        } else if (rec.type === 'attributes' && rec.target instanceof Element) {
          const el = rec.target;
          if (!el.isConnected) continue;
          const was = rendered.get(el);
          const nowOn = isRendered(el);
          rendered.set(el, nowOn);
          if (was === undefined) continue;
          if (was && !nowOn) {
            if (!exited.has(el) && series.get(el)?.length) {
              begin(el, 'exit');
              const tr = pending.get(el);
              if (tr) { exited.add(el); finish(tr); }
            }
          } else if (!was && nowOn && !pending.has(el)) {
            // A node with under MIN px on screen cannot visibly pop in; a style write on one (e.g. the squircle runtime's) is not an entrance.
            const er = el.getBoundingClientRect();
            if (Math.min(er.bottom, innerHeight) - Math.max(er.top, 0) < MIN || Math.min(er.right, innerWidth) - Math.max(er.left, 0) < MIN) continue;
            begin(el, 'enter');
          } else if (was && nowOn) {
            watchUntil.set(el, now + WATCH_MS);
            live.add(el);
          }
        }
      }
      for (const el of added) {
        // Subtree roots only: a node whose ancestor was inserted a moment ago belongs to that event.
        let nested = false;
        for (let p = el.parentElement; p; p = p.parentElement) {
          const tr = pending.get(p);
          if (tr && tr.kind === 'enter' && now - tr.at < 200) { nested = true; break; }
        }
        if (nested) continue;
        begin(el, 'enter');
      }
    }

    function frame() {
      if (!running) return;
      const now = performance.now();
      for (const a of document.getAnimations()) {
        const t = (a.effect as KeyframeEffect | null)?.target;
        if (t && t.isConnected) {
          watchUntil.set(t, Math.max(watchUntil.get(t) ?? 0, now + 300)); live.add(t);
          // The wrappers around an animating element are watched too, so a layer is sampled before it is removed.
          let up: Element | null = t.parentElement;
          for (let i = 0; up && i < 6 && up !== document.body; i++, up = up.parentElement) {
            if (!(up instanceof HTMLElement)) continue;
            const r = up.getBoundingClientRect();
            if (r.width < MIN || r.height < MIN) continue;
            if (new RegExp(O.layerPattern).test(typeof up.className === 'string' ? up.className : '') || up.hasAttribute('data-swap-layers')) { watchUntil.set(up, Math.max(watchUntil.get(up) ?? 0, now + 300)); live.add(up); }
          }
        }
      }
      for (const el of Array.from(live)) {
        const until = watchUntil.get(el) ?? 0;
        if (!el.isConnected || until < now) { live.delete(el); continue; }
        if (!glassCache.has(el)) glassCache.set(el, hasGlass(el));
        const s = sampleOf(el, true);
        push(el, s);
        rendered.set(el, isRendered(el));
      }
      for (const tr of Array.from(pending.values())) {
        if (tr.kind === 'enter' && now - tr.at >= TRACK_MS) finish(tr);
      }
      rafId = requestAnimationFrame(frame);
    }

    const observer = new MutationObserver(onMutations);
    const attach = () => observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ATTRS });
    if (document.body) attach(); else document.addEventListener('DOMContentLoaded', attach, { once: true });

    window.__presence = {
      start() {
        if (running) return;
        running = true;
        done.length = 0;
        pending.clear();
        refresh();
        refreshTimer = window.setInterval(refresh, 300);
        rafId = requestAnimationFrame(frame);
      },
      stop() {
        running = false;
        cancelAnimationFrame(rafId);
        window.clearInterval(refreshTimer);
      },
      refresh,
      drain(flush: boolean) {
        if (flush) for (const tr of Array.from(pending.values())) finish(tr);
        return done.splice(0, done.length);
      },
    };
  }, options);
}
