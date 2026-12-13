import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { getSquircleCornersPath, offsetSvgPath, type SquircleCornerRadii } from '../../utils/squircle';
import {
  SQUIRCLE_AUTO_ATTR,
  SQUIRCLE_RING_CSS,
  SQUIRCLE_SKIP_ATTR,
  applySquircle,
  startSquircleRuntime,
} from '../../utils/squircleRuntime';

// jsdom has no layout: drive offsetWidth / offsetHeight from data attributes.
const realWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth');
const realHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight');
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
    configurable: true,
    get(this: HTMLElement) {
      return Number(this.dataset.w ?? 0);
    },
  });
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return Number(this.dataset.h ?? 0);
    },
  });
});
afterAll(() => {
  if (realWidth) Object.defineProperty(HTMLElement.prototype, 'offsetWidth', realWidth);
  if (realHeight) Object.defineProperty(HTMLElement.prototype, 'offsetHeight', realHeight);
});
afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const CORNERS = ['top-left', 'top-right', 'bottom-right', 'bottom-left'] as const;
const uniform = (r: number): SquircleCornerRadii => ({ topLeft: r, topRight: r, bottomRight: r, bottomLeft: r });

/** A positioned element of a given layout size with per-corner radius longhands. */
function surface(w: number, h: number, radius: string, extra: Record<string, string> = {}): HTMLElement {
  const el = document.createElement('div');
  el.dataset.w = String(w);
  el.dataset.h = String(h);
  for (const c of CORNERS) el.style.setProperty(`border-${c}-radius`, radius);
  for (const [k, v] of Object.entries(extra)) el.style.setProperty(k, v);
  document.body.appendChild(el);
  return el;
}

/** Lets MutationObserver deliveries (microtasks) run. */
async function drainMicrotasks(): Promise<void> {
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
}

const PAINTED = { 'background-color': 'rgb(40, 36, 34)' };
const BORDERED = { ...PAINTED, border: '1px solid rgba(255, 255, 255, 0.15)' };
const radiusOf = (el: HTMLElement) => CORNERS.map((c) => el.style.getPropertyValue(`border-${c}-radius`));
const priorityOf = (el: HTMLElement) => CORNERS.map((c) => el.style.getPropertyPriority(`border-${c}-radius`));

