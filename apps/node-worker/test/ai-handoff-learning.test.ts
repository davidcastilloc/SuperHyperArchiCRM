import { env } from 'cloudflare:test';
import { createD1Client } from '@shac/db-d1';
import { generateEd25519KeyPair, signJwtEdDsa, type TenantMarketProfile } from '@shac/kernel';
import {
  buildCustomerPublicToolkit, buildExecutiveHandoffSummary, encryptByokApiKey,
  escalateConversationToHuman, type WorkersAiLike,
} from '@shac/mod-ai-agents';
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
import { executeCustomerConciergeDoTurn, executeStaffCopilotTurn, type CustomerConciergeDoState, type StaffCopilotDoState, type StaffCopilotTurnInput, type WorkerLoaderBinding } from '@shac/ai-worker/testing';
import { invalidateProfileCache, workerApp, type AppRouter, type WorkerEnv } from '../src/router.js';
import { createLocalNodeWorkerRpc, createTestAiWorkerEnv } from './ai-rpc-test-helpers.js';
import { mockCtx } from './phase3-helpers.js';
import { applySqlScript, makeProfile, seedTenantsAndOrgs } from './test-helpers.js';

const NOW = 1796950000;
const BYOK_KEK = 'shac-test-handoff-kek-10';
const MODULES = ['core', 'iam', 'customers', 'catalog', 'pos', 'automation'];
const INIT_CONC: CustomerConciergeDoState = { tenantId: '', orgId: '', sessionId: '', turnsCount: 0, updatedAt: 0 };

function makeProAiProfile(aiCopilotEnabled = true): TenantMarketProfile {
  const base = makeProfile(MODULES);
  return {
    ...base,
    entitlements: {
      ...base.entitlements, aiCopilotEnabled,
      aiProvider: { planTier: 'pro', monthlyStaffTurnsLimit: 1000, monthlyCustomerTurnsLimit: 1000, allowByok: true, customerAgentEnabled: true, whatsappEnabled: true },
    },
  };
}

async function callJson<T>(method: 'GET' | 'POST', path: string, testEnv: WorkerEnv, opts: { token?: string | null; body?: unknown } = {}) {
  const headers: Record<string, string> = {};
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await workerApp.fetch(new Request(`https://example.com${path}`, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) }), testEnv, mockCtx);
  const text = await res.text();
  try { return { status: res.status, data: JSON.parse(text) as T }; } catch { return { status: res.status, data: text as unknown as T }; }
}

function trackRoundTrips(rawDb: D1Database) {
  let roundTrips = 0;
  const wrapStmt = (stmt: D1PreparedStatement): D1PreparedStatement => new Proxy(stmt, {
    get(target, prop, receiver) {
      if (prop === 'bind') return (...args: unknown[]) => wrapStmt(target.bind(...args));
      if (prop === 'first' || prop === 'run' || prop === 'all' || prop === 'raw') {
        return (...args: unknown[]) => { roundTrips += 1; return (Reflect.get(target, prop, target) as (...a: unknown[]) => unknown).apply(target, args); };
      }
      const v = Reflect.get(target, prop, receiver);
      return typeof v === 'function' ? v.bind(target) : v;
    },
  });
  const db = new Proxy(rawDb, {
    get(target, prop, receiver) {
      if (prop === 'prepare') return (q: string) => wrapStmt(target.prepare(q));
      if (prop === 'batch') return <T = unknown>(stmts: D1PreparedStatement[]) => { roundTrips += 1; return target.batch<T>(stmts); };
      const v = Reflect.get(target, prop, receiver);
      return typeof v === 'function' ? v.bind(target) : v;
    },
  });
  return { db, getRoundTrips: () => roundTrips };
}

function makeConciergeDoStub(aiRun: WorkersAiLike['run'], toolLogs: unknown[] = []) {
  const states = new Map<string, CustomerConciergeDoState>();
  return {
    idFromName: (name: string) => ({ toString: () => name }) as unknown as DurableObjectId,
    get: (id: DurableObjectId) => ({
      fetch: async (_req: RequestInfo | URL, init?: RequestInit) => {
        const key = id.toString();
        const payload = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        const profile = JSON.parse((await env.CONFIG_KV.get('profile:current', 'text')) ?? '{}') as TenantMarketProfile;
        const out = await executeCustomerConciergeDoTurn(
          { DB: env.DB, CONFIG_KV: env.CONFIG_KV, NODE_WORKER: createLocalNodeWorkerRpc(env), AI: { run: aiRun }, AI_GATEWAY_ID: 'shac-gw' },
          { ...profile, tenantId: String(payload.tenantId ?? profile.tenantId) }, states.get(key) ?? INIT_CONC, payload,
        );
        toolLogs.push(...out.executedTools);
        states.set(key, { tenantId: out.tenantId, orgId: out.orgId, sessionId: out.sessionId, turnsCount: out.turnsCount, updatedAt: NOW });
        return Response.json(out, { status: 200 });
      },
    }),
  } as unknown as DurableObjectNamespace;
}

