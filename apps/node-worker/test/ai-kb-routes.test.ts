import { env } from 'cloudflare:test';
import { wrapD1WithCounter } from '@shac/db-d1';
import { generateEd25519KeyPair, sha256Hex, signJwtEdDsa, type TenantMarketProfile } from '@shac/kernel';
import { getCurrentPeriodYm } from '@shac/mod-ai-agents';
import { hc } from 'hono/client';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import sql0001 from '../../../packages/db-d1/migrations/0001_phase1_iam_core.sql?raw';
import sql0002 from '../../../packages/db-d1/migrations/0002_phase2_universal_trunk.sql?raw';
import sql0003 from '../../../packages/db-d1/migrations/0003_phase3_pos_wms_regional.sql?raw';
import sql0004 from '../../../packages/db-d1/migrations/0004_phase6_spaces_leases.sql?raw';
import sql0005 from '../../../packages/db-d1/migrations/0005_phase7_services_cases_finance_portal.sql?raw';
import sql0006 from '../../../packages/db-d1/migrations/0006_phase8_physical_iot.sql?raw';
import sql0007 from '../../../packages/db-d1/migrations/0007_hardening_outbox_and_audit.sql?raw';
import sql0008 from '../../../packages/db-d1/migrations/0008_hash_chain_audit_and_cf_indexes.sql?raw';
import sql0009 from '../../../packages/db-d1/migrations/0009_ai_agent_platform.sql?raw';
import { invalidateProfileCache, workerApp, type AppRouter, type WorkerEnv } from '../src/router.js';
import { callMcp, mockCtx } from './phase3-helpers.js';
import { createTestAiWorkerEnv } from './ai-rpc-test-helpers.js';
import { applySqlScript, makeProfile, seedTenantsAndOrgs } from './test-helpers.js';

const MODULES = ['core', 'iam', 'customers', 'catalog', 'pos', 'automation'];
const BYOK_KEK = 'shac-test-byok-kek-secret-08b';

async function callKbRoute<T>(path: string, testEnv: WorkerEnv, token: string | null, body?: unknown): Promise<{ status: number; data: T }> {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await workerApp.fetch(
    new Request(`https://example.com${path}`, { method: body === undefined ? 'GET' : 'POST', headers, body: body === undefined ? undefined : JSON.stringify(body) }),
    testEnv,
    mockCtx,
  );
  const text = await res.text();
  try { return { status: res.status, data: JSON.parse(text) as T }; } catch { return { status: res.status, data: text as unknown as T }; }
}

function makeProProfile(): TenantMarketProfile {
  const base = makeProfile(MODULES);
  return {
    ...base,
    entitlements: {
      ...base.entitlements,
      aiProvider: { planTier: 'pro', monthlyStaffTurnsLimit: 5000, monthlyCustomerTurnsLimit: 5000, allowByok: true, customerAgentEnabled: true, whatsappEnabled: true },
    },
  };
}

