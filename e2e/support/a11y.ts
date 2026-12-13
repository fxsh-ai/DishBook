import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

export interface A11yOptions {
  /** Axe rule ids to skip, e.g. ['color-contrast']. Document why at the call site. */
  disableRules?: string[];
  /** CSS selectors to leave out of the scan. */
  exclude?: string[];
  /** Restrict the scan to these selectors. */
  include?: string[];
  /** Axe tags to run. Defaults to WCAG 2.0/2.1/2.2 A and AA. */
  tags?: string[];
}

const DEFAULT_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/** Fails the test listing every axe violation (rule id, impact, offending nodes) on the page. */
export async function expectNoA11yViolations(page: Page, options: A11yOptions = {}): Promise<void> {
  // Contrast is judged on the settled page: wait out entrance fades (finite animations only, so spinners don't block).
  await page.waitForFunction(() =>
    document.getAnimations().every((a) => a.playState !== 'running' || a.effect?.getComputedTiming().endTime === Infinity),
  );
  let builder = new AxeBuilder({ page }).withTags(options.tags ?? DEFAULT_TAGS);
  if (options.disableRules?.length) builder = builder.disableRules(options.disableRules);
  for (const selector of options.include ?? []) builder = builder.include(selector);
  for (const selector of options.exclude ?? []) builder = builder.exclude(selector);
  const { violations } = await builder.analyze();
  const report = violations.map(
    (v) => `${v.id} (${v.impact ?? 'unknown'}): ${v.help}\n${v.nodes.map((n) => `  ${n.target.join(' ')}`).join('\n')}`,
  );
  expect(violations, report.join('\n')).toEqual([]);
}
