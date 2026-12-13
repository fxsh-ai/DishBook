/**
 * What the reuse census treats as a shared component. Shared components mark their root with
 * `data-ui="<name>"` (and `data-ui-variant`), as the kit's uiRegistry does; a GlassCard used as a control
 * marks itself `data-ui-raw-control="true"`. The defaults name the kit's own components; an app adds its
 * own shared components through `reuse` in e2e/app.config.ts.
 */
export interface ReuseVocabulary {
  /** Wrappers that lay content out; they never "own" an interactive descendant. */
  layoutOwners: string[];
  /** `container` variants that are layout wrappers. */
  layoutContainerVariants: string[];
  /** Shared rows/cards; a repeated row under one of these is not hand-built. */
  rowOwners: string[];
  /** Shared inputs; a text input inside one is not raw. */
  inputOwners: string[];
  /** Shared badges: `data-ui` names, and `container` variants. */
  badgeOwners: string[];
  badgeContainerVariants: string[];
  /** Shared icon boxes: `data-ui` names, `container` variants and `data-ui` prefixes. */
  iconBoxOwners: string[];
  iconBoxContainerVariants: string[];
  iconBoxPrefixes: string[];
  /** Shared dividers. */
  dividerOwners: string[];
  /** Shared overlays (modals, docked sheets). */
  overlayOwners: string[];
  /** Selector for shared choice groups; the toggle detector never probes inside one. */
  toggleOwners: string;
  /** Selector for content cards that are not choice groups even when side by side (quiz answers). */
  choiceCardOwners: string;
  /** Selector for shared headings and anything else whose bold small text is not a hand-built header. */
  headerOwners: string;
  /** Subtrees the census skips entirely. */
  ignore: string;
  /** Decorative children (outline SVGs) that do not count as content. */
  decorative: string;
}

export const DEFAULT_REUSE_VOCABULARY: ReuseVocabulary = {
  layoutOwners: ['glass-card', 'modal', 'modal-footer', 'modal-scroll-list', 'modal-form-field', 'accordion', 'page-title', 'empty-state'],
  layoutContainerVariants: ['header', 'glass', 'card', 'panel', 'preview'],
  rowOwners: ['pressable-card', 'modal-scroll-list'],
  inputOwners: ['search-input', 'modal-form-field', 'input', 'text-field'],
  badgeOwners: [],
  badgeContainerVariants: ['badge', 'pill'],
  iconBoxOwners: [],
  iconBoxContainerVariants: ['iconBox', 'circleFab'],
  iconBoxPrefixes: ['icon-button'],
  dividerOwners: [],
  overlayOwners: ['modal'],
  toggleOwners: '[data-ui="segmented-toggle"], [role=tablist][data-ui]',
  choiceCardOwners: '[data-ui="pressable-card"]',
  headerOwners: 'button, a, [role=button], [role=tab], label, [data-ui="page-title"], [data-ui="section-header"], [data-ui="accordion"], [data-ui="segmented-toggle"]',
  ignore: '[data-ui-ignore]',
  decorative: 'svg.superellipse-border-svg, svg[aria-hidden="true"][data-testid$="border-svg"]',
};
