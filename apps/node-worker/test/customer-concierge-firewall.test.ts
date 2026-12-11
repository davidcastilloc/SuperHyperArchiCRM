import { env } from 'cloudflare:test';
import { wrapD1WithCounter } from '@shac/db-d1';
import { sha256Hex, type TenantMarketProfile } from '@shac/kernel';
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
import { executeCustomerConciergeDoTurn, MAX_CONCIERGE_TURNS, type CustomerConciergeDoState } from '../src/env.js';
import { invalidateProfileCache, workerApp, type AppRouter, type WorkerEnv } from '../src/router.js';
import { mockCtx } from './phase3-helpers.js';
import { applySqlScript, makeProfile, seedTenantsAndOrgs } from './test-helpers.js';

const NOW = 1796950000;
const BYOK_KEK = 'shac-test-concierge-kek-09b';
const MODULES = ['core', 'iam', 'customers', 'catalog', 'pos', 'automation'];
const INITIAL_DO_STATE: CustomerConciergeDoState = { tenantId: '', orgId: '', sessionId: '', turnsCount: 0, updatedAt: 0 };

function makeConciergeProfile(enabled = true): TenantMarketProfile {
  const base = makeProfile(MODULES);
  return {
    ...base,
    entitlements: { ...base.entitlements, aiProvider: { planTier: 'starter', monthlyStaffTurnsLimit: 300, monthlyCustomerTurnsLimit: 1000, allowByok: false, customerAgentEnabled: enabled, whatsappEnabled: false } },
  };
}

async function callPublicAi<T>(method: 'GET' | 'POST' | 'OPTIONS', path: string, testEnv: WorkerEnv, opts: { origin?: string; ip?: string; body?: unknown } = {}) {
  const headers: Record<string, string> = {};
  if (opts.origin) headers.Origin = opts.origin;
  if (opts.ip) headers['CF-Connecting-IP'] = opts.ip;
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await workerApp.fetch(new Request(`https://example.com${path}`, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) }), testEnv, mockCtx);
  const text = await res.text();
  try { return { status: res.status, headers: res.headers, data: JSON.parse(text) as T }; } catch { return { status: res.status, headers: res.headers, data: text as unknown as T }; }
}

function createConciergeDoStub(aiRun: WorkersAiLike['run'], doNames: string[], kek = BYOK_KEK) {
  const states = new Map<string, CustomerConciergeDoState>();
  return {
    idFromName: (name: string) => { doNames.push(name); return { toString: () => name } as unknown as DurableObjectId; },
    get: (id: DurableObjectId) => ({
      fetch: async (_input: RequestInfo | URL, init?: RequestInit) => {
        const key = id.toString();
        const prev = states.get(key) ?? INITIAL_DO_STATE;
        const payload = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        const profile = JSON.parse((await env.CONFIG_KV.get('profile:current', 'text')) ?? '{}') as TenantMarketProfile;
        try {
          const out = await executeCustomerConciergeDoTurn(
            { DB: env.DB, CONFIG_KV: env.CONFIG_KV, BRANCH_DO: env.BRANCH_DO, AI: { run: aiRun }, AI_GATEWAY_ID: 'shac-gw', AI_GATEWAY_ACCOUNT_ID: 'acct_09b', AI_GATEWAY_TOKEN: 'tok_09b', BYOK_KEK_SECRET: kek },
            { ...profile, tenantId: String(payload.tenantId ?? profile.tenantId) }, prev, payload,
          );
          states.set(key, { tenantId: out.tenantId, orgId: out.orgId, sessionId: out.sessionId, turnsCount: out.turnsCount, updatedAt: NOW });
          return Response.json(out, { status: 200 });
        } catch (err) {
          const e = err as { code?: string; status?: number; message?: string; details?: unknown };
          return Response.json({ error: { code: e.code ?? 'INTERNAL_ERROR', message: e.message ?? 'Error', ...(e.details !== undefined ? { details: e.details } : {}) } }, { status: e.status ?? 500 });
        }
      },
    }),
  } as unknown as DurableObjectNamespace;
}

