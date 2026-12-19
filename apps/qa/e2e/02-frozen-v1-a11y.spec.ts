import { expect, test } from '@playwright/test';
import { expectWcag22AaPass } from '../helpers/a11y.js';

const hasAuthSession = Boolean(process.env.QA_STORAGE_STATE?.trim());

test.describe('FROZEN v1 Accessibility & ARIA Baseline @frozen', () => {
  test.fixme(
    true,
    'P1 WCAG 2.2 AA (aria-prohibited-attr): div[data-slot="pin-display"] in FROZEN v1 AuthPage.tsx uses aria-label without a permitted role',
  );
  test('Entry auth/shell landmark passes WCAG 2.2 AA', async ({ page }) => {
    await page.goto('/', { waitUntil: 'networkidle' });
    await expect(page.locator('#root')).toBeVisible();
    await expectWcag22AaPass(page);
  });

  test('Authenticated FROZEN v1 POS & Dashboard ARIA check', async ({ page }) => {
    test.skip(!hasAuthSession, 'Requires QA_STORAGE_STATE pointing to an authenticated storageState JSON');

    await page.goto('/pos', { waitUntil: 'networkidle' });
    await expect(page.locator('main')).toBeVisible();
    await expectWcag22AaPass(page);
  });
});
