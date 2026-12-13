import type { Fingerprint } from './fingerprint';
import { DEFAULT_REUSE_VOCABULARY, type ReuseVocabulary } from './vocabulary';

type Owners = Pick<ReuseVocabulary, 'layoutOwners' | 'layoutContainerVariants'>;

const isLayoutOwner = (ui: string | null, variant: string | null, v: Owners) =>
  !!ui && (v.layoutOwners.includes(ui) || (ui === 'container' && v.layoutContainerVariants.includes(variant ?? '')));

/** Is this element produced by a shared component (and not a GlassCard used as a control)? */
export function isOwned(f: Fingerprint, v: Owners = DEFAULT_REUSE_VOCABULARY): boolean {
  if (f.ui) return !f.rawControl;
  if (f.ownerUi === null || f.ownerRaw) return false;
  if (f.interactive) return f.ownerDepth <= 3 && !isLayoutOwner(f.ownerUi, f.ownerVariant, v);
  return f.ownerDepth <= 2;
}

const INPUT_TYPE_ROLES: Record<string, string> = {
  range: 'slider',
  search: 'searchbox',
  checkbox: 'checkbox',
  radio: 'radio',
  number: 'spinbutton',
  button: 'button',
  submit: 'button',
  reset: 'button',
};

/** Computed ARIA role: `<input>` elements map their type (range -> slider, search -> searchbox, etc.) unless an explicit role overrides it. */
export function computedRole(f: Fingerprint): string {
  if (f.tag === 'input' && f.role === 'textbox' && f.inputType in INPUT_TYPE_ROLES) {
    return INPUT_TYPE_ROLES[f.inputType];
  }
  if (f.tag === 'select' && f.role === 'textbox') return 'combobox';
  return f.role;
}

export const kindOf = (f: Fingerprint) => (f.interactive ? computedRole(f) || 'control' : f.childCount > 0 ? 'surface' : 'chip');

const alpha = (c: string) => parseFloat(c.match(/rgba?\([^)]*?,\s*([\d.]+)\)$/)?.[1] ?? '1');
const rel = (a: number, b: number) => Math.abs(a - b) / (Math.max(a, b) || 1);

/** How different two elements look: 0 is identical; clustering joins pairs at or under the threshold. */
export function distance(a: Fingerprint, b: Fingerprint): number {
  let d = 0;
  if (a.shape !== b.shape) d += 3;
  if (Math.abs(a.radius - b.radius) > 2) d += 2;
  if (rel(a.h, b.h) > 0.12) d += 2;
  const bothWide = a.w >= a.parentW * 0.9 && b.w >= b.parentW * 0.9;
  if (rel(a.w, b.w) > 0.35 && !bothWide) d += 1;
  if (a.bg !== b.bg && !(alpha(a.bg) < 0.03 && alpha(b.bg) < 0.03)) d += 2;
  if (a.outline !== b.outline || a.borderColor !== b.borderColor) d += 1;
  if (Math.abs(a.blur - b.blur) > 2) d += 1;
  if (Math.abs(a.fontSize - b.fontSize) > 1) d += 1;
  if (a.fontWeight !== b.fontWeight) d += 1;
  if (Math.abs(a.padX - b.padX) > 3 || Math.abs(a.padY - b.padY) > 3) d += 1;
  if (a.childSig !== b.childSig) d += 2;
  return d;
}

export const implKey = (f: Fingerprint, v: Owners = DEFAULT_REUSE_VOCABULARY) =>
  isOwned(f, v) ? `${f.ui ?? f.ownerUi}:${f.ui ? f.uiVariant ?? '' : f.ownerVariant ?? ''}` : `raw:${f.tag}`;

export interface Cluster { members: Fingerprint[] }

/** Single-linkage over look-alikes within one kind (union-find). */
export function cluster(all: Fingerprint[], threshold = 3): Cluster[] {
  const seen = new Set<string>();
  const fps = all.filter((f) => {
    const key = `${f.view}|${f.path}|${f.label}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const parent = fps.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const byKind = new Map<string, number[]>();
  fps.forEach((f, i) => byKind.set(kindOf(f), [...(byKind.get(kindOf(f)) ?? []), i]));
  for (const idx of byKind.values()) {
    for (let x = 0; x < idx.length; x++) {
      for (let y = x + 1; y < idx.length; y++) {
        if (distance(fps[idx[x]], fps[idx[y]]) <= threshold) parent[find(idx[x])] = find(idx[y]);
      }
    }
  }
  const groups = new Map<number, Fingerprint[]>();
  fps.forEach((f, i) => groups.set(find(i), [...(groups.get(find(i)) ?? []), f]));
  return [...groups.values()].filter((m) => m.length > 1).map((members) => ({ members }));
}

/**
 * R1 (failure): look-alikes built more than one way, at least one by hand: move the raw ones onto the shared component.
 * R2 (failure): a pattern repeated 3+ times across views with no shared component at all.
 * R3 (warning): one shared component restyled by its callers into visibly different looks.
 */
export interface Verdicts { r1: string[]; r2: string[]; r3: string[] }

const labelsOf = (ms: Fingerprint[]) => [...new Set(ms.map((m) => `${m.view}: ${m.label}`))].slice(0, 6).join(' | ');

export function verdicts(clusters: Cluster[], v: Owners = DEFAULT_REUSE_VOCABULARY): Verdicts {
  const r1: string[] = [];
  const r2: string[] = [];
  const r3: string[] = [];
  const owned = (f: Fingerprint) => isOwned(f, v);
  for (const { members } of clusters) {
    const kind = kindOf(members[0]);
    const impls = new Map<string, number>();
    members.forEach((m) => impls.set(implKey(m, v), (impls.get(implKey(m, v)) ?? 0) + 1));
    const hasRaw = members.some((m) => !owned(m));
    const views = new Set(members.map((m) => m.view));
    if (impls.size >= 2 && hasRaw) {
      const shared = [...impls.entries()].filter(([k]) => !k.startsWith('raw:')).sort((a, b) => b[1] - a[1])[0]?.[0];
      // Raw members lead the list: they are the ones to move onto the shared component.
      const ordered = [...members].sort((a, b) => Number(owned(a)) - Number(owned(b)));
      r1.push(`R1 look-alike ${kind} built ${impls.size} ways: ${[...impls.keys()].join(', ')}; members: ${labelsOf(ordered)}; use ${shared ?? 'a new shared component'}`);
    } else if (!members.some(owned) && members.length >= 3 && (impls.size >= 2 || views.size >= 2)) {
      r2.push(`R2 ${kind} pattern repeated ${members.length}x across ${views.size} view(s) with no shared component: ${labelsOf(members)}`);
    } else if (impls.size === 1 && !hasRaw && members.length >= 2) {
      const sub = cluster(members, 1);
      if (sub.length >= 2 || (sub.length === 1 && sub[0].members.length < members.length)) {
        r3.push(`R3 ${members[0].ui ?? members[0].ownerUi} restyled by callers: ${labelsOf(members)}`);
      }
    }
  }
  return { r1: r1.sort(), r2: r2.sort(), r3: r3.sort() };
}
