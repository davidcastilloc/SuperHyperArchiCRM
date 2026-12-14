import { createD1Client } from '@shac/db-d1';
import { AppError, type ProfileLoader, type TenantMarketProfile } from '@shac/kernel';
import {
  buildDeterministicConciergeFallback, DEFAULT_PLAN_LIMITS, detectCustomerLanguage, getCurrentPeriodYm,
  type AiSearchLike, type LlmProviderId, type QuotaEvaluation,
} from '@shac/mod-ai-agents';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { sanitizePublicWidgetConfig, sanitizeWidgetText } from './ai-kb-routes.js';
import type { HonoEnv, WorkerEnv } from './command-registry.js';

interface AiPublicBindings {
  AI_SEARCH?: { get?(instanceName: string): unknown; [key: string]: unknown };
  PUBLIC_AI_RATE_LIMITER?: { limit(options: { key: string }): Promise<{ success: boolean }> };
  CUSTOMER_CONCIERGE_AGENT?: DurableObjectNamespace;
  AI_GATEWAY_ID?: string; AI_GATEWAY_ACCOUNT_ID?: string; AI_GATEWAY_TOKEN?: string;
}

const optStr = (max: number, min = 1) => z.string().trim().min(min).max(max).optional();
const PublicChatSchema = z.object({
  tenantId: optStr(128), orgId: optStr(128), sessionId: z.string().trim().min(1).max(128),
  visitorName: optStr(160), visitorEmail: z.string().trim().email().max(160).optional(), visitorPhone: optStr(40, 4),
  channel: z.enum(['web_app', 'widget', 'whatsapp', 'api']).optional(), routeContext: z.string().trim().max(512).optional(),
  orderNumber: optStr(64), prompt: z.string().trim().min(1).max(4000),
});
type ChatCtx = Context<HonoEnv, '/chat', { in: { json: z.input<typeof PublicChatSchema> }; out: { json: z.input<typeof PublicChatSchema> } }>;
type ConfigCtx = Context<HonoEnv, '/config', { in: { query: { tenantId?: string; orgId?: string } }; out: { query: { tenantId?: string; orgId?: string } } }>;
interface PublicProfileRow { org_id: string; display_name: string; tone: string; allowed_origins_json: string; is_enabled: number; config_json: string }
interface ActiveProfileRow extends Omit<PublicProfileRow, 'org_id'> {
  persona_prompt: string; provider_mode: string; provider_id: string; model_id: string; api_key_enc: string | null;
}
interface ConvOwnerRow { tenant_id: string; org_id: string; visitor_or_user_id: string; agent_kind: string }
interface DoTurnResponse {
  readonly mode: 'llm' | 'deterministic_fallback'; readonly replyText: string; readonly modelId: string;
  readonly executedTools: readonly { readonly toolCallId: string; readonly name: string }[];
  readonly usage?: { readonly inputTokens?: number; readonly outputTokens?: number; readonly estimatedCostMinor?: number };
}

const PROVIDER_IDS = new Set<LlmProviderId>(['workers-ai', 'openai', 'google-ai-studio', 'anthropic']);
const toNonNegInt = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.trunc(v)) : 0);
const parseJsonRecord = (raw: string | null | undefined): Record<string, unknown> => {
  if (!raw) return {};
  try { const v = JSON.parse(raw) as unknown; return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {}; } catch { return {}; }
};
const parseAllowedOrigins = (raw: string | null | undefined): string[] => {
  if (!raw) return [];
  try { const v = JSON.parse(raw) as unknown; return Array.isArray(v) ? v.map((item) => String(item).trim()).filter(Boolean) : []; } catch { return []; }
};

/** Wraps AI_SEARCH namespace defensively so missing remote bindings fall back to D1 SQL search. */
export function wrapSafeAiSearch(binding: AiPublicBindings['AI_SEARCH']): AiSearchLike | undefined {
  if (!binding) return undefined;
  const raw = binding as unknown as AiSearchLike;
  const [putFn, searchFn] = [raw.put ?? raw.upsert, raw.search ?? raw.aiSearch];
  return {
    ...(typeof putFn === 'function' ? { put: (doc) => putFn.call(raw, doc) } : {}),
    ...(typeof searchFn === 'function' ? { search: async (opts) => { try { return await searchFn.call(raw, opts); } catch { return { data: [] }; } } } : {}),
  };
}

