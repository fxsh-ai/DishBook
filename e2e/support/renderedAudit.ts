import type { Page } from '@playwright/test';
import type { Backdrop } from './appConfig';

/**
 * Shared rendered-audit helpers. Every check here asks the browser what it
 * actually painted (pixels, computed paint, live geometry), so it does not care
 * how a surface was styled: class, inline style, descendant selector or token.
 */

export const CHECKER_PX = 12;
const MAX_SETTLE_PASSES = 10;

/** Hides decorative layers and paints the backdrop root as a checkerboard (blur audits) or the flat app colour. */
export async function installBackdrop(page: Page, backdrop: Backdrop, mode: 'checker' | 'flat'): Promise<void> {
  const background = mode === 'checker'
    ? `repeating-conic-gradient(#fff 0 25%, #000 0 50%) 0 0 / ${CHECKER_PX}px ${CHECKER_PX}px`
    : backdrop.flat;
  const hide = backdrop.hide.length ? `${backdrop.hide.join(', ')} { visibility: hidden !important; }` : '';
  const content = `${hide} ${backdrop.root} { background: ${background} !important; }`;
  await page.addStyleTag({ content });
  // Kept across reloads too: a trigger may reload to reach a mount-only state.
  await page.addInitScript((css) => {
    const add = () => { const tag = document.createElement('style'); tag.textContent = css; document.head.appendChild(tag); };
    if (document.head) add(); else document.addEventListener('DOMContentLoaded', add, { once: true });
  }, content);
}

/** Resolves once every finite CSS/Web animation has finished, then lets two frames paint. */
export async function settle(page: Page) {
  await page.evaluate(async (maxPasses) => {
    const frame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const finiteRunning = () =>
      document.getAnimations().filter((a) => a.playState === 'running' && a.effect?.getComputedTiming().endTime !== Infinity);
    // An overlay's enter animation can start after the first look, so wait until a full frame pair finds none running.
    for (let pass = 0; pass < maxPasses; pass++) {
      const pending = finiteRunning();
      await Promise.all(pending.map((a) => a.finished.catch(() => undefined)));
      await frame();
      if (finiteRunning().length === 0) return;
    }
  }, MAX_SETTLE_PASSES);
}

export interface Box { x: number; y: number; w: number; h: number }

export interface Surface {
  label: string;
  /** Viewport box clipped by every overflow-clipping ancestor. */
  box: Box;
  /** Product of the element's and all ancestors' opacity. */
  opacity: number;
  backdropFilter: string;
  /** Nearest ancestor that isolates backdrop sampling, and why (empty when none). */
  backdropRoot: string;
}

/**
 * Every painted translucent surface on screen. A surface carries content or an
 * edge; borderless, content-free gradients are fades and glows.
 */
