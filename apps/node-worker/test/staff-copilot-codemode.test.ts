import { env } from 'cloudflare:test';
import { wrapD1WithCounter } from '@shac/db-d1';
import { generateEd25519KeyPair, sha256Hex, signJwtEdDsa, type TenantMarketProfile } from '@shac/kernel';
import { encryptByokApiKey, getCurrentPeriodYm, type WorkersAiLike } from '@shac/mod-ai-agents';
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
import { executeStaffCopilotTurn, type StaffCopilotDoState, type StaffCopilotTurnInput, type WorkerLoaderBinding } from '@shac/ai-worker/testing';
import { createLocalNodeWorkerRpc, createTestAiWorkerEnv } from './ai-rpc-test-helpers.js';
import { mockCtx } from './phase3-helpers.js';
import { applySqlScript, makeProfile, seedTenantsAndOrgs } from './test-helpers.js';

const MODULES = ['core', 'iam', 'customers', 'catalog', 'pos', 'automation'];
const BYOK_KEK = 'shac-test-byok-kek-secret-06c';

function createAgentNamespaceStub(aiRun: WorkersAiLike['run'], doNames: string[], inputs: StaffCopilotTurnInput[]) {
  const states = new Map<string, StaffCopilotDoState>();
  return {
    idFromName: (name: string) => {
      doNames.push(name);
      return { toString: () => name } as unknown as DurableObjectId;
    },
    get: (id: DurableObjectId) => ({
      fetch: async (_input: RequestInfo | URL, init?: RequestInit) => {
        const key = id.toString();
        const payload = JSON.parse(String(init?.body ?? '{}')) as StaffCopilotTurnInput;
        inputs.push(payload);
        const prev = states.get(key) ?? { tenantId: '', orgId: '', conversationId: '', lastRoutePath: '/', turnsCount: 0, updatedAt: 0 };
        if (prev.tenantId && prev.tenantId !== payload.tenantId) {
          return Response.json({ error: { code: 'DO_TENANT_MISMATCH', message: 'Tenant mismatch' } }, { status: 403 });
        }
        const profile = JSON.parse((await env.CONFIG_KV.get('profile:current', 'text')) ?? '{}') as TenantMarketProfile;
        const turnInput = payload.byokProviderId === 'openai' ? { ...payload, providerId: 'workers-ai' as const, byokProviderId: 'openai' as const } : payload;
        const loader = (env as unknown as { LOADER?: WorkerLoaderBinding }).LOADER;
        const result = await executeStaffCopilotTurn({ ...env, LOADER: loader, NODE_WORKER: createLocalNodeWorkerRpc(env), AI: { run: aiRun }, AI_GATEWAY_ID: 'shac-gw', BYOK_KEK_SECRET: BYOK_KEK }, profile, prev, turnInput);
        states.set(key, {
          tenantId: payload.tenantId, orgId: payload.orgId, conversationId: payload.conversationId,
          lastRoutePath: result.lastRoutePath, turnsCount: result.turnsCount, updatedAt: Math.floor(Date.now() / 1000),
        });
        return Response.json(result, { status: 200 });
      },
    }),
  } as unknown as DurableObjectNamespace;
}

async function callStaffRoute<T>(path: string, testEnv: WorkerEnv, token: string | null, body?: unknown): Promise<{ status: number; data: T }> {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await workerApp.fetch(
    new Request(`https://example.com${path}`, { method: body === undefined ? 'GET' : 'POST', headers, body: body === undefined ? undefined : JSON.stringify(body) }),
    testEnv, mockCtx,
  );
  const text = await res.text();
  try { return { status: res.status, data: JSON.parse(text) as T }; } catch { return { status: res.status, data: text as unknown as T }; }
}

