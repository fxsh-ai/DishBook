import type { Page } from '@playwright/test';
import type { Fingerprint } from './fingerprint';
import { isOwned } from './cluster';
import type { ReuseVocabulary } from './vocabulary';

export type Detector = 'raw-control' | 'list-row' | 'input' | 'badge' | 'icon-box' | 'divider' | 'header' | 'overlay' | 'spinner' | 'style-twin' | 'toggle';

export interface Finding { detector: Detector; message: string }

const paintsSurface = (f: Fingerprint) => !f.bg.endsWith(',0)') || f.outline !== 'none' || f.shadow !== 'none' || f.blur > 0 || f.shape === 'squircle';
const is = (names: string[], ...values: (string | null)[]) => values.some((x) => !!x && names.includes(x));
const containerVariant = (f: Fingerprint, variants: string[]) =>
  (f.ui === 'container' && variants.includes(f.uiVariant ?? '')) || (f.ownerUi === 'container' && variants.includes(f.ownerVariant ?? ''));

export function detectRawControls(fps: Fingerprint[], v: ReuseVocabulary): Finding[] {
  return fps
    .filter((f) => f.interactive && f.role !== 'textbox' && paintsSurface(f) && !isOwned(f, v))
    .map((f) => ({ detector: 'raw-control', message: `interactive element paints its own surface; use a shared button/toggle: ${f.view}: ${f.label}` }));
}

export function detectRows(fps: Fingerprint[], v: ReuseVocabulary): Finding[] {
  const byParent = new Map<string, Fingerprint[]>();
  for (const f of fps) byParent.set(f.parentId, [...(byParent.get(f.parentId) ?? []), f]);
  const out: Finding[] = [];
  for (const kids of byParent.values()) {
    const groups = new Map<string, Fingerprint[]>();
    for (const k of kids) {
      if (k.h < 32 || k.w < k.parentW * 0.7) continue;
      const key = `${k.tag}|${k.label.split(' "')[0]}|${k.childSig}`;
      groups.set(key, [...(groups.get(key) ?? []), k]);
    }
    for (const rows of groups.values()) {
      if (rows.length < 3 || rows.some((r) => is(v.rowOwners, r.ui, r.ownerUi) || (r.ui === 'container' && r.uiVariant === 'card'))) continue;
      out.push({ detector: 'list-row', message: `hand-built list row x${rows.length}; use a shared row/card: ${rows[0].view}: ${rows[0].label}` });
    }
  }
  return out;
}

export function detectInputs(fps: Fingerprint[], v: ReuseVocabulary): Finding[] {
  return fps
    .filter((f) => ['input', 'textarea', 'select'].includes(f.tag) && !['hidden', 'checkbox', 'radio', 'range', 'file'].includes(f.inputType))
    .filter((f) => !is(v.inputOwners, f.ui, f.ownerUi))
    .map((f) => ({ detector: 'input', message: `raw <${f.tag}> "${f.placeholder}"; use the shared input: ${f.view}: ${f.label}` }));
}

export function detectBadges(fps: Fingerprint[], v: ReuseVocabulary): Finding[] {
  return fps
    .filter((f) => !f.interactive && f.h <= 28 && f.childSig === 'T' && paintsSurface(f) && (f.shape === 'capsule' || f.radius >= f.h / 3))
    .filter((f) => !containerVariant(f, v.badgeContainerVariants) && !is(v.badgeOwners, f.ui, f.ownerUi))
    .map((f) => ({ detector: 'badge', message: `hand-built badge "${f.text}": ${f.view}: ${f.label}` }));
}

export function detectIconBoxes(fps: Fingerprint[], v: ReuseVocabulary): Finding[] {
  // The root of a shared control painting its own icon is that component, not a hand-built box.
  const sharedControlRoot = (f: Fingerprint) => !!f.ui && !f.rawControl && f.interactive;
  return fps
    .filter((f) => paintsSurface(f) && Math.abs(f.w - f.h) <= 2 && f.w <= 56 && f.childSig === 'I' && !sharedControlRoot(f))
    .filter((f) => !containerVariant(f, v.iconBoxContainerVariants) && !is(v.iconBoxOwners, f.ui) && !v.iconBoxPrefixes.some((p) => (f.ui ?? f.ownerUi ?? '').startsWith(p)))
    .map((f) => ({ detector: 'icon-box', message: `hand-built icon box: ${f.view}: ${f.label}` }));
}