describe('applySquircle', () => {
  it('clips a painted rounded element to the universal squircle', () => {
    const el = surface(157, 36, '14px', PAINTED);
    expect(applySquircle(el)).toBe(true);
    expect(el.style.getPropertyValue('clip-path')).toBe(`path("${getSquircleCornersPath(157, 36, uniform(14))}")`);
    expect(el.hasAttribute(SQUIRCLE_AUTO_ATTR)).toBe(true);
  });

  it('sets the CSS radius to the squircle radius, so a larger circle can never round the corners', () => {
    const el = surface(157, 36, '14px', PAINTED);
    applySquircle(el);
    // 14px corners would meet on a 36px-tall box, so the squircle shrinks to 36 / 3.2 and keeps straight sides.
    expect(radiusOf(el)).toEqual(['11.25px', '11.25px', '11.25px', '11.25px']);
    expect(priorityOf(el)).toEqual(['important', 'important', 'important', 'important']);
  });

  it('never sets a CSS radius above the resolved squircle radius, per corner', () => {
    const el = surface(300, 120, '0px', PAINTED);
    el.style.borderTopLeftRadius = '40px';
    el.style.borderTopRightRadius = '6px';
    el.style.borderBottomRightRadius = '0px';
    el.style.borderBottomLeftRadius = '12px';
    applySquircle(el);
    expect(radiusOf(el)).toEqual(['37.5px', '6px', '0px', '12px']);
  });

  it('turns a control radius past 40% of its height into a real pill, not a lumpy squircle', () => {
    const el = surface(157, 36, '16px', PAINTED);
    applySquircle(el);
    expect(el.style.getPropertyValue('clip-path')).toBe('');
    expect(radiusOf(el)).toEqual(['9999px', '9999px', '9999px', '9999px']);
    // A re-render that lowers the radius brings the squircle back.
    for (const c of CORNERS) el.style.setProperty(`border-${c}-radius`, '6px');
    applySquircle(el);
    expect(el.style.getPropertyValue('clip-path')).not.toBe('');
  });

  it('redraws a uniform border as a squircle stroke (border-image, !important)', () => {
    const el = surface(157, 36, '14px', BORDERED);
    applySquircle(el);
    const value = el.style.getPropertyValue('border-image');
    expect(el.style.getPropertyPriority('border-image')).toBe('important');
    expect(value.endsWith('1 fill / 1px / 0 stretch')).toBe(true);
    const svg = decodeURIComponent(value);
    const stroke = offsetSvgPath(getSquircleCornersPath(156, 35, uniform(13.5)), 0.5, 0.5);
    expect(svg).toContain(`d="${stroke}"`);
    expect(svg).toContain('stroke="rgba(255, 255, 255, 0.15)"');
    expect(svg).toContain('width="157" height="36"');
  });

  it('leaves non-uniform or invisible borders alone', () => {
    const el = surface(157, 36, '14px', { ...PAINTED, 'border-bottom': '1px solid rgb(255, 255, 255)' });
    applySquircle(el);
    expect(el.style.clipPath.startsWith('path(')).toBe(true);
    expect(el.style.getPropertyValue('border-image')).toBe('');
  });

  it.each([
    { name: 'capsule (radius = half the height)', w: 200, h: 36, radius: '18px' },
    { name: 'circle (radius ≥ half)', w: 56, h: 56, radius: '999px' },
  ])('leaves a $name to CSS — its ends are already exact', ({ w, h, radius }) => {
    const el = surface(w, h, radius, PAINTED);
    expect(applySquircle(el)).toBe(true);
    expect(el.style.getPropertyValue('clip-path')).toBe('');
    expect(radiusOf(el)).toEqual([radius, radius, radius, radius]);
  });

  it('ignores rounded wrappers that paint nothing (nothing to reshape, children could overflow)', () => {
    const el = surface(300, 120, '20px');
    expect(applySquircle(el)).toBe(false);
    expect(el.style.getPropertyValue('clip-path')).toBe('');
    expect(el.hasAttribute(SQUIRCLE_AUTO_ATTR)).toBe(false);
  });

  it('respects the data-squircle-skip opt-out', () => {
    const el = surface(300, 120, '20px', PAINTED);
    el.setAttribute(SQUIRCLE_SKIP_ATTR, '');
    expect(applySquircle(el)).toBe(false);
    expect(el.style.getPropertyValue('clip-path')).toBe('');
    expect(radiusOf(el)).toEqual(['20px', '20px', '20px', '20px']);
  });

  it('draws the capped radius as round arcs, so a native squircle corner cannot paint past the clip', () => {
    const el = surface(84, 32, '10px', PAINTED);
    el.style.setProperty('corner-shape', 'squircle');
    el.style.clipPath = 'path("M 0 0 L 84 0 L 84 32 Z")';
    applySquircle(el);
    expect(el.style.getPropertyValue('corner-shape')).toBe('round');
    el.setAttribute(SQUIRCLE_SKIP_ATTR, '');
    applySquircle(el);
    expect(el.style.getPropertyValue('corner-shape')).toBe('squircle');
  });

  it("keeps a component's own clip, but still caps its radius and fixes its CSS border", () => {
    const el = surface(176, 70, '20px', BORDERED);
    el.style.clipPath = 'path("M 0 0 L 176 0 L 176 70 Z")';
    applySquircle(el);
    expect(el.style.getPropertyValue('clip-path')).toBe('path("M 0 0 L 176 0 L 176 70 Z")');
    expect(radiusOf(el)).toEqual(['20px', '20px', '20px', '20px']);
    expect(el.style.getPropertyValue('border-image')).toContain('data:image/svg+xml');
  });

  it('follows resizes', () => {
    const el = surface(300, 120, '20px', PAINTED);
    applySquircle(el);
    el.dataset.w = '200';
    applySquircle(el);
    expect(el.style.getPropertyValue('clip-path')).toBe(`path("${getSquircleCornersPath(200, 120, uniform(20))}")`);
  });

  it('re-reads its real radius through the override, and adopts a new inline radius', () => {
    const el = surface(300, 120, '20px', PAINTED);
    applySquircle(el);
    applySquircle(el);
    expect(el.style.getPropertyValue('clip-path')).toBe(`path("${getSquircleCornersPath(300, 120, uniform(20))}")`);
    // React re-renders with a new radius, replacing our override.
    for (const c of CORNERS) el.style.setProperty(`border-${c}-radius`, '10px');
    applySquircle(el);
    expect(el.style.getPropertyValue('clip-path')).toBe(`path("${getSquircleCornersPath(300, 120, uniform(10))}")`);
    expect(radiusOf(el)).toEqual(['10px', '10px', '10px', '10px']);
  });

  it('restores everything it changed when released', () => {
    const el = surface(157, 36, '14px', BORDERED);
    applySquircle(el);
    el.setAttribute(SQUIRCLE_SKIP_ATTR, '');
    applySquircle(el);
    expect(el.style.getPropertyValue('clip-path')).toBe('');
    expect(el.style.getPropertyValue('border-image')).toBe('');
    expect(radiusOf(el)).toEqual(['14px', '14px', '14px', '14px']);
    expect(priorityOf(el)).toEqual(['', '', '', '']);
    expect(el.hasAttribute(SQUIRCLE_AUTO_ATTR)).toBe(false);
  });

  it('reshapes the masked ::before sheen ring into a squircle band', () => {
    const el = surface(157, 36, '14px', BORDERED);
    const real = window.getComputedStyle.bind(window);
    const ring = {
      content: '""',
      position: 'absolute',
      paddingTop: '1.5px',
      top: '-1px',
      left: '-1px',
      right: '-1px',
      bottom: '-1px',
      getPropertyValue: (p: string) => (p === 'mask-image' ? 'linear-gradient(rgb(0, 0, 0), rgb(0, 0, 0))' : ''),
    };
    vi.spyOn(window, 'getComputedStyle').mockImplementation((target, pseudo) =>
      pseudo ? (ring as unknown as CSSStyleDeclaration) : real(target)
    );
    applySquircle(el);
    expect(el.hasAttribute('data-squircle-ring')).toBe(true);
    const svg = decodeURIComponent(el.style.getPropertyValue('--squircle-ring'));
    // Insets are measured from the padding edge: 157 − 2·1px border + 2·1px overhang.
    expect(svg).toContain('width="157" height="36"');
    expect(svg).toContain('fill-rule="evenodd"');
    expect(svg).toContain(offsetSvgPath(getSquircleCornersPath(157, 36, uniform(14)), 0, 0));
  });
});