/** Queries public available stock quantities from BranchInventoryDO or safe D1 aggregate (zero cost columns). */
export async function queryPublicStockByProductIds(
  env: { readonly DB: D1Database; readonly BRANCH_DO?: DurableObjectNamespace }, tenantId: string, orgId: string, productIds: readonly string[],
): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  if (productIds.length === 0) return out;
  const wanted = new Set(productIds);
  if (env.BRANCH_DO) {
    try {
      const res = await env.BRANCH_DO.get(env.BRANCH_DO.idFromName(`${tenantId}:${orgId}`)).fetch('https://branch/balances');
      if (res.ok) {
        const data = (await res.json()) as { lots?: Array<{ productId?: string; availableQty?: number; quarantineStatus?: string }> };
        for (const lot of data.lots ?? []) {
          if (lot.productId && wanted.has(lot.productId) && (!lot.quarantineStatus || lot.quarantineStatus === 'RELEASED')) {
            const qty = typeof lot.availableQty === 'number' && Number.isFinite(lot.availableQty) ? Math.max(0, Math.trunc(lot.availableQty)) : 0;
            out[lot.productId] = (out[lot.productId] ?? 0) + qty;
          }
        }
      }
    } catch { /* fallback to safe D1 aggregate */ }
  }
  if (productIds.some((id) => out[id] === undefined)) {
    const rows = await env.DB.prepare(
      `SELECT product_id, COALESCE(SUM(remaining_qty_micros), 0) AS total_micros FROM wms_valuation_and_landed_costs
       WHERE tenant_id = ?1 AND org_id = ?2 AND record_kind = 'valuation_layer' AND deleted_at IS NULL GROUP BY product_id`,
    ).bind(tenantId, orgId).all<{ product_id: string | null; total_micros: number }>();
    for (const r of rows.results ?? []) {
      if (r.product_id && wanted.has(r.product_id) && out[r.product_id] === undefined && Number(r.total_micros ?? 0) > 0) {
        out[r.product_id] = Math.max(1, Math.floor(Number(r.total_micros) / 1_000_000));
      }
    }
  }
  return out;
}

function applyPublicCorsHeaders(c: Context<HonoEnv>, origin: string): void {
  c.header('Access-Control-Allow-Origin', origin);
  c.header('Vary', 'Origin');
  c.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  c.header('Access-Control-Allow-Headers', 'Content-Type');
}
function enforcePublicOrigin(c: Context<HonoEnv>, allowedOriginsJson?: string | null): void {
  const origin = c.req.header('Origin')?.trim();
  if (!origin) return;
  if (origin === new URL(c.req.url).origin) { applyPublicCorsHeaders(c, origin); return; }
  const allowed = parseAllowedOrigins(allowedOriginsJson);
  if (!allowed.includes(origin)) throw new AppError('ORIGIN_NOT_ALLOWED', 403, 'Origin is not permitted for this customer concierge');
  applyPublicCorsHeaders(c, origin);
}

async function fetchPublicConciergeProfile(db: D1Database, tenantId: string, explicitOrgId?: string): Promise<{ orgId: string; row: PublicProfileRow | null }> {
  const reqOrg = explicitOrgId?.trim();
  if (reqOrg) {
    const [orgRes, profRes] = await db.batch([
      db.prepare('SELECT id FROM iam_organizations WHERE id = ?1 AND tenant_id = ?2 AND is_active = 1 AND deleted_at IS NULL LIMIT 1').bind(reqOrg, tenantId),
      db.prepare(`SELECT org_id, display_name, tone, allowed_origins_json, is_enabled, config_json FROM ai_agent_profiles WHERE tenant_id = ?1 AND org_id = ?2 AND agent_kind = 'customer_concierge' AND deleted_at IS NULL LIMIT 1`).bind(tenantId, reqOrg),
    ]);
    if (!orgRes?.results?.[0]) throw new AppError('NOT_FOUND', 404, 'Organization not found');
    return { orgId: reqOrg, row: (profRes?.results?.[0] as PublicProfileRow | undefined) ?? null };
  }
  const [orgRes, profRes] = await db.batch([
    db.prepare('SELECT id FROM iam_organizations WHERE tenant_id = ?1 AND is_active = 1 AND deleted_at IS NULL ORDER BY is_primary DESC, depth ASC, created_at ASC LIMIT 1').bind(tenantId),
    db.prepare(`SELECT org_id, display_name, tone, allowed_origins_json, is_enabled, config_json FROM ai_agent_profiles WHERE tenant_id = ?1 AND agent_kind = 'customer_concierge' AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT 10`).bind(tenantId),
  ]);
  const rootOrgId = (orgRes?.results?.[0] as { id?: string } | undefined)?.id ?? 'org_1';
  const rows = (profRes?.results ?? []) as PublicProfileRow[];
  const match = rows.find((r) => r.org_id === rootOrgId) ?? rows[0] ?? null;
  return { orgId: match?.org_id ?? rootOrgId, row: match };
}

