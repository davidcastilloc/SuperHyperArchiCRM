import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

const WCAG_22_AA_TAGS = ['wcag2a', 'wcag2aa', 'wcag22aa'] as const;

export interface A11yAuditOptions {
  readonly excludeSelectors?: readonly string[];
  readonly disableRules?: readonly string[];
}

/**
 * Runs a WCAG 2.2 Level AA accessibility scan via @axe-core/playwright
 * and fails with a compact summary if any violations are found.
 */
export async function expectWcag22AaPass(page: Page, options: A11yAuditOptions = {}): Promise<void> {
  let builder = new AxeBuilder({ page }).withTags([...WCAG_22_AA_TAGS]);

  for (const selector of options.excludeSelectors ?? []) {
    builder = builder.exclude(selector);
  }
  if (options.disableRules && options.disableRules.length > 0) {
    builder = builder.disableRules([...options.disableRules]);
  }

  const results = await builder.analyze();
  const summary = results.violations.map((v) => ({
    id: v.id,
    impact: v.impact,
    help: v.help,
    nodes: v.nodes.slice(0, 3).map((n) => n.target.join(' ')),
  }));

  expect(summary, `WCAG 2.2 AA violations detected: ${JSON.stringify(summary)}`).toEqual([]);
}
