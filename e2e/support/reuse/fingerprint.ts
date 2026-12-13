import type { Page } from '@playwright/test';

/**
 * One record per visible candidate element (painted or interactive), taken in the page. Everything the
 * reuse census decides is computed from these records in Node (cluster.ts / detectors.ts), so the logic is
 * unit-testable and the page only measures.
 */
export interface Fingerprint {
  /** Stable within one collection; also written to the element as data-census-id. */
  id: string;
  parentId: string;
  view: string;
  path: string;
  label: string;
  text: string;
  tag: string;
  ui: string | null;
  uiVariant: string | null;
  rawControl: boolean;
  /** Nearest ancestor-or-self data-ui root, and how many DOM levels up it is. */
  ownerUi: string | null;
  ownerDepth: number;
  ownerVariant: string | null;
  ownerRaw: boolean;
  interactive: boolean;
  role: string;
  inputType: string;
  placeholder: string;
  x: number;
  y: number;
  w: number;
  h: number;
  radius: number;
  shape: 'rect' | 'rounded' | 'squircle' | 'capsule' | 'circle';
  bg: string;
  borderW: number;
  borderColor: string;
  outline: 'none' | 'css' | 'svg' | 'ring';
  shadow: string;
  blur: number;
  fontSize: number;
  fontWeight: number;
  letterSpacing: number;
  textTransform: string;
  color: string;
  padX: number;
  padY: number;
  gap: number;
  display: string;
  flexDir: string;
  position: string;
  zIndex: number;
  cursor: string;
  rotatingAnimation: boolean;
  childSig: string;
  childCount: number;
  siblingsSameSig: number;
  /** Inline style attribute minus geometry/motion declarations, for twin detection. */
  styleSig: string;
  parentW: number;
  parentH: number;
}

export interface CollectOptions {
  view: string;
  /** Comma-separated roots the app paints into. */
  scope: string;
  /** Subtrees left out. */
  ignore: string;
  /** Decorative children that do not count as content. */
  decorative: string;
}

