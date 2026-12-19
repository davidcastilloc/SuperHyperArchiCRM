import { expect, test } from '@playwright/test';

test.describe('Read-only Health & Auth Gate', () => {
  test('GET /api/health returns 200 OK and unauth studio blueprint returns 401', async ({ request }) => {
    const healthRes = await request.get('/api/health');
    expect(healthRes.status()).toBe(200);

    const blueprintRes = await request.get('/api/system/studio/blueprint');
    expect(blueprintRes.status()).toBe(401);
  });

  test('SPA boots cleanly with zero uncaught console or page errors', async ({ page }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];

    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const text = msg.text();
        // Ignore expected 401 unauthorized fetch logs prior to login
        if (!text.includes('401')) {
          consoleErrors.push(text);
        }
      }
    });
    page.on('pageerror', (err) => {
      pageErrors.push(err.message);
    });

    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('#root')).toBeVisible();
    await expect(page.locator('body')).not.toBeEmpty();

    expect(pageErrors, `Uncaught page errors: ${pageErrors.join(' | ')}`).toEqual([]);
    expect(consoleErrors, `Console errors: ${consoleErrors.join(' | ')}`).toEqual([]);
  });
});