export function detectDividers(fps: Fingerprint[], v: ReuseVocabulary): Finding[] {
  return fps
    .filter((f) => !f.interactive && (f.h <= 2 || f.w <= 2) && f.childCount === 0 && (f.h <= 2 ? f.w >= f.parentW * 0.5 : f.h >= f.parentH * 0.5))
    .filter((f) => !is(v.dividerOwners, f.ui, f.ownerUi))
    .map((f) => ({ detector: 'divider', message: `hand-built divider; use the shared divider or a hairline token: ${f.view}: ${f.label}` }));
}

export function detectOverlays(fps: Fingerprint[], vw: number, vh: number, v: ReuseVocabulary): Finding[] {
  return fps
    .filter((f) => f.position === 'fixed' && f.zIndex >= 10 && (f.w >= vw * 0.4 || f.h >= vh * 0.4) && paintsSurface(f))
    .filter((f) => !is(v.overlayOwners, f.ui, f.ownerUi))
    .map((f) => ({ detector: 'overlay', message: `hand-built overlay: ${f.view}: ${f.label}` }));
}

export function detectSpinners(fps: Fingerprint[]): Finding[] {
  return fps
    .filter((f) => f.rotatingAnimation && !f.ui && !f.ownerUi?.includes('spinner'))
    .map((f) => ({ detector: 'spinner', message: `rotating loader has no shared spinner component: ${f.view}: ${f.label}` }));
}

export function detectStyleTwins(fps: Fingerprint[], v: ReuseVocabulary): Finding[] {
  const bySig = new Map<string, Fingerprint[]>();
  for (const f of fps) {
    if (isOwned(f, v) || f.styleSig.split(';').filter(Boolean).length < 4) continue;
    bySig.set(f.styleSig, [...(bySig.get(f.styleSig) ?? []), f]);
  }
  return [...bySig.values()]
    .filter((g) => new Set(g.map((m) => `${m.view}|${m.path}`)).size >= 2)
    .map((g) => ({ detector: 'style-twin', message: `copy-pasted inline style on ${g.slice(0, 3).map((m) => `${m.view}: ${m.label}`).join(' and ')}` }));
}

/** Repeated bold small headings with identical typography that do not come from a shared header. */
export async function detectHeaders(page: Page, view: string, scope: string, owners: string): Promise<Finding[]> {
  const sigs = await page.evaluate(({ roots, ownerSel }) => {
    const out: Record<string, string[]> = {};
    for (const el of Array.from(document.querySelectorAll<HTMLElement>(roots))) {
      if (el.children.length > 0 || !el.textContent?.trim()) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 8 || r.height < 8 || r.bottom <= 0 || r.top >= innerHeight) continue;
      const cs = getComputedStyle(el);
      const size = parseFloat(cs.fontSize);
      if (parseInt(cs.fontWeight, 10) < 600 || size < 11 || size > 17 || cs.visibility === 'hidden') continue;
      if (cs.textTransform !== 'uppercase' && (cs.letterSpacing === 'normal' || parseFloat(cs.letterSpacing) === 0)) continue;
      if (!/[A-Za-z]{3}/.test(el.textContent ?? '')) continue;
      if (el.closest(ownerSel)) continue;
      if (!el.nextElementSibling && !el.parentElement?.nextElementSibling) continue;
      const sig = `${Math.round(size)}px/${cs.fontWeight}/${cs.letterSpacing}/${cs.textTransform}/${cs.color}`;
      (out[sig] ??= []).push((el.textContent ?? '').trim().slice(0, 24));
    }
    return out;
  }, { roots: scope.split(',').map((s) => `${s.trim()} *`).join(', '), ownerSel: owners });
  return Object.entries(sigs)
    .filter(([, t]) => t.length >= 2)
    .map(([sig, t]) => ({ detector: 'header' as const, message: `hand-built section header typography ${sig} x${t.length} (${t.slice(0, 3).join(', ')}); use a shared header: ${view}` }));
}

export function runStructuralDetectors(fps: Fingerprint[], vw: number, vh: number, v: ReuseVocabulary): Finding[] {
  return [
    ...detectRawControls(fps, v), ...detectRows(fps, v), ...detectInputs(fps, v), ...detectBadges(fps, v),
    ...detectIconBoxes(fps, v), ...detectDividers(fps, v), ...detectOverlays(fps, vw, vh, v),
    ...detectSpinners(fps), ...detectStyleTwins(fps, v),
  ];
}