export async function collectSurfaces(page: Page): Promise<Surface[]> {
  return page.evaluate(() => {
    const alphaOf = (color: string) => {
      const parts = color.match(/rgba?\(([^)]+)\)/)?.[1].split(/[\s,/]+/).filter(Boolean) ?? [];
      return parts.length > 3 ? parseFloat(parts[3]) : 1;
    };
    const translucentFill = (cs: CSSStyleDeclaration, el: Element) => {
      const a = alphaOf(cs.backgroundColor);
      if (a > 0 && a < 1) return true;
      // A button paints a gradient fill on its own layer so enabled/disabled can crossfade.
      const fill = el.querySelector(':scope > [data-testid="button-fill"]');
      const image = fill && getComputedStyle(fill).opacity !== '0' ? getComputedStyle(fill).backgroundImage : cs.backgroundImage;
      return /gradient/.test(image) && /rgba\([^)]*,\s*0?\.\d+\)/.test(image);
    };
    const visibleBorder = (cs: CSSStyleDeclaration) => parseFloat(cs.borderTopWidth) > 0 && alphaOf(cs.borderTopColor) > 0;
    const interactive = (el: Element) =>
      el.matches('button, a[href], input, textarea, select, [role="button"], [role="tab"], [tabindex]');
    const label = (el: HTMLElement) => {
      // Phase classes (enter -> entered) change while a surface animates; they must not change its identity.
      const cls = String(el.className).trim().split(/\s+/).filter((c) => c && !/^(universal|transition-anim)-/.test(c)).slice(0, 3).join('.');
      const text = (el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 30);
      return `${el.tagName.toLowerCase()}${cls ? `.${cls}` : ''} "${text}"`;
    };

    const out: { label: string; box: { x: number; y: number; w: number; h: number }; opacity: number; backdropFilter: string; backdropRoot: string }[] = [];
    for (const el of Array.from(document.querySelectorAll<HTMLElement>('#root *, #modal-portal-root *'))) {
      const cs = getComputedStyle(el);
      if (cs.visibility !== 'visible' || !translucentFill(cs, el)) continue;
      if (!visibleBorder(cs) && !interactive(el) && !(el.textContent || '').trim()) continue;

      let { left, top, right, bottom } = el.getBoundingClientRect();
      let opacity = parseFloat(cs.opacity);
      let backdropRoot = '';
      for (let anc = el.parentElement; anc && anc !== document.documentElement; anc = anc.parentElement) {
        const acs = getComputedStyle(anc);
        opacity *= parseFloat(acs.opacity);
        if (!backdropRoot) {
          const why = [
            parseFloat(acs.opacity) < 1 && `opacity ${parseFloat(acs.opacity).toFixed(2)}`,
            acs.filter !== 'none' && `filter ${acs.filter}`,
            acs.backdropFilter !== 'none' && 'own backdrop-filter',
            (acs.maskImage || 'none') !== 'none' && 'mask',
            acs.mixBlendMode !== 'normal' && `mix-blend-mode ${acs.mixBlendMode}`,
          ].filter(Boolean);
          if (why.length) backdropRoot = `${label(anc as HTMLElement)} (${why.join(', ')})`;
        }
        if (acs.overflowX !== 'visible' || acs.overflowY !== 'visible' || acs.clipPath !== 'none') {
          const r = anc.getBoundingClientRect();
          left = Math.max(left, r.left); top = Math.max(top, r.top);
          right = Math.min(right, r.right); bottom = Math.min(bottom, r.bottom);
        }
      }
      left = Math.max(left, 0); top = Math.max(top, 0);
      right = Math.min(right, window.innerWidth); bottom = Math.min(bottom, window.innerHeight);
      if (right - left < 16 || bottom - top < 16 || opacity < 0.1) continue;
      out.push({ label: label(el), box: { x: left, y: top, w: right - left, h: bottom - top }, opacity, backdropFilter: cs.backdropFilter, backdropRoot });
    }
    return out;
  });
}

/** Computed backdrop-filter of the shared glass token, as the browser serialises it. */
export async function tokenBlur(page: Page): Promise<string> {
  return page.evaluate(() => {
    const probe = document.createElement('div');
    probe.style.backdropFilter = 'var(--universal-glass-blur)';
    document.body.appendChild(probe);
    const value = getComputedStyle(probe).backdropFilter;
    probe.remove();
    return value;
  });
}

/**
 * Pixel statistics for boxes of a screenshot, decoded in the page (no image
 * dependency). `leak` is the median luminance step across one checker cell,
 * which is near 0 for blurred backdrops; `mean` is the box's average RGB.
 */
export async function measureBoxes(page: Page, png: Buffer, boxes: Box[]): Promise<{ leak: number; mean: [number, number, number] }[]> {
  return page.evaluate(async ({ b64, list, half }) => {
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
    const at = (x: number, y: number) => (Math.round(y * scale) * canvas.width + Math.round(x * scale)) * 4;
    const lum = (i: number) => (px[i] + px[i + 1] + px[i + 2]) / 3;

    return list.map((b) => {
      const steps: number[] = [];
      const sum = [0, 0, 0];
      let n = 0;
      for (let y = b.y + 3; y <= b.y + b.h - 3; y += 2) {
        for (let x = b.x + 3; x <= b.x + b.w - 3; x += 2) {
          const i = at(x, y);
          sum[0] += px[i]; sum[1] += px[i + 1]; sum[2] += px[i + 2]; n += 1;
          if (x + half < window.innerWidth) steps.push(Math.abs(lum(i) - lum(at(x + half, y))));
        }
      }
      steps.sort((a, c) => a - c);
      return {
        leak: steps.length ? steps[Math.floor(steps.length / 2)] : 0,
        mean: (n ? sum.map((v) => v / n) : [0, 0, 0]) as [number, number, number],
      };
    });
  }, { b64: png.toString('base64'), list: boxes, half: CHECKER_PX / 2 });
}

