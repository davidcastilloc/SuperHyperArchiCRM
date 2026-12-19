import { expect, test } from '@playwright/test';
import { withOfflineMode } from '../helpers/offline.js';

const QA_EMAIL = process.env.QA_EMAIL?.trim() || '';
const QA_PASSWORD = process.env.QA_PASSWORD?.trim() || '';

const SYSTEM_ROUTES = [
  '/',
  '/pos',
  '/kiosk/price-check',
  '/orders',
  '/quotes',
  '/catalog',
  '/wms',
  '/parties',
  '/finance',
  '/spaces',
  '/leases',
  '/automation',
  '/iam-admin',
  '/app-store',
] as const;

test.describe('Full System E2E QA (Authenticated)', () => {
  test.skip(!QA_EMAIL || !QA_PASSWORD, 'Set QA_EMAIL and QA_PASSWORD to run full authenticated E2E QA');

  test('login, traverse all verticals with 0 HTTP 500, verify /automation, Studio, i18n & offline', async ({
    context,
    page,
  }) => {
    test.setTimeout(60_000);
    const pageErrors: string[] = [];
    const serverErrors: string[] = [];

    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('response', (res) => {
      if (res.status() >= 500) {
        serverErrors.push(`${res.status()} ${res.url()}`);
      }
    });

    // 1. Login via UI
    await page.goto('/', { waitUntil: 'networkidle' });
    await page.getByLabel(/correo|email/i).fill(QA_EMAIL);
    await page.getByLabel(/contrase|password/i).fill(QA_PASSWORD);
    await page.getByRole('button', { name: /ingresar|entrar|iniciar|login|sign in/i }).click();
    await expect(page.getByText(/OMNI|Dashboard/i).first()).toBeVisible({ timeout: 15_000 });

    // 2. Traverse all main vertical routes
    for (const route of SYSTEM_ROUTES) {
      await page.goto(route, { waitUntil: 'networkidle' });
      await expect(page.locator('#root')).toBeVisible();
      await expect(page.locator('body')).not.toBeEmpty();

      const hasOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 2,
      );
      expect(hasOverflow, `Horizontal overflow detected on ${route}`).toBe(false);
    }

    // 3. Explicit check: /automation handoffs & proposals render without 500
    await page.goto('/automation', { waitUntil: 'networkidle' });
    await expect(page.locator('[data-slot="concierge-handoffs-panel"]')).toBeVisible();

    // 4. ADR-122 Studio & i18n check on /pos
    await page.goto('/pos', { waitUntil: 'networkidle' });
    const enBtn = page.getByRole('button', { name: 'EN', exact: true });
    const esBtn = page.getByRole('button', { name: 'ES', exact: true });
    if (await enBtn.isVisible().catch(() => false)) {
      await enBtn.click();
      await expect(page.getByPlaceholder(/Search SKU/i)).toBeVisible({ timeout: 5_000 });
      await esBtn.click();
      await expect(page.getByPlaceholder(/Buscar SKU/i)).toBeVisible({ timeout: 5_000 });
    }

    const studioBtn = page.getByRole('button', { name: /Modo Editor|Editor Mode/i }).first();
    if (await studioBtn.isVisible().catch(() => false)) {
      await studioBtn.click();
      await expect(page.getByText(/Publicar|Publish/i).first()).toBeVisible({ timeout: 5_000 });
    }

    // 5. Offline persistence check on /pos
    await withOfflineMode(context, page, async () => {
      await expect(page.locator('#root')).toBeVisible();
    });

    expect(pageErrors, `Uncaught page errors: ${pageErrors.join(' | ')}`).toEqual([]);
    expect(serverErrors, `HTTP >= 500 responses: ${serverErrors.join(' | ')}`).toEqual([]);
  });
});
