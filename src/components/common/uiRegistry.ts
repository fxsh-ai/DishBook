/**
 * Identity of shared UI components. Class names are not identity (a hand-built
 * button wrapped in <GlassCard as="button"> carries `.glass-card`), so each
 * shared component stamps `data-ui` on its root and the rendered reuse census
 * (e2e/reuseCensus.spec.ts) trusts only this attribute.
 */
export const UI = {
  button: 'button',
  iconButton: 'icon-button',
  backButton: 'back-button',
  segmentedToggle: 'segmented-toggle',
  glassCard: 'glass-card',
  pressableCard: 'pressable-card',
  inlineButton: 'inline-button',
  container: 'container',
  searchInput: 'search-input',
  input: 'input',
  modal: 'modal',
  modalFooter: 'modal-footer',
  modalFormField: 'modal-form-field',
  modalCallout: 'modal-callout',
  modalScrollList: 'modal-scroll-list',
  accordion: 'accordion',
  emptyState: 'empty-state',
  pageTitle: 'page-title',
  sectionHeader: 'section-header',
  wordmark: 'wordmark',
} as const;

export type UiName = (typeof UI)[keyof typeof UI];

export const uiAttr = (name: UiName, variant?: string) => ({
  'data-ui': name,
  ...(variant ? { 'data-ui-variant': variant } : {}),
});
