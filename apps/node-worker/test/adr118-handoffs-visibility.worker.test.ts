import { env } from 'cloudflare:test';
import { createD1Client } from '@shac/db-d1';
import { generateEd25519KeyPair, signJwtEdDsa } from '@shac/kernel';
import { escalateConversationToHuman } from '@shac/mod-ai-agents';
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

describe('ADR-118 P2 Staff handoffs visibility & Ring 1 ai.kb.upsert proposal flow', () => {
  let publicKeyJwkJson = '';
  let adminToken = '';
  const NOW = 1_760_000_000;

  beforeAll(async () => {
    for (const sql of [sql0001, sql0002, sql0003, sql0004, sql0005, sql0006, sql0007, sql0008, sql0009]) {
      await applySqlScript(env.DB, sql);
    }
    await seedTenantsAndOrgs(env.DB);
    const keys = await generateEd25519KeyPair();
    publicKeyJwkJson = JSON.stringify(keys.publicKeyJwk);
    adminToken = await signJwtEdDsa(
      { sub: 'usr_1', tenantId: 'ten_1', orgId: 'org_1', orgPath: '/org_1', actorType: 'staff', perms: ['*'] },
      keys.privateKeyJwk,
      600,
    );
  });

  beforeEach(async () => {
    await env.CONFIG_KV.put(
      'profile:current',
      JSON.stringify(makeProfile(['iam', 'customers', 'catalog', 'portal', 'automation'])),
    );
    invalidateProfileCache();
    await env.DB.batch([
      env.DB.prepare('DELETE FROM kernel_ai_proposals'),
      env.DB.prepare('DELETE FROM ai_conversations'),
      env.DB.prepare('DELETE FROM auto_inbox_ops'),
      env.DB.prepare('DELETE FROM comm_notifications'),
      env.DB.prepare('DELETE FROM comm_threads_and_messages'),
    ]);
  });

  it('lists handed_off customer_concierge conversations via GET /api/ai/staff/handoffs and resolves into YELLOW ai.kb.upsert proposal', async () => {
    const testEnv = { ...env, JWT_PUBLIC_KEY_JWK: publicKeyJwkJson } as WorkerEnv;
    await env.DB.prepare(
      `INSERT INTO ai_conversations (id, tenant_id, org_id, agent_kind, channel, visitor_or_user_id, status, last_message_at, created_at, updated_at)
       VALUES ('qa-e2e-concierge-002', 'ten_1', 'org_1', 'customer_concierge', 'widget', 'qa-e2e-concierge-002', 'active', ?1, ?1, ?1)`,
    ).bind(NOW).run();

    await escalateConversationToHuman({
      db: createD1Client(env.DB),
      tenantId: 'ten_1',
      orgId: 'org_1',
      conversationId: 'qa-e2e-concierge-002',
      visitorId: 'qa-e2e-concierge-002',
      reason: 'hablar con asesor humano',
      nowSec: NOW,
    });

    const listRes = await workerApp.request(
      'http://localhost/api/ai/staff/handoffs?status=handed_off',
      { method: 'GET', headers: { authorization: `Bearer ${adminToken}` } },
      testEnv,
    );
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as {
      ok: boolean;
      items: Array<{ id: string; status: string; handoffSummary: string | null }>;
    };
    expect(listBody.ok).toBe(true);
    expect(listBody.items.some((i) => i.id === 'qa-e2e-concierge-002' && i.status === 'handed_off')).toBe(true);

    const resolveRes = await workerApp.request(
      'http://localhost/api/ai/staff/handoffs/qa-e2e-concierge-002/resolve',
      {
        method: 'POST',
        headers: { authorization: `Bearer ${adminToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ resolutionTitle: 'Horario de Atencion', resolutionAnswer: 'Lunes a viernes de 9am a 6pm.' }),
      },
      testEnv,
    );
    expect(resolveRes.status).toBe(200);

    const propRes = await workerApp.request(
      'http://localhost/api/automation/proposals',
      { method: 'GET', headers: { authorization: `Bearer ${adminToken}` } },
      testEnv,
    );
    expect(propRes.status).toBe(200);
    const propBody = (await propRes.json()) as {
      items: Array<{ target_command_id: string; disposition: string }>;
    };
    expect(propBody.items.some((p) => p.target_command_id === 'ai.kb.upsert' && p.disposition === 'PENDING')).toBe(true);
  });
});
