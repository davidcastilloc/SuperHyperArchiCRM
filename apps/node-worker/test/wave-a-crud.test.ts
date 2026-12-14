import { env } from 'cloudflare:test';
import { generateEd25519KeyPair, signJwtEdDsa } from '@shac/kernel';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import sql0001 from '../../../packages/db-d1/migrations/0001_phase1_iam_core.sql?raw';
import sql0002 from '../../../packages/db-d1/migrations/0002_phase2_universal_trunk.sql?raw';
import sql0003 from '../../../packages/db-d1/migrations/0003_phase3_pos_wms_regional.sql?raw';
import sql0004 from '../../../packages/db-d1/migrations/0004_phase6_spaces_leases.sql?raw';
import sql0005 from '../../../packages/db-d1/migrations/0005_phase7_services_cases_finance_portal.sql?raw';
import sql0006 from '../../../packages/db-d1/migrations/0006_phase8_physical_iot.sql?raw';
import sql0007 from '../../../packages/db-d1/migrations/0007_hardening_outbox_and_audit.sql?raw';
import sql0008 from '../../../packages/db-d1/migrations/0008_hash_chain_audit_and_cf_indexes.sql?raw';
import sql0009 from '../../../packages/db-d1/migrations/0009_ai_agent_platform.sql?raw';
import { invalidateProfileCache, workerApp, type WorkerEnv } from '../src/router.js';
import { applySqlScript, makeProfile, seedTenantsAndOrgs } from './test-helpers.js';

