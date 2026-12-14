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

describe('Wave B3 Clinic EHR, Legal PSA & Industrial Helios routes', () => {
  let publicKeyJwkJson = '';
  let adminToken = '';

  const req = (path: string, init: RequestInit = {}) =>
    workerApp.fetch(
      new Request(`https://shac.test${path}`, {
        ...init,
        headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json', ...(init.headers ?? {}) },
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
      keys.privateKeyJwk, 600,
    );
  });

  beforeEach(async () => {
    invalidateProfileCache();
    await env.CONFIG_KV.put('profile:current', JSON.stringify(makeProfile(['core', 'iam', 'customers', 'cases', 'leases', 'physical', 'finance'])));
  });

  it('Clinic computes BMI & chart items without fabricating vitals, and Legal supports non-billable UTBMS + conflicts', async () => {
    const encRes = await req('/api/clinical/encounters', {
      method: 'POST',
      body: JSON.stringify({ patientPartyId: 'pty_1', chiefComplaint: 'Control', vitals: { weightKg: 70, heightCm: 175 }, dictationText: '' }),
    });
    expect(encRes.status).toBe(201);
    const enc = (await encRes.json()) as { soap: { objective: string } };
    expect(enc.soap.objective).toContain('IMC: 22.9');
    expect(enc.soap.objective).not.toContain('120/80');

    const chartRes = await req('/api/clinical/chart-items', {
      method: 'POST',
      body: JSON.stringify({ patientPartyId: 'pty_1', itemKind: 'allergy', title: 'Penicilina' }),
    });
    expect(chartRes.status).toBe(201);

    const matterRes = await req('/api/legal/matters', {
      method: 'POST',
      body: JSON.stringify({ referenceNumber: 'EXP-B3-1', clientPartyId: 'pty_1', practiceArea: 'Mercantil', title: 'Cobro', opposingParty: 'Corporación Rival X', feeArrangement: 'retainer' }),
    });
    expect(matterRes.status).toBe(201);

    const nonBillRes = await req('/api/legal/time-entries', {
      method: 'POST',
      body: JSON.stringify({ matterId: 'EXP-B3-1', durationMinutes: 60, hourlyRateMinor: 15000, description: 'Revisión interna', isBillable: false, utbmsCode: 'L110' }),
    });
    expect(nonBillRes.status).toBe(201);
    expect(((await nonBillRes.json()) as { amountMinor: number }).amountMinor).toBe(0);
  });

  it('Industrial Gate pairs Entry/Exit dwell, LPR allow/block lists, Smart Lockers PIN & Condo bridge', async () => {
    const entryRes = await req('/api/physical/gate-events', {
      method: 'POST',
      body: JSON.stringify({ direction: 'ENTRY', holderName: 'Chofer B3', licensePlate: 'B3-TRK', containerSeal: 'SEAL-77' }),
    });
    expect(entryRes.status).toBe(201);
    const { id: passId } = (await entryRes.json()) as { id: string };

    const exitRes = await req('/api/physical/gate-events', {
      method: 'POST',
      body: JSON.stringify({ passId, direction: 'EXIT', hourlyRateMinor: 300 }),
    });
    expect(exitRes.status).toBe(200);
    expect(((await exitRes.json()) as { parkingFeeMinor: number }).parkingFeeMinor).toBeGreaterThanOrEqual(300);

    const listRes = await req('/api/physical/lpr/lists', {
      method: 'POST',
      body: JSON.stringify({ gateCode: 'GATE-MAIN-01', listKind: 'blockList', action: 'ADD', plate: 'BLK999', note: 'Bloqueo' }),
    });
    expect(listRes.status).toBe(200);

    const lockRes = await req('/api/physical/lockers', {
      method: 'POST',
      body: JSON.stringify({ bankCode: 'BLK-1', compartmentCode: 'A2', recipientName: 'Ana', carrierName: 'DHL', trackingNumber: 'TRK-9', pickupPin: '4321' }),
    });
    expect(lockRes.status).toBe(201);

    await req('/api/condo/hub-items', {
      method: 'POST',
      body: JSON.stringify({ itemKind: 'visitor_pass', title: 'Visitante Torre A QR', details: { pin: '9988' } }),
    });
    const ovRes = await req('/api/physical/overview');
    expect(ovRes.status).toBe(200);
    const ov = (await ovRes.json()) as { condoPasses: Array<{ title: string }> };
    expect(ov.condoPasses.some((p) => p.title === 'Visitante Torre A QR')).toBe(true);
  });
});