function computePublicPreQuota(profile: TenantMarketProfile, activeProfile: ActiveProfileRow | null, usageRows: readonly { provider_mode: string; turns_count: number }[], periodYm: string): QuotaEvaluation {
  const aiProvider = profile.entitlements.aiProvider;
  const turnsLimit = aiProvider?.monthlyCustomerTurnsLimit ?? DEFAULT_PLAN_LIMITS[aiProvider?.planTier ?? 'starter'].monthlyCustomerTurnsLimit;
  const allowByok = aiProvider?.allowByok ?? DEFAULT_PLAN_LIMITS[aiProvider?.planTier ?? 'starter'].allowByok;
  const isEnabled = !activeProfile || activeProfile.is_enabled !== 0;
  const bypassedManagedQuota = isEnabled && activeProfile?.provider_mode === 'byok' && Boolean(activeProfile.api_key_enc?.trim()) && allowByok;
  const turnsUsed = usageRows.find((r) => r.provider_mode === 'managed')?.turns_count ?? 0;
  const allowed = bypassedManagedQuota || (turnsLimit > 0 && turnsUsed < turnsLimit);
  return {
    allowed, providerMode: bypassedManagedQuota ? 'byok' : 'managed', agentKind: 'customer_concierge', periodYm, turnsUsed, turnsLimit,
    usagePct: turnsLimit > 0 ? Math.floor((turnsUsed * 100) / turnsLimit) : 100,
    warning80Pct: !bypassedManagedQuota && (turnsLimit <= 0 || turnsUsed * 100 >= turnsLimit * 80),
    fallbackDeterministic: !allowed, bypassedManagedQuota,
  };
}

function buildPostQuota(quota: QuotaEvaluation, usedLlmTurn: boolean): QuotaEvaluation {
  if (!usedLlmTurn || quota.providerMode !== 'managed') return quota;
  const turnsUsed = quota.turnsUsed + 1;
  const usagePct = quota.turnsLimit > 0 ? Math.floor((turnsUsed * 100) / quota.turnsLimit) : 100;
  return { ...quota, turnsUsed, usagePct, warning80Pct: !quota.bypassedManagedQuota && (quota.turnsLimit <= 0 || turnsUsed * 100 >= quota.turnsLimit * 80) };
}
function buildContextualPrompt(d: z.infer<typeof PublicChatSchema>): string {
  const hints = [d.routeContext && `route=${d.routeContext}`, d.orderNumber && `orderNumber=${d.orderNumber}`, d.visitorName && `visitorName=${d.visitorName}`].filter(Boolean);
  return hints.length > 0 ? `[Context: ${hints.join(', ')}]\n${d.prompt}` : d.prompt;
}

