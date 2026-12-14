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

describe('Wave B1 WMS ASNs, cycle variance approval, multi-order fleet & PSA projects', () => {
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
    await env.CONFIG_KV.put('profile:current', JSON.stringify(makeProfile(['core', 'iam', 'customers', 'catalog', 'pos', 'wms', 'services', 'finance'])));
  });

  it('creates and updates ASNs, approves cycle count adjustments, dispatches multi-order manifests, and patches PSA projects', async () => {
    const asnPost = await req('/api/wms/asns', {
      method: 'POST',
      body: JSON.stringify({
        asnCode: 'ASN-2026-01', supplierName: 'Importadora Andes', blOrAwb: 'BL-99401', etaDate: '2026-12-20',
        expectedItems: [{ sku: 'SKU-CAF', name: 'Café 500g', expectedQty: 40, receivedQty: 0 }],
      }),
    });
    expect(asnPost.status).toBe(201);
    const createdAsn = (await asnPost.json()) as { id: string; asnStatus: string };
    expect(createdAsn.asnStatus).toBe('in_transit');

    const asnPatch = await req(`/api/wms/asns/${createdAsn.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ asnStatus: 'arrived' }),
    });
    expect(asnPatch.status).toBe(200);
    expect(((await asnPatch.json()) as { asnStatus: string }).asnStatus).toBe('arrived');

    const ccRes = await req('/api/wms/cycle-counts', {
      method: 'POST',
      body: JSON.stringify({
        warehouseId: 'wh_main', productId: 'SKU-CAF', binCode: 'BIN-A1', lotCode: 'LOT-01',
        expectedValue: 30, measuredValue: 27, varianceValueMinor: -2100,
      }),
    });
    expect(ccRes.status).toBe(201);
    const ccBody = (await ccRes.json()) as { id: string; varianceUnits: number };
    expect(ccBody.varianceUnits).toBe(-3);
    const approveRes = await req(`/api/wms/cycle-counts/${ccBody.id}/approve`, { method: 'POST', body: '{}' });
    expect(approveRes.status).toBe(200);
    expect(((await approveRes.json()) as { status: string }).status).toBe('adjusted');

    const dispRes = await req('/api/wms/fleet-dispatch', {
      method: 'POST',
      body: JSON.stringify({
        vehicleCode: 'VAN-01', licensePlate: 'ABC-123', orderId: 'ORD-1', orderIds: ['ORD-1', 'ORD-2'], epodRecipientName: 'Bodega Sur',
      }),
    });
    expect(dispRes.status).toBe(201);
    expect(((await dispRes.json()) as { orderId: string }).orderId).toBe('ORD-1, ORD-2');

    const prjRes = await req('/api/staff/projects', {
      method: 'POST',
      body: JSON.stringify({
        code: 'PRJ-TS-01', name: 'Mantenimiento Servidores', budgetValue: 20, hourlyRateMinor: 6000,
        tasks: [{ id: 't1', title: 'Diagnóstico inicial', done: false, assignee: 'Luis M.' }],
      }),
    });
    expect(prjRes.status).toBe(201);
    const prj = (await prjRes.json()) as { id: string };
    await req('/api/staff/timesheets', {
      method: 'POST',
      body: JSON.stringify({ recordType: 'timesheet', staffId: 'usr_1', projectOrCaseId: prj.id, durationMinutes: 120, hourlyRateMinor: 6000 }),
    });
    const prjPatch = await req(`/api/staff/projects/${prj.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'COMPLETED', tasks: [{ id: 't1', title: 'Diagnóstico inicial', done: true, assignee: 'Luis M.' }] }),
    });
    expect(prjPatch.status).toBe(200);
    const prjList = (await (await req('/api/staff/projects')).json()) as { items: Array<{ code: string; loggedMinutes: number; status: string }> };
    expect(prjList.items[0]?.loggedMinutes).toBe(120);
    expect(prjList.items[0]?.status).toBe('COMPLETED');
  });
});