describe('startSquircleRuntime', () => {
  it('injects the ring rule and squircles elements that already exist', () => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] });
    const el = surface(157, 36, '14px', PAINTED);
    const stop = startSquircleRuntime(document.body);
    vi.advanceTimersToNextFrame();
    const styles = [...document.head.getElementsByTagName('style')].map((s) => s.textContent);
    expect(styles).toContain(SQUIRCLE_RING_CSS);
    expect(el.style.clipPath.startsWith('path(')).toBe(true);
    stop();
    expect([...document.head.getElementsByTagName('style')].map((s) => s.textContent)).not.toContain(SQUIRCLE_RING_CSS);
  });

  it('squircles elements added later and reacts to class changes', async () => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] });
    const stop = startSquircleRuntime(document.body);
    vi.advanceTimersToNextFrame();
    const el = surface(300, 120, '20px', PAINTED);
    await drainMicrotasks();
    vi.advanceTimersToNextFrame();
    expect(el.style.getPropertyValue('clip-path')).toBe(`path("${getSquircleCornersPath(300, 120, uniform(20))}")`);
    el.dataset.w = '240';
    el.className = 'selected';
    await drainMicrotasks();
    vi.advanceTimersToNextFrame();
    expect(el.style.getPropertyValue('clip-path')).toBe(`path("${getSquircleCornersPath(240, 120, uniform(20))}")`);
    stop();
  });

  it('settles: its own style writes never re-trigger it (no per-frame loop)', async () => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] });
    const els = [surface(157, 36, '14px', BORDERED), surface(300, 120, '20px', PAINTED)];
    const stop = startSquircleRuntime(document.body);
    vi.advanceTimersToNextFrame();
    await drainMicrotasks();
    const writes: MutationRecord[] = [];
    const watcher = new MutationObserver((records) => writes.push(...records));
    watcher.observe(document.body, { subtree: true, attributes: true });
    for (let frame = 0; frame < 5; frame += 1) {
      vi.advanceTimersToNextFrame();
      await drainMicrotasks();
    }
    watcher.disconnect();
    expect(els).toHaveLength(2);
    expect(els.every((el) => el.style.clipPath.startsWith('path('))).toBe(true);
    expect(writes).toHaveLength(0);
    stop();
  });
});
