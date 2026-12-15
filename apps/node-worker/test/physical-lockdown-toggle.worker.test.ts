import { env } from 'cloudflare:test';
import { generateEd25519KeyPair, signJwtEdDsa } from '@shac/kernel';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import sql0001 from '../../packages/db-d1/migrations/0001_phase1_iam_core.sql?raw';
import sql0002 from '../../packages/db-d1/migrations/0002_phase2_universal_trunk.sql?raw';
import sql0003 from '../../packages/db-d1/migrations/0003_phase3_pos_wms_regional.sql?raw';
import sql0004 from '../../packages/db-d1/migrations/0004_phase6_spaces_leases.sql?raw';
import sql0005 from '../../packages/db-d1/migrations/0005_phase7_services_cases_finance_portal.sql?raw';
import sql0006 from '../../packages/db-d1/migrations/0006_phase8_physical_iot.sql?raw';
import sql0007 from '../../packages/db-d1/migrations/0007_hardening_outbox_and_audit.sql?raw';
import sql0008 from '../../packages/db-d1/migrations/0008_hash_chain_audit_and_cf_indexes.sql?raw';
import sql0009 from '../../packages/db-d1/migrations/0009_ai_agent_platform.sql?raw';
import { invalidateProfileCache, workerApp, type WorkerEnv } from '../src/router.js';
import { applySqlScript, makeProfile, seedTenantsAndOrgs } from './test-helpers.js';

describe('Physical Perimeter Lockdown Toggle & Persistence', () => {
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
    await env.CONFIG_KV.put('profile:current', JSON.stringify(makeProfile(['core', 'iam', 'physical'])));
  });

  it('persists ACTIVATE/RELEASE perimeter lockdown across overview reloads and handles idempotent release', async () => {
    await req('/api/physical/devices/upsert-or-toggle', {
      method: 'POST',
      body: JSON.stringify({ deviceCode: 'DOOR-01', name: 'Puerta Principal', deviceKind: 'SMART_DOOR_LOCK', lockState: 'UNLOCKED' }),
    });

    const actRes = await req('/api/physical/devices/lockdown', {
      method: 'POST',
      body: JSON.stringify({ mode: 'ACTIVATE', reason: 'Incidente QA' }),
    });
    expect(actRes.status).toBe(200);
    const actData = (await actRes.json()) as { mode: string; isLockdownActive: boolean; lockedCount: number };
    expect(actData.mode).toBe('ACTIVATE');
    expect(actData.isLockdownActive).toBe(true);
    expect(actData.lockedCount).toBeGreaterThanOrEqual(1);

    const ov1 = await (await req('/api/physical/overview')).json() as {
      lockdownState?: { isLockdownActive: boolean; lockdownReason: string | null };
      devices: Array<{ device_code: string; lock_state: string }>;
      tamperAlerts: Array<{ alert_kind: string; status: string }>;
    };
    expect(ov1.lockdownState?.isLockdownActive).toBe(true);
    expect(ov1.lockdownState?.lockdownReason).toContain('Incidente QA');
    expect(ov1.devices.find((d) => d.device_code === 'DOOR-01')?.lock_state).toBe('LOCKED');
    expect(ov1.tamperAlerts.some((a) => a.alert_kind === 'PERIMETER_LOCKDOWN' && a.status === 'OPEN')).toBe(true);

    const relRes = await req('/api/physical/devices/lockdown', {
      method: 'POST',
      body: JSON.stringify({ mode: 'RELEASE', reason: 'Fin emergencia' }),
    });
    expect(relRes.status).toBe(200);
    const relData = (await relRes.json()) as { mode: string; isLockdownActive: boolean; unlockedCount: number };
    expect(relData.mode).toBe('RELEASE');
    expect(relData.isLockdownActive).toBe(false);
    expect(relData.unlockedCount).toBeGreaterThanOrEqual(1);

    const ov2 = await (await req('/api/physical/overview')).json() as {
      lockdownState?: { isLockdownActive: boolean };
      devices: Array<{ device_code: string; lock_state: string }>;
      tamperAlerts: Array<{ alert_kind: string; status: string }>;
    };
    expect(ov2.lockdownState?.isLockdownActive).toBe(false);
    expect(ov2.devices.find((d) => d.device_code === 'DOOR-01')?.lock_state).toBe('UNLOCKED');
    expect(ov2.tamperAlerts.some((a) => a.alert_kind === 'PERIMETER_LOCKDOWN_RELEASED')).toBe(true);

    const chainRow = await env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM immutable_audit_chain_ledger WHERE stream_key = 'physical_security'`,
    ).first<{ cnt: number }>();
    expect(chainRow?.cnt).toBe(2);

    const idemRel = await req('/api/physical/devices/lockdown', {
      method: 'POST',
      body: JSON.stringify({ mode: 'RELEASE' }),
    });
    expect(idemRel.status).toBe(200);
    expect(((await idemRel.json()) as { isLockdownActive: boolean; alreadyNormal?: boolean }).alreadyNormal).toBe(true);
  });
});