describe('T-AI-10 Intelligent Handoff & Ring 1 1-Click FAQ Learning', () => {
  let publicKeyJwkJson = '', adminToken = '', portalToken = '', ten2AdminToken = '';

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
    portalToken = await signJwtEdDsa({ sub: 'usr_portal_1', tenantId: 'ten_1', orgId: 'org_1', orgPath: '/org_1', actorType: 'portal_user', perms: ['portal.*'] }, keys.privateKeyJwk, 600);
    ten2AdminToken = await signJwtEdDsa({ sub: 'usr_admin_2', tenantId: 'ten_2', orgId: 'org_2', orgPath: '/org_2', actorType: 'staff', perms: ['*'] }, keys.privateKeyJwk, 600);
  });

  beforeEach(async () => {
    await env.CONFIG_KV.put('profile:current', JSON.stringify(makeProAiProfile(true)));
    invalidateProfileCache();
    await env.DB.batch([
      env.DB.prepare('DELETE FROM ai_conversations'), env.DB.prepare('DELETE FROM ai_messages'),
      env.DB.prepare('DELETE FROM ai_knowledge_docs'), env.DB.prepare('DELETE FROM ai_agent_profiles'),
      env.DB.prepare('DELETE FROM ai_usage_ledger'), env.DB.prepare('DELETE FROM comm_threads_and_messages'),
      env.DB.prepare('DELETE FROM auto_inbox_ops'), env.DB.prepare('DELETE FROM comm_notifications'),
      env.DB.prepare('DELETE FROM kernel_ai_proposals'), env.DB.prepare('DELETE FROM kernel_idempotency_keys'),
    ]);
  });

  it('1. persists public transcript (is_confidential=0), internal 3-bullet summary (is_confidential=1), auto_inbox_ops, and comm_notifications on handoff_escalate', async () => {
    const summary = buildExecutiveHandoffSummary({
      reason: 'Cliente pide excepcion de envio gratis en Caracas', customerName: 'Laura Diaz',
      customerContact: 'laura@example.com', urgency: 'high', summaryPoints: ['Cotizo 2 bolsas de cafe'],
    });
    expect(summary.bullets).toHaveLength(3);
    expect(summary.text).toContain('1. Visitante/Cliente');
    expect(summary.text).toContain('2. Solicitud');
    expect(summary.text).toContain('3. Propuesta/Estado del asistente');

    const aiRun = vi.fn<WorkersAiLike['run']>()
      .mockResolvedValueOnce({ response: 'Puedo ayudarte con tu pedido.', usage: { prompt_tokens: 10, completion_tokens: 8 } })
      .mockResolvedValueOnce({
        response: '', tool_calls: [{ id: 'hc_1', name: 'handoff_escalate', arguments: JSON.stringify({
          reason: 'Cliente solicita confirmacion de envio gratis a Caracas',
          summaryPoints: ['Pregunta por envio gratis sobre USD 30', 'Requiere confirmacion humana urgente'],
          customerName: 'Laura Diaz', customerContact: 'laura@example.com', urgency: 'high',
        }) }],
      })
      .mockResolvedValueOnce({ response: 'Te transfiero con un agente humano ahora mismo.', usage: { prompt_tokens: 20, completion_tokens: 10 } });

    const toolLogs: unknown[] = [];
    const testEnv = createTestAiWorkerEnv({ ...env, JWT_PUBLIC_KEY_JWK: publicKeyJwkJson } as WorkerEnv, { CUSTOMER_CONCIERGE_AGENT: makeConciergeDoStub(aiRun, toolLogs) });
    expect((await callJson<{ ok: boolean }>('POST', '/api/public/ai/chat', testEnv, {
      body: { sessionId: 'sess_handoff_1', visitorName: 'Laura Diaz', visitorEmail: 'laura@example.com', prompt: 'Hola, envian a Caracas?' },
    })).status).toBe(200);

    const t2 = await callJson<{ ok: boolean; toolsExecuted: string[] }>('POST', '/api/public/ai/chat', testEnv, {
      body: { sessionId: 'sess_handoff_1', visitorName: 'Laura Diaz', visitorEmail: 'laura@example.com', prompt: 'Quiero hablar con un asesor sobre envio gratis' },
    });
    expect(t2.status).toBe(200);
    expect(t2.data.toolsExecuted).toContain('handoff_escalate');
    expect(toolLogs[0]).toMatchObject({ name: 'handoff_escalate', result: { ok: true, handedOff: true } });

    const msgs = await env.DB.prepare(`SELECT thread_kind, subject, body, is_confidential FROM comm_threads_and_messages WHERE tenant_id = 'ten_1' ORDER BY is_confidential ASC`).all<{ thread_kind: string; subject: string; body: string; is_confidential: number }>();
    expect(msgs.results).toHaveLength(2);
    expect(msgs.results![0]).toMatchObject({ thread_kind: 'concierge_handoff', subject: 'Customer Concierge Transcript', is_confidential: 0 });
    expect(msgs.results![1]).toMatchObject({ thread_kind: 'concierge_handoff_summary', subject: 'Handoff 3-Point Executive Summary', is_confidential: 1 });
    expect(msgs.results![1]!.body).toContain('1. Visitante/Cliente');
    expect(msgs.results![1]!.body).toContain('3. Propuesta/Estado del asistente');

    const conv = await env.DB.prepare(`SELECT status, handoff_summary FROM ai_conversations WHERE id = 'sess_handoff_1' AND tenant_id = 'ten_1'`).first<{ status: string; handoff_summary: string }>();
    expect(conv?.status).toBe('handed_off');
    expect(conv?.handoff_summary).toContain('1. Visitante/Cliente');

    const inbox = await env.DB.prepare(`SELECT status, extracted_intent, raw_body, extracted_entities_json FROM auto_inbox_ops WHERE tenant_id = 'ten_1'`).first<{ status: string; extracted_intent: string; raw_body: string; extracted_entities_json: string }>();
    expect(inbox).toMatchObject({ status: 'NEW', extracted_intent: 'AI_HANDOFF' });
    expect(inbox?.raw_body).toContain('2. Solicitud');
    expect(JSON.parse(inbox?.extracted_entities_json ?? '{}')).toMatchObject({ conversationId: 'sess_handoff_1', urgency: 'high', bullets: expect.any(Array) });

    const notif = await env.DB.prepare(`SELECT recipient_user_id, notification_type, severity, action_url, body FROM comm_notifications WHERE tenant_id = 'ten_1'`).first<{ recipient_user_id: string; notification_type: string; severity: string; action_url: string; body: string }>();
    expect(notif).toMatchObject({ recipient_user_id: 'staff_team', notification_type: 'AI_HANDOFF', severity: 'WARN', action_url: '/automation' });
    expect(notif?.body).toContain('1. Visitante/Cliente');

    const directRt = trackRoundTrips(env.DB);
    const directOut = await escalateConversationToHuman({
      db: createD1Client(directRt.db), tenantId: 'ten_1', orgId: 'org_1', conversationId: null, visitorId: 'vis_direct',
      reason: 'Soporte directo', summaryPoints: ['Check batch count'], urgency: 'normal', nowSec: NOW,
    });
    expect(directRt.getRoundTrips()).toBe(1);
    expect(directOut).toMatchObject({ handedOff: true, status: 'handed_off' });
    expect(directOut.summaryBullets).toHaveLength(3);
  });

  it('2. resolves concierge handoff into YELLOW PENDING ai.kb.upsert proposal and executes into public ai_knowledge_docs searchable by kb_search', async () => {
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO ai_conversations (id, tenant_id, org_id, agent_kind, channel, visitor_or_user_id, status, handoff_summary, last_message_at, created_at, updated_at) VALUES ('conv_h1', 'ten_1', 'org_1', 'customer_concierge', 'widget', 'vis_h1', 'handed_off', 'Envio Caracas', ?1, ?1, ?1)`).bind(NOW),
      env.DB.prepare(`INSERT INTO ai_conversations (id, tenant_id, org_id, agent_kind, channel, visitor_or_user_id, status, last_message_at, created_at, updated_at) VALUES ('conv_staff_only', 'ten_1', 'org_1', 'staff_copilot', 'web_app', 'usr_admin_1', 'active', ?1, ?1, ?1)`).bind(NOW),
      env.DB.prepare(`INSERT INTO ai_conversations (id, tenant_id, org_id, agent_kind, channel, visitor_or_user_id, status, handoff_summary, last_message_at, created_at, updated_at) VALUES ('conv_other_org', 'ten_1', 'org_1_other', 'customer_concierge', 'widget', 'vis_o', 'handed_off', 'Otro', ?1, ?1, ?1)`).bind(NOW),
    ]);

    const baseEnv = createTestAiWorkerEnv({ ...env, JWT_PUBLIC_KEY_JWK: publicKeyJwkJson } as WorkerEnv);
    expect((await callJson('POST', '/api/ai/staff/handoffs/conv_h1/resolve', baseEnv, { body: { resolutionAnswer: 'A' } })).status).toBe(401);
    expect((await callJson('POST', '/api/ai/staff/handoffs/conv_h1/resolve', baseEnv, { token: portalToken, body: { resolutionAnswer: 'A' } })).status).toBe(403);
    expect((await callJson('POST', '/api/ai/staff/handoffs/conv_h1/resolve', baseEnv, { token: ten2AdminToken, body: { resolutionAnswer: 'A' } })).status).toBe(404);
    expect((await callJson('POST', '/api/ai/staff/handoffs/conv_staff_only/resolve', baseEnv, { token: adminToken, body: { resolutionAnswer: 'A' } })).status).toBe(403);
    expect((await callJson('POST', '/api/ai/staff/handoffs/conv_other_org/resolve', baseEnv, { token: adminToken, body: { resolutionAnswer: 'A' } })).status).toBe(403);

    await env.CONFIG_KV.put('profile:current', JSON.stringify(makeProAiProfile(false)));
    invalidateProfileCache();
    expect((await callJson('POST', '/api/ai/staff/handoffs/conv_h1/resolve', baseEnv, { token: adminToken, body: { resolutionAnswer: 'A' } })).status).toBe(403);

    await env.CONFIG_KV.put('profile:current', JSON.stringify(makeProAiProfile(true)));
    invalidateProfileCache();

    const rt = trackRoundTrips(env.DB);
    const resolveRes = await callJson<{
      ok: boolean; conversationId: string; status: string;
      proposal: { proposalId: string; targetCommandId: string; riskLevel: string; disposition: string; proposedDiff: Record<string, unknown> };
    }>('POST', '/api/ai/staff/handoffs/conv_h1/resolve', { ...baseEnv, DB: rt.db } as WorkerEnv, {
      token: adminToken,
      body: { resolutionTitle: 'Envio Gratis', resolutionAnswer: 'Envio gratis desde USD 30 en Caracas.', keywords: ['envio', 'gratis', 'caracas'] },
    });
    expect(resolveRes.status).toBe(200);
    expect(rt.getRoundTrips()).toBeLessThanOrEqual(2);
    expect(resolveRes.data).toMatchObject({
      ok: true, conversationId: 'conv_h1', status: 'closed',
      proposal: {
        targetCommandId: 'ai.kb.upsert', riskLevel: 'YELLOW', disposition: 'PENDING',
        proposedDiff: { category: 'faq', title: 'Envio Gratis', contentText: 'Envio gratis desde USD 30 en Caracas.', isPublic: true, orgId: 'org_1' },
      },
    });
    expect((await env.DB.prepare(`SELECT COUNT(*) AS cnt FROM ai_knowledge_docs WHERE tenant_id = 'ten_1'`).first<{ cnt: number }>())?.cnt).toBe(0);

    const decideRes = await callJson<{ disposition: string; executionStatus: string }>('POST', '/api/automation/proposals/decide', baseEnv, {
      token: adminToken,
      body: { clientMutationId: 'mut-approve-faq-1', proposalId: resolveRes.data.proposal.proposalId, decision: 'APPROVED', humanConfirmed: true },
    });
    expect(decideRes.status).toBe(200);
    expect(decideRes.data).toMatchObject({ disposition: 'APPROVED', executionStatus: 'EXECUTED' });

    const kbRow = await env.DB.prepare(`SELECT title, content_text, is_public FROM ai_knowledge_docs WHERE tenant_id = 'ten_1'`).first<{ title: string; content_text: string; is_public: number }>();
    expect(kbRow).toEqual({ title: 'Envio Gratis', content_text: 'Envio gratis desde USD 30 en Caracas.', is_public: 1 });

    const toolkit = buildCustomerPublicToolkit({ db: createD1Client(env.DB), tenantId: 'ten_1', orgId: 'org_1', forceDeterministicKb: true });
    const kbOut = (await toolkit.executeTool('kb_search', JSON.stringify({ query: 'envio gratis caracas' }))) as { items: Array<{ title: string; contentText: string }> };
    expect(kbOut.items.some((d) => d.title === 'Envio Gratis' && d.contentText.includes('USD 30'))).toBe(true);
  });

  it('3. wires AI_GATEWAY_ACCOUNT_ID and AI_GATEWAY_TOKEN into StaffTurnPayload for live BYOK & preserves typed RPC', async () => {
    const encKey = await encryptByokApiKey('sk-staff-byok-10', BYOK_KEK, { tenantId: 'ten_1', orgId: 'org_1', providerId: 'openai' });
    await env.DB.prepare(
      `INSERT INTO ai_agent_profiles (id, tenant_id, org_id, agent_kind, display_name, provider_mode, provider_id, model_id, api_key_enc, is_enabled, created_at, updated_at)
       VALUES ('prof_staff_byok', 'ten_1', 'org_1', 'staff_copilot', 'Staff BYOK', 'byok', 'openai', 'gpt-4o-mini', ?1, 1, ?2, ?2)`,
    ).bind(encKey, NOW).run();

    const capturedPayloads: StaffCopilotTurnInput[] = [];
    const staffDoStub = {
      idFromName: (name: string) => ({ toString: () => name }) as unknown as DurableObjectId,
      get: () => ({
        fetch: async (_req: RequestInfo | URL, init?: RequestInit) => {
          const payload = JSON.parse(String(init?.body ?? '{}')) as StaffCopilotTurnInput;
          capturedPayloads.push(payload);
          const profile = JSON.parse((await env.CONFIG_KV.get('profile:current', 'text')) ?? '{}') as TenantMarketProfile;
          const prev: StaffCopilotDoState = { tenantId: '', orgId: '', conversationId: '', lastRoutePath: '/', turnsCount: 0, updatedAt: 0 };
          const loader = (env as unknown as { LOADER?: WorkerLoaderBinding }).LOADER;
          return Response.json(await executeStaffCopilotTurn({ ...env, LOADER: loader, NODE_WORKER: createLocalNodeWorkerRpc(env), AI_GATEWAY_ID: 'shac-gw', BYOK_KEK_SECRET: BYOK_KEK }, profile, prev, payload), { status: 200 });
        },
      }),
    } as unknown as DurableObjectNamespace;

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ choices: [{ message: { content: 'BYOK Staff ok' }, finish_reason: 'stop' }], usage: { prompt_tokens: 7, completion_tokens: 4 } }), { status: 200 }),
    );
    const staffEnv = createTestAiWorkerEnv(
      { ...env, JWT_PUBLIC_KEY_JWK: publicKeyJwkJson } as WorkerEnv,
      { STAFF_COPILOT_AGENT: staffDoStub, AI_GATEWAY_ID: 'shac-gw', AI_GATEWAY_ACCOUNT_ID: 'acct_staff_10', AI_GATEWAY_TOKEN: 'tok_staff_10', BYOK_KEK_SECRET: BYOK_KEK },
    );
    const chatRes = await callJson<{ ok: boolean; reply: string }>('POST', '/api/ai/staff/chat', staffEnv, { token: adminToken, body: { prompt: 'Hola BYOK' } });
    expect(chatRes.status).toBe(200);
    expect(chatRes.data.reply).toBe('BYOK Staff ok');
    expect(capturedPayloads[0]).toMatchObject({ accountId: 'acct_staff_10', gatewayToken: 'tok_staff_10', byokProviderId: 'openai' });
    expect(fetchSpy.mock.calls[0]?.[0]).toBe('https://gateway.ai.cloudflare.com/v1/acct_staff_10/shac-gw/compat/chat/completions');
    expect(new Headers(fetchSpy.mock.calls[0]?.[1]?.headers).get('cf-aig-authorization')).toBe('Bearer tok_staff_10');
    fetchSpy.mockRestore();

    const rpc = hc<AppRouter>('https://example.com');
    const checkRpc = async () => rpc.api.ai.staff.handoffs[':conversationId'].resolve.$post({
      param: { conversationId: 'conv_h1' }, json: { resolutionTitle: 'T', resolutionAnswer: 'A', keywords: ['k'] },
    });
    expect(typeof checkRpc).toBe('function');
  });
});