export interface Frame<Probe = undefined> {
  t: number;
  png: Buffer;
  surfaces: Surface[];
  /** What `probe.run` read on this frame, for the frames named in `probe.at`. */
  probe?: Probe;
}

/** Extra page read taken on the exact DOM state of a screenshot, for the listed frame times only. */
export interface FrameProbe<Probe> {
  at: number[];
  run: (page: Page) => Promise<Probe>;
}

/**
 * Steps an animation deterministically and captures every frame.
 *
 * JS motion (requestAnimationFrame, framer-motion, GSAP, timers) runs on
 * Playwright's paused fake clock; every CSS/WAAPI animation is paused and set to
 * the same virtual time each step, including ones the trigger creates. Requires
 * `page.clock.install()` before navigation.
 */
export async function captureAnimation<Probe = undefined>(
  page: Page,
  trigger: () => Promise<void>,
  { durationMs = 900, stepMs = 16, probe }: { durationMs?: number; stepMs?: number; probe?: FrameProbe<Probe> } = {}
): Promise<Frame<Probe>[]> {
  // The fake clock keeps flowing until paused, so aim a little ahead of "now".
  // Under parallel load the page can pass that mark before the pause lands; aim further ahead and retry.
  for (let lead = 50; ; lead *= 4) {
    const now = await page.evaluate(() => Date.now());
    try {
      await page.clock.pauseAt(now + lead);
      break;
    } catch (error) {
      if (lead > 5000 || !/fast-forward to the past/.test(String(error))) throw error;
    }
  }
  // A trigger may reload the page (the welcome prompt shows only at mount), so the stepper is also an init script,
  // and the last step is kept in sessionStorage: animations of the reloaded document count as born at that step.
  const installStepper = () => {
    const born = new WeakMap<Animation, number>();
    const stored = window.sessionStorage.getItem('e2e_previous_step');
    let previousStep: number | null = stored === null ? null : Number(stored);
    (window as unknown as { __stepAnimations: (t: number) => void }).__stepAnimations = (t: number) => {
      for (const a of document.getAnimations()) {
        // Animations running before capture keep their progress. Anything created since
        // the previous step is treated as born at that step, so how long the browser took
        // to commit it in real time does not shift its timeline.
        if (!born.has(a)) born.set(a, previousStep === null ? t - Number(a.currentTime ?? 0) : previousStep);
        a.pause();
        a.currentTime = t - (born.get(a) ?? t);
      }
      previousStep = t;
      window.sessionStorage.setItem('e2e_previous_step', String(t));
    };
  };
  await page.evaluate(() => window.sessionStorage.removeItem('e2e_previous_step'));
  await page.addInitScript(installStepper);
  await page.evaluate(installStepper);
  const stepTo = (t: number) =>
    page.evaluate((v) => (window as unknown as { __stepAnimations: (t: number) => void }).__stepAnimations(v), t);

  const frames: Frame<Probe>[] = [];
  // React commits on its own (real-time) scheduler, so the DOM can change between the
  // screenshot and the surface read. A frame counts only when the surfaces read before
  // and after the screenshot agree.
  const snap = async (t: number) => {
    for (let attempt = 0; attempt < 5; attempt++) {
      const before = await collectSurfaces(page);
      const png = await page.screenshot();
      const probed = probe?.at.includes(t) ? await probe.run(page) : undefined;
      const after = await collectSurfaces(page);
      if (JSON.stringify(before) === JSON.stringify(after)) {
        frames.push({ t, png, surfaces: after, probe: probed });
        return;
      }
    }
    throw new Error(`DOM kept changing while capturing frame t=${t}ms`);
  };

  await stepTo(0);
  await snap(0);
  await trigger();
  for (let t = stepMs; t <= durationMs; t += stepMs) {
    await page.clock.runFor(stepMs);
    await stepTo(t);
    await snap(t);
  }

  await page.evaluate(() => {
    for (const a of document.getAnimations()) {
      const end = a.effect?.getComputedTiming().endTime ?? Infinity;
      // play() on a finished animation rewinds it; finish() keeps its end state.
      if (end !== Infinity && Number(a.currentTime) >= Number(end)) a.finish();
      else a.play();
    }
  });
  await page.clock.resume();
  return frames;
}

