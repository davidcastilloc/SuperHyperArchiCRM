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
import { computeParkingDwellAndFee } from '../src/physical-helios-routes.js';
import { invalidateProfileCache, workerApp, type WorkerEnv } from '../src/router.js';
import { applySqlScript, makeProfile, seedTenantsAndOrgs } from './test-helpers.js';

describe('Wave C Closure: Dedup email, Housekeeping notes, Odontogram, Gate Entry/Exit, Timesheets & Legal', () => {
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
    await env.CONFIG_KV.put('profile:current', JSON.stringify(makeProfile(['core', 'iam', 'customers', 'cases', 'spaces', 'leases', 'physical', 'finance'])));
  });

  it('prevents duplicate crm_parties by normalized email (409 rejectOnDuplicate + idempotent upsert)', async () => {
    const first = await req('/api/customers/parties', {
      method: 'POST',
      body: JSON.stringify({ clientMutationId: 'c1', displayName: 'Juan Perez', primaryEmail: 'Juan.Perez@Example.com', rolesMask: ['customer'], rejectOnDuplicate: true }),
    });
    expect(first.status).toBe(200);
    const created = (await first.json()) as { id: string };

    const dupReject = await req('/api/customers/parties', {
      method: 'POST',
      body: JSON.stringify({ clientMutationId: 'c2', displayName: 'Juan Perez Clon', primaryEmail: 'juan.perez@example.com', rolesMask: ['customer'], rejectOnDuplicate: true }),
    });
    expect(dupReject.status).toBe(409);

    const idemUpsert = await req('/api/customers/parties', {
      method: 'POST',
      body: JSON.stringify({ clientMutationId: 'c3', displayName: 'Juan Perez Actualizado', primaryEmail: '  JUAN.PEREZ@example.com ', rolesMask: ['customer'] }),
    });
    expect(idemUpsert.status).toBe(200);
    const updated = (await idemUpsert.json()) as { id: string; displayName: string };
    expect(updated.id).toBe(created.id);
  });

  it('computes parking dwell & fee with grace period and pairs EXIT by licensePlate', async () => {
    expect(computeParkingDwellAndFee(0, 10 * 60, 200, 15)).toEqual({ dwellMinutes: 10, dwellFormatted: '00:10', parkingFeeMinor: 0 });
    expect(computeParkingDwellAndFee(0, 75 * 60, 200, 15)).toEqual({ dwellMinutes: 75, dwellFormatted: '01:15', parkingFeeMinor: 200 });
    expect(computeParkingDwellAndFee(0, 150 * 60, 200, 15)).toEqual({ dwellMinutes: 150, dwellFormatted: '02:30', parkingFeeMinor: 600 });

    const entry = await req('/api/physical/gate-events', {
      method: 'POST',
      body: JSON.stringify({ direction: 'ENTRY', holderName: 'Transportista C1', licensePlate: 'WC-909' }),
    });
    expect(entry.status).toBe(201);
    const { id: passId } = (await entry.json()) as { id: string };

    const exitByPlate = await req('/api/physical/gate-events', {
      method: 'POST',
      body: JSON.stringify({ direction: 'EXIT', licensePlate: 'wc-909', hourlyRateMinor: 250, graceMinutes: 15 }),
    });
    expect(exitByPlate.status).toBe(200);
    const exitJson = (await exitByPlate.json()) as { passId: string; parkingFeeMinor: number; dwellFormatted: string };
    expect(exitJson.passId).toBe(passId);
    expect(exitJson.parkingFeeMinor).toBe(0);
    expect(exitJson.dwellFormatted).toBe('00:00');
  });

  it('supports Housekeeping notes, Clinical odontogram_tooth, Project timesheets & Legal Jurisprudence + OCR', async () => {
    const hkRes = await req('/api/hospitality/housekeeping', {
      method: 'POST',
      body: JSON.stringify({ unitId: '101', taskKind: 'CLEANING', targetUnitStatus: 'DIRTY', priority: 'HIGH', assignedStaff: 'Lucia', notes: 'Toallas extra' }),
    });
    expect(hkRes.status).toBe(201);

    const hospOv = await req('/api/hospitality/overview');
    const hospJson = (await hospOv.json()) as { housekeeping: Array<{ notes?: string | null; assignedStaff?: string | null }> };
    expect(hospJson.housekeeping[0]?.notes).toBe('Toallas extra');
    expect(hospJson.housekeeping[0]?.assignedStaff).toBe('Lucia');

    const toothRes = await req('/api/clinical/chart-items', {
      method: 'POST',
      body: JSON.stringify({ patientPartyId: 'pty_1', itemKind: 'odontogram_tooth', title: 'FDI 16 · Caries · Resina', severity: 'Caries' }),
    });
    expect(toothRes.status).toBe(201);

    const nonBillTs = await req('/api/staff/timesheets', {
      method: 'POST',
      body: JSON.stringify({ recordType: 'timesheet', staffId: 'Carlos', projectOrCaseId: 'PRJ-1', durationMinutes: 90, hourlyRateMinor: 4000, description: 'Soporte garantía', workDate: '2026-12-14', billable: false }),
    });
    expect(nonBillTs.status).toBe(201);
    expect(((await nonBillTs.json()) as { grossPayMinor: number }).grossPayMinor).toBe(0);

    const citRes = await req('/api/legal/citations-and-ethics', {
      method: 'POST',
      body: JSON.stringify({ recordKind: 'legal_citation', title: 'Sentencia 402/2026', jurisdiction: 'Civil', courtName: 'Sala Civil TSJ', rulingDateIso: '2026-10-01' }),
    });
    expect(citRes.status).toBe(201);

    const extRes = await req('/api/legal/ediscovery-extract', {
      method: 'POST',
      body: JSON.stringify({ fileName: 'contrato.pdf', mimeType: 'application/pdf', textSample: 'Clausula   cuarta:   entrega   inmediata.' }),
    });
    expect(extRes.status).toBe(200);
    expect(((await extRes.json()) as { extractedText: string }).extractedText).toContain('Clausula cuarta: entrega inmediata.');
  });
});