describe('T-AI-08b Staff KB Routes, ai.kb.upsert Command, & Masked BYOK Profiles', () => {
  let publicKeyJwkJson = '', adminToken = '', cashierToken = '', portalToken = '', ten2AdminToken = '';
  const apiKeyToken = 'mk_live_kb_blocked_01';

  beforeAll(async () => {
    for (const sql of [sql0001, sql0002, sql0003, sql0004, sql0005, sql0006, sql0007, sql0008, sql0009]) await applySqlScript(env.DB, sql);
    await seedTenantsAndOrgs(env.DB);
    await env.DB.prepare(
      `INSERT OR IGNORE INTO iam_organizations (id, tenant_id, parent_id, root_id, tree_path, depth, slug, name, org_kind, timezone, is_primary, is_active, created_at, updated_at)
       VALUES ('org_1_other', 'ten_1', NULL, 'org_1_other', '/org_1_other', 0, 'other-1', 'Other Org', 'company', 'UTC', 0, 1, 1700000000, 1700000000)`,
    ).run();

    const keys = await generateEd25519KeyPair();
    publicKeyJwkJson = JSON.stringify(keys.publicKeyJwk);
    adminToken = await signJwtEdDsa({ sub: 'usr_admin_1', tenantId: 'ten_1', orgId: 'org_1', orgPath: '/org_1', actorType: 'staff', perms: ['*'] }, keys.privateKeyJwk, 600);
    cashierToken = await signJwtEdDsa({ sub: 'usr_cashier_1', tenantId: 'ten_1', orgId: 'org_1', orgPath: '/org_1', actorType: 'staff', perms: ['automation.proposals.decide', 'pos.*'] }, keys.privateKeyJwk, 600);
    portalToken = await signJwtEdDsa({ sub: 'usr_portal_1', tenantId: 'ten_1', orgId: 'org_1', orgPath: '/org_1', actorType: 'portal_user', perms: ['portal.*'] }, keys.privateKeyJwk, 600);
    ten2AdminToken = await signJwtEdDsa({ sub: 'usr_admin_2', tenantId: 'ten_2', orgId: 'org_2', orgPath: '/org_2', actorType: 'staff', perms: ['*'] }, keys.privateKeyJwk, 600);
    await env.SESSION_KV.put(`apikey:${await sha256Hex(apiKeyToken)}`, JSON.stringify({ keyId: 'key_kb_1', tenantId: 'ten_1', orgId: 'org_1', orgPath: '/org_1', perms: ['*'] }));
  });

  beforeEach(async () => {
    await env.CONFIG_KV.put('profile:current', JSON.stringify(makeProfile(MODULES)));
    invalidateProfileCache();
    await env.DB.batch([
      env.DB.prepare('DELETE FROM ai_knowledge_docs'), env.DB.prepare('DELETE FROM ai_agent_profiles'),
      env.DB.prepare('DELETE FROM ai_usage_ledger'), env.DB.prepare('DELETE FROM kernel_ai_proposals'),
      env.DB.prepare('DELETE FROM kernel_idempotency_keys'),
    ]);
  });

  const makeTestEnv = (opts: { db?: D1Database; kek?: string; aiSearchPut?: ReturnType<typeof vi.fn> } = {}): WorkerEnv =>
    createTestAiWorkerEnv({ ...env, DB: opts.db ?? env.DB, JWT_PUBLIC_KEY_JWK: publicKeyJwkJson } as WorkerEnv, { DB: opts.db ?? env.DB, ...(opts.kek !== undefined ? { BYOK_KEK_SECRET: opts.kek } : {}), ...(opts.aiSearchPut ? { AI_SEARCH: { put: opts.aiSearchPut } } : {}) });

  it('1. enforces 401 unauthenticated, 403 RBAC/actor checks, and applyProfilePatch tenant mismatch guard', async () => {
    const testEnv = makeTestEnv();
    expect((await callKbRoute('/api/ai/kb/docs', testEnv, null)).status).toBe(401);
    expect((await callKbRoute('/api/ai/kb/profiles', testEnv, null)).status).toBe(401);
    expect((await callKbRoute('/api/ai/kb/docs', testEnv, portalToken)).status).toBe(403);
    expect((await callKbRoute('/api/ai/kb/profiles', testEnv, apiKeyToken)).status).toBe(403);

    const cashierDoc = await callKbRoute<{ error: { code: string } }>('/api/ai/kb/docs', testEnv, cashierToken, { title: 'Denied', contentText: 'Should fail' });
    expect(cashierDoc.status).toBe(403);
    expect(cashierDoc.data.error.code).toBe('FORBIDDEN');

    const cashierProf = await callKbRoute<{ error: { code: string } }>('/api/ai/kb/profiles', testEnv, cashierToken, { agentKind: 'staff_copilot', displayName: 'Denied' });
    expect(cashierProf.status).toBe(403);
    expect(cashierProf.data.error.code).toBe('FORBIDDEN');

    const nowSec = Math.floor(Date.now() / 1000);
    await env.DB.prepare(
      `INSERT INTO kernel_ai_proposals (id, tenant_id, org_id, owner_user_id, agent_id, model_id, target_command_id, target_record_id, proposed_diff_json, confidence_bps, disposition, created_at, updated_at)
       VALUES ('prop_ten2_patch', 'ten_2', 'org_2', 'usr_admin_2', 'staff_copilot', 'llama-3.3-70b', 'system.profile.patch', NULL, '{"after":{"regionPack":"co"}}', 9500, 'PENDING', ?1, ?1)`,
    ).bind(nowSec).run();
    const patchDeny = await callKbRoute<{ error: { code: string; message: string } }>(
      '/api/automation/proposals/decide', testEnv, ten2AdminToken,
      { clientMutationId: 'mut-patch-ten2', proposalId: 'prop_ten2_patch', decision: 'APPROVED', humanConfirmed: true },
    );
    expect(patchDeny.status).toBe(403);
    expect(patchDeny.data.error.code).toBe('FORBIDDEN');
    expect(patchDeny.data.error.message).toContain('Tenant mismatch');
  });

  it('2. isolates multi-tenant KB docs, enforces > 10 MiB 413, and executes GET /docs & POST /search in <= 2 D1 queries', async () => {
    const aiSearchPut = vi.fn().mockResolvedValue({ ok: true });
    const testEnv = makeTestEnv({ aiSearchPut });

    const pubRes = await callKbRoute<{ ok: boolean; docId: string; indexedInAiSearch: boolean }>('/api/ai/kb/docs', testEnv, adminToken, {
      docId: 'kb_pub_1', category: 'shipping', title: 'Envios nacionales', contentText: 'Despacho en 24 horas a todo el pais.', keywords: ['envios'], isPublic: true,
    });
    expect(pubRes.status).toBe(201);
    expect(pubRes.data).toMatchObject({ ok: true, docId: 'kb_pub_1', indexedInAiSearch: true });
    expect(aiSearchPut).toHaveBeenCalledWith(expect.objectContaining({ key: 'kb/ten_1/org_1/kb_pub_1' }));

    expect((await callKbRoute<{ ok: boolean }>('/api/ai/kb/docs', testEnv, adminToken, {
      docId: 'kb_priv_1', category: 'internal', title: 'Envios VIP interno', contentText: 'Descuento interno de envios para gerentes.', isPublic: false,
    })).status).toBe(201);
    expect((await callKbRoute<{ ok: boolean }>('/api/ai/kb/docs', testEnv, ten2AdminToken, {
      docId: 'kb_ten2_1', category: 'shipping', title: 'Envios Tenant 2', contentText: 'Solo para tenant dos.', isPublic: true,
    })).status).toBe(201);

    const scopeRes = await callKbRoute<{ error: { code: string } }>('/api/ai/kb/docs', testEnv, adminToken, { title: 'Cross org', contentText: 'Denied', orgId: 'org_1_other' });
    expect(scopeRes.status).toBe(403);
    expect(scopeRes.data.error.code).toBe('FORBIDDEN_ORG_SCOPE');

    const tooBig = await callKbRoute<{ error: { code: string } }>('/api/ai/kb/docs', testEnv, adminToken, { title: 'Huge Doc', contentText: 'A'.repeat(10 * 1024 * 1024 + 64) });
    expect(tooBig.status).toBe(413);
    expect(tooBig.data.error.code).toBe('KB_DOCUMENT_TOO_LARGE');

    const listCounter = wrapD1WithCounter(env.DB);
    const listRes = await callKbRoute<{ ok: boolean; items: Array<{ id: string }> }>('/api/ai/kb/docs', makeTestEnv({ db: listCounter.db }), adminToken);
    expect(listRes.status).toBe(200);
    expect(listCounter.getQueryCount()).toBeLessThanOrEqual(2);
    expect(listRes.data.ok).toBe(true);
    expect(listRes.data.items.map((d) => d.id).sort()).toEqual(['kb_priv_1', 'kb_pub_1']);

    const searchCounter = wrapD1WithCounter(env.DB);
    const searchRes = await callKbRoute<{ ok: boolean; tenantId: string; results: Array<{ id: string }> }>(
      '/api/ai/kb/search', makeTestEnv({ db: searchCounter.db }), adminToken, { query: 'envios', audience: 'public' },
    );
    expect(searchRes.status).toBe(200);
    expect(searchCounter.getQueryCount()).toBeLessThanOrEqual(2);
    expect(searchRes.data.ok).toBe(true);
    expect(searchRes.data.tenantId).toBe('ten_1');
    expect(searchRes.data.results.map((r) => r.id)).toEqual(['kb_pub_1']);
  });

  it('3. executes ai.kb.upsert idempotently via POST /api/automation/proposals/decide and exposes MCP tool', async () => {
    const testEnv = makeTestEnv();
    const nowSec = Math.floor(Date.now() / 1000);
    await env.DB.prepare(
      `INSERT INTO kernel_ai_proposals (id, tenant_id, org_id, owner_user_id, agent_id, model_id, target_command_id, target_record_id, proposed_diff_json, confidence_bps, disposition, created_at, updated_at)
       VALUES ('prop_kb_1', 'ten_1', 'org_1', 'usr_admin_1', 'staff_copilot', 'llama-3.3-70b', 'ai.kb.upsert', NULL, ?1, 9100, 'PENDING', ?2, ?2)`,
    ).bind(JSON.stringify({ docId: 'kb_from_prop_1', category: 'faq', title: 'Horario de tienda', contentText: 'Abrimos de 8am a 6pm.', keywords: ['horario'], isPublic: true }), nowSec).run();

    const cashierApprove = await callKbRoute<{ error: { code: string } }>('/api/automation/proposals/decide', testEnv, cashierToken, {
      clientMutationId: 'mut-kb-cashier', proposalId: 'prop_kb_1', decision: 'APPROVED', humanConfirmed: true,
    });
    expect(cashierApprove.status).toBe(403);
    expect(cashierApprove.data.error.code).toBe('FORBIDDEN');

    const decideRes = await callKbRoute<{ disposition: string; executionStatus: string }>('/api/automation/proposals/decide', testEnv, adminToken, {
      clientMutationId: 'mut-kb-admin', proposalId: 'prop_kb_1', decision: 'APPROVED', humanConfirmed: true,
    });
    expect(decideRes.status).toBe(200);
    expect(decideRes.data).toMatchObject({ disposition: 'APPROVED', executionStatus: 'EXECUTED' });

    const kbRow = await env.DB.prepare(`SELECT id, tenant_id, title, content_text FROM ai_knowledge_docs WHERE id = 'kb_from_prop_1' AND tenant_id = 'ten_1'`).first<{ id: string; tenant_id: string; title: string; content_text: string }>();
    expect(kbRow).toEqual({ id: 'kb_from_prop_1', tenant_id: 'ten_1', title: 'Horario de tienda', content_text: 'Abrimos de 8am a 6pm.' });

    const toolsRpc = await callMcp(workerApp, testEnv, adminToken, 'tools/list', {}, 31);
    const toolNames = (toolsRpc.result as { tools: Array<{ name: string }> }).tools.map((t) => t.name);
    expect(toolNames).toContain('ai.kb.upsert');
  });

  it('4. manages BYOK agent profiles with origin validation, zero secret leak, quota metrics in <= 2 D1 queries, and typed RPC', async () => {
    const starterEnv = makeTestEnv({ kek: BYOK_KEK });
    const starterByok = await callKbRoute<{ error: { code: string } }>('/api/ai/kb/profiles', starterEnv, adminToken, {
      agentKind: 'staff_copilot', displayName: 'Staff Bot', providerMode: 'byok', providerId: 'openai', modelId: 'gpt-4o-mini',
      rawApiKey: 'sk-test-supersecret-9876', allowedOrigins: [], isEnabled: true, config: {},
    });
    expect(starterByok.status).toBe(403);
    expect(starterByok.data.error.code).toBe('BYOK_NOT_ALLOWED');

    await env.CONFIG_KV.put('profile:current', JSON.stringify(makeProProfile()));
    invalidateProfileCache();

    expect((await callKbRoute<{ error: { code: string } }>('/api/ai/kb/profiles', makeTestEnv(), adminToken, {
      agentKind: 'staff_copilot', displayName: 'Staff Bot', providerMode: 'byok', providerId: 'openai', modelId: 'gpt-4o-mini',
      rawApiKey: 'sk-test-supersecret-9876', allowedOrigins: [], isEnabled: true, config: {},
    })).status).toBe(400);

    expect((await callKbRoute<{ error: { code: string } }>('/api/ai/kb/profiles', starterEnv, adminToken, {
      agentKind: 'customer_concierge', displayName: 'Concierge', providerMode: 'managed', providerId: 'workers-ai',
      modelId: '@cf/meta/llama-3.3-70b-instruct-fp8-fast', allowedOrigins: ['javascript:evil'], isEnabled: true, config: {},
    })).status).toBe(400);

    const saveByok = await callKbRoute<{ ok: boolean; profile: { maskedApiKey: string | null; hasApiKey: boolean; allowedOrigins: string[] } }>(
      '/api/ai/kb/profiles', starterEnv, adminToken, {
        agentKind: 'staff_copilot', displayName: 'Pro Staff Bot', personaPrompt: 'Ayuda al equipo', tone: 'direct',
        providerMode: 'byok', providerId: 'openai', modelId: 'gpt-4o-mini', rawApiKey: 'sk-test-supersecret-9876',
        allowedOrigins: ['https://tienda.example.com', 'http://localhost:5173'], isEnabled: true, config: { maxSteps: 4 },
      },
    );
    expect(saveByok.status).toBe(200);
    expect(saveByok.data.profile).toMatchObject({ hasApiKey: true, maskedApiKey: 'sk-t***9876', allowedOrigins: ['https://tienda.example.com', 'http://localhost:5173'] });
    const saveRaw = JSON.stringify(saveByok.data);
    expect(saveRaw).not.toContain('sk-test-supersecret-9876');
    expect(saveRaw).not.toContain('apiKeyEnc');
    expect(saveRaw).not.toContain('v1:');

    const periodYm = getCurrentPeriodYm();
    const nowSec = Math.floor(Date.now() / 1000);
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO ai_agent_profiles (id, tenant_id, org_id, agent_kind, display_name, provider_mode, provider_id, model_id, allowed_origins_json, is_enabled, created_at, updated_at)
         VALUES ('prof_conc_1', 'ten_1', 'org_1', 'customer_concierge', 'Public Bot', 'managed', 'workers-ai', '@cf/meta/llama-3.1-8b-instruct', '["https://tienda.example.com"]', 1, ?1, ?1)`,
      ).bind(nowSec),
      env.DB.prepare(
        `INSERT INTO ai_usage_ledger (id, tenant_id, org_id, agent_kind, provider_mode, model_id, period_ym, turns_count, input_tokens, output_tokens, estimated_cost_minor, updated_at)
         VALUES ('usg_staff_80', 'ten_1', 'org_1', 'staff_copilot', 'managed', '@cf/meta/llama-3.3-70b-instruct-fp8-fast', ?1, 4000, 10000, 5000, 100, ?2),
                ('usg_conc_100', 'ten_1', 'org_1', 'customer_concierge', 'managed', '@cf/meta/llama-3.1-8b-instruct', ?1, 5000, 12000, 6000, 120, ?2)`,
      ).bind(periodYm, nowSec),
    ]);

    const profCounter = wrapD1WithCounter(env.DB);
    const getProf = await callKbRoute<{
      ok: boolean;
      items: Array<{ agentKind: string; maskedApiKey: string | null; quota: { turnsUsed: number; turnsLimit: number; usagePct: number; warning80Pct: boolean; exhausted: boolean; allowByok: boolean; bypassedManagedQuota: boolean } }>;
    }>('/api/ai/kb/profiles', makeTestEnv({ db: profCounter.db, kek: BYOK_KEK }), adminToken);
    expect(getProf.status).toBe(200);
    expect(profCounter.getQueryCount()).toBeLessThanOrEqual(2);
    const getRaw = JSON.stringify(getProf.data);
    expect(getRaw).not.toContain('sk-test-supersecret-9876');
    expect(getRaw).not.toContain('apiKeyEnc');
    expect(getRaw).not.toContain('v1:');

    expect(getProf.data.items.find((p) => p.agentKind === 'staff_copilot')?.maskedApiKey).toBe('sk-t***9876');
    expect(getProf.data.items.find((p) => p.agentKind === 'staff_copilot')?.quota).toMatchObject({ turnsUsed: 4000, turnsLimit: 5000, usagePct: 80, allowByok: true, bypassedManagedQuota: true, exhausted: false });
    expect(getProf.data.items.find((p) => p.agentKind === 'customer_concierge')?.quota).toMatchObject({ turnsUsed: 5000, turnsLimit: 5000, usagePct: 100, warning80Pct: true, exhausted: true, allowByok: true, bypassedManagedQuota: false });

    const rpc = hc<AppRouter>('https://example.com');
    const checkRpc = async () => {
      const r1 = await rpc.api.ai.kb.docs.$get();
      const r2 = await rpc.api.ai.kb.search.$post({ json: { query: 'test', audience: 'staff' } });
      const r3 = await rpc.api.ai.kb.profiles.$get();
      return { r1, r2, r3 };
    };
    expect(typeof checkRpc).toBe('function');
  });
});