export interface PaintedShape {
  label: string;
  box: Box;
  /** Layout size the clip path is computed for (pre-transform). */
  layout: { w: number; h: number };
  radius: number;
  clipPath: string;
  cornerShape: string;
  cssBorder: boolean;
  ringShadow: boolean;
  pseudoOutline: string;
  svgStroke: boolean;
  /** Clipped and outlined by the global squircle runtime (verified by squircleAudit.spec.ts). */
  runtimeManaged: boolean;
}

/** Every visible element that paints a fill or an outline, with the geometry that decides its shape. */
export async function collectPaintedShapes(page: Page): Promise<PaintedShape[]> {
  return page.evaluate(() => {
    const alphaOf = (color: string) => {
      const parts = color.match(/rgba?\(([^)]+)\)/)?.[1].split(/[\s,/]+/).filter(Boolean) ?? [];
      return parts.length > 3 ? parseFloat(parts[3]) : 1;
    };
    const hasBorder = (cs: CSSStyleDeclaration) =>
      (['Top', 'Right', 'Bottom', 'Left'] as const).some((side) =>
        parseFloat(cs.getPropertyValue(`border-${side.toLowerCase()}-width`)) > 0 &&
        cs.getPropertyValue(`border-${side.toLowerCase()}-style`) !== 'none' &&
        alphaOf(cs.getPropertyValue(`border-${side.toLowerCase()}-color`)) > 0.02);
    // A ring is a shadow with no offset and no blur but a spread: a border drawn as a shadow.
    const hasRing = (cs: CSSStyleDeclaration) =>
      cs.boxShadow !== 'none' &&
      cs.boxShadow.split(/,(?![^(]*\))/).some((part) => {
        const nums = (part.replace(/rgba?\([^)]*\)/g, '').match(/-?\d*\.?\d+px/g) ?? []).map(parseFloat);
        const color = part.match(/rgba?\([^)]*\)/)?.[0] ?? 'rgb(0,0,0)';
        return nums.length >= 4 && nums[0] === 0 && nums[1] === 0 && nums[2] === 0 && nums[3] > 0 && alphaOf(color) > 0.02;
      });
    const fills = (cs: CSSStyleDeclaration) => alphaOf(cs.backgroundColor) > 0.02 || cs.backgroundImage !== 'none';
    // A face with backface-visibility: hidden that its 3D context has turned away from the viewer
    // (a flip card's back, or its front once flipped) is not painted. Its transform is composed with
    // the ancestors it shares a preserve-3d context with; a negative z scale means it faces away.
    const facesAway = (el: HTMLElement) => {
      if (getComputedStyle(el).backfaceVisibility !== 'hidden') return false;
      let m = new DOMMatrix();
      for (let n: HTMLElement | null = el; n; n = n.parentElement) {
        const t = getComputedStyle(n).transform;
        if (t && t !== 'none') m = new DOMMatrix(t).multiply(m);
        const parent = n.parentElement;
        if (!parent || getComputedStyle(parent).transformStyle !== 'preserve-3d') break;
      }
      return m.m33 < 0;
    };
    const label = (el: HTMLElement) => {
      const cls = String(el.className && typeof el.className === 'string' ? el.className : '').trim().split(/\s+/).filter(Boolean).slice(0, 3).join('.');
      const text = (el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 30);
      return `${el.tagName.toLowerCase()}${cls ? `.${cls}` : ''} "${text}"`;
    };

    const out: {
      label: string; box: { x: number; y: number; w: number; h: number }; layout: { w: number; h: number };
      radius: number; clipPath: string; cornerShape: string; cssBorder: boolean; ringShadow: boolean; pseudoOutline: string; svgStroke: boolean; runtimeManaged: boolean;
    }[] = [];
    for (const el of Array.from(document.querySelectorAll<HTMLElement>('#root *, #modal-portal-root *'))) {
      if (!(el instanceof HTMLElement)) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 12 || r.height < 12 || r.bottom <= 0 || r.top >= window.innerHeight || r.right <= 0 || r.left >= window.innerWidth) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility !== 'visible') continue;
      let opacity = 1;
      for (let n: Element | null = el; n && n !== document.documentElement; n = n.parentElement) opacity *= parseFloat(getComputedStyle(n).opacity);
      if (opacity < 0.05) continue;
      if (facesAway(el)) continue;

      const cssBorder = hasBorder(cs);
      const ringShadow = hasRing(cs);
      const pseudoOutline = (['::before', '::after'] as const)
        .filter((p) => {
          const ps = getComputedStyle(el, p);
          return ps.content !== 'none' && ps.display !== 'none' && (hasBorder(ps) || hasRing(ps));
        })
        .join(' ');
      if (!fills(cs) && !cssBorder && !ringShadow && !pseudoOutline) continue;

      const svgStroke = Array.from(el.children).some((c) => c.classList.contains('superellipse-border-svg'));
      out.push({
        label: label(el),
        box: { x: r.left, y: r.top, w: r.width, h: r.height },
        layout: { w: el.offsetWidth, h: el.offsetHeight },
        radius: parseFloat(cs.borderTopLeftRadius) || 0,
        clipPath: cs.clipPath,
        cornerShape: cs.getPropertyValue('corner-shape') || 'round',
        cssBorder,
        ringShadow,
        pseudoOutline,
        svgStroke,
        runtimeManaged: el.hasAttribute('data-squircle-auto'),
      });
    }
    return out;
  });
}