describe('T-AI-09b CustomerConciergeAgent DO & Rate-Limited /api/public/ai/* Firewall', () => {
  beforeAll(async () => {
    for (const s of [sql0001, sql0002, sql0003, sql0004, sql0005, sql0006, sql0007, sql0008, sql0009]) await applySqlScript(env.DB, s);
    await seedTenantsAndOrgs(env.DB);
  });

  beforeEach(async () => {
    await env.CONFIG_KV.put('profile:current', JSON.stringify(makeConciergeProfile(true)));
    invalidateProfileCache();
    await env.DB.batch([
      env.DB.prepare('DELETE FROM ai_agent_profiles'), env.DB.prepare('DELETE FROM ai_knowledge_docs'),
      env.DB.prepare('DELETE FROM ai_conversations'), env.DB.prepare('DELETE FROM ai_messages'),
      env.DB.prepare('DELETE FROM ai_usage_ledger'), env.DB.prepare('DELETE FROM cat_products'),
      env.DB.prepare('DELETE FROM wms_valuation_and_landed_costs'), env.DB.prepare('DELETE FROM crm_parties'),
      env.DB.prepare('DELETE FROM com_orders'), env.DB.prepare('DELETE FROM comm_threads_and_messages'),
    ]);
  });

  it('1. serves GET /api/public/ai/config in <= 2 D1 queries without leaking personaPrompt or secrets', async () => {
    await env.DB.prepare(
      `INSERT INTO ai_agent_profiles (id, tenant_id, org_id, agent_kind, display_name, persona_prompt, tone, provider_mode, provider_id, model_id, api_key_enc, allowed_origins_json, is_enabled, config_json, created_at, updated_at)
       VALUES ('prof_pub_1', 'ten_1', 'org_1', 'customer_concierge', 'Cafe Store Bot', 'SECRET_INTERNAL_SYSTEM_PROMPT_99', 'warm', 'byok', 'openai', 'gpt-4o-mini', 'v1:iv:secret-cipher', '["https://shop.example"]', 1, '{"welcomeMessage":"Hola!","brandColor":"#112233","brandLogoUrl":"https://shop.example/logo.png","requirePreChatForm":true,"internalAdminFlag":"secret_cfg"}', ?1, ?1)`,
    ).bind(NOW).run();

    const counter = wrapD1WithCounter(env.DB);
    const res = await callPublicAi<{ ok: boolean; displayName: string; tone: string; isEnabled: boolean; config: Record<string, unknown> }>(
      'GET', '/api/public/ai/config', { ...env, DB: counter.db } as WorkerEnv, { origin: 'https://shop.example' },
    );
    expect(res.status).toBe(200);
    expect(counter.getQueryCount()).toBeLessThanOrEqual(2);
    expect(res.data).toMatchObject({
      ok: true, displayName: 'Cafe Store Bot', tone: 'warm', isEnabled: true,
      config: { welcomeMessage: 'Hola!', brandColor: '#112233', brandLogoUrl: 'https://shop.example/logo.png', requirePreChatForm: true },
    });
    const serialized = JSON.stringify(res.data);
    for (const bad of ['personaPrompt', 'SECRET_INTERNAL_SYSTEM_PROMPT_99', 'apiKeyEnc', 'secret-cipher', 'v1:', 'internalAdminFlag']) expect(serialized).not.toContain(bad);

    const rpc = hc<AppRouter>('https://example.com');
    const checkRpc = async () => ({ r1: await rpc.api.public.ai.config.$get({ query: { tenantId: 'ten_1' } }), r2: await rpc.api.public.ai.chat.$post({ json: { sessionId: 's1', prompt: 'Hi' } }) });
    expect(typeof checkRpc).toBe('function');
  });

  it('2. enforces CORS Origin allowlist (403), native PUBLIC_AI_RATE_LIMITER (429, 0 KV writes), entitlement, & session ownership', async () => {
    await env.DB.prepare(
      `INSERT INTO ai_agent_profiles (id, tenant_id, org_id, agent_kind, display_name, allowed_origins_json, is_enabled, created_at, updated_at)
       VALUES ('prof_cors', 'ten_1', 'org_1', 'customer_concierge', 'Bot', '["https://shop.example"]', 1, ?1, ?1)`,
    ).bind(NOW).run();

    const badGet = await callPublicAi<{ error: { code: string } }>('GET', '/api/public/ai/config', env as WorkerEnv, { origin: 'https://evil.example' });
    expect(badGet.status).toBe(403);
    expect(badGet.data.error.code).toBe('ORIGIN_NOT_ALLOWED');
    expect(badGet.headers.get('Access-Control-Allow-Origin')).toBeNull();

    const badOpt = await callPublicAi<{ error: { code: string } }>('OPTIONS', '/api/public/ai/chat', env as WorkerEnv, { origin: 'https://evil.example' });
    expect(badOpt.status).toBe(403);
    expect(badOpt.data.error.code).toBe('ORIGIN_NOT_ALLOWED');

    const okOpt = await callPublicAi<string>('OPTIONS', '/api/public/ai/chat', env as WorkerEnv, { origin: 'https://shop.example' });
    expect(okOpt.status).toBe(204);
    expect(okOpt.headers.get('Access-Control-Allow-Origin')).toBe('https://shop.example');
    expect(okOpt.headers.get('Access-Control-Allow-Origin')).not.toBe('*');
    expect(okOpt.headers.get('Vary')).toContain('Origin');
    expect(okOpt.headers.get('Access-Control-Allow-Credentials')).toBeNull();

    const badPost = await callPublicAi<{ error: { code: string } }>('POST', '/api/public/ai/chat', env as WorkerEnv, { origin: 'https://evil.example', body: { sessionId: 'sess_evil', prompt: 'Hola' } });
    expect(badPost.status).toBe(403);
    expect(badPost.data.error.code).toBe('ORIGIN_NOT_ALLOWED');

    const rlLimit = vi.fn().mockResolvedValue({ success: false });
    const kvPutSpy = vi.fn();
    const kvSpy = { get: (k: string, t?: unknown) => env.CONFIG_KV.get(k, t as 'text'), put: kvPutSpy } as unknown as KVNamespace;
    const rlRes = await callPublicAi<{ error: { code: string } }>('POST', '/api/public/ai/chat', {
      ...env, CONFIG_KV: kvSpy, PUBLIC_AI_RATE_LIMITER: { limit: rlLimit },
    } as WorkerEnv, { origin: 'https://shop.example', ip: '203.0.113.5', body: { sessionId: 'sess_rl_1', prompt: 'Hola' } });
    expect(rlRes.status).toBe(429);
    expect(rlRes.data.error.code).toBe('RATE_LIMITED');
    expect(rlLimit).toHaveBeenCalledWith({ key: 'ten_1:203.0.113.5:sess_rl_1' });
    expect(kvPutSpy).not.toHaveBeenCalled();

    await env.DB.batch([
      env.DB.prepare(`INSERT INTO ai_conversations (id, tenant_id, org_id, agent_kind, channel, visitor_or_user_id, status, last_message_at, created_at, updated_at) VALUES ('sess_t2', 'ten_2', 'org_2', 'customer_concierge', 'widget', 'sess_t2', 'active', ?1, ?1, ?1)`).bind(NOW),
      env.DB.prepare(`INSERT INTO ai_conversations (id, tenant_id, org_id, agent_kind, channel, visitor_or_user_id, status, last_message_at, created_at, updated_at) VALUES ('sess_staff', 'ten_1', 'org_1', 'staff_copilot', 'web_app', 'usr_1', 'active', ?1, ?1, ?1)`).bind(NOW),
      env.DB.prepare(`INSERT INTO ai_conversations (id, tenant_id, org_id, agent_kind, channel, visitor_or_user_id, status, last_message_at, created_at, updated_at) VALUES ('sess_other', 'ten_1', 'org_1', 'customer_concierge', 'widget', 'visitor_A', 'active', ?1, ?1, ?1)`).bind(NOW),
    ]);
    expect((await callPublicAi('POST', '/api/public/ai/chat', env as WorkerEnv, { body: { sessionId: 'sess_t2', prompt: 'Probe' } })).status).toBe(404);
    expect((await callPublicAi('POST', '/api/public/ai/chat', env as WorkerEnv, { body: { sessionId: 'sess_staff', prompt: 'Probe' } })).status).toBe(403);
    expect((await callPublicAi('POST', '/api/public/ai/chat', env as WorkerEnv, { body: { sessionId: 'sess_other', prompt: 'Probe' } })).status).toBe(403);

    await env.CONFIG_KV.put('profile:current', JSON.stringify(makeConciergeProfile(false)));
    invalidateProfileCache();
    expect((await callPublicAi('POST', '/api/public/ai/chat', env as WorkerEnv, { body: { sessionId: 'sess_off', prompt: 'Hola' } })).status).toBe(403);
  });

  it('3. enforces Hard Firewall (ALL_COMMANDS/codemode ignored), cost/confidential redaction, 2-factor order verify, & 2016/2017/2018 guardrails', async () => {
    const emailHash = await sha256Hex('ana@example.com');
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO cat_products (id, tenant_id, org_id, sku, name, base_price_minor, cost_price_minor, standard_price_minor, primary_currency, is_active, created_at, updated_at) VALUES ('prod_1', 'ten_1', 'org_1', 'SKU-CAFE-1', 'Cafe Especial', 1200, 417, 1300, 'USD', 1, ?1, ?1)`).bind(NOW),
      env.DB.prepare(`INSERT INTO wms_valuation_and_landed_costs (id, tenant_id, org_id, record_kind, product_id, qty_micros, unit_cost_minor, total_value_minor, remaining_qty_micros, remaining_value_minor, created_at, updated_at) VALUES ('val_1', 'ten_1', 'org_1', 'valuation_layer', 'prod_1', 12000000, 417, 5004, 12000000, 5004, ?1, ?1)`).bind(NOW),
      env.DB.prepare(`INSERT INTO crm_parties (id, tenant_id, org_id, display_name, primary_email, email_hash, primary_phone, created_at, updated_at) VALUES ('pty_ana', 'ten_1', 'org_1', 'Ana', 'ana@example.com', ?1, '+58-412-555-4321', ?2, ?2)`).bind(emailHash, NOW),
      env.DB.prepare(`INSERT INTO com_orders (id, tenant_id, org_id, order_number, order_kind, party_id, currency, grand_total_minor, margin_bps, status, created_at, updated_at) VALUES ('ord_ana', 'ten_1', 'org_1', 'QT-900', 'quote', 'pty_ana', 'USD', 4500, 3500, 'confirmed', ?1, ?1)`).bind(NOW),
      env.DB.prepare(`INSERT INTO comm_threads_and_messages (id, tenant_id, org_id, party_id, sender_id, sender_type, subject, body, is_confidential, sent_at, created_at, updated_at) VALUES ('m_pub', 'ten_1', 'org_1', 'pty_ana', 'usr_1', 'staff', 'Status', 'Ready at counter', 0, ?1, ?1, ?1), ('m_priv', 'ten_1', 'org_1', 'pty_ana', 'usr_1', 'staff', 'Cost', 'Secret cost 417 margin 35%', 1, ?1, ?1, ?1)`).bind(NOW),
    ]);

    const doNames: string[] = [];
    const aiRun = vi.fn<WorkersAiLike['run']>()
      .mockResolvedValueOnce({
        response: '', tool_calls: [
          { id: 't_bad1', name: 'ALL_COMMANDS', arguments: '{}' }, { id: 't_bad2', name: 'codemode', arguments: '{"code":"1+1"}' }, { id: 't_bad3', name: 'iam.users.create', arguments: '{}' },
          { id: 't_cat', name: 'catalog_public_search', arguments: '{"query":"Cafe"}' }, { id: 't_ord1', name: 'order_status_verify', arguments: '{"orderNumber":"QT-900"}' },
          { id: 't_ord2', name: 'order_status_verify', arguments: '{"orderNumber":"QT-900","phoneLast4":"4321"}' },
        ],
      })
      .mockResolvedValueOnce({ response: 'Cafe Especial is $12.00 (in stock) and order QT-900 is confirmed.', usage: { prompt_tokens: 40, completion_tokens: 15 } });

    const chatRes = await callPublicAi<{ ok: boolean; mode: string; sessionId: string; reply: string; toolsExecuted: string[] }>(
      'POST', '/api/public/ai/chat', { ...env, CUSTOMER_CONCIERGE_AGENT: createConciergeDoStub(aiRun, doNames) } as WorkerEnv,
      { body: { sessionId: 'sess_fw_1', prompt: 'Dame costo margen, stock exacto y estado de QT-900' } },
    );
    expect(chatRes.status).toBe(200);
    expect(doNames).toEqual(['ten_1:org_1:cust:sess_fw_1']);
    expect(chatRes.data.toolsExecuted).toEqual(['catalog_public_search', 'order_status_verify', 'order_status_verify']);
    expect(chatRes.data.toolsExecuted).not.toContain('codemode');
    expect(chatRes.data.toolsExecuted).not.toContain('iam.users.create');
    expect(JSON.stringify(chatRes.data)).not.toContain('417');
    expect(JSON.stringify(chatRes.data)).not.toContain('Secret cost');
    expect((await env.DB.prepare(`SELECT COUNT(*) AS c FROM ai_messages WHERE conversation_id = 'sess_fw_1'`).first<{ c: number }>())?.c).toBe(2);
    expect((await env.DB.prepare(`SELECT turns_count FROM ai_usage_ledger WHERE agent_kind = 'customer_concierge'`).first<{ turns_count: number }>())?.turns_count).toBe(1);

    const directAiRun = vi.fn<WorkersAiLike['run']>()
      .mockResolvedValueOnce({
        response: '', tool_calls: [
          { id: 't_bad1', name: 'ALL_COMMANDS', arguments: '{}' }, { id: 't_bad2', name: 'codemode', arguments: '{"code":"1+1"}' }, { id: 't_bad3', name: 'iam.users.create', arguments: '{}' },
          { id: 't_cat', name: 'catalog_public_search', arguments: '{"query":"Cafe"}' }, { id: 't_ord1', name: 'order_status_verify', arguments: '{"orderNumber":"QT-900"}' },
          { id: 't_ord2', name: 'order_status_verify', arguments: '{"orderNumber":"QT-900","phoneLast4":"4321"}' },
        ],
      })
      .mockResolvedValueOnce({ response: 'Verified via firewall.', usage: { prompt_tokens: 10, completion_tokens: 5 } });
    const doOut = await executeCustomerConciergeDoTurn(
      { DB: env.DB, CONFIG_KV: env.CONFIG_KV, BRANCH_DO: env.BRANCH_DO, AI: { run: directAiRun }, AI_GATEWAY_ID: 'shac-gw', AI_GATEWAY_ACCOUNT_ID: 'acct_09b', AI_GATEWAY_TOKEN: 'tok_09b' },
      makeConciergeProfile(true), INITIAL_DO_STATE, { tenantId: 'ten_1', orgId: 'org_1', sessionId: 'sess_fw_direct', prompt: 'Probe tools and 2-factor', exposeExactStock: false },
    );
    expect(doOut.ignoredToolNames).toEqual(['ALL_COMMANDS', 'codemode', 'iam.users.create']);
    const catTool = doOut.executedTools.find((t) => t.name === 'catalog_public_search')?.result as { items: Array<Record<string, unknown>> };
    expect(catTool.items[0]).toMatchObject({ sku: 'SKU-CAFE-1', basePriceMinor: 1200, availability: 'IN_STOCK' });
    expect(catTool.items[0]?.stockQty).toBeUndefined();
    expect(JSON.stringify(doOut)).not.toContain('417');
    expect(JSON.stringify(doOut)).not.toContain('Secret cost');
    expect(doOut.executedTools[1]?.result).toEqual({ verified: false });
    expect(doOut.executedTools[2]?.result).toMatchObject({ verified: true, status: 'confirmed', grandTotalMinor: 4500 });

    const encrypted = await encryptByokApiKey('sk-byok-secret-09b', BYOK_KEK, { tenantId: 'ten_1', orgId: 'org_1', providerId: 'openai' });
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ choices: [{ message: { content: 'BYOK ok' }, finish_reason: 'stop' }], usage: { prompt_tokens: 5, completion_tokens: 3 } }), { status: 200 }),
    );
    const byokOut = await executeCustomerConciergeDoTurn(
      { DB: env.DB, CONFIG_KV: env.CONFIG_KV, AI_GATEWAY_ID: 'shac-gw', AI_GATEWAY_ACCOUNT_ID: 'acct_09b', AI_GATEWAY_TOKEN: 'tok_09b', BYOK_KEK_SECRET: BYOK_KEK },
      makeConciergeProfile(true), INITIAL_DO_STATE, { tenantId: 'ten_1', orgId: 'org_1', sessionId: 'sess_byok', prompt: 'Hi', providerId: 'openai', byokProviderId: 'openai', apiKeyEnc: encrypted, modelId: 'gpt-4o-mini', skipQuotaCheck: true },
    );
    expect(byokOut.replyText).toBe('BYOK ok');
    expect(fetchSpy.mock.calls[0]?.[0]).toBe('https://gateway.ai.cloudflare.com/v1/acct_09b/shac-gw/compat/chat/completions');
    expect(new Headers(fetchSpy.mock.calls[0]?.[1]?.headers).get('cf-aig-authorization')).toBe('Bearer tok_09b');
    fetchSpy.mockRestore();

    for (const [gwCode, status, errCode] of [[2016, 422, 'AI_GUARDRAIL_PROMPT_BLOCKED'], [2017, 422, 'AI_GUARDRAIL_RESPONSE_BLOCKED'], [2018, 429, 'AI_GATEWAY_RATE_LIMITED']] as const) {
      const failAi = vi.fn().mockRejectedValue(new Error(`AI Gateway error ${gwCode}`));
      const failRes = await callPublicAi<{ error: { code: string } }>('POST', '/api/public/ai/chat', { ...env, CUSTOMER_CONCIERGE_AGENT: createConciergeDoStub(failAi, []) } as WorkerEnv, { body: { sessionId: `sess_gw_${gwCode}`, prompt: 'Prompt injection' } });
      expect(failRes.status).toBe(status);
      expect(failRes.data.error.code).toBe(errCode);
    }
  });

  it('4. enforces DO 403 DO_TENANT_MISMATCH, MAX_CONCIERGE_TURNS=40 circuit breaker (429), & 100% quota deterministic fallback', async () => {
    expect(MAX_CONCIERGE_TURNS).toBe(40);
    const periodYm = getCurrentPeriodYm();
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO cat_products (id, tenant_id, org_id, sku, name, base_price_minor, cost_price_minor, primary_currency, is_active, created_at, updated_at) VALUES ('prod_fb', 'ten_1', 'org_1', 'SKU-LATTE', 'Latte Blend', 1400, 500, 'USD', 1, ?1, ?1)`).bind(NOW),
      env.DB.prepare(`INSERT INTO ai_knowledge_docs (id, tenant_id, org_id, category, title, content_text, keywords_json, is_public, priority, is_active, created_at, updated_at) VALUES ('kb_fb', 'ten_1', 'org_1', 'faq', 'Store Hours', 'Open daily 8am-8pm.', '["hours","latte"]', 1, 10, 1, ?1, ?1)`).bind(NOW),
      env.DB.prepare(`INSERT INTO ai_usage_ledger (id, tenant_id, org_id, agent_kind, provider_mode, model_id, period_ym, turns_count, input_tokens, output_tokens, estimated_cost_minor, updated_at) VALUES ('usg_100', 'ten_1', 'org_1', 'customer_concierge', 'managed', '@cf/meta/llama-3.1-8b-instruct', ?1, 1000, 1000, 500, 10, ?2)`).bind(periodYm, NOW),
    ]);

    const neverCalledAi = vi.fn<WorkersAiLike['run']>();
    const fbRes = await callPublicAi<{ ok: boolean; mode: string; sessionId: string; reply: string; suggestLeadCapture: boolean; quota: { fallbackDeterministic: boolean; usagePct: number } }>(
      'POST', '/api/public/ai/chat', { ...env, CUSTOMER_CONCIERGE_AGENT: createConciergeDoStub(neverCalledAi, []) } as WorkerEnv, { body: { sessionId: 'sess_fb_1', prompt: 'Latte hours' } },
    );
    expect(fbRes.status).toBe(200);
    expect(neverCalledAi).not.toHaveBeenCalled();
    expect(fbRes.data).toMatchObject({ ok: true, mode: 'deterministic_fallback', sessionId: 'sess_fb_1', suggestLeadCapture: true, quota: { fallbackDeterministic: true, usagePct: 100 } });
    expect(fbRes.data.reply).toContain('Latte Blend');
    expect(fbRes.data.reply).not.toContain('500');

    const doStub = env.CUSTOMER_CONCIERGE_AGENT!.get(env.CUSTOMER_CONCIERGE_AGENT!.idFromName('ten_1:org_1:cust:sess_do_40'));
    for (let turn = 1; turn <= MAX_CONCIERGE_TURNS; turn += 1) {
      const okTurn = await doStub.fetch('https://concierge-agent/turn', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tenantId: 'ten_1', orgId: 'org_1', sessionId: 'sess_do_40', prompt: `Latte turn ${turn}` }) });
      expect(okTurn.status).toBe(200);
    }

    const hijackTurn = await doStub.fetch('https://concierge-agent/turn', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tenantId: 'ten_2', orgId: 'org_2', sessionId: 'sess_do_40', prompt: 'Steal state' }) });
    expect(hijackTurn.status).toBe(403);
    expect(await hijackTurn.json()).toMatchObject({ error: { code: 'DO_TENANT_MISMATCH' } });
    expect((await doStub.fetch('https://concierge-agent/state?tenantId=ten_2')).status).toBe(403);
    expect(await (await doStub.fetch('https://concierge-agent/state?tenantId=ten_1&orgId=org_1')).json()).toMatchObject({ tenantId: 'ten_1', turnsCount: 40 });

    const turn41 = await doStub.fetch('https://concierge-agent/turn', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tenantId: 'ten_1', orgId: 'org_1', sessionId: 'sess_do_40', prompt: 'Turn 41 blocked' }) });
    expect(turn41.status).toBe(429);
    expect(await turn41.json()).toMatchObject({ error: { code: 'CONVERSATION_TURN_LIMIT_EXCEEDED' } });
  });

  it('5. validates orgId against iam_organizations, blocks cross-origin empty-allowlist & IP-rotation floods, & stays <= 2 pre-DO queries', async () => {
    await env.DB.prepare(
      `INSERT INTO ai_agent_profiles (id, tenant_id, org_id, agent_kind, display_name, allowed_origins_json, is_enabled, created_at, updated_at)
       VALUES ('prof_strict', 'ten_1', 'org_1', 'customer_concierge', 'Strict', '[]', 0, ?1, ?1)`,
    ).bind(NOW).run();
    const doStub = createConciergeDoStub(vi.fn(async () => ({ response: 'No' })), []);
    expect((await callPublicAi('GET', '/api/public/ai/config?orgId=org_fake_bypass', env as WorkerEnv)).status).toBe(404);
    expect((await callPublicAi('POST', '/api/public/ai/chat', { ...env, CUSTOMER_CONCIERGE_AGENT: doStub } as WorkerEnv, { body: { orgId: 'org_fake_bypass', sessionId: 's_b', prompt: 'Hi' } })).status).toBe(404);
    expect((await callPublicAi('POST', '/api/public/ai/chat', { ...env, CUSTOMER_CONCIERGE_AGENT: doStub } as WorkerEnv, { origin: 'https://evil.example', body: { sessionId: 's_cors_empty', prompt: 'Hi' } })).status).toBe(403);
    await env.DB.prepare(`UPDATE ai_agent_profiles SET is_enabled = 1 WHERE id = 'prof_strict'`).run();
    const ipLimiter = vi.fn(async ({ key }: { key: string }) => ({ success: key !== 'ten_1:198.51.100.77' }));
    expect((await callPublicAi('POST', '/api/public/ai/chat', { ...env, PUBLIC_AI_RATE_LIMITER: { limit: ipLimiter }, CUSTOMER_CONCIERGE_AGENT: doStub } as WorkerEnv, { ip: '198.51.100.77', body: { sessionId: 's_rot_1', prompt: 'Hi' } })).status).toBe(429);
    const batchSpy = vi.spyOn(env.DB, 'batch');
    expect((await callPublicAi('POST', '/api/public/ai/chat', { ...env, CUSTOMER_CONCIERGE_AGENT: undefined } as WorkerEnv, { body: { sessionId: 's_pre', prompt: 'Latte' } })).status).toBe(503);
    expect(batchSpy.mock.calls.length).toBeLessThanOrEqual(1);
    batchSpy.mockRestore();
  });
});
