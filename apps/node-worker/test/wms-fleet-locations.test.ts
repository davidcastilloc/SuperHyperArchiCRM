import { env } from 'cloudflare:test';
import { generateEd25519KeyPair, signJwtEdDsa } from '@shac/kernel';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import migration0001Sql from '../../../packages/db-d1/migrations/0001_phase1_iam_core.sql?raw';
import migration0002Sql from '../../../packages/db-d1/migrations/0002_phase2_universal_trunk.sql?raw';
import migration0003Sql from '../../../packages/db-d1/migrations/0003_phase3_pos_wms_regional.sql?raw';
import { invalidateProfileCache, workerApp, type WorkerEnv } from '../src/router.js';
import { applySqlScript, makeProfile, seedTenantsAndOrgs } from './test-helpers.js';

describe('@shac/node-worker WMS cold-chain locations & fleet capacity', () => {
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
        { sub, tenantId, orgId, orgPath: `/${orgId}`, actorType: 'staff', perms: ['wms.*', 'catalog.*'] },
        keys.privateKeyJwk,
        600,
      );
    tokenTen1 = await makeToken('usr_wms_1', 'ten_1', 'org_1');
    tokenTen2 = await makeToken('usr_wms_2', 'ten_2', 'org_2');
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

  it('persists cold-chain metadata on locations and supports PATCH toggle with tenant isolation', async () => {
    const created = await reqJson<{ id: string; isColdChain: boolean; targetTempC: number | null; isActive: boolean }>(
      '/api/wms/locations', 'POST', tokenTen1,
      { locationCode: 'BIN-FRIO-01', name: 'Cuarto Frío 4°C', locationKind: 'zone', isColdChain: true, targetTempC: 4 },
    );
    expect(created.status).toBe(201);
    expect(created.data).toMatchObject({ isColdChain: true, targetTempC: 4, isActive: true });

    const listed = await reqJson<{
      items: Array<{ id: string; code: string; isColdChain: boolean; targetTempC: number | null; isActive: boolean }>;
    }>('/api/wms/locations', 'GET', tokenTen1);
    expect(listed.status).toBe(200);
    expect(listed.data.items.find((l) => l.id === created.data.id)).toMatchObject({
      code: 'BIN-FRIO-01', isColdChain: true, targetTempC: 4, isActive: true,
    });

    const rowBefore = await env.DB.prepare(`SELECT is_active, custom_fields FROM wms_locations WHERE id = ?1`)
      .bind(created.data.id).first<{ is_active: number; custom_fields: string }>();
    expect(JSON.parse(rowBefore?.custom_fields ?? '{}')).toMatchObject({ isColdChain: true, targetTempC: 4 });

    const patched = await reqJson<{ id: string; isActive: boolean; isColdChain: boolean; targetTempC: number | null }>(
      `/api/wms/locations/${created.data.id}`, 'PATCH', tokenTen1,
      { isActive: false, isColdChain: false, targetTempC: null },
    );
    expect(patched.status).toBe(200);
    expect(patched.data).toMatchObject({ id: created.data.id, isActive: false, isColdChain: false, targetTempC: null });

    const rowAfter = await env.DB.prepare(`SELECT is_active, custom_fields FROM wms_locations WHERE id = ?1`)
      .bind(created.data.id).first<{ is_active: number; custom_fields: string }>();
    expect(rowAfter?.is_active).toBe(0);
    expect(JSON.parse(rowAfter?.custom_fields ?? '{}')).toMatchObject({ isColdChain: false, targetTempC: null });

    const missing = await reqJson<{ error: { code: string } }>(
      '/api/wms/locations/loc_missing', 'PATCH', tokenTen1, { isActive: true },
    );
    expect(missing.status).toBe(404);
    expect(missing.data.error.code).toBe('LOCATION_NOT_FOUND');

    const crossTenant = await reqJson<{ error: { code: string } }>(
      `/api/wms/locations/${created.data.id}`, 'PATCH', tokenTen2, { isActive: true },
    );
    expect(crossTenant.status).toBe(404);
    expect(crossTenant.data.error.code).toBe('LOCATION_NOT_FOUND');
  });

  it('persists vehicle capacity limits and enforces cold-chain & weight on POST /api/wms/fleet/epod', async () => {
    const dryRes = await reqJson<{
      id: string; vehicleCode: string; isColdChain: boolean; maxWeightGrams: number; maxPallets: number; status: string;
    }>('/api/wms/vehicles', 'POST', tokenTen1, {
      vehicleCode: 'VAN-DRY', plateNumber: 'DRY-100', isColdChain: false, maxWeightGrams: 500000, maxPallets: 2,
    });
    expect(dryRes.status).toBe(201);
    expect(dryRes.data).toMatchObject({
      vehicleCode: 'VAN-DRY', isColdChain: false, maxWeightGrams: 500000, maxPallets: 2, status: 'available',
    });

    const coldRes = await reqJson<{ id: string }>('/api/wms/vehicles', 'POST', tokenTen1, {
      vehicleCode: 'VAN-COLD', plateNumber: 'COLD-200', isColdChain: true, maxWeightGrams: 1200000, maxPallets: 4,
    });
    expect(coldRes.status).toBe(201);

    const listVeh = await reqJson<{
      items: Array<{ vehicleCode: string; isColdChain: boolean; maxWeightGrams: number; maxPallets: number }>;
    }>('/api/wms/vehicles', 'GET', tokenTen1);
    expect(listVeh.status).toBe(200);
    expect(listVeh.data.items.find((v) => v.vehicleCode === 'VAN-DRY')).toMatchObject({
      isColdChain: false, maxWeightGrams: 500000, maxPallets: 2,
    });
    expect(listVeh.data.items.find((v) => v.vehicleCode === 'VAN-COLD')).toMatchObject({
      isColdChain: true, maxWeightGrams: 1200000, maxPallets: 4,
    });

    const epodBase = {
      epodRecipientName: 'Farmacia Central', epodSignatureSvg: '<svg/>',
      epodPhotoR2Key: 'epod/proof.jpg', epodLat: 10.5, epodLng: -66.9,
    };
    const epodColdFail = await reqJson<{ error: { code: string } }>('/api/wms/fleet/epod', 'POST', tokenTen1, {
      ...epodBase, clientMutationId: 'mut-epod-cold-fail', vehicleId: dryRes.data.id,
      loadWeightGrams: 100000, loadPallets: 1, requiresColdChain: true,
    });
    expect(epodColdFail.status).toBe(422);
    expect(epodColdFail.data.error.code).toBe('COLD_CHAIN_REQUIRED');

    const epodWeightFail = await reqJson<{ error: { code: string } }>('/api/wms/fleet/epod', 'POST', tokenTen1, {
      ...epodBase, clientMutationId: 'mut-epod-weight-fail', vehicleId: dryRes.data.id,
      loadWeightGrams: 600000, loadPallets: 1, requiresColdChain: false,
    });
    expect(epodWeightFail.status).toBe(422);
    expect(epodWeightFail.data.error.code).toBe('VEHICLE_CAPACITY_EXCEEDED');

    const epodOk = await reqJson<{ ok: boolean; status: string }>('/api/wms/fleet/epod', 'POST', tokenTen1, {
      ...epodBase, clientMutationId: 'mut-epod-cold-ok', vehicleId: coldRes.data.id,
      loadWeightGrams: 420000, loadPallets: 2, requiresColdChain: true,
    });
    expect(epodOk.status).toBe(200);
    expect(epodOk.data).toMatchObject({ ok: true, status: 'delivered' });
  });
});
