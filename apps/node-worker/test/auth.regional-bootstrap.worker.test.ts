import { env } from 'cloudflare:test';
import { beforeAll, describe, expect, it } from 'vitest';
import phase1Sql from '../../../packages/db-d1/migrations/0001_phase1_iam_core.sql?raw';
import phase2Sql from '../../../packages/db-d1/migrations/0002_phase2_universal_trunk.sql?raw';
import phase3Sql from '../../../packages/db-d1/migrations/0003_phase3_pos_wms_regional.sql?raw';
import { invalidateProfileCache, workerApp, type WorkerEnv } from '../src/router.js';
import { applySqlScript } from './test-helpers.js';

describe('Regional Bootstrap & Setup Account Provisioning', () => {
  const testEnv = env as unknown as WorkerEnv;

  beforeAll(async () => {
    await applySqlScript(env.DB, phase1Sql);
    await applySqlScript(env.DB, phase2Sql);
    await applySqlScript(env.DB, phase3Sql);
  });

  it('includes regionPack, currency, commerce and branchCommerceOverrides on /api/auth/bootstrap and provisions accounts dynamically per regionPack', async () => {
    await env.DB.prepare('DELETE FROM fin_accounts').run();
    await env.DB.prepare('DELETE FROM iam_users').run();
    await env.CONFIG_KV.delete('profile:current');
    invalidateProfileCache();

    // 1. Empty state bootstrap (userCount === 0)
    const emptyBootRes = await workerApp.fetch(
      new Request('https://edge.shac.local/api/auth/bootstrap'),
      testEnv,
    );
    expect(emptyBootRes.status).toBe(200);
    const emptyBoot = (await emptyBootRes.json()) as {
      needsSetup: boolean;
      regionPack?: string;
      currency?: { baseCurrency: string; operatingCurrencies: string[] };
      commerce?: {
        taxRates?: unknown[];
        paymentMethods?: unknown[];
        tipping?: { enabled: boolean };
      };
      branchCommerceOverrides?: Record<string, unknown>;
    };
    expect(emptyBoot.needsSetup).toBe(true);
    expect(emptyBoot.regionPack).toBe('ve');
    expect(emptyBoot.currency?.baseCurrency).toBe('USD');
    expect(Array.isArray(emptyBoot.commerce?.taxRates)).toBe(true);
    expect(Array.isArray(emptyBoot.commerce?.paymentMethods)).toBe(true);
    expect(emptyBoot.branchCommerceOverrides).toEqual({});

    // 2. US region setup -> creates ONLY single acc_usd_cash (no acc_ves_pm)
    const usSetupRes = await workerApp.fetch(
      new Request('https://edge.shac.local/api/auth/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          companyName: 'Austin Roasters LLC',
          branchName: 'Downtown Austin',
          editionPreset: 'retail-pos',
          regionPack: 'us',
          adminName: 'Alex Owner',
          email: 'owner@austinroasters.test',
          password: 'StrongPassword!2026',
        }),
      }),
      testEnv,
    );
    expect(usSetupRes.status).toBe(201);

    const usAccounts = await env.DB.prepare(
      'SELECT id, name, currency FROM fin_accounts ORDER BY id ASC',
    ).all<{ id: string; name: string; currency: string }>();
    expect(usAccounts.results).toEqual([
      { id: 'acc_usd_cash', name: 'Caja Principal USD', currency: 'USD' },
    ]);

    // 3. Provisioned bootstrap (userCount > 0) returns US regional commerce config
    const usBootRes = await workerApp.fetch(
      new Request('https://edge.shac.local/api/auth/bootstrap'),
      testEnv,
    );
    expect(usBootRes.status).toBe(200);
    const usBoot = (await usBootRes.json()) as {
      needsSetup: boolean;
      regionPack?: string;
      currency?: { baseCurrency: string; operatingCurrencies: string[] };
      commerce?: {
        tipping?: { enabled: boolean; presetsBps: number[] };
        localization?: { fiscalAdapter: string; allowTaxExemptToggle: boolean };
      };
      branchCommerceOverrides?: Record<string, unknown>;
    };
    expect(usBoot.needsSetup).toBe(false);
    expect(usBoot.regionPack).toBe('us');
    expect(usBoot.currency?.operatingCurrencies).toEqual(['USD']);
    expect(usBoot.commerce?.tipping?.presetsBps).toEqual([1500, 1800, 2000]);
    expect(usBoot.commerce?.localization?.fiscalAdapter).toBe('us_sales_tax');
    expect(usBoot.commerce?.localization?.allowTaxExemptToggle).toBe(true);
    expect(usBoot.branchCommerceOverrides).toEqual({});

    // 4. Reset and verify VE region setup creates acc_usd_cash + acc_ves_pm
    await env.DB.prepare('DELETE FROM fin_accounts').run();
    await env.DB.prepare('DELETE FROM iam_users').run();
    await env.CONFIG_KV.delete('profile:current');
    invalidateProfileCache();

    const veSetupRes = await workerApp.fetch(
      new Request('https://edge.shac.local/api/auth/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          companyName: 'Bodegon Caracas',
          branchName: 'Las Mercedes',
          editionPreset: 'retail-pos',
          regionPack: 've',
          adminName: 'Maria Admin',
          email: 'admin@bodegon.test',
          password: 'StrongPassword!2026',
          initialUsdToLocalRate: 54.5,
        }),
      }),
      testEnv,
    );
    expect(veSetupRes.status).toBe(201);

    const veAccounts = await env.DB.prepare(
      'SELECT id, name, currency FROM fin_accounts ORDER BY id ASC',
    ).all<{ id: string; name: string; currency: string }>();
    expect(veAccounts.results).toEqual([
      { id: 'acc_usd_cash', name: 'Caja Principal USD', currency: 'USD' },
      { id: 'acc_ves_pm', name: 'Pago Móvil / Banco VES', currency: 'VES' },
    ]);
  });
});
