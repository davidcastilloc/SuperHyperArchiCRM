import { env } from 'cloudflare:test';
import { generateEd25519KeyPair, signJwtEdDsa } from '@shac/kernel';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import migration0001Sql from '../../../packages/db-d1/migrations/0001_phase1_iam_core.sql?raw';
import migration0002Sql from '../../../packages/db-d1/migrations/0002_phase2_universal_trunk.sql?raw';
import migration0003Sql from '../../../packages/db-d1/migrations/0003_phase3_pos_wms_regional.sql?raw';
import migration0005Sql from '../../../packages/db-d1/migrations/0005_phase7_services_cases_finance_portal.sql?raw';
import { invalidateProfileCache, workerApp, type WorkerEnv } from '../src/router.js';
import { applySqlScript, makeProfile, seedTenantsAndOrgs } from './test-helpers.js';

describe('@shac/node-worker B2B mesh buffer & quote/order transitions', () => {
  let publicKeyJwkJson: string;
  let tokenTen1: string;
  let tokenTen2: string;

  beforeAll(async () => {
    await applySqlScript(env.DB, migration0001Sql);
    await applySqlScript(env.DB, migration0002Sql);
    await applySqlScript(env.DB, migration0003Sql);
    await applySqlScript(env.DB, migration0005Sql);
    await seedTenantsAndOrgs(env.DB);
    await env.CONFIG_KV.put(
      'profile:current',
      JSON.stringify(makeProfile(['core', 'iam', 'catalog', 'pos', 'wms'])),
    );
    const keys = await generateEd25519KeyPair();
    publicKeyJwkJson = JSON.stringify(keys.publicKeyJwk);
    const makeToken = (sub: string, tenantId: string, orgId: string) =>
      signJwtEdDsa(
        { sub, tenantId, orgId, orgPath: `/${orgId}`, actorType: 'staff', perms: ['wms.*', 'pos.*', 'catalog.*', 'iam.*'] },
        keys.privateKeyJwk,
        600,
      );
    tokenTen1 = await makeToken('usr_b2b_1', 'ten_1', 'org_1');
    tokenTen2 = await makeToken('usr_b2b_2', 'ten_2', 'org_2');
  });

  beforeEach(() => {
    invalidateProfileCache();
  });

  async function reqJson<T>(
    path: string,
    method: string,
    token: string,
    body?: unknown,
  ): Promise<{ status: number; data: T }> {
    const res = await workerApp.request(
      `http://localhost${path}`,
      {
        method,
        headers: {
          authorization: `Bearer ${token}`,
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      },
      { ...env, JWT_PUBLIC_KEY_JWK: publicKeyJwkJson } as WorkerEnv,
    );
    return { status: res.status, data: (await res.json()) as T };
  }

  it('enqueues 24h buffered & urgent items, isolates from /system/connectors, and dispatches ORD-MESH into com_orders', async () => {
    const bufRes = await reqJson<{ status: string; decision: { action: string } }>(
      '/api/federation/b2b/buffer-enqueue',
      'POST',
      tokenTen1,
      {
        supplierDid: 'did:shac:dist-farma',
        gtin: '07501234567893',
        productName: 'Insulina NPH 10mL',
        requestedQty: 25,
        availableQty: 4,
        reorderPoint: 10,
        urgent: false,
      },
    );
    expect(bufRes.status).toBe(201);
    expect(bufRes.data.status).toBe('BUFFERED');
    expect(bufRes.data.decision.action).toBe('BUFFER_FOR_CONSOLIDATION');

    const urgRes = await reqJson<{ status: string; decision: { action: string } }>(
      '/api/federation/b2b/buffer-enqueue',
      'POST',
      tokenTen1,
      {
        supplierDid: 'did:shac:alimentos-ve',
        gtin: 'SKU-CAF-500',
        productName: 'Café Gourmet 500g',
        requestedQty: 30,
        availableQty: 0,
        reorderPoint: 10,
        urgent: true,
      },
    );
    expect(urgRes.status).toBe(201);
    expect(urgRes.data.status).toBe('URGENT');
    expect(urgRes.data.decision.action).toBe('DISPATCH_IMMEDIATE');

    const conns = await reqJson<{ items: Array<{ recordKind: string }> }>('/api/system/connectors', 'GET', tokenTen1);
    expect(conns.status).toBe(200);
    expect(conns.data.items.some((i) => i.recordKind === 'b2b_buffer_item')).toBe(false);

    const state = await reqJson<{
      consolidatedBatches: Array<{ supplierDid: string; totalQty: number }>;
      urgentCount: number;
      peerDidsCount: number;
    }>('/api/federation/b2b/state', 'GET', tokenTen1);
    expect(state.status).toBe(200);
    expect(state.data.urgentCount).toBe(1);
    expect(state.data.peerDidsCount).toBe(2);
    expect(state.data.consolidatedBatches.length).toBeGreaterThanOrEqual(2);

    const disp = await reqJson<{ orderNumber: string; totalQty: number; dispatchedRows: number }>(
      '/api/federation/b2b/buffer-dispatch',
      'POST',
      tokenTen1,
      { supplierDid: 'did:shac:alimentos-ve', gtin: 'SKU-CAF-500', unitPriceMinor: 750 },
    );
    expect(disp.status).toBe(201);
    expect(disp.data.orderNumber).toMatch(/^ORD-MESH-/);
    expect(disp.data.totalQty).toBe(30);

    const orders = await reqJson<{ items: Array<{ orderNumber: string; orderKind: string; channelId: string | null }> }>(
      '/api/pos/orders',
      'GET',
      tokenTen1,
    );
    expect(orders.status).toBe(200);
    expect(orders.data.items.find((o) => o.orderNumber === disp.data.orderNumber)).toMatchObject({
      orderKind: 'b2b_mesh',
      channelId: 'b2b_mesh',
    });
  });

  it('converts quotes to B2B orders, marks fulfilled, and blocks cross-tenant transitions with 404', async () => {
    const quote = await reqJson<{ id: string; orderNumber: string }>(
      '/api/pos/quotes',
      'POST',
      tokenTen1,
      { totalMinor: 124_000, currency: 'USD' },
    );
    expect(quote.status).toBe(201);
    expect(quote.data.orderNumber).toMatch(/^QT-/);

    const converted = await reqJson<{ orderNumber: string; orderKind: string; channelId: string | null }>(
      `/api/pos/orders/${quote.data.id}/transition`,
      'POST',
      tokenTen1,
      { action: 'convert_to_b2b_order' },
    );
    expect(converted.status).toBe(200);
    expect(converted.data.orderKind).toBe('b2b_order');
    expect(converted.data.channelId).toBe('wholesale_b2b');

    const crossTenant = await reqJson<{ error: { code: string } }>(
      `/api/pos/orders/${quote.data.id}/transition`,
      'POST',
      tokenTen2,
      { action: 'mark_fulfilled' },
    );
    expect(crossTenant.status).toBe(404);
    expect(crossTenant.data.error.code).toBe('ORDER_NOT_FOUND');

    const fulfilled = await reqJson<{ status: string; fulfillmentStatus: string }>(
      `/api/pos/orders/${quote.data.id}/transition`,
      'POST',
      tokenTen1,
      { action: 'mark_fulfilled' },
    );
    expect(fulfilled.status).toBe(200);
    expect(fulfilled.data).toMatchObject({ status: 'fulfilled', fulfillmentStatus: 'fulfilled' });
  });
});
