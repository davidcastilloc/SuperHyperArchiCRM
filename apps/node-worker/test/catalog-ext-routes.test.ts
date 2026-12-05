import { env } from 'cloudflare:test';
import { generateEd25519KeyPair, signJwtEdDsa } from '@shac/kernel';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import migration0001Sql from '../../../packages/db-d1/migrations/0001_phase1_iam_core.sql?raw';
import migration0002Sql from '../../../packages/db-d1/migrations/0002_phase2_universal_trunk.sql?raw';
import migration0003Sql from '../../../packages/db-d1/migrations/0003_phase3_pos_wms_regional.sql?raw';
import { invalidateProfileCache, workerApp, type WorkerEnv } from '../src/router.js';
import { applySqlScript, makeProfile, seedTenantsAndOrgs } from './test-helpers.js';

describe('@shac/node-worker catalog read extensions (rates/latest & labels/batches)', () => {
  let publicKeyJwkJson: string;
  let tokenTen1: string;
  let tokenTen2: string;

  beforeAll(async () => {
    await applySqlScript(env.DB, migration0001Sql);
    await applySqlScript(env.DB, migration0002Sql);
    await applySqlScript(env.DB, migration0003Sql);
    await seedTenantsAndOrgs(env.DB);
    await env.CONFIG_KV.put(
      'profile:current',
      JSON.stringify(makeProfile(['core', 'iam', 'catalog', 'pos', 'wms'])),
    );
    const keys = await generateEd25519KeyPair();
    publicKeyJwkJson = JSON.stringify(keys.publicKeyJwk);
    const makeToken = (sub: string, tenantId: string, orgId: string) =>
      signJwtEdDsa(
        { sub, tenantId, orgId, orgPath: `/${orgId}`, actorType: 'staff', perms: ['catalog.*'] },
        keys.privateKeyJwk,
        600,
      );
    tokenTen1 = await makeToken('usr_cat_1', 'ten_1', 'org_1');
    tokenTen2 = await makeToken('usr_cat_2', 'ten_2', 'org_2');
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

  it('returns null rate initially, then returns latest active rate scoped per tenant', async () => {
    const empty = await reqJson<{ rate: unknown }>('/api/catalog/rates/latest?from=USD&to=VES', 'GET', tokenTen1);
    expect(empty.status).toBe(200);
    expect(empty.data.rate).toBeNull();

    const up = await reqJson<{ rateMicros: number }>(
      '/api/catalog/rates',
      'POST',
      tokenTen1,
      {
        clientMutationId: 'mut-rate-1',
        fromCurrency: 'USD',
        toCurrency: 'VES',
        rateMicros: 54_750_000,
        source: 'BCV',
      },
    );
    expect(up.status).toBe(200);

    const latest1 = await reqJson<{
      rate: { fromCurrency: string; toCurrency: string; rateMicros: number; source: string } | null;
    }>('/api/catalog/rates/latest?from=USD&to=VES', 'GET', tokenTen1);
    expect(latest1.status).toBe(200);
    expect(latest1.data.rate).toMatchObject({
      fromCurrency: 'USD',
      toCurrency: 'VES',
      rateMicros: 54_750_000,
      source: 'BCV',
    });

    const latest2 = await reqJson<{ rate: unknown }>('/api/catalog/rates/latest?from=USD&to=VES', 'GET', tokenTen2);
    expect(latest2.status).toBe(200);
    expect(latest2.data.rate).toBeNull();
  });

  it('returns persisted label print batches and 30d count isolated by tenant', async () => {
    await reqJson('/api/catalog/products', 'POST', tokenTen1, {
      clientMutationId: 'mut-prod-lbl-1',
      sku: 'SKU-LBL-1',
      name: 'Acetaminofen 500mg',
      basePriceMinor: 450,
      costPriceMinor: 250,
      primaryCurrency: 'USD',
    });

    const created = await reqJson<{ id: string }>(
      '/api/catalog/labels/batches',
      'POST',
      tokenTen1,
      {
        clientMutationId: 'mut-batch-1',
        templateCode: 'SHELF_DUAL_CURRENCY',
        primaryCurrency: 'USD',
        secondaryCurrency: 'VES',
        rateMicros: 54_750_000,
        items: [{ sku: 'SKU-LBL-1', qtyCopies: 12 }],
      },
    );
    expect(created.status).toBe(200);

    const list1 = await reqJson<{
      items: Array<{ id: string; templateCode: string; rateMicrosSnapshot: number; secondaryCurrency: string }>;
      count30d: number;
    }>('/api/catalog/labels/batches', 'GET', tokenTen1);
    expect(list1.status).toBe(200);
    expect(list1.data.count30d).toBe(1);
    expect(list1.data.items[0]).toMatchObject({
      id: created.data.id,
      templateCode: 'SHELF_DUAL_CURRENCY',
      rateMicrosSnapshot: 54_750_000,
      secondaryCurrency: 'VES',
    });

    const list2 = await reqJson<{ items: unknown[]; count30d: number }>(
      '/api/catalog/labels/batches',
      'GET',
      tokenTen2,
    );
    expect(list2.status).toBe(200);
    expect(list2.data.count30d).toBe(0);
    expect(list2.data.items).toHaveLength(0);
  });
});