export interface ReuseFinding { label: string; problem: string }

/**
 * Rendered reuse census: whatever produced the markup, an interactive element
 * that paints its own surface must be a shared button component, and a group of
 * selectable options must be the shared segmented toggle.
 */
export async function collectReuseFindings(page: Page): Promise<ReuseFinding[]> {
  return page.evaluate(() => {
    const SHARED_CONTROL = ['btn', 'icon-btn', 'glass-card', 'toggle-tab-btn', 'superellipse-container'];
    const alphaOf = (color: string) => {
      const parts = color.match(/rgba?\(([^)]+)\)/)?.[1].split(/[\s,/]+/).filter(Boolean) ?? [];
      return parts.length > 3 ? parseFloat(parts[3]) : 1;
    };
    const paints = (cs: CSSStyleDeclaration) =>
      alphaOf(cs.backgroundColor) > 0.02 || cs.backgroundImage !== 'none' ||
      (parseFloat(cs.borderTopWidth) > 0 && cs.borderTopStyle !== 'none' && alphaOf(cs.borderTopColor) > 0.02);
    const visible = (el: HTMLElement) => {
      const r = el.getBoundingClientRect();
      return r.width >= 8 && r.height >= 8 && r.bottom > 0 && r.top < window.innerHeight && getComputedStyle(el).visibility === 'visible';
    };
    const label = (el: HTMLElement) => {
      const cls = String(el.className).trim().split(/\s+/).filter(Boolean).slice(0, 3).join('.');
      const text = (el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 30);
      return `${el.tagName.toLowerCase()}${cls ? `.${cls}` : ''} "${text}"`;
    };

    const findings: { label: string; problem: string }[] = [];
    const scope = Array.from(document.querySelectorAll<HTMLElement>('#root *, #modal-portal-root *')).filter(visible);
    for (const el of scope) {
      if (!el.matches('button, [role="button"], [role="tab"], [role="radio"], a[href]')) continue;
      if (SHARED_CONTROL.some((c) => el.classList.contains(c))) continue;
      // A full-viewport dismiss target is a scrim, not a control that draws a button.
      const box = el.getBoundingClientRect();
      if (box.width >= window.innerWidth * 0.9 && box.height >= window.innerHeight * 0.9) continue;
      if (paints(getComputedStyle(el))) {
        findings.push({ label: label(el), problem: 'interactive element paints its own surface instead of using <Button>/<IconButton>' });
      }
    }
    const isOption = (el: Element) =>
      el.matches('button, [role="tab"], [role="radio"]') &&
      (el.hasAttribute('aria-pressed') || el.hasAttribute('aria-selected') || el.hasAttribute('aria-checked'));
    for (const el of scope) {
      if (el.closest('.universal-segmented-toggle')) continue;
      const options = Array.from(el.children).filter(isOption);
      if (options.length >= 2) {
        findings.push({ label: label(el), problem: `${options.length} selectable options built by hand instead of <SegmentedToggle>` });
      }
    }
    return findings;
  });
}
