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

describe('Wave B2 Hospitality PMS & Property Condo routes', () => {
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
    await env.CONFIG_KV.put('profile:current', JSON.stringify(makeProfile(['core', 'iam', 'customers', 'spaces', 'leases', 'finance'])));
  });

  it('persists room maxAdults/bedType, housekeeping INSPECTED transition, condo aliquot & polls voting', async () => {
    const unitRes = await req('/api/hospitality/units', {
      method: 'POST',
      body: JSON.stringify({
        unitNumber: '204-A', floorLabel: 'Piso 2', typeName: 'Suite King', baseRateMinor: 15000,
        maxAdults: 3, maxChildren: 1, bedType: '1 King + Sofa', initialStatus: 'DIRTY',
        aliquotPct: 4.5, areaSqm: 82, unitType: 'Apartamento',
      }),
    });
    expect(unitRes.status).toBe(201);
    const createdUnit = (await unitRes.json()) as { id: string; meta: { maxAdults: number; aliquotPct: number } };
    expect(createdUnit.meta.maxAdults).toBe(3);
    expect(createdUnit.meta.aliquotPct).toBe(4.5);

    const hkRes = await req('/api/hospitality/housekeeping', {
      method: 'POST',
      body: JSON.stringify({ unitId: createdUnit.id, targetUnitStatus: 'INSPECTED', assignedStaff: 'Camarera Rosa' }),
    });
    expect(hkRes.status).toBe(201);
    expect(((await hkRes.json()) as { taskStatus: string }).taskStatus).toBe('INSPECTED');

    const pollRes = await req('/api/condo/hub-items', {
      method: 'POST',
      body: JSON.stringify({
        itemKind: 'community_poll',
        title: 'Impermeabilización Techo Torre A',
        details: { options: ['Aprobar cuota', 'Posponer'], votes: [0, 0], closeDate: '2026-12-30', quorumPct: 60 },
      }),
    });
    expect(pollRes.status).toBe(201);
    const poll = (await pollRes.json()) as { id: string };
    const voteRes = await req(`/api/condo/hub-items/${poll.id}/vote`, {
      method: 'POST',
      body: JSON.stringify({ optionIndex: 0, unitId: '204-A' }),
    });
    expect(voteRes.status).toBe(200);
    expect(((await voteRes.json()) as { votes: number[] }).votes).toEqual([1, 0]);
  });
});
