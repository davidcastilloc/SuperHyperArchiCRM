import { env } from 'cloudflare:test';
import { buildMarketProfileFromPreset } from '@shac/editions';
import { generateEd25519KeyPair, sha256Hex, signJwtEdDsa, type TenantMarketProfile } from '@shac/kernel';
import { type WorkersAiLike } from '@shac/mod-ai-agents';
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
import { invalidateProfileCache, workerApp, type WorkerEnv } from '../src/router.js';
import { createLocalNodeWorkerRpc, createTestAiWorkerEnv } from './ai-rpc-test-helpers.js';
import { mockCtx } from './phase3-helpers.js';
import { applySqlScript, seedTenantsAndOrgs } from './test-helpers.js';

const NOW = 1796950000;
const INIT_CONC: CustomerConciergeDoState = { tenantId: '', orgId: '', sessionId: '', turnsCount: 0, updatedAt: 0 };
const INIT_STAFF: StaffCopilotDoState = { tenantId: '', orgId: '', conversationId: '', lastRoutePath: '/', turnsCount: 0, updatedAt: 0 };

const makePreset = (editionPreset: 'retail-pos' | 'hospitality-pms'): TenantMarketProfile => buildMarketProfileFromPreset({
  deploymentId: 'dep_e2e', tenantId: 'ten_1', editionPreset, regionPack: 've', extraModules: ['automation'],
  entitlementsOverride: { aiCopilotEnabled: true, aiProvider: { planTier: 'pro', monthlyStaffTurnsLimit: 1000, monthlyCustomerTurnsLimit: 1000, allowByok: true, customerAgentEnabled: true, whatsappEnabled: false } },
});

function makeStaffStub(aiRun: WorkersAiLike['run'], staffResults: unknown[]) {
  const states = new Map<string, StaffCopilotDoState>();
  return {
    idFromName: (name: string) => ({ toString: () => name }) as unknown as DurableObjectId,
    get: (id: DurableObjectId) => ({
      fetch: async (_req: RequestInfo | URL, init?: RequestInit) => {
        const key = id.toString();
        const payload = JSON.parse(String(init?.body ?? '{}')) as StaffCopilotTurnInput;
        const profile = JSON.parse((await env.CONFIG_KV.get('profile:current', 'text')) ?? '{}') as TenantMarketProfile;
        const loader = (env as unknown as { LOADER?: WorkerLoaderBinding }).LOADER;
        const res = await executeStaffCopilotTurn({ ...env, LOADER: loader, NODE_WORKER: createLocalNodeWorkerRpc(env), AI: { run: aiRun }, AI_GATEWAY_ID: 'shac-gw' }, profile, states.get(key) ?? INIT_STAFF, payload);
        staffResults.push(res.result);
        states.set(key, { tenantId: res.tenantId, orgId: res.orgId, conversationId: res.conversationId, lastRoutePath: res.lastRoutePath, turnsCount: res.turnsCount, updatedAt: NOW });
        return Response.json(res, { status: 200 });
      },
    }),
  } as unknown as DurableObjectNamespace;
}

function makeConciergeStub(aiRun: WorkersAiLike['run'], toolLogs: Array<{ name: string; result: unknown }>) {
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
          profile, states.get(key) ?? INIT_CONC, payload,
        );
        toolLogs.push(...out.executedTools);
        states.set(key, { tenantId: out.tenantId, orgId: out.orgId, sessionId: out.sessionId, turnsCount: out.turnsCount, updatedAt: NOW });
        return Response.json(out, { status: 200 });
      },
    }),
  } as unknown as DurableObjectNamespace;
}

