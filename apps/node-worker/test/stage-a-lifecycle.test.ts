import { env } from 'cloudflare:test';
import { generateEd25519KeyPair, sha256Hex, signJwtEdDsa } from '@shac/kernel';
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

describe('Stage A Core Lifecycle API routes (IAM, Tasks, Claims, WMS Locations)', () => {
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
    await env.CONFIG_KV.put(
      'profile:current',
      JSON.stringify(makeProfile(['core', 'iam', 'customers', 'catalog', 'pos', 'wms', 'services', 'portal'])),
    );
    invalidateProfileCache();
    await env.DB.batch([
      env.DB.prepare('DELETE FROM iam_users WHERE tenant_id = ?').bind('ten_1'),
      env.DB.prepare('DELETE FROM iam_api_keys WHERE tenant_id = ?').bind('ten_1'),
      env.DB.prepare("DELETE FROM iam_organizations WHERE tenant_id = 'ten_1' AND id != 'org_1'"),
      env.DB.prepare('DELETE FROM crm_interactions_and_tasks WHERE tenant_id = ?').bind('ten_1'),
      env.DB.prepare('DELETE FROM srv_warranty_claims_rma WHERE tenant_id = ?').bind('ten_1'),
      env.DB.prepare('DELETE FROM wms_locations WHERE tenant_id = ?').bind('ten_1'),
    ]);
  });

  it('manages IAM user role edit, PIN reset, last-admin guard, branch rename/org_1 lock & API key revoke', async () => {
    const emailHash = await sha256Hex('admin@ten1.test');
    await env.DB.prepare(
      `INSERT INTO iam_users (id, tenant_id, default_org_id, realm, email, email_hash, full_name, preferences_json, is_active, created_at, updated_at)
       VALUES ('usr_admin_1', 'ten_1', 'org_1', 'admin', 'admin@ten1.test', ?1, 'Admin Solo', '{"perms":["*"]}', 1, 1700000000, 1700000000)`,
    ).bind(emailHash).run();

    // Sole active admin cannot be deactivated
    const blockSolo = await req('/api/iam/users/usr_admin_1', { method: 'PATCH', body: JSON.stringify({ isActive: false }) });
    expect(blockSolo.status).toBe(409);

    // Create secondary staff user, update role + reset PIN + deactivate
    const createU2 = await req('/api/iam/users', {
      method: 'POST',
      body: JSON.stringify({ email: 'cashier@ten1.test', fullName: 'Cashier', realm: 'staff', perms: ['pos.sales.read'] }),
    });
    expect(createU2.status).toBe(201);
    const u2 = (await createU2.json()) as { id: string };

    const editU2 = await req(`/api/iam/users/${u2.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ perms: ['wms.pickings.read'], floorPin: '7391', isActive: false }),
    });
    expect(editU2.status).toBe(200);
    const editJson = (await editU2.json()) as { isActive: boolean; pinReset: boolean; perms: string[] };
    expect(editJson.isActive).toBe(false);
    expect(editJson.pinReset).toBe(true);
    expect(editJson.perms).toEqual(['wms.pickings.read']);

    // Branch rename & root org_1 delete guard
    const renameOrg = await req('/api/iam/orgs/org_1', { method: 'PATCH', body: JSON.stringify({ name: 'Casa Matriz Central' }) });
    expect(renameOrg.status).toBe(200);
    const delRoot = await req('/api/iam/orgs/org_1', { method: 'DELETE' });
    expect(delRoot.status).toBe(409);

    // API Key create + revoke removes both D1 row and SESSION_KV entry
    const createKey = await req('/api/iam/api-keys', {
      method: 'POST',
      body: JSON.stringify({ clientMutationId: 'mut_key_1', name: 'POS Agent Key', permissions: ['*', 'mcp.proposal_only'] }),
    });
    expect(createKey.status).toBe(200);
    const keyOut = (await createKey.json()) as { id: string; plainTextKey: string };
    const keyHash = await sha256Hex(keyOut.plainTextKey);
    expect(await env.SESSION_KV.get(`apikey:${keyHash}`, 'text')).not.toBeNull();

    const revokeRes = await req(`/api/iam/api-keys/${keyOut.id}`, { method: 'DELETE' });
    expect(revokeRes.status).toBe(200);
    expect(await env.SESSION_KV.get(`apikey:${keyHash}`, 'text')).toBeNull();
  });

  it('supports task deletion, claim REJECTED/CANCELLED + notes update, and WMS location rename/capacity edit', async () => {
    // Task upsert + delete
    const taskRes = await req('/api/customers/interactions', {
      method: 'POST',
      body: JSON.stringify({ clientMutationId: 'mut_t1', kind: 'task', title: 'Llamar cliente', dueAt: 1765000000 }),
    });
    expect(taskRes.status).toBe(200);
    const task = (await taskRes.json()) as { id: string };
    const delTask = await req(`/api/customers/interactions/${task.id}`, { method: 'DELETE' });
    expect(delTask.status).toBe(200);

    // Claim create + notes edit + CANCELLED transition
    await env.DB.prepare(
      `INSERT INTO crm_parties (id, tenant_id, org_id, party_kind, roles_mask_json, display_name, created_at, updated_at)
       VALUES ('pty_1', 'ten_1', 'org_1', 'person', '["customer"]', 'Cliente Prueba', 1700000000, 1700000000)`,
    ).run();
    const rmaRes = await req('/api/services/rma', {
      method: 'POST',
      body: JSON.stringify({
        clientMutationId: 'mut_rma_1',
        claimNumber: 'WTY-900',
        partyId: 'pty_1',
        priority: 'HIGH',
        lines: [{ sku: 'SKU-1', serialNumber: 'SN-123', qty: 1, reason: 'No enciende' }],
      }),
    });
    expect(rmaRes.status).toBe(200);
    const rma = (await rmaRes.json()) as { id: string };

    const notesRes = await req(`/api/services/claims/${rma.id}/notes`, {
      method: 'PATCH',
      body: JSON.stringify({ notes: 'Placa revisada en laboratorio', serialNumber: 'SN-123-REV' }),
    });
    expect(notesRes.status).toBe(200);

    const cancelRes = await req(`/api/services/claims/${rma.id}/transition`, {
      method: 'POST',
      body: JSON.stringify({ nextStatus: 'CANCELLED' }),
    });
    expect(cancelRes.status).toBe(200);

    const listClaims = await req('/api/services/claims');
    const claimsBody = (await listClaims.json()) as { claims: Array<{ id: string; status: string; linesJson?: string }> };
    const found = claimsBody.claims.find((c) => c.id === rma.id);
    expect(found?.status).toBe('CANCELLED');
    expect(found?.linesJson).toContain('Placa revisada en laboratorio');
    expect(found?.linesJson).toContain('SN-123-REV');

    // WMS Location edit name + capacityUnits
    const locRes = await req('/api/wms/locations', {
      method: 'POST',
      body: JSON.stringify({ locationCode: 'BIN-01', name: 'Rack Inicial', locationKind: 'bin', isColdChain: true, targetTempC: 4 }),
    });
    expect(locRes.status).toBe(201);
    const loc = (await locRes.json()) as { id: string };
    const patchLoc = await req(`/api/wms/locations/${loc.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ name: 'Rack Refrigerado Central', capacityUnits: 450 }),
    });
    expect(patchLoc.status).toBe(200);
    const updatedLoc = (await patchLoc.json()) as { name: string; capacityUnits: number | null };
    expect(updatedLoc.name).toBe('Rack Refrigerado Central');
    expect(updatedLoc.capacityUnits).toBe(450);
  });
});