describe('Wave A Worker CRUD & Endpoints (Categories, Promos, Quotes Lines, Finance AR/AP)', () => {
  let publicKeyJwkJson = '';
  let adminToken = '';

  const req = (path: string, init: RequestInit = {}) =>
    workerApp.fetch(
      new Request(`https://shac.test${path}`, {
        ...init,
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json',
          ...(init.headers ?? {}),
        },
      }),
      { ...env, JWT_PUBLIC_KEY_JWK: publicKeyJwkJson } as unknown as WorkerEnv,
    );

  beforeAll(async () => {
    for (const sql of [sql0001, sql0002, sql0003, sql0004, sql0005, sql0006, sql0007, sql0008, sql0009]) {
      await applySqlScript(env.DB, sql);
    }
    await seedTenantsAndOrgs(env.DB);
    const keys = await generateEd25519KeyPair();
    publicKeyJwkJson = JSON.stringify(keys.publicKeyJwk);
    adminToken = await signJwtEdDsa(
      { sub: 'usr_admin_1', tenantId: 'ten_1', orgId: 'org_1', orgPath: '/org_1', actorType: 'staff', perms: ['*'] },
      keys.privateKeyJwk,
      600,
    );
  });

  beforeEach(async () => {
    invalidateProfileCache();
    await env.CONFIG_KV.put('profile:current', JSON.stringify(makeProfile(['core', 'iam', 'customers', 'catalog', 'pos', 'wms', 'finance'])));
  });

  it('supports Categories & Promotions PATCH/DELETE lifecycle', async () => {
    const createCat = await req('/api/catalog/categories', {
      method: 'POST',
      body: JSON.stringify({ kind: 'product_category', code: 'TEST-CAT', name: 'Original Cat' }),
    });
    expect(createCat.status).toBe(201);
    const cat = (await createCat.json()) as { id: string };

    const patchCat = await req(`/api/catalog/categories/${cat.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ name: 'Edited Cat', isActive: false }),
    });
    expect(patchCat.status).toBe(200);

    const delCat = await req(`/api/catalog/categories/${cat.id}`, { method: 'DELETE' });
    expect(delCat.status).toBe(200);

    const listCats = (await (await req('/api/catalog/categories')).json()) as { items: Array<{ id: string }> };
    expect(listCats.items.some((c) => c.id === cat.id)).toBe(false);

    const createPromo = await req('/api/catalog/promotions', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Promo Fija',
        couponCode: 'FIXED5',
        discountType: 'fixed',
        discountBps: 0,
        discountFixedMinor: 500,
        minPurchaseMinor: 2000,
        scopeKind: 'category',
        scopeValue: 'TEST-CAT',
        maxUses: 50,
      }),
    });
    expect(createPromo.status).toBe(201);
    const promo = (await createPromo.json()) as { id: string };

    const patchPromo = await req(`/api/catalog/promotions/${promo.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ isActive: false, name: 'Promo Fija Pausada' }),
    });
    expect(patchPromo.status).toBe(200);

    const delPromo = await req(`/api/catalog/promotions/${promo.id}`, { method: 'DELETE' });
    expect(delPromo.status).toBe(200);
  });

  it('creates multi-line quote, fetches order lines, and settles AP & AR invoices with aging', async () => {
    const quoteRes = await req('/api/pos/quotes', {
      method: 'POST',
      body: JSON.stringify({
        orderKind: 'quote',
        currency: 'USD',
        notes: 'Entrega 48h',
        validUntil: '2026-12-31',
        paymentTerms: 'Net 30',
        lines: [
          { sku: 'SKU-A', name: 'Servicio A', qty: 2, unitPriceMinor: 5000, taxRateBps: 1600 },
          { sku: 'SKU-B', name: 'Repuesto B', qty: 1, unitPriceMinor: 2500, taxRateBps: 0 },
        ],
      }),
    });
    expect(quoteRes.status).toBe(201);
    const q = (await quoteRes.json()) as { id: string; grandTotalMinor: number; lineCount: number };
    expect(q.lineCount).toBe(2);
    expect(q.grandTotalMinor).toBe(14100);

    const linesRes = await req(`/api/pos/orders/${q.id}/lines`);
    expect(linesRes.status).toBe(200);
    const linesData = (await linesRes.json()) as { lines: Array<{ sku: string }>; meta: { paymentTerms?: string } };
    expect(linesData.lines).toHaveLength(2);
    expect(linesData.meta.paymentTerms).toBe('Net 30');

    const apRes = await req('/api/finance/ap-bills', {
      method: 'POST',
      body: JSON.stringify({ billOrExpenseNo: 'AP-001', totalMinor: 10_000, paidMinor: 2000 }),
    });
    expect(apRes.status).toBe(201);
    const ap = (await apRes.json()) as { id: string };

    const payAp = await req(`/api/finance/ap-bills/${ap.id}/pay`, {
      method: 'POST',
      body: JSON.stringify({ amountMinor: 8000 }),
    });
    expect(payAp.status).toBe(200);
    expect((await payAp.json()) as { status: string }).toMatchObject({ status: 'PAID' });

    const arRes = await req('/api/finance/ar-invoices', {
      method: 'POST',
      body: JSON.stringify({ invoiceNo: 'AR-001', totalMinor: 12_000 }),
    });
    expect(arRes.status).toBe(201);
    const ar = (await arRes.json()) as { id: string };

    const collectAr = await req(`/api/finance/ar-invoices/${ar.id}/collect`, {
      method: 'POST',
      body: JSON.stringify({ amountMinor: 5000 }),
    });
    expect(collectAr.status).toBe(200);
    expect((await collectAr.json()) as { status: string; balanceDueMinor: number }).toMatchObject({
      status: 'PARTIAL',
      balanceDueMinor: 7000,
    });

    const ov = (await (await req('/api/finance/overview')).json()) as {
      arInvoices: Array<{ invoice_no: string; age_days: number; aging_bucket: string }>;
      agingSummary: { totalOpenMinor: number };
    };
    expect(ov.arInvoices.some((i) => i.invoice_no === 'AR-001' && i.aging_bucket === '0-30')).toBe(true);
    expect(ov.agingSummary.totalOpenMinor).toBeGreaterThanOrEqual(7000);
  });
});