async function callJson<T>(method: 'GET' | 'POST', path: string, testEnv: WorkerEnv, token: string | null, body?: unknown) {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await workerApp.fetch(new Request(`https://example.com${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), testEnv, mockCtx);
  const text = await res.text();
  try { return { status: res.status, data: JSON.parse(text) as T }; } catch { return { status: res.status, data: text as unknown as T }; }
}

function trackRoundTrips(rawDb: D1Database) {
  let rt = 0;
  const wrapStmt = (stmt: D1PreparedStatement): D1PreparedStatement => new Proxy(stmt, {
    get(target, prop, r) {
      if (prop === 'bind') return (...a: unknown[]) => wrapStmt(target.bind(...a));
      if (prop === 'first' || prop === 'run' || prop === 'all' || prop === 'raw') {
        return (...a: unknown[]) => { rt += 1; return (Reflect.get(target, prop, target) as (...x: unknown[]) => unknown).apply(target, a); };
      }
      const v = Reflect.get(target, prop, r);
      return typeof v === 'function' ? v.bind(target) : v;
    },
  });
  const db = new Proxy(rawDb, {
    get(target, prop, r) {
      if (prop === 'prepare') return (q: string) => wrapStmt(target.prepare(q));
      if (prop === 'batch') return <T = unknown>(stmts: D1PreparedStatement[]) => { rt += 1; return target.batch<T>(stmts); };
      const v = Reflect.get(target, prop, r);
      return typeof v === 'function' ? v.bind(target) : v;
    },
  });
  return { db, getRoundTrips: () => rt };
}

describe('T-AI-13 Dual-Vertical 0ms E2E (retail-pos -> hospitality-pms)', () => {
  let publicKeyJwkJson = '', adminToken = '';

  beforeAll(async () => {
    for (const s of [sql0001, sql0002, sql0003, sql0004, sql0005, sql0006, sql0007, sql0008, sql0009]) await applySqlScript(env.DB, s);
    await seedTenantsAndOrgs(env.DB);
    const keys = await generateEd25519KeyPair();
    publicKeyJwkJson = JSON.stringify(keys.publicKeyJwk);
    adminToken = await signJwtEdDsa({ sub: 'usr_e2e_1', tenantId: 'ten_1', orgId: 'org_1', orgPath: '/org_1', actorType: 'staff', perms: ['*'] }, keys.privateKeyJwk, 600);
  });

  beforeEach(async () => {
    await env.CONFIG_KV.put('profile:current', JSON.stringify(makePreset('retail-pos')));
    invalidateProfileCache();
    await env.DB.batch([
      env.DB.prepare('DELETE FROM ai_messages'), env.DB.prepare('DELETE FROM ai_conversations'),
      env.DB.prepare('DELETE FROM ai_usage_ledger'), env.DB.prepare('DELETE FROM ai_agent_profiles'),
      env.DB.prepare('DELETE FROM ai_knowledge_docs'), env.DB.prepare('DELETE FROM kernel_ai_proposals'),
      env.DB.prepare('DELETE FROM comm_notifications'), env.DB.prepare('DELETE FROM comm_threads_and_messages'),
      env.DB.prepare('DELETE FROM auto_inbox_ops'), env.DB.prepare('DELETE FROM com_order_lines'),
      env.DB.prepare('DELETE FROM com_orders'), env.DB.prepare('DELETE FROM wms_valuation_and_landed_costs'),
      env.DB.prepare('DELETE FROM cat_price_history_omnibus'), env.DB.prepare('DELETE FROM cat_products'),
      env.DB.prepare('DELETE FROM crm_parties'), env.DB.prepare('DELETE FROM kernel_idempotency_keys'),
      env.DB.prepare('DELETE FROM kernel_action_logs'), env.DB.prepare('DELETE FROM spc_bookings_and_appointments'),
      env.DB.prepare('DELETE FROM spc_units'), env.DB.prepare('DELETE FROM spc_unit_types'),
    ]);
  });

  it('executes retail-pos end-to-end journey and hot-swaps to hospitality-pms in 0ms without data loss', async () => {
    const emailHash = await sha256Hex('ana@example.com');
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO ai_agent_profiles (id, tenant_id, org_id, agent_kind, display_name, persona_prompt, tone, provider_mode, provider_id, model_id, allowed_origins_json, is_enabled, created_at, updated_at) VALUES ('p_st', 'ten_1', 'org_1', 'staff_copilot', 'Staff E2E', 'Staff internal prompt', 'direct', 'managed', 'workers-ai', '@cf/meta/llama-3.3-70b-instruct-fp8-fast', '[]', 1, ?1, ?1)`).bind(NOW),
      env.DB.prepare(`INSERT INTO ai_agent_profiles (id, tenant_id, org_id, agent_kind, display_name, persona_prompt, tone, provider_mode, provider_id, model_id, allowed_origins_json, is_enabled, created_at, updated_at) VALUES ('p_cc', 'ten_1', 'org_1', 'customer_concierge', 'Tienda E2E', 'SECRET_PERSONA_E2E', 'friendly', 'managed', 'workers-ai', '@cf/meta/llama-3.1-8b-instruct', '["https://crm.pc911itglobal.com"]', 1, ?1, ?1)`).bind(NOW),
      env.DB.prepare(`INSERT INTO crm_parties (id, tenant_id, org_id, display_name, primary_email, email_hash, primary_phone, created_at, updated_at) VALUES ('pty_ana', 'ten_1', 'org_1', 'Ana E2E', 'ana@example.com', ?1, '+58-412-555-4321', ?2, ?2)`).bind(emailHash, NOW),
      env.DB.prepare(`INSERT INTO cat_products (id, tenant_id, org_id, sku, name, base_price_minor, cost_price_minor, standard_price_minor, primary_currency, is_active, created_at, updated_at) VALUES ('prod_seed', 'ten_1', 'org_1', 'SEED-1', 'Filtro Cafe', 1500, 750, 1600, 'USD', 1, ?1, ?1)`).bind(NOW),
      env.DB.prepare(`INSERT INTO wms_valuation_and_landed_costs (id, tenant_id, org_id, record_kind, product_id, qty_micros, unit_cost_minor, total_value_minor, remaining_qty_micros, remaining_value_minor, created_at, updated_at) VALUES ('val_seed', 'ten_1', 'org_1', 'valuation_layer', 'prod_seed', 10000000, 750, 7500, 10000000, 7500, ?1, ?1)`).bind(NOW),
      env.DB.prepare(`INSERT INTO comm_threads_and_messages (id, tenant_id, org_id, party_id, sender_id, sender_type, subject, body, is_confidential, sent_at, created_at, updated_at) VALUES ('m_conf', 'ten_1', 'org_1', 'pty_ana', 'usr_e2e_1', 'staff', 'Margin', 'Secret cost 750 margin 50%', 1, ?1, ?1, ?1)`).bind(NOW),
      env.DB.prepare(`INSERT INTO ai_knowledge_docs (id, tenant_id, org_id, category, title, content_text, keywords_json, is_public, priority, is_active, created_at, updated_at) VALUES ('kb_hosp', 'ten_1', 'org_1', 'hospitality', 'Check-in & Pool', 'Check-in starts at 15:00; pool open until 22:00.', '["check-in","pool","amenities"]', 1, 5, 1, ?1, ?1)`).bind(NOW),
    ]);

    const toolLogs: Array<{ name: string; result: unknown }> = [];
    const staffResults: unknown[] = [];
    const staffAi = vi.fn<WorkersAiLike['run']>()
      .mockResolvedValueOnce({
        response: "Propuesta:\n```js\nasync () => {\n  const a = await codemode.catalog_products_upsert({ sku: 'POS-4500', name: 'Molino Cafe Pro', basePriceMinor: 4500, costPriceMinor: 2100 });\n  const b = await codemode.catalog_batch_import_paste({ rawText: 'PASTE-45,Prensa Francesa,$45.00,5' });\n  return { a, b };\n}\n```",
        usage: { prompt_tokens: 40, completion_tokens: 25 },
      })
      .mockResolvedValueOnce({
        response: "Rack:\n```js\nasync () => { const rack = await codemode.spaces_rack_list({}); const nav = await codemode.ui_navigate({ path: '/spaces' }); return { rack, nav }; }\n```",
        usage: { prompt_tokens: 35, completion_tokens: 20 },
      });

    let quoteOrderNo = '';
    const concAi = vi.fn<WorkersAiLike['run']>()
      .mockResolvedValueOnce({ response: '', tool_calls: [{ id: 'tc1', name: 'catalog_public_search', arguments: '{"query":"Molino"}' }] })
      .mockResolvedValueOnce({ response: 'Molino Cafe Pro cuesta USD 45.00 y esta disponible.', usage: { prompt_tokens: 20, completion_tokens: 10 } })
      .mockResolvedValueOnce({ response: '', tool_calls: [{ id: 'tc2', name: 'quote_request_draft', arguments: '{"items":[{"sku":"POS-4500","quantity":2}],"customerName":"Ana E2E","customerEmail":"ana@example.com","customerPhone":"+58-412-555-4321"}' }] })
      .mockResolvedValueOnce({ response: 'Cotizacion borrador lista por USD 90.00.', usage: { prompt_tokens: 25, completion_tokens: 10 } })
      .mockImplementationOnce(async () => ({ response: '', tool_calls: [{ id: 'tc3', name: 'order_status_verify', arguments: JSON.stringify({ orderNumber: quoteOrderNo, phoneLast4: '4321' }) }] }))
      .mockResolvedValueOnce({ response: 'Tu cotizacion esta en estado borrador.', usage: { prompt_tokens: 20, completion_tokens: 10 } })
      .mockResolvedValueOnce({ response: '', tool_calls: [{ id: 'tc4', name: 'handoff_escalate', arguments: '{"reason":"Entrega urgente Caracas","summaryPoints":["Cotizo 2 Molino Cafe Pro","Solicita envio express"],"customerName":"Ana E2E","customerContact":"ana@example.com","urgency":"high"}' }] })
      .mockResolvedValueOnce({ response: 'Te conectamos con un asesor humano.', usage: { prompt_tokens: 20, completion_tokens: 10 } })
      .mockResolvedValueOnce({ response: '', tool_calls: [{ id: 'tc5', name: 'kb_search', arguments: '{"query":"entrega caracas"}' }] })
      .mockResolvedValueOnce({ response: 'Ofrecemos entrega express el mismo dia en Caracas por USD 5.', usage: { prompt_tokens: 20, completion_tokens: 12 } })
      .mockResolvedValueOnce({ response: '', tool_calls: [{ id: 'tc6', name: 'kb_search', arguments: '{"query":"check-in pool"}' }] })
      .mockResolvedValueOnce({ response: 'Check-in desde las 15:00 y piscina hasta las 22:00.', usage: { prompt_tokens: 20, completion_tokens: 12 } });

    const testEnv = createTestAiWorkerEnv(
      { ...env, JWT_PUBLIC_KEY_JWK: publicKeyJwkJson } as WorkerEnv,
      { STAFF_COPILOT_AGENT: makeStaffStub(staffAi, staffResults), CUSTOMER_CONCIERGE_AGENT: makeConciergeStub(concAi, toolLogs) },
    );

    // 1. Staff Copilot proposes product creation -> real approval & idempotent repeat -> receive lot
    const staffTurn = await callJson<{ ok: boolean; proposals: Array<{ proposalId: string; riskLevel: string }> }>(
      'POST', '/api/ai/staff/chat', testEnv, adminToken, { prompt: 'Crear Molino Cafe Pro $45', conversationId: 'conv_e2e_1', routeContext: { pathname: '/catalog' } },
    );
    expect(staffTurn.status).toBe(200);
    expect(staffTurn.data.proposals).toHaveLength(2);
    expect(staffTurn.data.proposals.every((p) => p.riskLevel === 'RED')).toBe(true);

    const dec1 = await callJson<{ disposition: string; executionStatus: string }>('POST', '/api/automation/proposals/decide', testEnv, adminToken, {
      clientMutationId: 'mut-e2e-p1', proposalId: staffTurn.data.proposals[0]!.proposalId, decision: 'APPROVED', humanConfirmed: true,
    });
    expect(dec1.status).toBe(200);
    expect(dec1.data).toMatchObject({ disposition: 'APPROVED', executionStatus: 'EXECUTED' });
    const dec1Replay = await callJson<{ disposition: string; executionStatus: string }>('POST', '/api/automation/proposals/decide', testEnv, adminToken, {
      clientMutationId: 'mut-e2e-p1', proposalId: staffTurn.data.proposals[0]!.proposalId, decision: 'APPROVED', humanConfirmed: true,
    });
    expect(dec1Replay.status).toBe(200);
    expect(dec1Replay.data).toEqual(dec1.data);

    const dec2 = await callJson<{ disposition: string; executionStatus: string }>('POST', '/api/automation/proposals/decide', testEnv, adminToken, {
      clientMutationId: 'mut-e2e-p2', proposalId: staffTurn.data.proposals[1]!.proposalId, decision: 'APPROVED', humanConfirmed: true,
    });
    expect(dec2.status).toBe(200);
    expect(dec2.data).toMatchObject({ disposition: 'APPROVED', executionStatus: 'EXECUTED' });

    const createdProd = await env.DB.prepare(`SELECT id, base_price_minor, cost_price_minor FROM cat_products WHERE tenant_id = 'ten_1' AND sku = 'POS-4500'`).first<{ id: string; base_price_minor: number; cost_price_minor: number }>();
    expect(createdProd?.base_price_minor).toBe(4500);
    expect(createdProd?.cost_price_minor).toBe(2100);
    expect((await env.DB.prepare(`SELECT COUNT(*) AS cnt FROM cat_products WHERE tenant_id = 'ten_1' AND sku = 'POS-4500'`).first<{ cnt: number }>())?.cnt).toBe(1);

    const lotRes = await callJson<{ ok: boolean; onHandQty: number }>('POST', '/api/branch/inventory/receive-lot', testEnv, adminToken, {
      clientMutationId: 'mut-e2e-lot-1', lotId: 'LOT-E2E-1', lotCode: 'LOT-E2E-1', productId: createdProd!.id, qty: 20, unitCostMinor: 2100,
    });
    expect(lotRes.status).toBe(200);
    expect(lotRes.data.onHandQty).toBe(20);

    // 2. Customer Concierge journey: catalog search -> quote draft -> 2FA verify -> handoff
    const c1 = await callJson<{ ok: boolean; reply: string; toolsExecuted: string[] }>('POST', '/api/public/ai/chat', testEnv, null, { sessionId: 'sess_e2e_1', visitorEmail: 'ana@example.com', prompt: 'Tienen Molino Cafe Pro?' });
    expect(c1.status).toBe(200);
    expect(c1.data.toolsExecuted).toEqual(['catalog_public_search']);
    expect(toolLogs[0]?.result).toMatchObject({ items: [expect.objectContaining({ sku: 'POS-4500', basePriceMinor: 4500, availability: 'IN_STOCK' })] });
    for (const secret of ['costPriceMinor', '2100', '750', 'Secret cost', 'SECRET_PERSONA_E2E']) {
      expect(JSON.stringify({ r: c1.data, t: toolLogs[0] })).not.toContain(secret);
    }

    const c2 = await callJson<{ ok: boolean; toolsExecuted: string[] }>('POST', '/api/public/ai/chat', testEnv, null, { sessionId: 'sess_e2e_1', visitorEmail: 'ana@example.com', prompt: 'Cotizame 2 unidades' });
    expect(c2.status).toBe(200);
    expect(c2.data.toolsExecuted).toEqual(['quote_request_draft']);
    const qtRow = await env.DB.prepare(`SELECT id, order_number, grand_total_minor, status FROM com_orders WHERE tenant_id = 'ten_1' ORDER BY created_at DESC LIMIT 1`).first<{ id: string; order_number: string; grand_total_minor: number; status: string }>();
    expect(qtRow).toMatchObject({ grand_total_minor: 9000, status: 'draft' });
    quoteOrderNo = qtRow!.order_number;

    const c3 = await callJson<{ ok: boolean; toolsExecuted: string[] }>('POST', '/api/public/ai/chat', testEnv, null, { sessionId: 'sess_e2e_1', visitorEmail: 'ana@example.com', prompt: `Estado de ${quoteOrderNo}` });
    expect(c3.status).toBe(200);
    expect(c3.data.toolsExecuted).toEqual(['order_status_verify']);
    expect(toolLogs.find((t) => t.name === 'order_status_verify')?.result).toMatchObject({ verified: true, orderNumber: quoteOrderNo, grandTotalMinor: 9000, status: 'draft' });

    const c4 = await callJson<{ ok: boolean; toolsExecuted: string[] }>('POST', '/api/public/ai/chat', testEnv, null, { sessionId: 'sess_e2e_1', visitorEmail: 'ana@example.com', prompt: 'Quiero hablar con asesor' });
    expect(c4.status).toBe(200);
    expect(c4.data.toolsExecuted).toEqual(['handoff_escalate']);
    expect((await env.DB.prepare(`SELECT status FROM ai_conversations WHERE id = 'sess_e2e_1'`).first<{ status: string }>())?.status).toBe('handed_off');
    expect((await env.DB.prepare(`SELECT extracted_intent, raw_body FROM auto_inbox_ops WHERE tenant_id = 'ten_1'`).first<{ extracted_intent: string; raw_body: string }>())?.raw_body).toContain('1. Visitante/Cliente');
    expect((await env.DB.prepare(`SELECT COUNT(*) AS cnt FROM comm_threads_and_messages WHERE tenant_id = 'ten_1' AND thread_kind = 'concierge_handoff' AND is_confidential = 0`).first<{ cnt: number }>())?.cnt).toBe(1);
    expect((await env.DB.prepare(`SELECT COUNT(*) AS cnt FROM comm_notifications WHERE tenant_id = 'ten_1' AND notification_type = 'AI_HANDOFF'`).first<{ cnt: number }>())?.cnt).toBe(1);

    // 3. Staff 1-click handoff resolve (<= 2 D1 queries) -> YELLOW ai.kb.upsert -> approve -> live kb_search
    const counter = trackRoundTrips(env.DB);
    const resolveRes = await callJson<{ ok: boolean; proposal: { proposalId: string; riskLevel: string; targetCommandId: string } }>(
      'POST', '/api/ai/staff/handoffs/sess_e2e_1/resolve', { ...testEnv, DB: counter.db } as WorkerEnv, adminToken,
      { resolutionTitle: 'Entrega Express', resolutionAnswer: 'Entrega express el mismo dia en Caracas por USD 5.', keywords: ['entrega', 'caracas'] },
    );
    expect(resolveRes.status).toBe(200);
    expect(counter.getRoundTrips()).toBeLessThanOrEqual(2);
    expect(resolveRes.data.proposal).toMatchObject({ riskLevel: 'YELLOW', targetCommandId: 'ai.kb.upsert' });

    const kbApprove = await callJson<{ executionStatus: string }>('POST', '/api/automation/proposals/decide', testEnv, adminToken, { clientMutationId: 'mut-e2e-kb-1', proposalId: resolveRes.data.proposal.proposalId, decision: 'APPROVED', humanConfirmed: true });
    expect(kbApprove.status).toBe(200);
    expect(kbApprove.data.executionStatus).toBe('EXECUTED');

    const c5 = await callJson<{ ok: boolean; toolsExecuted: string[] }>('POST', '/api/public/ai/chat', testEnv, null, { sessionId: 'sess_e2e_2', prompt: 'Tienen entrega express en Caracas?' });
    expect(c5.status).toBe(200);
    const kbLog = toolLogs.filter((t) => t.name === 'kb_search').pop()?.result as { items: Array<{ title: string }> };
    expect(kbLog.items.some((d) => d.title === 'Entrega Express')).toBe(true);

    // 4. 0ms Hot-Swap to hospitality-pms preserving retail-pos D1 state
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO spc_unit_types (id, tenant_id, org_id, code, name, space_category, base_rate_minor, max_occupancy, created_at, updated_at) VALUES ('ut_1', 'ten_1', 'org_1', 'STD', 'Suite Standard', 'hotel_room', 12000, 2, ?1, ?1)`).bind(NOW),
      env.DB.prepare(`INSERT INTO spc_units (id, tenant_id, org_id, unit_type_id, unit_number, current_status, is_active, created_at, updated_at) VALUES ('u_101', 'ten_1', 'org_1', 'ut_1', '101', 'AVAILABLE', 1, ?1, ?1)`).bind(NOW),
    ]);
    await env.CONFIG_KV.put('profile:current', JSON.stringify(makePreset('hospitality-pms')));
    invalidateProfileCache();

    expect((await env.DB.prepare(`SELECT COUNT(*) AS cnt FROM cat_products WHERE tenant_id = 'ten_1'`).first<{ cnt: number }>())?.cnt).toBe(3);
    expect((await env.DB.prepare(`SELECT COUNT(*) AS cnt FROM com_orders WHERE tenant_id = 'ten_1'`).first<{ cnt: number }>())?.cnt).toBe(1);
    expect((await env.DB.prepare(`SELECT COUNT(*) AS cnt FROM ai_knowledge_docs WHERE tenant_id = 'ten_1'`).first<{ cnt: number }>())?.cnt).toBe(2);

    const cfgRes = await callJson<{ ok: boolean; isEnabled: boolean }>('GET', '/api/public/ai/config', testEnv, null);
    expect(cfgRes.status).toBe(200);
    expect(cfgRes.data.isEnabled).toBe(true);

    const hospStaff = await callJson<{ ok: boolean; navigationAction: { path: string } | null }>('POST', '/api/ai/staff/chat', testEnv, adminToken, {
      prompt: 'Abrir rack de habitaciones', conversationId: 'conv_e2e_hosp', routeContext: { pathname: '/spaces' },
    });
    expect(hospStaff.status).toBe(200);
    expect(hospStaff.data.navigationAction).toEqual({ path: '/spaces' });
    expect(JSON.stringify(staffResults[1])).toContain('101');

    const hospConc = await callJson<{ ok: boolean; reply: string }>('POST', '/api/public/ai/chat', testEnv, null, { sessionId: 'sess_e2e_hosp', prompt: 'A que hora es el check-in y la piscina?' });
    expect(hospConc.status).toBe(200);
    const hospKb = toolLogs.filter((t) => t.name === 'kb_search').pop()?.result as { items: Array<{ title: string }> };
    expect(hospKb.items.some((d) => d.title === 'Check-in & Pool')).toBe(true);
  });
});