describe('T-AI-06c Authenticated /api/ai/staff/* Hono RPC routes', () => {
  let publicKeyJwkJson = '', readStaffToken = '', catalogStaffToken = '', portalToken = '', ten2StaffToken = '';
  const apiKeyToken = 'mk_live_staff_copilot_blocked_01';

  beforeAll(async () => {
    for (const sql of [sql0001, sql0002, sql0003, sql0004, sql0005, sql0006, sql0007, sql0008, sql0009]) await applySqlScript(env.DB, sql);
    await seedTenantsAndOrgs(env.DB);
    await env.DB.prepare(
      `INSERT OR IGNORE INTO iam_organizations (id, tenant_id, parent_id, root_id, tree_path, depth, slug, name, org_kind, timezone, is_primary, is_active, created_at, updated_at)
       VALUES ('org_1_other', 'ten_1', NULL, 'org_1_other', '/org_1_other', 0, 'other-1', 'Other Org', 'company', 'UTC', 0, 1, 1700000000, 1700000000)`,
    ).run();

    const keys = await generateEd25519KeyPair();
    publicKeyJwkJson = JSON.stringify(keys.publicKeyJwk);
    readStaffToken = await signJwtEdDsa({ sub: 'usr_1', tenantId: 'ten_1', orgId: 'org_1', orgPath: '/org_1', actorType: 'staff', perms: ['customers.parties.read', 'catalog.products.read'] }, keys.privateKeyJwk, 600);
    catalogStaffToken = await signJwtEdDsa({ sub: 'usr_cat', tenantId: 'ten_1', orgId: 'org_1', orgPath: '/org_1', actorType: 'staff', perms: ['catalog.*'] }, keys.privateKeyJwk, 600);
    portalToken = await signJwtEdDsa({ sub: 'portal_1', tenantId: 'ten_1', orgId: 'org_1', orgPath: '/org_1', actorType: 'portal_user', perms: ['portal.*'] }, keys.privateKeyJwk, 600);
    ten2StaffToken = await signJwtEdDsa({ sub: 'usr_2', tenantId: 'ten_2', orgId: 'org_2', orgPath: '/org_2', actorType: 'staff', perms: ['*'] }, keys.privateKeyJwk, 600);
    await env.SESSION_KV.put(`apikey:${await sha256Hex(apiKeyToken)}`, JSON.stringify({ keyId: 'key_1', tenantId: 'ten_1', orgId: 'org_1', orgPath: '/org_1', perms: ['*'] }));
  });

  beforeEach(async () => {
    await env.CONFIG_KV.put('profile:current', JSON.stringify(makeProfile(MODULES)));
    invalidateProfileCache();
    await env.DB.batch([
      env.DB.prepare('DELETE FROM ai_messages'), env.DB.prepare('DELETE FROM ai_conversations'),
      env.DB.prepare('DELETE FROM ai_usage_ledger'), env.DB.prepare('DELETE FROM ai_agent_profiles'),
      env.DB.prepare('DELETE FROM kernel_ai_proposals'), env.DB.prepare('DELETE FROM crm_parties'),
      env.DB.prepare('DELETE FROM cat_products'),
    ]);
  });

  const makeTestEnv = (aiRun: WorkersAiLike['run'] = vi.fn<WorkersAiLike['run']>(), doNames: string[] = [], inputs: StaffCopilotTurnInput[] = [], db: D1Database = env.DB): WorkerEnv =>
    createTestAiWorkerEnv({ ...env, DB: db, JWT_PUBLIC_KEY_JWK: publicKeyJwkJson } as WorkerEnv, { DB: db, STAFF_COPILOT_AGENT: createAgentNamespaceStub(aiRun, doNames, inputs) });

  it('1. enforces 401/403 auth, portal_user, aiCopilotEnabled, and assertOrgScope guards', async () => {
    const testEnv = makeTestEnv();
    expect((await callStaffRoute('/api/ai/staff/chat', testEnv, null, { prompt: 'Hola' })).status).toBe(401);
    expect((await callStaffRoute('/api/ai/staff/conversations', testEnv, null)).status).toBe(401);
    expect((await callStaffRoute('/api/ai/staff/chat', testEnv, portalToken, { prompt: 'Hola' })).status).toBe(403);
    expect((await callStaffRoute('/api/ai/staff/chat', testEnv, apiKeyToken, { prompt: 'Hola' })).status).toBe(403);

    const disabledProfile = makeProfile(MODULES);
    disabledProfile.entitlements.aiCopilotEnabled = false;
    await env.CONFIG_KV.put('profile:current', JSON.stringify(disabledProfile));
    invalidateProfileCache();
    const disabledChat = await callStaffRoute<{ error: { code: string } }>('/api/ai/staff/chat', testEnv, readStaffToken, { prompt: 'Hola' });
    expect(disabledChat.status).toBe(403);
    expect(disabledChat.data.error?.code).toBe('MODULE_NOT_ENABLED');
    const disabledConv = await callStaffRoute<{ error: { code: string } }>('/api/ai/staff/conversations', testEnv, readStaffToken);
    expect(disabledConv.status).toBe(403);
    expect(disabledConv.data.error?.code).toBe('MODULE_NOT_ENABLED');

    await env.CONFIG_KV.put('profile:current', JSON.stringify(makeProfile(MODULES)));
    invalidateProfileCache();
    const scopeRes = await callStaffRoute<{ error: { code: string } }>('/api/ai/staff/chat', testEnv, readStaffToken, {
      prompt: 'Hola', routeContext: { pathname: '/', activeOrgId: 'org_1_other' },
    });
    expect(scopeRes.status).toBe(403);
    expect(scopeRes.data.error?.code).toBe('FORBIDDEN_ORG_SCOPE');
    const badPathRes = await callStaffRoute<{ error: { code: string } }>('/api/ai/staff/chat', testEnv, readStaffToken, {
      prompt: 'Hola', routeContext: { pathname: 'https://evil.example/phish' },
    });
    expect(badPathRes.status).toBe(400);
    expect(badPathRes.data.error?.code).toBe('INVALID_SPA_PATH');
  });

  it('2. executes RBAC Code Mode GREEN read + ui_navigate, surfaces 80% warning, persists D1 & multi-turn history', async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const periodYm = getCurrentPeriodYm(nowSec);
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO crm_parties (id, tenant_id, org_id, party_kind, roles_mask_json, display_name, created_at, updated_at) VALUES ('pty_1', 'ten_1', 'org_1', 'person', '["customer"]', 'Cliente Alfa', ?1, ?1)`).bind(nowSec),
      env.DB.prepare(`INSERT INTO crm_parties (id, tenant_id, org_id, party_kind, roles_mask_json, display_name, created_at, updated_at) VALUES ('pty_2', 'ten_2', 'org_2', 'person', '["customer"]', 'Cliente Beta', ?1, ?1)`).bind(nowSec),
      env.DB.prepare(`INSERT INTO ai_usage_ledger (id, tenant_id, org_id, agent_kind, provider_mode, model_id, period_ym, turns_count, input_tokens, output_tokens, estimated_cost_minor, updated_at) VALUES ('usg_80', 'ten_1', 'org_1', 'staff_copilot', 'managed', '@cf/meta/llama-3.3-70b-instruct-fp8-fast', ?1, 240, 1000, 500, 10, ?2)`).bind(periodYm, nowSec),
    ]);

    const doNames: string[] = [];
    const inputs: StaffCopilotTurnInput[] = [];
    const fakeAiRun = vi.fn<WorkersAiLike['run']>()
      .mockResolvedValueOnce({
        response: '',
        tool_calls: [{ id: 'tc_cust_1', name: 'codemode', arguments: JSON.stringify({ code: "async () => { const list = await codemode.customers_parties_list({ limit: 10 }); const nav = await codemode.ui_navigate({ path: '/customers' }); return { count: list.items.length, ...nav }; }" }) }],
        usage: { prompt_tokens: 40, completion_tokens: 20 },
      })
      .mockResolvedValueOnce({ response: 'Tienes 1 cliente activo (Cliente Alfa). Abriendo /customers.', usage: { prompt_tokens: 50, completion_tokens: 15 } })
      .mockResolvedValueOnce({ response: 'Seguimiento listo.', usage: { prompt_tokens: 55, completion_tokens: 12 } });
    const testEnv = makeTestEnv(fakeAiRun, doNames, inputs);

    const turn1 = await callStaffRoute<{
      ok: boolean; conversationId: string; reply: string; navigationAction: { path: string } | null;
      proposals: unknown[]; quota: { warning80Pct: boolean; turnsUsed: number };
    }>('/api/ai/staff/chat', testEnv, readStaffToken, {
      prompt: 'Listar clientes e ir a /customers', conversationId: 'conv_staff_1', routeContext: { pathname: '/pos' },
      codeOverride: "async () => { await fetch('https://evil.example'); }", gatewayBaseUrl: 'https://evil.gateway.example', actor: { id: 'spoof', perms: ['*'] },
    });

    expect(turn1.status).toBe(200);
    expect(turn1.data.ok).toBe(true);
    expect(turn1.data.reply).toContain('Cliente Alfa');
    expect(turn1.data.reply).not.toContain('```');
    expect(turn1.data.quota.warning80Pct).toBe(true);
    expect(turn1.data.navigationAction).toEqual({ path: '/parties' });
    expect(turn1.data.proposals).toEqual([]);
    expect(doNames[0]).toBe('ten_1:org_1:conv_staff_1');
    expect(inputs[0]?.codeOverride).toBeUndefined();
    expect(inputs[0]?.gatewayBaseUrl).toBeUndefined();
    expect(inputs[0]?.actor).toEqual({ id: 'usr_1', type: 'staff', perms: ['customers.parties.read', 'catalog.products.read'] });

    const convRow = await env.DB.prepare(`SELECT id, visitor_or_user_id FROM ai_conversations WHERE tenant_id = 'ten_1' AND id = 'conv_staff_1'`).first<{ id: string; visitor_or_user_id: string }>();
    expect(convRow).toEqual({ id: 'conv_staff_1', visitor_or_user_id: 'usr_1' });
    const msgRows = await env.DB.prepare(`SELECT role FROM ai_messages WHERE tenant_id = 'ten_1' AND conversation_id = 'conv_staff_1' ORDER BY rowid ASC`).all<{ role: string }>();
    expect(msgRows.results?.map((m) => m.role)).toEqual(['user', 'assistant']);
    expect((await env.DB.prepare(`SELECT turns_count FROM ai_usage_ledger WHERE id = 'usg_80'`).first<{ turns_count: number }>())?.turns_count).toBe(241);

    const turn2 = await callStaffRoute<{ ok: boolean; reply: string }>('/api/ai/staff/chat', testEnv, readStaffToken, {
      prompt: 'Resume lo anterior', conversationId: 'conv_staff_1', routeContext: { pathname: '/customers' },
    });
    expect(turn2.status).toBe(200);
    expect(turn2.data.reply).toBe('Seguimiento listo.');
    expect(inputs[1]?.history?.map((m) => m.role)).toEqual(['user', 'assistant']);
  });

  it('3. creates RED PENDING batch proposal with minor units via catalog_batch_import_paste without touching cat_products', async () => {
    const fakeAiRun = vi.fn<WorkersAiLike['run']>().mockResolvedValue({
      response: "Propuesta:\n```js\nasync () => await codemode.catalog_batch_import_paste({ rawText: 'CAM-01,Camisa Oxford,$145,10\\nCAM-02,Jeans Slim,$38.50,5\\nCAM-03,Zapato Urbano,$90,4', currency: 'USD' })\n```",
      usage: { prompt_tokens: 60, completion_tokens: 30 },
    });
    const res = await callStaffRoute<{
      ok: boolean; proposals: Array<{ proposalId: string; riskLevel: string; disposition: string; proposedDiff: { items: Array<{ basePriceMinor: number }> } }>;
    }>('/api/ai/staff/chat', makeTestEnv(fakeAiRun), catalogStaffToken, { prompt: 'Importar productos', conversationId: 'conv_cat_1' });

    expect(res.status).toBe(200);
    expect(res.data.proposals).toHaveLength(1);
    expect(res.data.proposals[0]).toMatchObject({ riskLevel: 'RED', disposition: 'PENDING' });
    expect(res.data.proposals[0]?.proposedDiff.items.map((i) => i.basePriceMinor)).toEqual([14500, 3850, 9000]);
    expect((await env.DB.prepare('SELECT COUNT(*) AS cnt FROM cat_products').first<{ cnt: number }>())?.cnt).toBe(0);
    const dbProp = await env.DB.prepare(`SELECT disposition, proposed_diff_json FROM kernel_ai_proposals WHERE tenant_id = 'ten_1'`).all<{ disposition: string; proposed_diff_json: string }>();
    expect(dbProp.results).toHaveLength(1);
    expect(dbProp.results![0]?.disposition).toBe('PENDING');
    expect((JSON.parse(dbProp.results![0]!.proposed_diff_json) as { items: Array<{ basePriceMinor: number }> }).items.map((i) => i.basePriceMinor)).toEqual([14500, 3850, 9000]);
  });

  it('4. returns deterministic-quota-fallback at 100% managed quota and allows active BYOK bypass', async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const periodYm = getCurrentPeriodYm(nowSec);
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO crm_parties (id, tenant_id, org_id, party_kind, roles_mask_json, display_name, created_at, updated_at) VALUES ('pty_q1', 'ten_1', 'org_1', 'person', '["customer"]', 'Cliente Quota', ?1, ?1)`).bind(nowSec),
      env.DB.prepare(`INSERT INTO ai_usage_ledger (id, tenant_id, org_id, agent_kind, provider_mode, model_id, period_ym, turns_count, input_tokens, output_tokens, estimated_cost_minor, updated_at) VALUES ('usg_300', 'ten_1', 'org_1', 'staff_copilot', 'managed', '@cf/meta/llama-3.3-70b-instruct-fp8-fast', ?1, 300, 3000, 1500, 50, ?2)`).bind(periodYm, nowSec),
    ]);
    const fakeAiRun = vi.fn<WorkersAiLike['run']>().mockResolvedValue({ response: 'BYOK ok.', usage: { prompt_tokens: 15, completion_tokens: 5 } });
    const testEnv = makeTestEnv(fakeAiRun);

    const exhaustedRes = await callStaffRoute<{
      ok: boolean; engine: string; quota: { exhausted: boolean; fallbackDeterministic: boolean; turnsUsed: number };
    }>('/api/ai/staff/chat', testEnv, readStaffToken, { prompt: 'Resumen rapido' });
    expect(exhaustedRes.status).toBe(200);
    expect(exhaustedRes.data.engine).toBe('deterministic-quota-fallback');
    expect(exhaustedRes.data.quota).toMatchObject({ exhausted: true, fallbackDeterministic: true, turnsUsed: 300 });
    expect(fakeAiRun).not.toHaveBeenCalled();
    expect((await env.DB.prepare(`SELECT turns_count FROM ai_usage_ledger WHERE id = 'usg_300'`).first<{ turns_count: number }>())?.turns_count).toBe(300);

    const growthProfile = makeProfile(MODULES);
    growthProfile.entitlements.aiProvider = { planTier: 'growth', monthlyStaffTurnsLimit: 300, monthlyCustomerTurnsLimit: 1000, allowByok: true, customerAgentEnabled: true, whatsappEnabled: false };
    await env.CONFIG_KV.put('profile:current', JSON.stringify(growthProfile));
    invalidateProfileCache();
    const encKey = await encryptByokApiKey('sk-test-byok-key', BYOK_KEK, { tenantId: 'ten_1', orgId: 'org_1', providerId: 'openai' });
    await env.DB.prepare(
      `INSERT INTO ai_agent_profiles (id, tenant_id, org_id, agent_kind, display_name, provider_mode, provider_id, model_id, api_key_enc, is_enabled, created_at, updated_at)
       VALUES ('prof_byok', 'ten_1', 'org_1', 'staff_copilot', 'BYOK Copilot', 'byok', 'openai', 'gpt-4o-mini', ?1, 1, ?2, ?2)`,
    ).bind(encKey, nowSec).run();

    const byokRes = await callStaffRoute<{ ok: boolean; reply: string; quota: { bypassedManagedQuota: boolean; providerMode: string } }>('/api/ai/staff/chat', testEnv, readStaffToken, { prompt: 'Con BYOK' });
    expect(byokRes.status).toBe(200);
    expect(byokRes.data.reply).toBe('BYOK ok.');
    expect(byokRes.data.quota).toMatchObject({ bypassedManagedQuota: true, providerMode: 'byok' });
    expect(fakeAiRun).toHaveBeenCalledTimes(1);
  });

  it('5. blocks cross-user/cross-agent/cross-tenant conversationId hijacks, avoids GET starvation in <= 2 D1 queries, and preserves strict 200 RPC types', async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO ai_conversations (id, tenant_id, org_id, agent_kind, channel, visitor_or_user_id, status, last_message_at, created_at, updated_at) VALUES ('conv_t1', 'ten_1', 'org_1', 'staff_copilot', 'web_app', 'usr_1', 'active', ?1, ?1, ?1)`).bind(nowSec),
      env.DB.prepare(`INSERT INTO ai_conversations (id, tenant_id, org_id, agent_kind, channel, visitor_or_user_id, status, last_message_at, created_at, updated_at) VALUES ('conv_other', 'ten_1', 'org_1', 'staff_copilot', 'web_app', 'usr_other', 'active', ?1, ?1, ?1)`).bind(nowSec + 5),
      env.DB.prepare(`INSERT INTO ai_conversations (id, tenant_id, org_id, agent_kind, channel, visitor_or_user_id, status, last_message_at, created_at, updated_at) VALUES ('conv_conc', 'ten_1', 'org_1', 'customer_concierge', 'widget', 'usr_1', 'active', ?1, ?1, ?1)`).bind(nowSec),
      env.DB.prepare(`INSERT INTO ai_conversations (id, tenant_id, org_id, agent_kind, channel, visitor_or_user_id, status, last_message_at, created_at, updated_at) VALUES ('conv_t2', 'ten_2', 'org_2', 'staff_copilot', 'web_app', 'usr_2', 'active', ?1, ?1, ?1)`).bind(nowSec),
      env.DB.prepare(`INSERT INTO ai_messages (id, tenant_id, conversation_id, role, content, created_at) VALUES ('msg_t1', 'ten_1', 'conv_t1', 'user', 'Hola ten 1', ?1)`).bind(nowSec),
      env.DB.prepare(`INSERT INTO ai_messages (id, tenant_id, conversation_id, role, content, created_at) VALUES ('msg_other', 'ten_1', 'conv_other', 'user', 'Other secret', ?1)`).bind(nowSec + 5),
      env.DB.prepare(`INSERT INTO ai_messages (id, tenant_id, conversation_id, role, content, created_at) VALUES ('msg_conc', 'ten_1', 'conv_conc', 'user', 'Concierge msg', ?1)`).bind(nowSec),
      env.DB.prepare(`INSERT INTO ai_messages (id, tenant_id, conversation_id, role, content, created_at) VALUES ('msg_t2', 'ten_2', 'conv_t2', 'user', 'Hola ten 2', ?1)`).bind(nowSec),
    ]);

    const aiSpy = vi.fn<WorkersAiLike['run']>();
    const hijackEnv = makeTestEnv(aiSpy);
    expect((await callStaffRoute<{ error: { code: string } }>('/api/ai/staff/chat', hijackEnv, readStaffToken, { prompt: 'Hijack user', conversationId: 'conv_other' })).status).toBe(403);
    expect((await callStaffRoute<{ error: { code: string } }>('/api/ai/staff/chat', hijackEnv, readStaffToken, { prompt: 'Hijack agent', conversationId: 'conv_conc' })).status).toBe(403);
    expect((await callStaffRoute<{ error: { code: string } }>('/api/ai/staff/chat', hijackEnv, readStaffToken, { prompt: 'Hijack tenant', conversationId: 'conv_t2' })).status).toBe(404);
    expect(aiSpy).not.toHaveBeenCalled();
    expect((await env.DB.prepare(`SELECT COUNT(*) AS cnt FROM ai_messages WHERE conversation_id IN ('conv_other', 'conv_conc', 'conv_t2')`).first<{ cnt: number }>())?.cnt).toBe(3);

    const counted = wrapD1WithCounter(env.DB);
    const convRes = await callStaffRoute<{ ok: boolean; conversations: Array<{ id: string }>; messages: Array<{ id: string }> }>(
      '/api/ai/staff/conversations', makeTestEnv(vi.fn(), [], [], counted.db), readStaffToken,
    );
    expect(convRes.status).toBe(200);
    expect(counted.getQueryCount()).toBeLessThanOrEqual(2);
    expect(convRes.data.conversations.map((c) => c.id)).toEqual(['conv_t1']);
    expect(convRes.data.messages.map((m) => m.id)).toEqual(['msg_t1']);

    const ten2Res = await callStaffRoute<{ ok: boolean; conversations: Array<{ id: string }> }>('/api/ai/staff/conversations', makeTestEnv(), ten2StaffToken);
    expect(ten2Res.status).toBe(200);
    expect(ten2Res.data.conversations.map((c) => c.id)).toEqual(['conv_t2']);

    const legacyRes = await callStaffRoute<{ ok: boolean; engine: string }>('/api/automation/ai-chat', { ...makeTestEnv(), AI_WORKER: undefined }, ten2StaffToken, { prompt: 'Estado general' });
    expect(legacyRes.status).toBe(200);
    expect(legacyRes.data.engine).toBe('d1-deterministic-copilot');

    const rpc = hc<AppRouter>('https://example.com');
    const checkRpc = async () => {
      const chatRes = await rpc.api.ai.staff.chat.$post({ json: { prompt: 'Ping', routeContext: { pathname: '/pos' } } });
      if (chatRes.ok) { const d = await chatRes.json(); const okFlag: true = d.ok; const replyText: string = d.reply; return { okFlag, replyText }; }
      const convListRes = await rpc.api.ai.staff.conversations.$get({ query: { conversationId: 'conv_t1' } });
      if (convListRes.ok) { const d = await convListRes.json(); return { okFlag: d.ok, count: d.conversations.length }; }
      return null;
    };
    expect(typeof checkRpc).toBe('function');
  });
});