/** Runs in the page. Keep the evaluated function self-contained: it is serialised. */
export async function collectFingerprints(page: Page, options: CollectOptions): Promise<Fingerprint[]> {
  return page.evaluate(({ view: viewName, roots, ignore, decorativeSel }) => {
    const alphaOf = (color: string) => {
      const parts = color.match(/rgba?\(([^)]+)\)/)?.[1].split(/[\s,/]+/).filter(Boolean) ?? [];
      return parts.length > 3 ? parseFloat(parts[3]) : 1;
    };
    const normColor = (color: string) => {
      const m = color.match(/rgba?\(([^)]+)\)/);
      if (!m) return color === 'transparent' ? 'rgba(0,0,0,0)' : color;
      const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
      const a = p.length > 3 ? Math.round(p[3] * 100) / 100 : 1;
      return `rgba(${Math.round(p[0])},${Math.round(p[1])},${Math.round(p[2])},${a})`;
    };
    const hash = (s: string) => {
      let h = 0;
      for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
      return (h >>> 0).toString(36);
    };
    const px = (v: string) => parseFloat(v) || 0;
    const round = (n: number, step = 1) => Math.round(n / step) * step;

    let counter = 0;
    const ids = new WeakMap<Element, string>();
    const idOf = (el: Element) => {
      let id = ids.get(el);
      if (!id) {
        id = `c${counter++}`;
        ids.set(el, id);
        el.setAttribute('data-census-id', id);
      }
      return id;
    };

    // A viewport-pinned, click-through, empty element is a paint effect (a cursor glow), not something anyone reuses.
    const paintOnlyLayer = (el: HTMLElement) => {
      if (el.childElementCount > 0 || (el.textContent ?? '').trim()) return false;
      const cs = getComputedStyle(el);
      return cs.position === 'fixed' && cs.pointerEvents === 'none';
    };
    const visible = (el: HTMLElement) => {
      const r = el.getBoundingClientRect();
      if (r.width < 8 || r.height < 8 || r.bottom <= 0 || r.top >= window.innerHeight || r.right <= 0 || r.left >= window.innerWidth) return false;
      for (let n: HTMLElement | null = el; n; n = n.parentElement) {
        const cs = getComputedStyle(n);
        if (cs.visibility === 'hidden' || cs.display === 'none' || parseFloat(cs.opacity) <= 0.05) return false;
      }
      return true;
    };

    const INTERACTIVE_SELECTOR =
      'button, a[href], input, textarea, select, [role="button"], [role="tab"], [role="radio"], [role="switch"], [role="checkbox"], [role="option"], [role="menuitem"], [role="slider"], [tabindex]:not([tabindex="-1"])';
    // A React element with an onClick prop is interactive whatever its tag.
    const hasReactClick = (el: Element) => {
      const key = Object.keys(el).find((k) => k.startsWith('__reactProps'));
      return key ? typeof (el as unknown as Record<string, { onClick?: unknown }>)[key]?.onClick === 'function' : false;
    };
    const ownCursorPointer = (el: Element) => {
      const cs = getComputedStyle(el);
      if (cs.cursor !== 'pointer') return false;
      const parent = el.parentElement;
      return !parent || getComputedStyle(parent).cursor !== 'pointer';
    };
    const paints = (cs: CSSStyleDeclaration) =>
      alphaOf(cs.backgroundColor) > 0.02 ||
      cs.backgroundImage !== 'none' ||
      (['Top', 'Right', 'Bottom', 'Left'] as const).some((side) =>
        px(cs[`border${side}Width`]) > 0 && cs[`border${side}Style`] !== 'none' && alphaOf(cs[`border${side}Color`]) > 0.02) ||
      cs.boxShadow !== 'none' ||
      (cs.backdropFilter && cs.backdropFilter !== 'none') ||
      cs.clipPath.startsWith('path(');

    const classOf = (el: Element) => (typeof (el as HTMLElement).className === 'string' ? (el as HTMLElement).className : '');
    const label = (el: HTMLElement) => {
      const cls = classOf(el).trim().split(/\s+/).filter(Boolean).slice(0, 3).join('.');
      const text = (el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 30);
      return `${el.tagName.toLowerCase()}${cls ? `.${cls}` : ''} "${text}"`;
    };
    const cssPath = (el: HTMLElement) => {
      const parts: string[] = [];
      for (let n: HTMLElement | null = el; n && n !== document.body && parts.length < 5; n = n.parentElement) {
        const cls = classOf(n).trim().split(/\s+/).filter(Boolean)[0];
        parts.unshift(`${n.tagName.toLowerCase()}${cls ? `.${cls}` : ''}`);
      }
      return parts.join(' > ');
    };

    const implicitRole = (el: HTMLElement) => {
      const explicit = el.getAttribute('role');
      if (explicit) return explicit;
      const tag = el.tagName.toLowerCase();
      if (tag === 'button') return 'button';
      if (tag === 'a') return 'link';
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return 'textbox';
      return '';
    };

    const decorative = (el: Element) => el.matches(decorativeSel);
    const kindOfChild = (el: Element, candidates: Set<Element>) => {
      if (el.matches('svg, img, i')) return 'I';
      if (candidates.has(el)) return 'C';
      if ((el.textContent ?? '').trim() !== '' && el.children.length === 0) return 'T';
      return 'X';
    };

    const scope = Array.from(document.querySelectorAll<HTMLElement>(roots)).filter(
      (el) => !el.closest(ignore) && !el.closest('svg') && visible(el) && !paintOnlyLayer(el),
    );

    const candidates = new Set<Element>();
    for (const el of scope) {
      const r = el.getBoundingClientRect();
      if (r.width >= window.innerWidth * 0.9 && r.height >= window.innerHeight * 0.9) continue;
      const interactive = el.matches(INTERACTIVE_SELECTOR) || hasReactClick(el) || ownCursorPointer(el);
      if (interactive || paints(getComputedStyle(el))) candidates.add(el);
    }

    const out: Fingerprint[] = [];
    for (const el of candidates) {
      const h = el as HTMLElement;
      const r = h.getBoundingClientRect();
      const cs = getComputedStyle(h);
      const parent = h.parentElement;
      const pr = parent?.getBoundingClientRect();

      const clip = cs.clipPath;
      let radius = Math.max(...[cs.borderTopLeftRadius, cs.borderTopRightRadius, cs.borderBottomLeftRadius, cs.borderBottomRightRadius].map(px));
      const clipped = clip.startsWith('path(');
      if (clipped) {
        // The drawn corner (after the shape cap), not the CSS radius it replaces: lead-in = radius x (1 + 0.6 smoothing).
        const start = clip.match(/path\("M\s*([\d.]+)/);
        radius = start ? (h.offsetWidth - parseFloat(start[1])) / (1 + 0.6) : Math.max(radius, 6);
      }
      const half = Math.min(r.width, r.height) / 2;
      const cornerShape = (cs as unknown as { cornerShape?: string }).cornerShape ?? 'round';
      const shape =
        radius <= 0.5 ? 'rect'
        : Math.abs(r.width - r.height) <= 2 && radius >= half - 0.5 ? 'circle'
        : radius >= half - 0.5 ? 'capsule'
        : clipped || cornerShape.includes('squircle') ? 'squircle'
        : 'rounded';

      const borderW = Math.max(...[cs.borderTopWidth, cs.borderRightWidth, cs.borderBottomWidth, cs.borderLeftWidth].map(px));
      const cssBorder = borderW > 0 && cs.borderTopStyle !== 'none' && alphaOf(cs.borderTopColor) > 0.02;
      const svgStroke = !!h.querySelector(':scope > svg[data-testid$="border-svg"], :scope > [data-testid$="outline"]');
      const ring = /\b0px 0px 0px \d/.test(cs.boxShadow) && !cssBorder;
      const outline = svgStroke ? 'svg' : cssBorder ? 'css' : ring ? 'ring' : 'none';

      const blurMatch = (cs.backdropFilter || '').match(/blur\(([\d.]+)px\)/);
      const closestUi = h.closest('[data-ui]');
      let ownerDepth = -1;
      if (closestUi) {
        ownerDepth = 0;
        for (let n: Element | null = h; n && n !== closestUi; n = n.parentElement) ownerDepth++;
      }

      const children = Array.from(h.children).filter((c) => !decorative(c) && (visible(c as HTMLElement) || c.matches('svg, img, i')));
      const childSig = children.map((c) => kindOfChild(c, candidates)).join('') || ((h.textContent ?? '').trim() ? 'T' : '');
      const sig = (n: Element) =>
        `${n.tagName}|${Array.from(n.classList).sort().join('.')}|${Array.from(n.children).filter((c) => !decorative(c)).map((c) => kindOfChild(c, candidates)).join('')}`;
      const mySig = sig(h);
      const siblingsSameSig = parent ? Array.from(parent.children).filter((s) => sig(s) === mySig).length : 1;

      const rotatingAnimation = (h.getAnimations?.() ?? []).some((a) =>
        ((a.effect as KeyframeEffect | null)?.getKeyframes?.() ?? []).some((f) => typeof f.transform === 'string' && /rotate/.test(f.transform)));

      const styleSig = (h.getAttribute('style') ?? '')
        .split(';').map((d) => d.trim()).filter(Boolean)
        .filter((d) => !/^(transform|opacity|width|height|top|left|right|bottom|translate|min-|max-|--|will-change)/.test(d))
        .sort().join(';');

      const bg = cs.backgroundImage !== 'none' ? `gradient:${hash(cs.backgroundImage)}` : normColor(cs.backgroundColor);
      out.push({
        id: idOf(h),
        parentId: parent ? idOf(parent) : '',
        view: viewName,
        path: cssPath(h),
        label: label(h),
        text: (h.getAttribute('aria-label') || h.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 60),
        tag: h.tagName.toLowerCase(),
        ui: h.getAttribute('data-ui'),
        uiVariant: h.getAttribute('data-ui-variant'),
        rawControl: h.getAttribute('data-ui-raw-control') === 'true',
        ownerUi: closestUi?.getAttribute('data-ui') ?? null,
        ownerDepth,
        ownerVariant: closestUi?.getAttribute('data-ui-variant') ?? null,
        ownerRaw: closestUi?.getAttribute('data-ui-raw-control') === 'true',
        interactive: h.matches(INTERACTIVE_SELECTOR) || hasReactClick(h) || ownCursorPointer(h),
        role: implicitRole(h),
        inputType: h instanceof HTMLInputElement ? h.type : '',
        placeholder: h.getAttribute('placeholder') ?? '',
        x: round(r.left),
        y: round(r.top),
        w: round(r.width),
        h: round(r.height),
        radius: round(radius, 2),
        shape,
        bg,
        borderW: round(borderW),
        borderColor: normColor(cs.borderTopColor),
        outline,
        shadow: cs.boxShadow === 'none' ? 'none' : hash(cs.boxShadow),
        blur: blurMatch ? round(parseFloat(blurMatch[1])) : 0,
        fontSize: round(px(cs.fontSize)),
        fontWeight: round(parseInt(cs.fontWeight, 10) || 400, 100),
        letterSpacing: Math.round(px(cs.letterSpacing) * 10) / 10,
        textTransform: cs.textTransform,
        color: normColor(cs.color),
        padX: round(px(cs.paddingLeft)),
        padY: round(px(cs.paddingTop)),
        gap: round(px(cs.columnGap) || px(cs.rowGap)),
        display: cs.display,
        flexDir: cs.flexDirection,
        position: cs.position,
        zIndex: parseInt(cs.zIndex, 10) || 0,
        cursor: cs.cursor,
        rotatingAnimation,
        childSig,
        childCount: children.length,
        siblingsSameSig,
        styleSig,
        parentW: pr ? round(pr.width) : 0,
        parentH: pr ? round(pr.height) : 0,
      });
    }
    return out;
  }, {
    view: options.view,
    roots: options.scope.split(',').map((s) => `${s.trim()} *`).join(', '),
    ignore: options.ignore,
    decorativeSel: options.decorative,
  });
}