/** Mounts rate-limited, CORS-allowlisted public omnichannel concierge routes under `/api/public/ai`. */
export function createAiPublicRoutes(profileLoader: ProfileLoader) {
  return new Hono<HonoEnv>()
    .options('/*', async (c) => {
      const profile = await profileLoader.load(c.env.CONFIG_KV);
      const { row } = await fetchPublicConciergeProfile(c.env.DB, c.req.query('tenantId')?.trim() || profile.tenantId, c.req.query('orgId'));
      enforcePublicOrigin(c, row?.allowed_origins_json);
      return c.body(null, 204);
    })
    .get('/config', async (c: ConfigCtx) => {
      const profile = await profileLoader.load(c.env.CONFIG_KV);
      const tenantId = c.req.query('tenantId')?.trim() || profile.tenantId;
      const { orgId, row } = await fetchPublicConciergeProfile(c.env.DB, tenantId, c.req.query('orgId'));
      enforcePublicOrigin(c, row?.allowed_origins_json);
      const rawCfg = parseJsonRecord(row?.config_json);
      const customerEntitled = profile.entitlements.aiProvider?.customerAgentEnabled !== false;
      return c.json({
        ok: true as const, tenantId, orgId,
        displayName: sanitizeWidgetText(row?.display_name, 'Customer Concierge', 120),
        tone: sanitizeWidgetText(row?.tone, 'friendly', 64),
        isEnabled: customerEntitled && (row ? Boolean(row.is_enabled) : true),
        config: sanitizePublicWidgetConfig(rawCfg),
      }, 200);
    })
    .post('/chat', async (c: ChatCtx) => {
      const parsed = PublicChatSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) throw new AppError('VALIDATION_ERROR', 400, 'Invalid public chat payload', parsed.error.flatten());
      const d = parsed.data;
      const profile = await profileLoader.load(c.env.CONFIG_KV);
      if (profile.entitlements.aiProvider?.customerAgentEnabled === false) throw new AppError('MODULE_NOT_ENABLED', 403, 'Customer Concierge AI agent is disabled');
      const tenantId = d.tenantId || profile.tenantId;
      const bindings = c.env as WorkerEnv & AiPublicBindings;
      const clientIp = c.req.header('CF-Connecting-IP')?.trim() || c.req.header('X-Forwarded-For')?.split(',')[0]?.trim() || 'unknown';
      if (bindings.PUBLIC_AI_RATE_LIMITER && (
        !(await bindings.PUBLIC_AI_RATE_LIMITER.limit({ key: `${tenantId}:${clientIp}:${d.sessionId}` })).success
        || !(await bindings.PUBLIC_AI_RATE_LIMITER.limit({ key: `${tenantId}:${clientIp}` })).success
      )) {
        throw new AppError('RATE_LIMITED', 429, 'Public AI rate limit exceeded');
      }
      const periodYm = getCurrentPeriodYm(Math.floor(Date.now() / 1000));
      const reqOrg = d.orgId?.trim() ?? '';
      const orgAndProf = await c.env.DB.prepare(
        `SELECT o.id AS resolved_org_id, p.display_name, p.persona_prompt, p.tone, p.provider_mode, p.provider_id, p.model_id, p.api_key_enc, p.allowed_origins_json, p.is_enabled, p.config_json
         FROM iam_organizations o
         LEFT JOIN ai_agent_profiles p
           ON p.tenant_id = o.tenant_id AND p.org_id = o.id AND p.agent_kind = 'customer_concierge' AND p.deleted_at IS NULL
         WHERE o.tenant_id = ?1 AND o.is_active = 1 AND o.deleted_at IS NULL AND (?2 = '' OR o.id = ?2)
         ORDER BY o.is_primary DESC, o.depth ASC, o.created_at ASC LIMIT 1`,
      ).bind(tenantId, reqOrg).first<ActiveProfileRow & { resolved_org_id: string }>();
      if (reqOrg && !orgAndProf) throw new AppError('NOT_FOUND', 404, 'Organization not found');
      const effectiveOrgId = orgAndProf?.resolved_org_id ?? 'org_1';
      const activeProfile: ActiveProfileRow | null = orgAndProf?.provider_mode ? orgAndProf : null;
      enforcePublicOrigin(c, activeProfile?.allowed_origins_json);
      if (activeProfile && activeProfile.is_enabled === 0) throw new AppError('CONCIERGE_DISABLED', 403, 'Customer Concierge is disabled');
      const preBatch = await c.env.DB.batch([
        c.env.DB.prepare('SELECT tenant_id, org_id, visitor_or_user_id, agent_kind FROM ai_conversations WHERE id = ?1 LIMIT 1').bind(d.sessionId),
        c.env.DB.prepare('SELECT role, content FROM ai_messages WHERE tenant_id = ?1 AND conversation_id = ?2 AND deleted_at IS NULL ORDER BY created_at DESC, rowid DESC LIMIT 12').bind(tenantId, d.sessionId),
        c.env.DB.prepare(`SELECT provider_mode, turns_count FROM ai_usage_ledger WHERE tenant_id = ?1 AND org_id = ?2 AND agent_kind = 'customer_concierge' AND period_ym = ?3`).bind(tenantId, effectiveOrgId, periodYm),
      ]);
      const visitorKey = d.visitorEmail?.toLowerCase() || d.visitorPhone || d.sessionId;
      const existingConv = (preBatch[0]?.results?.[0] ?? null) as ConvOwnerRow | null;
      if (existingConv) {
        if (existingConv.tenant_id !== tenantId) throw new AppError('NOT_FOUND', 404, 'Conversation not found');
        if (existingConv.org_id !== effectiveOrgId || existingConv.agent_kind !== 'customer_concierge' || existingConv.visitor_or_user_id !== visitorKey) {
          throw new AppError('FORBIDDEN', 403, 'Session belongs to another visitor or agent');
        }
      }
      const quota = computePublicPreQuota({ ...profile, tenantId }, activeProfile, (preBatch[2]?.results ?? []) as Array<{ provider_mode: string; turns_count: number }>, periodYm);
      const rawCfg = parseJsonRecord(activeProfile?.config_json);
      const exposeExactStock = rawCfg.exposeExactStock === true;
      const lowStockThreshold = typeof rawCfg.lowStockThreshold === 'number' && Number.isInteger(rawCfg.lowStockThreshold) ? rawCfg.lowStockThreshold : undefined;
      if (quota.fallbackDeterministic) {
        const fb = await buildDeterministicConciergeFallback({
          db: createD1Client(c.env.DB), tenantId, orgId: effectiveOrgId, query: d.prompt, exposeExactStock, lowStockThreshold,
          aiSearch: wrapSafeAiSearch(bindings.AI_SEARCH), getStockByProductIds: (ids) => queryPublicStockByProductIds(c.env, tenantId, effectiveOrgId, ids),
        });
        return c.json({ ok: true as const, mode: 'deterministic_fallback' as const, sessionId: d.sessionId, reply: fb.replyText, suggestLeadCapture: true as const, quota }, 200);
      }
      if (!bindings.CUSTOMER_CONCIERGE_AGENT) throw new AppError('AI_AGENT_UNAVAILABLE', 503, 'CUSTOMER_CONCIERGE_AGENT Durable Object binding is not configured');
      const byokProvider: LlmProviderId = activeProfile && PROVIDER_IDS.has(activeProfile.provider_id as LlmProviderId) ? (activeProfile.provider_id as LlmProviderId) : 'workers-ai';
      const useByok = quota.bypassedManagedQuota && Boolean(activeProfile?.api_key_enc?.trim());
      const useManagedModel = activeProfile && (activeProfile.provider_mode === 'managed' || activeProfile.provider_id === 'workers-ai');
      const history = [...((preBatch[1]?.results ?? []) as Array<{ role: string; content: string }>)].reverse().filter((m): m is { role: 'user' | 'assistant'; content: string } => m.role === 'user' || m.role === 'assistant');

      const doStub = bindings.CUSTOMER_CONCIERGE_AGENT.get(bindings.CUSTOMER_CONCIERGE_AGENT.idFromName(`${tenantId}:${effectiveOrgId}:cust:${d.sessionId}`));
      const doRes = await doStub.fetch('https://concierge-agent/turn', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tenantId, orgId: effectiveOrgId, sessionId: d.sessionId, visitorId: visitorKey, channel: d.channel ?? 'widget',
          prompt: buildContextualPrompt(d), exposeExactStock, ...(lowStockThreshold !== undefined ? { lowStockThreshold } : {}),
          ...(activeProfile?.display_name ? { displayName: activeProfile.display_name } : {}), ...(activeProfile?.tone ? { tone: activeProfile.tone } : {}),
          ...(activeProfile?.persona_prompt ? { personaPrompt: activeProfile.persona_prompt } : {}),
          ...(bindings.AI_GATEWAY_ID?.trim() ? { gatewayId: bindings.AI_GATEWAY_ID.trim() } : {}),
          ...(bindings.AI_GATEWAY_ACCOUNT_ID?.trim() ? { accountId: bindings.AI_GATEWAY_ACCOUNT_ID.trim() } : {}),
          ...(bindings.AI_GATEWAY_TOKEN?.trim() ? { gatewayToken: bindings.AI_GATEWAY_TOKEN.trim() } : {}),
          ...(useByok && activeProfile ? { providerId: byokProvider, byokProviderId: byokProvider, modelId: activeProfile.model_id, apiKeyEnc: activeProfile.api_key_enc! } : useManagedModel ? { providerId: 'workers-ai' as const, modelId: activeProfile.model_id } : { providerId: 'workers-ai' as const }),
          ...(history.length > 0 ? { history } : {}), skipQuotaCheck: true, recordUsage: false,
        }),
      });
      if (!doRes.ok) {
        const err = (await doRes.json().catch(() => null)) as { error?: { code?: unknown; message?: unknown; details?: unknown } } | null;
        throw new AppError(typeof err?.error?.code === 'string' && err.error.code ? err.error.code : 'AI_AGENT_ERROR', doRes.status, typeof err?.error?.message === 'string' && err.error.message ? err.error.message : 'CustomerConciergeAgent request failed', err?.error?.details);
      }
      const turnResult = (await doRes.json()) as DoTurnResponse;
      const reply = turnResult.replyText.trim() || (detectCustomerLanguage(d.prompt) === 'es' ? '¿En qué más puedo ayudarte?' : 'How else can I assist you?');
      const persistSec = Math.floor(Date.now() / 1000);
      const [inTok, outTok, costMinor] = [toNonNegInt(turnResult.usage?.inputTokens), toNonNegInt(turnResult.usage?.outputTokens), toNonNegInt(turnResult.usage?.estimatedCostMinor)];
      const toolsExecuted = turnResult.executedTools.map((t) => t.name);
      const convStatus = toolsExecuted.includes('handoff_escalate') ? 'handed_off' : 'active';
      const usedLlmTurn = turnResult.mode === 'llm';
      await c.env.DB.batch([
        c.env.DB.prepare(
          `INSERT INTO ai_conversations (id, tenant_id, org_id, agent_kind, channel, visitor_or_user_id, route_context, status, last_message_at, version, created_at, updated_at)
           VALUES (?1, ?2, ?3, 'customer_concierge', ?4, ?5, ?6, ?7, ?8, 1, ?8, ?8)
           ON CONFLICT(id) DO UPDATE SET org_id = excluded.org_id, route_context = COALESCE(excluded.route_context, ai_conversations.route_context),
             status = CASE WHEN ?7 = 'handed_off' THEN 'handed_off' ELSE ai_conversations.status END,
             last_message_at = excluded.last_message_at, updated_at = excluded.updated_at, deleted_at = NULL, version = ai_conversations.version + 1
           WHERE ai_conversations.tenant_id = ?2 AND ai_conversations.visitor_or_user_id = ?5 AND ai_conversations.agent_kind = 'customer_concierge'`,
        ).bind(d.sessionId, tenantId, effectiveOrgId, d.channel ?? 'widget', visitorKey, d.routeContext ?? null, convStatus, persistSec),
        c.env.DB.prepare(`INSERT INTO ai_messages (id, tenant_id, conversation_id, role, content, tool_calls_json, created_at) VALUES (?1, ?2, ?3, 'user', ?4, '[]', ?5)`).bind(`msg_${crypto.randomUUID()}`, tenantId, d.sessionId, d.prompt, persistSec),
        c.env.DB.prepare(`INSERT INTO ai_messages (id, tenant_id, conversation_id, role, content, tool_calls_json, model_id, input_tokens, output_tokens, estimated_cost_minor, created_at) VALUES (?1, ?2, ?3, 'assistant', ?4, ?5, ?6, ?7, ?8, ?9, ?10)`)
          .bind(`msg_${crypto.randomUUID()}`, tenantId, d.sessionId, reply, JSON.stringify(turnResult.executedTools.map((t) => ({ id: t.toolCallId, name: t.name }))), turnResult.modelId, inTok, outTok, costMinor, persistSec),
        ...(usedLlmTurn ? [c.env.DB.prepare(
          `INSERT INTO ai_usage_ledger (id, tenant_id, org_id, agent_kind, provider_mode, model_id, period_ym, turns_count, input_tokens, output_tokens, estimated_cost_minor, updated_at)
           VALUES (?1, ?2, ?3, 'customer_concierge', ?4, ?5, ?6, 1, ?7, ?8, ?9, ?10)
           ON CONFLICT(tenant_id, org_id, agent_kind, provider_mode, period_ym) DO UPDATE SET
             model_id = excluded.model_id, turns_count = ai_usage_ledger.turns_count + 1,
             input_tokens = ai_usage_ledger.input_tokens + excluded.input_tokens, output_tokens = ai_usage_ledger.output_tokens + excluded.output_tokens,
             estimated_cost_minor = ai_usage_ledger.estimated_cost_minor + excluded.estimated_cost_minor, updated_at = excluded.updated_at`,
        ).bind(`usg_${crypto.randomUUID()}`, tenantId, effectiveOrgId, quota.providerMode, turnResult.modelId, periodYm, inTok, outTok, costMinor, persistSec)] : []),
      ]);
      return c.json({ ok: true as const, mode: turnResult.mode, sessionId: d.sessionId, reply, toolsExecuted, quota: buildPostQuota(quota, usedLlmTurn) }, 200);
    });
}
