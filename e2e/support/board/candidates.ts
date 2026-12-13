import type { Page } from '@playwright/test';
import { within, type AppConfig } from '../appConfig';
import type { Box } from '../visualAudit';

/**
 * Which elements must be boards (a visible fill plus one edge). Decided by role
 * in the layout, never by current styling: an element that should be a board but
 * paints nothing is exactly what this has to find.
 */

export interface BoardCandidate {
  /** Index in the returned list; parentIdx and ancestors refer to it. */
  idx: number;
  label: string;
  path: string;
  testId: string;
  /** Layout box clipped by overflow/clip-path ancestors and the viewport. */
  box: Box;
  /** Unclipped border box: a side where box and rect agree is a real edge of the element. */
  rect: Box;
  /** Product of the element's and all ancestors' opacity. */
  opacity: number;
  /** Rules that selected it: identity, shape, twin, empty. */
  rules: string[];
  /** Nearest candidate ancestor (its board is what this one sits on), or null. */
  parentIdx: number | null;
  ancestors: number[];
  /** Candidates sharing a parent and a child signature, as `parentPath|signature`. */
  twinGroup: string | null;
  bg: string;
  backgroundImage: string;
  backdropFilter: string;
  /** Paints a fill of its own (colour or gradient), whatever it is used for. */
  paintsFill: boolean;
  svgBorder: boolean;
  /** Text and icon boxes inside it, excluded from interior sampling. */
  contentBoxes: Box[];
  /** Corner radius in px (top-left), so sampling stays inside the rounded shape. */
  radius: number;
}

export interface BoardOptOut { label: string; reason: string }

export interface CandidateScan {
  candidates: BoardCandidate[];
  optOuts: BoardOptOut[];
  /** Boxes of fade overlays (empty pointer-transparent gradients); interior sampling skips them and twin comparison leaves covered members out. */
  fadeBoxes: Box[];
}

/** Candidates whose cumulative opacity is below this are mid-fade and left to the motion audit. */
const MIN_STATIC_OPACITY = 0.5;

export async function collectBoardCandidates(page: Page, app: Pick<AppConfig, 'scope' | 'board' | 'shape'>, { minOpacity = MIN_STATIC_OPACITY } = {}): Promise<CandidateScan> {
  const { board } = app;
  return page.evaluate(({ minOp, roots, rootIds, b, strokeClass }) => {
    const IDENTITY_UI = new Set(b.identity);
    const IDENTITY_CLASSES = b.identityClasses;
    const CONTAINER_VARIANTS = new Set(b.containerVariants);
    // Controls and chrome that are laid out like a card but are not boards. Rule 2 skips them.
    const NOT_A_BOARD_UI = new Set(b.notABoard);
    const STROKE = `.${strokeClass}`;
    const hasIdentityClass = (el: Element) => IDENTITY_CLASSES.some((c) => el.classList.contains(c));

    const CONTROL_SELECTOR = 'button, a[href], input, select, textarea, [role="button"], [role="tab"], [role="switch"], [role="checkbox"]';

    const alphaOf = (color: string) => {
      const parts = color.match(/rgba?\(([^)]+)\)/)?.[1].split(/[\s,/]+/).filter(Boolean) ?? [];
      return parts.length > 3 ? parseFloat(parts[3]) : 1;
    };
    const classText = (el: Element) => (typeof el.className === 'string' ? el.className : '').trim();
    const label = (el: HTMLElement) => {
      const cls = classText(el).split(/\s+/).filter(Boolean).slice(0, 3).join('.');
      const text = (el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 30);
      return `${el.tagName.toLowerCase()}${cls ? `.${cls}` : ''} "${text}"`;
    };
    const pathOf = (el: Element) => {
      const parts: string[] = [];
      for (let n: Element | null = el; n && !rootIds.includes(n.id) && n !== document.body && parts.length < 5; n = n.parentElement) {
        const idx = n.parentElement ? Array.from(n.parentElement.children).indexOf(n) : 0;
        const stem = classText(n).split(/\s+/)[0] ?? '';
        parts.unshift(`${n.tagName.toLowerCase()}${stem ? `.${stem}` : ''}:${idx}`);
      }
      return parts.join('>');
    };
    const hasText = (el: Element) => Array.from(el.childNodes).some((n) => n.nodeType === 3 && (n.textContent ?? '').trim());
    // A boxless GlassCard shares the class of a boxed one but is a different thing by design, so it is never its twin.
    const sigOf = (el: Element) =>
      `${el.tagName}|${classText(el).split(/\s+/)[0] ?? ''}${el.hasAttribute(b.boxlessAttr) ? '|boxless' : ''}|${Array.from(el.children).map((c) => c.tagName).join(',')}`;

    interface Info {
      el: HTMLElement; cs: CSSStyleDeclaration;
      box: { x: number; y: number; w: number; h: number }; rect: { x: number; y: number; w: number; h: number };
      opacity: number;
    }
    const optOuts: { label: string; reason: string }[] = [];
    const infoOf = new Map<Element, Info | null>();

    const infoFor = (el: HTMLElement): Info | null => {
      if (infoOf.has(el)) return infoOf.get(el) ?? null;
      let result: Info | null = null;
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      if (cs.visibility === 'visible' && cs.display !== 'contents' && cs.display !== 'none' && r.width > 0 && r.height > 0) {
        let { left, top, right, bottom } = r;
        let opacity = parseFloat(cs.opacity);
        for (let anc = el.parentElement; anc && anc !== document.documentElement; anc = anc.parentElement) {
          const acs = getComputedStyle(anc);
          opacity *= parseFloat(acs.opacity);
          if (acs.overflowX !== 'visible' || acs.overflowY !== 'visible' || acs.clipPath !== 'none') {
            const ar = anc.getBoundingClientRect();
            left = Math.max(left, ar.left); top = Math.max(top, ar.top);
            right = Math.min(right, ar.right); bottom = Math.min(bottom, ar.bottom);
          }
        }
        left = Math.max(left, 0); top = Math.max(top, 0);
        right = Math.min(right, window.innerWidth); bottom = Math.min(bottom, window.innerHeight);
        if (right - left >= 16 && bottom - top >= 16 && opacity >= minOp) {
          result = {
            el, cs, opacity,
            box: { x: left, y: top, w: right - left, h: bottom - top },
            rect: { x: r.left, y: r.top, w: r.width, h: r.height },
          };
        }
      }
      infoOf.set(el, result);
      return result;
    };

    const iconOrText = (el: Element) => hasText(el) || (el.matches('svg, img') && el.getBoundingClientRect().width > 0);
    const countContent = (el: Element) => {
      let n = 0;
      for (const d of Array.from(el.querySelectorAll('*'))) {
        if (d.closest('[aria-hidden="true"]') && d.closest(STROKE)) continue;
        if (iconOrText(d)) n += 1;
        if (n >= 2) break;
      }
      return n;
    };

    const isIdentityBoard = (el: Element) => {
      const ui = el.getAttribute('data-ui');
      return !el.hasAttribute(b.boxlessAttr) && (hasIdentityClass(el) || (!!ui && IDENTITY_UI.has(ui)));
    };
    // A grouped list is one board cut into rows by separators (role="separator"); its rows are segments of that
    // board, not boards of their own. Their rounding only shapes a hover/press highlight. A row without a
    // separator sibling, or a separated row on a surface that is not itself a board, is still judged by shape.
    const isGroupedListRow = (el: HTMLElement) => {
      const parent = el.parentElement;
      if (!parent || !isIdentityBoard(parent)) return false;
      return Array.from(parent.children).some((c) => c !== el && c.getAttribute('role') === 'separator');
    };

    // A list of boards: the boards it holds cover at least half of the area its content occupies (a collapsed
    // drawer slab around its preview cards and their labels). Those boards are judged one by one; the region around
    // them is not one more board. Content is the boards plus every element carrying its own text, so room the region
    // reserves below a short list does not count against it, while a card whose own text and controls dominate is
    // still judged by shape.
    const isBoardList = (el: HTMLElement, box: { w: number; h: number }) => {
      const boards = Array.from(el.querySelectorAll<HTMLElement>('*')).filter((d) => isIdentityBoard(d));
      const outermost = boards.filter((d) => !boards.some((o) => o !== d && o.contains(d)));
      if (outermost.length === 0) return false;
      const rectOf = (d: Element) => d.getBoundingClientRect();
      const area = outermost.reduce((sum, d) => sum + rectOf(d).width * rectOf(d).height, 0);
      const texts = Array.from(el.querySelectorAll<HTMLElement>('*')).filter((d) =>
        !outermost.some((o) => o.contains(d)) &&
        Array.from(d.childNodes).some((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim() !== ''));
      const rects = [...outermost, ...texts].map(rectOf).filter((r) => r.width > 0 && r.height > 0);
      const content = rects.length
        ? (Math.max(...rects.map((r) => r.right)) - Math.min(...rects.map((r) => r.left))) *
          (Math.max(...rects.map((r) => r.bottom)) - Math.min(...rects.map((r) => r.top)))
        : box.w * box.h;
      return area >= 0.5 * Math.min(content, box.w * box.h);
    };

    const rulesFor = (info: Info): string[] => {
      const { el, cs, box } = info;
      const rules: string[] = [];
      const ui = el.getAttribute('data-ui');
      const variant = el.getAttribute('data-ui-variant');
      // A GlassCard rendered with no fill and no blur is a layout wrapper (GlassCard marks it boxless), so its
      // identity does not make it a board; it is still collected by shape, twin and empty like any other element.
      if (
        !el.hasAttribute(b.boxlessAttr) && (
          (ui && IDENTITY_UI.has(ui)) ||
          (ui === 'container' && variant && CONTAINER_VARIANTS.has(variant)) ||
          hasIdentityClass(el))
      ) rules.push('identity');

      const radius = parseFloat(cs.borderTopLeftRadius) || 0;
      if (
        !(ui && NOT_A_BOARD_UI.has(ui)) &&
        !isGroupedListRow(el) &&
        !isBoardList(el, info.rect) &&
        box.w >= 120 && box.h >= 40 &&
        (radius >= 8 || cs.clipPath.startsWith('path(')) &&
        countContent(el) >= 2
      ) rules.push('shape');

      const words = (el.textContent ?? '').trim().split(/\s+/).filter(Boolean).length;
      const centred = cs.textAlign === 'center' || cs.justifyContent === 'center' || cs.alignItems === 'center';
      // A placeholder's icon is decorative. An icon that is the face of a control (a "+" button, a toggle's tab
      // icons) makes the region an action header or a control row, which carries its own board where it needs one.
      const decorativeIcon = Array.from(el.querySelectorAll('svg, img')).some((icon) => {
        const control = icon.closest(CONTROL_SELECTOR);
        return !control || control === el || !el.contains(control);
      });
      if (
        ui === 'empty-state' ||
        (box.w >= 200 && box.h >= 80 && words >= 1 && words <= 6 && centred && decorativeIcon && el.querySelectorAll('*').length <= 12)
      ) rules.push('empty');
      return rules;
    };

    const all = Array.from(document.querySelectorAll<HTMLElement>(roots));
    const chosen = new Map<HTMLElement, { info: Info; rules: Set<string>; twinGroup: string | null }>();
    const consider = (el: HTMLElement, rule: string | null, group: string | null) => {
      const info = infoFor(el);
      if (!info) return false;
      const rules = rule ? [rule] : rulesFor(info);
      if (rules.length === 0) return false;
      const entry = chosen.get(el) ?? { info, rules: new Set<string>(), twinGroup: null };
      rules.forEach((r) => entry.rules.add(r));
      if (group) entry.twinGroup = group;
      chosen.set(el, entry);
      return true;
    };

    const excluded = (info: Info) => {
      const { el, box } = info;
      // The page layer and full-screen scrims cover the viewport; they are not cards.
      if (box.w >= window.innerWidth * 0.9 && box.h >= window.innerHeight * 0.9) return true;
      // The toggle itself is the board; its tab buttons are not.
      const toggle = el.closest(b.toggle);
      if (toggle && toggle !== el) return true;
      // Opt-out markers are reported, never honoured: whether an element is a board follows from its layout role.
      const optOut = el.closest(`[${b.optOutAttr}]`);
      if (optOut && !optOuts.some((o) => o.label === label(optOut as HTMLElement))) {
        optOuts.push({ label: label(optOut as HTMLElement), reason: optOut.getAttribute(b.optOutAttr) ?? '' });
      }
      if (info.cs.pointerEvents !== 'none') {
        const cx = Math.min(Math.max(box.x + box.w / 2, 0), window.innerWidth - 1);
        const cy = Math.min(Math.max(box.y + box.h / 2, 0), window.innerHeight - 1);
        const hit = document.elementFromPoint(cx, cy);
        if (hit && !(el.contains(hit) || hit.contains(el))) return true;
      }
      return false;
    };

    for (const el of all) {
      if (el.closest('[aria-hidden="true"]') && el.closest(STROKE)) continue;
      const info = infoFor(el);
      if (info && !excluded(info)) consider(el, null, null);
    }

    // Rule 3: twins. Siblings with one signature are one kind of thing; if any is a board, all are.
    const parents = new Set<Element>();
    for (const el of all) if (el.parentElement) parents.add(el.parentElement);
    for (const parent of parents) {
      const groups = new Map<string, HTMLElement[]>();
      for (const child of Array.from(parent.children) as HTMLElement[]) {
        if (!(child instanceof HTMLElement)) continue;
        const list = groups.get(sigOf(child)) ?? [];
        list.push(child);
        groups.set(sigOf(child), list);
      }
      for (const [sig, members] of groups) {
        if (members.length < 2) continue;
        // Twins are compared at the shallowest depth where any of them is a board, so a plain
        // motion wrapper around a card does not hide a twin that lost its card.
        const chain = (m: HTMLElement) => {
          const out: HTMLElement[] = [m];
          while (out.length < 4) {
            const next = out[out.length - 1].firstElementChild;
            if (!(next instanceof HTMLElement)) break;
            out.push(next);
          }
          return out;
        };
        const chains = members.map(chain);
        let depth = -1;
        for (let d = 0; d < 4 && depth < 0; d++) {
          if (chains.some((c) => c[d] && chosen.has(c[d]))) depth = d;
        }
        if (depth < 0) continue;
        // Plain wrappers share a signature whatever they wrap, so members are twins only when every level down to
        // the compared depth matches a board's chain: a card that lost its fill keeps its tag, class and children.
        const chainSig = (c: HTMLElement[]) => (c.length > depth ? c.slice(0, depth + 1).map(sigOf).join('>') : null);
        const boardSigs = new Set(chains.filter((c) => c[depth] && chosen.has(c[depth])).map(chainSig));
        const group = `${pathOf(parent)}|${sig}`;
        for (const c of chains) {
          if (!boardSigs.has(chainSig(c))) continue;
          const target = c[depth];
          if (!target) continue;
          const info = infoFor(target);
          if (!info || excluded(info)) continue;
          if (info.box.w < 40 || info.box.h < 24) continue;
          consider(target, 'twin', group);
          const entry = chosen.get(target);
          if (entry) entry.twinGroup = group;
        }
      }
    }

    // Ancestry between candidates.
    const ordered = Array.from(chosen.keys()).sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
    const indexOf = new Map<HTMLElement, number>(ordered.map((el, i) => [el, i]));
    const parentOf = (el: HTMLElement) => {
      for (let n = el.parentElement; n; n = n.parentElement) if (indexOf.has(n)) return indexOf.get(n) as number;
      return null;
    };

    const contentBoxesOf = (el: HTMLElement) => {
      const boxes: { x: number; y: number; w: number; h: number }[] = [];
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        if (!(n.textContent ?? '').trim()) continue;
        const range = document.createRange();
        range.selectNodeContents(n);
        for (const r of Array.from(range.getClientRects())) {
          if (r.width > 0 && r.height > 0) boxes.push({ x: r.left - 1, y: r.top - 1, w: r.width + 2, h: r.height + 2 });
        }
      }
      for (const icon of Array.from(el.querySelectorAll('svg, img'))) {
        if (icon.closest(STROKE)) continue;
        const r = icon.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) boxes.push({ x: r.left - 1, y: r.top - 1, w: r.width + 2, h: r.height + 2 });
      }
      return boxes;
    };

    const candidates = ordered.map((el, idx) => {
      const { info, rules, twinGroup } = chosen.get(el) as { info: Info; rules: Set<string>; twinGroup: string | null };
      const ancestors: number[] = [];
      for (let p = parentOf(el); p !== null; p = parentOf(ordered[p])) ancestors.push(p);
      const cs = info.cs;
      return {
        idx,
        label: label(el),
        path: pathOf(el),
        testId: el.getAttribute('data-testid') ?? '',
        box: info.box,
        rect: info.rect,
        opacity: info.opacity,
        rules: Array.from(rules),
        parentIdx: ancestors.length ? ancestors[0] : null,
        ancestors,
        twinGroup,
        bg: cs.backgroundColor,
        backgroundImage: cs.backgroundImage,
        backdropFilter: cs.backdropFilter,
        paintsFill: alphaOf(cs.backgroundColor) > 0.02 || cs.backgroundImage !== 'none',
        svgBorder: Array.from(el.children).some((c) => c.classList.contains(strokeClass)),
        contentBoxes: contentBoxesOf(el),
        radius: parseFloat(cs.borderTopLeftRadius) || 0,
      };
    });

    // A rule-2-only candidate stacked exactly on an identity candidate is the same board, not a second one.
    const near = (a: { x: number; y: number; w: number; h: number }, b: typeof a) =>
      Math.abs(a.x - b.x) <= 3 && Math.abs(a.y - b.y) <= 3 && Math.abs(a.w - b.w) <= 6 && Math.abs(a.h - b.h) <= 6;
    const kept = candidates.filter((c) => {
      if (c.rules.length !== 1 || c.rules[0] !== 'shape') return true;
      return !candidates.some((o) => o !== c && o.rules.includes('identity') && near(o.box, c.box) &&
        (o.ancestors.includes(c.idx) || c.ancestors.includes(o.idx)));
    });
    const remap = new Map(kept.map((c, i) => [c.idx, i]));
    const reindexed = kept.map((c, i) => {
      const ancestors = c.ancestors.filter((a) => remap.has(a)).map((a) => remap.get(a) as number);
      return { ...c, idx: i, ancestors, parentIdx: ancestors.length ? ancestors[0] : null };
    });

    // Fade overlays by role: empty, pointer-transparent, absolutely placed gradients with no edge (the collapsed-list
    // fade and the scroll-edge fades). They darken whatever sits under them, so sampling skips their area.
    const fadeBoxes = Array.from(document.querySelectorAll<HTMLElement>(roots))
      .filter((f) => {
        const cs = getComputedStyle(f);
        return cs.pointerEvents === 'none' && (cs.position === 'absolute' || cs.position === 'fixed') && /linear-gradient/.test(cs.backgroundImage) &&
          cs.display !== 'none' && cs.visibility === 'visible' && parseFloat(cs.opacity) > 0.05 && !(f.textContent ?? '').trim() && f.children.length === 0 &&
          !(parseFloat(cs.borderTopWidth) > 0);
      })
      .map((f) => { const r = f.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; })
      .filter((b) => b.w > 0 && b.h > 0 && b.h < 200);

    return { candidates: reindexed, optOuts, fadeBoxes };
  }, {
    minOp: minOpacity,
    roots: within(app.scope),
    rootIds: app.scope.split(',').map((s) => s.trim()).filter((s) => s.startsWith('#')).map((s) => s.slice(1)),
    b: { ...board, sources: [] },
    strokeClass: app.shape.strokeClass,
  });
}
