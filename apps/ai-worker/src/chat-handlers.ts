import { createD1Client } from '@shac/db-d1';
import {
  AppError, type AiPublicRpcRequest, type AiRpcResponse, type AiStaffRpcRequest,
  type AiTextCompletionRequest, type ProfileLoader, type TenantMarketProfile,
} from '@shac/kernel';
import {
  buildDeterministicConciergeFallback, DEFAULT_PLAN_LIMITS, detectCustomerLanguage, evaluateTenantAiQuota,
  getCurrentPeriodYm, proposeFaqFromResolvedHandoff, sanitizeInternalSpaPath, stripCodeFences,
  type LlmProviderId, type QuotaEvaluation, type StaffProposalCardMetadata,
} from '@shac/mod-ai-agents';
import { z } from 'zod';
import { queryPublicStockSafe } from './customer-concierge-agent.js';
import { resolveOrgScope, wrapSafeAiSearch, type AiWorkerEnv } from './env.js';
import { computePublicCorsHeaders, parseJsonRecord } from './kb-and-config-handlers.js';

const optStr = (max: number, min = 1) => z.string().trim().min(min).max(max).optional();
const ChatRequestSchema = z.object({
  prompt: z.string().trim().min(1).max(4000),
  conversationId: z.string().trim().min(1).max(128).optional(),
  routeContext: z.object({ pathname: z.string().max(512).optional(), activeOrgId: z.string().trim().min(1).max(128).optional(), editionPreset: z.string().trim().min(1).max(64).optional() }).optional(),
});
const ResolveHandoffSchema = z.object({
  resolutionTitle: z.string().trim().min(1).max(240).optional(), resolutionAnswer: z.string().trim().min(1).max(8000),
  category: z.string().trim().min(1).max(64).optional(), keywords: z.array(z.string().trim().min(1).max(64)).max(50).optional(),
});
const PublicChatSchema = z.object({
  tenantId: optStr(128), orgId: optStr(128), sessionId: z.string().trim().min(1).max(128),
  visitorName: optStr(160), visitorEmail: z.string().trim().email().max(160).optional(), visitorPhone: optStr(40, 4),
  channel: z.enum(['web_app', 'widget', 'whatsapp', 'api']).optional(), routeContext: z.string().trim().max(512).optional(),
  orderNumber: optStr(64), prompt: z.string().trim().min(1).max(4000),
});

interface StaffProfileRow { provider_mode: string; provider_id: string; model_id: string; api_key_enc: string | null; display_name?: string | null; persona_prompt?: string | null; tone?: string | null }
interface PublicActiveProfileRow { display_name: string; tone: string; allowed_origins_json: string; is_enabled: number; config_json: string; persona_prompt: string; provider_mode: string; provider_id: string; model_id: string; api_key_enc: string | null }
interface ConvOwnerRow { tenant_id: string; org_id: string; visitor_or_user_id: string; agent_kind: string }
interface ConvRow { id: string; tenant_id: string; org_id: string; agent_kind: string; channel: string; visitor_or_user_id: string; route_context: string | null; status: string; last_message_at: number; created_at: number; updated_at: number }
interface MsgRow { id: string; tenant_id: string; conversation_id: string; role: string; content: string; tool_calls_json: string; proposal_id: string | null; model_id: string | null; input_tokens: number; output_tokens: number; estimated_cost_minor: number; created_at: number }
interface HandoffRow { id: string; org_id: string; channel: string; visitor_or_user_id: string; route_context: string | null; status: string; handoff_summary: string | null; last_message_at: number; created_at: number; updated_at: number }
interface StaffTurnResponse { replyText: string; modelId: string; sandboxError?: string; navigationAction: { readonly path: string } | null; proposals: readonly StaffProposalCardMetadata[]; usage?: { readonly inputTokens?: number; readonly outputTokens?: number; readonly estimatedCostMinor?: number } }
interface DoTurnResponse { mode: 'llm' | 'deterministic_fallback'; replyText: string; modelId: string; executedTools: readonly { readonly toolCallId: string; readonly name: string }[]; usage?: { readonly inputTokens?: number; readonly outputTokens?: number; readonly estimatedCostMinor?: number } }

const PROVIDER_IDS = new Set<LlmProviderId>(['workers-ai', 'openai', 'google-ai-studio', 'anthropic']);
const toNonNegInt = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.trunc(v)) : 0);

function buildStaffReplyText(turn: StaffTurnResponse): string {
  const trimmed = stripCodeFences(turn.replyText);
  if (trimmed) return trimmed;
  if (turn.sandboxError) return `Sandbox execution blocked: ${turn.sandboxError}`;
  if (turn.proposals.length > 0) return `Generated ${turn.proposals.length} pending proposal(s) awaiting human approval.`;
  return turn.navigationAction ? `Navigating to ${turn.navigationAction.path}.` : 'Staff Copilot turn completed.';
}

async function buildQuotaFallbackReply(db: D1Database, tenantId: string, quota: QuotaEvaluation): Promise<string> {
  const [partiesRes, ordersRes, dealsRes] = await db.batch([
    db.prepare('SELECT COUNT(*) AS cnt FROM crm_parties WHERE tenant_id = ?1 AND deleted_at IS NULL').bind(tenantId),
    db.prepare('SELECT COUNT(*) AS cnt, COALESCE(SUM(grand_total_minor), 0) AS total FROM com_orders WHERE tenant_id = ?1 AND deleted_at IS NULL').bind(tenantId),
    db.prepare("SELECT COUNT(*) AS cnt, COALESCE(SUM(value_minor), 0) AS total FROM crm_deals WHERE tenant_id = ?1 AND outcome = 'open' AND deleted_at IS NULL").bind(tenantId),
  ]);
  const parties = (partiesRes?.results?.[0] as { cnt?: number } | undefined)?.cnt ?? 0;
  const orders = (ordersRes?.results?.[0] as { cnt?: number; total?: number } | undefined) ?? { cnt: 0, total: 0 };
  const deals = (dealsRes?.results?.[0] as { cnt?: number; total?: number } | undefined) ?? { cnt: 0, total: 0 };
  return [
    `Cuota mensual de IA alcanzada (${quota.turnsUsed}/${quota.turnsLimit} turnos en ${quota.periodYm}). Modo determinista D1:`,
    `• Clientes activos: ${parties}`, `• Órdenes registradas: ${orders.cnt ?? 0} ($${((orders.total ?? 0) / 100).toFixed(2)})`,
    `• Pipeline abierto: ${deals.cnt ?? 0} oportunidades ($${((deals.total ?? 0) / 100).toFixed(2)})`,
  ].join('\n');
}

function buildPostStaffQuota(quota: QuotaEvaluation): QuotaEvaluation & { readonly exhausted: boolean } {
  const turnsUsed = quota.providerMode === 'managed' ? quota.turnsUsed + 1 : quota.turnsUsed;
  const usagePct = quota.turnsLimit > 0 ? Math.floor((turnsUsed * 100) / quota.turnsLimit) : 100;
  return { ...quota, turnsUsed, usagePct, warning80Pct: !quota.bypassedManagedQuota && (quota.turnsLimit <= 0 || turnsUsed * 100 >= quota.turnsLimit * 80), exhausted: false };
}

function computePublicPreQuota(profile: TenantMarketProfile, activeProfile: PublicActiveProfileRow | null, usageRows: readonly { provider_mode: string; turns_count: number }[], periodYm: string): QuotaEvaluation {
  const aiProvider = profile.entitlements.aiProvider;
  const turnsLimit = aiProvider?.monthlyCustomerTurnsLimit ?? DEFAULT_PLAN_LIMITS[aiProvider?.planTier ?? 'starter'].monthlyCustomerTurnsLimit;
  const allowByok = aiProvider?.allowByok ?? DEFAULT_PLAN_LIMITS[aiProvider?.planTier ?? 'starter'].allowByok;
  const bypassedManagedQuota = (!activeProfile || activeProfile.is_enabled !== 0) && activeProfile?.provider_mode === 'byok' && Boolean(activeProfile.api_key_enc?.trim()) && allowByok;
  const turnsUsed = usageRows.find((r) => r.provider_mode === 'managed')?.turns_count ?? 0;
  const allowed = bypassedManagedQuota || (turnsLimit > 0 && turnsUsed < turnsLimit);
  return {
    allowed, providerMode: bypassedManagedQuota ? 'byok' : 'managed', agentKind: 'customer_concierge', periodYm, turnsUsed, turnsLimit,
    usagePct: turnsLimit > 0 ? Math.floor((turnsUsed * 100) / turnsLimit) : 100,
    warning80Pct: !bypassedManagedQuota && (turnsLimit <= 0 || turnsUsed * 100 >= turnsLimit * 80), fallbackDeterministic: !allowed, bypassedManagedQuota,
  };
}

export async function handleStaffCopilot(env: AiWorkerEnv, profileLoader: ProfileLoader, req: AiStaffRpcRequest): Promise<AiRpcResponse> {
  const profile = await profileLoader.load(env.CONFIG_KV);
  const { actor } = req;
  if (actor.type !== 'staff' && actor.type !== 'delegated_staff') throw new AppError('FORBIDDEN', 403, 'Staff actor session required for AI Staff Copilot');
  if (!profile.entitlements.aiCopilotEnabled) throw new AppError('MODULE_NOT_ENABLED', 403, 'AI Copilot is disabled in active market profile');

  if (req.action === 'conversations') {
    const convId = req.conversationId?.trim();
    const binds = convId ? [actor.tenantId, actor.id, convId] : [actor.tenantId, actor.id];
    const [convRes, msgRes] = await env.DB.batch([
      env.DB.prepare(`SELECT id, tenant_id, org_id, agent_kind, channel, visitor_or_user_id, route_context, status, last_message_at, created_at, updated_at FROM ai_conversations WHERE tenant_id = ?1 AND visitor_or_user_id = ?2 AND agent_kind = 'staff_copilot' AND deleted_at IS NULL${convId ? ' AND id = ?3' : ''} ORDER BY last_message_at DESC LIMIT 50`).bind(...binds),
      env.DB.prepare(`SELECT id, tenant_id, conversation_id, role, content, tool_calls_json, proposal_id, model_id, input_tokens, output_tokens, estimated_cost_minor, created_at FROM ai_messages WHERE tenant_id = ?1 AND deleted_at IS NULL AND conversation_id IN (SELECT id FROM ai_conversations WHERE tenant_id = ?1 AND visitor_or_user_id = ?2 AND agent_kind = 'staff_copilot' AND deleted_at IS NULL)${convId ? ' AND conversation_id = ?3' : ''} ORDER BY created_at DESC, rowid DESC LIMIT 200`).bind(...binds),
    ]);
    const conversations = ((convRes?.results ?? []) as ConvRow[]).map((r) => ({ id: r.id, tenantId: r.tenant_id, orgId: r.org_id, agentKind: r.agent_kind, channel: r.channel, visitorOrUserId: r.visitor_or_user_id, routeContext: r.route_context, status: r.status, lastMessageAt: r.last_message_at, createdAt: r.created_at, updatedAt: r.updated_at }));
    const allowedIds = new Set(conversations.map((cv) => cv.id));
    const messages = ((msgRes?.results ?? []) as MsgRow[]).filter((m) => allowedIds.has(m.conversation_id)).reverse().map((m) => ({ id: m.id, tenantId: m.tenant_id, conversationId: m.conversation_id, role: m.role, content: m.content, toolCallsJson: m.tool_calls_json, proposalId: m.proposal_id, modelId: m.model_id, inputTokens: m.input_tokens, outputTokens: m.output_tokens, estimatedCostMinor: m.estimated_cost_minor, createdAt: m.created_at }));
    return { ok: true, status: 200, data: { ok: true as const, conversations, messages } };
  }
  if (req.action === 'handoffs') {
    const rawSt = req.status?.trim() || 'handed_off';
    const status = rawSt === 'closed' || rawSt === 'all' ? rawSt : 'handed_off';
    const prefix = actor.orgPath === '/' ? '/%' : `${actor.orgPath}/%`;
    const res = await env.DB.prepare(
      `SELECT c.id, c.org_id, c.channel, c.visitor_or_user_id, c.route_context, c.status, c.handoff_summary, c.last_message_at, c.created_at, c.updated_at
       FROM ai_conversations c LEFT JOIN iam_organizations o ON o.id = c.org_id AND o.tenant_id = c.tenant_id AND o.deleted_at IS NULL
       WHERE c.tenant_id = ?1 AND c.agent_kind = 'customer_concierge' AND c.deleted_at IS NULL AND (?2 = 'all' OR c.status = ?2)
         AND (c.org_id = ?3 OR o.tree_path = ?4 OR o.tree_path LIKE ?5) ORDER BY c.last_message_at DESC, c.created_at DESC LIMIT 50`,
    ).bind(actor.tenantId, status, actor.orgId, actor.orgPath, prefix).all<HandoffRow>();
    const items = (res.results ?? []).map((r) => ({ id: r.id, orgId: r.org_id, channel: r.channel, visitorOrUserId: r.visitor_or_user_id, routeContext: r.route_context, status: r.status, handoffSummary: r.handoff_summary, lastMessageAt: r.last_message_at, createdAt: r.created_at, updatedAt: r.updated_at }));
    return { ok: true, status: 200, headers: { 'Cache-Control': 'no-store' }, data: { ok: true as const, items } };
  }
  if (req.action === 'resolve_handoff') {
    const conversationId = req.conversationId.trim();
    if (!conversationId) throw new AppError('VALIDATION_ERROR', 400, 'conversationId is required');
    const parsed = ResolveHandoffSchema.safeParse(req.body);
    if (!parsed.success) throw new AppError('VALIDATION_ERROR', 400, 'Invalid handoff resolution payload', parsed.error.flatten());
    const { orgId, orgPath } = await resolveOrgScope(env.DB, actor);
    const result = await proposeFaqFromResolvedHandoff({ db: createD1Client(env.DB), tenantId: actor.tenantId, conversationId, staffActorId: actor.id, actorOrgId: orgId, actorOrgPath: orgPath, ...parsed.data });
    return { ok: true, status: 200, data: result };
  }

  const parsed = ChatRequestSchema.safeParse(req.body);
  if (!parsed.success) throw new AppError('VALIDATION_ERROR', 400, 'Invalid Staff Copilot chat payload', parsed.error.flatten());
  const sanitizedRoutePath = parsed.data.routeContext?.pathname !== undefined ? sanitizeInternalSpaPath(parsed.data.routeContext.pathname) : '/';
  const { orgId: effectiveOrgId, orgPath: effectiveOrgPath } = await resolveOrgScope(env.DB, actor, parsed.data.routeContext?.activeOrgId);
  const periodYm = getCurrentPeriodYm(Math.floor(Date.now() / 1000));
  const conversationId = parsed.data.conversationId ?? `conv_${crypto.randomUUID()}`;
  const quota = await evaluateTenantAiQuota(createD1Client(env.DB), { ...profile, tenantId: actor.tenantId }, { orgId: effectiveOrgId, agentKind: 'staff_copilot', periodYm });
  if (!quota.allowed) {
    return { ok: true, status: 200, data: { ok: true as const, conversationId, reply: await buildQuotaFallbackReply(env.DB, actor.tenantId, quota), engine: 'deterministic-quota-fallback', proposals: [] as StaffProposalCardMetadata[], navigationAction: null, quota: { ...quota, exhausted: true } } };
  }
  const hasConvId = Boolean(parsed.data.conversationId);
  const preBatch = await env.DB.batch([
    env.DB.prepare("SELECT provider_mode, provider_id, model_id, api_key_enc, display_name, persona_prompt, tone FROM ai_agent_profiles WHERE tenant_id = ?1 AND org_id = ?2 AND agent_kind = 'staff_copilot' AND is_enabled = 1 AND deleted_at IS NULL LIMIT 1").bind(actor.tenantId, effectiveOrgId),
    ...(hasConvId ? [
      env.DB.prepare('SELECT tenant_id, org_id, visitor_or_user_id, agent_kind FROM ai_conversations WHERE id = ?1 LIMIT 1').bind(conversationId),
      env.DB.prepare('SELECT role, content FROM ai_messages WHERE tenant_id = ?1 AND conversation_id = ?2 AND deleted_at IS NULL ORDER BY created_at DESC, rowid DESC LIMIT 12').bind(actor.tenantId, conversationId),
    ] : []),
  ]);
  const activeProfile = (preBatch[0]?.results?.[0] ?? null) as StaffProfileRow | null;
  const existingConv = (hasConvId ? (preBatch[1]?.results?.[0] ?? null) : null) as ConvOwnerRow | null;
  if (existingConv) {
    if (existingConv.tenant_id !== actor.tenantId) throw new AppError('NOT_FOUND', 404, 'Conversation not found');
    if (existingConv.visitor_or_user_id !== actor.id || existingConv.agent_kind !== 'staff_copilot') throw new AppError('FORBIDDEN', 403, 'Conversation belongs to another actor or agent');
  }
  if (!env.STAFF_COPILOT_AGENT) throw new AppError('AI_AGENT_UNAVAILABLE', 503, 'STAFF_COPILOT_AGENT Durable Object binding is not configured');
  const byokProvider: LlmProviderId = activeProfile && PROVIDER_IDS.has(activeProfile.provider_id as LlmProviderId) ? (activeProfile.provider_id as LlmProviderId) : 'workers-ai';
  const useByok = quota.bypassedManagedQuota && Boolean(activeProfile?.api_key_enc?.trim());
  const useManagedModel = activeProfile && (activeProfile.provider_mode === 'managed' || activeProfile.provider_id === 'workers-ai');
  const history = [...((hasConvId ? (preBatch[2]?.results ?? []) : []) as Array<{ role: string; content: string }>)].reverse().filter((m): m is { role: 'user' | 'assistant'; content: string } => m.role === 'user' || m.role === 'assistant');

  const doStub = env.STAFF_COPILOT_AGENT.get(env.STAFF_COPILOT_AGENT.idFromName(`${actor.tenantId}:${effectiveOrgId}:${conversationId}`));
  const doRes = await doStub.fetch('https://staff-agent/turn', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      tenantId: actor.tenantId, orgId: effectiveOrgId, orgPath: effectiveOrgPath, conversationId, routeContext: sanitizedRoutePath,
      actor: { id: actor.id, type: actor.type === 'delegated_staff' ? 'delegated_staff' : 'staff', perms: [...actor.perms], ...(actor.delegatedById ? { delegatedById: actor.delegatedById } : {}) },
      prompt: parsed.data.prompt, commandDescriptors: req.commandDescriptors,
      ...(env.AI_GATEWAY_ID?.trim() ? { gatewayId: env.AI_GATEWAY_ID.trim() } : {}), ...(env.AI_GATEWAY_ACCOUNT_ID?.trim() ? { accountId: env.AI_GATEWAY_ACCOUNT_ID.trim() } : {}), ...(env.AI_GATEWAY_TOKEN?.trim() ? { gatewayToken: env.AI_GATEWAY_TOKEN.trim() } : {}),
      ...(activeProfile?.display_name?.trim() ? { displayName: activeProfile.display_name.trim() } : {}), ...(activeProfile?.persona_prompt?.trim() ? { personaPrompt: activeProfile.persona_prompt.trim() } : {}), ...(activeProfile?.tone?.trim() ? { tone: activeProfile.tone.trim() } : {}),
      ...(useByok && activeProfile ? { providerId: byokProvider, byokProviderId: byokProvider, modelId: activeProfile.model_id, apiKeyEnc: activeProfile.api_key_enc! } : useManagedModel ? { providerId: 'workers-ai' as const, modelId: activeProfile.model_id } : { providerId: 'workers-ai' as const }),
      ...(history.length > 0 ? { history } : {}),
    }),
  });
  if (!doRes.ok) {
    const err = (await doRes.json().catch(() => null)) as { error?: { code?: unknown; message?: unknown; details?: unknown } } | null;
    throw new AppError(typeof err?.error?.code === 'string' && err.error.code ? err.error.code : 'AI_AGENT_ERROR', doRes.status, typeof err?.error?.message === 'string' && err.error.message ? err.error.message : 'StaffCopilotAgent request failed', err?.error?.details);
  }
  const turnResult = (await doRes.json()) as StaffTurnResponse;
  const reply = buildStaffReplyText(turnResult);
  const persistSec = Math.floor(Date.now() / 1000);
  const [inTok, outTok, costMinor] = [toNonNegInt(turnResult.usage?.inputTokens), toNonNegInt(turnResult.usage?.outputTokens), toNonNegInt(turnResult.usage?.estimatedCostMinor)];
  await env.DB.batch([
    env.DB.prepare("INSERT INTO ai_conversations (id, tenant_id, org_id, agent_kind, channel, visitor_or_user_id, route_context, status, last_message_at, version, created_at, updated_at) VALUES (?1, ?2, ?3, 'staff_copilot', 'web_app', ?4, ?5, 'active', ?6, 1, ?6, ?6) ON CONFLICT(id) DO UPDATE SET org_id = excluded.org_id, route_context = excluded.route_context, last_message_at = excluded.last_message_at, updated_at = excluded.updated_at, deleted_at = NULL, version = ai_conversations.version + 1 WHERE ai_conversations.tenant_id = ?2 AND ai_conversations.visitor_or_user_id = ?4").bind(conversationId, actor.tenantId, effectiveOrgId, actor.id, sanitizedRoutePath, persistSec),
    env.DB.prepare("INSERT INTO ai_messages (id, tenant_id, conversation_id, role, content, tool_calls_json, created_at) VALUES (?1, ?2, ?3, 'user', ?4, '[]', ?5)").bind(`msg_${crypto.randomUUID()}`, actor.tenantId, conversationId, parsed.data.prompt, persistSec),
    env.DB.prepare("INSERT INTO ai_messages (id, tenant_id, conversation_id, role, content, tool_calls_json, proposal_id, model_id, input_tokens, output_tokens, estimated_cost_minor, created_at) VALUES (?1, ?2, ?3, 'assistant', ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)").bind(`msg_${crypto.randomUUID()}`, actor.tenantId, conversationId, reply, JSON.stringify(turnResult.proposals.map((p) => ({ proposalId: p.proposalId, targetCommandId: p.targetCommandId, riskLevel: p.riskLevel, disposition: p.disposition }))), turnResult.proposals[0]?.proposalId ?? null, turnResult.modelId, inTok, outTok, costMinor, persistSec),
    env.DB.prepare("INSERT INTO ai_usage_ledger (id, tenant_id, org_id, agent_kind, provider_mode, model_id, period_ym, turns_count, input_tokens, output_tokens, estimated_cost_minor, updated_at) VALUES (?1, ?2, ?3, 'staff_copilot', ?4, ?5, ?6, 1, ?7, ?8, ?9, ?10) ON CONFLICT(tenant_id, org_id, agent_kind, provider_mode, period_ym) DO UPDATE SET model_id = excluded.model_id, turns_count = ai_usage_ledger.turns_count + 1, input_tokens = ai_usage_ledger.input_tokens + excluded.input_tokens, output_tokens = ai_usage_ledger.output_tokens + excluded.output_tokens, estimated_cost_minor = ai_usage_ledger.estimated_cost_minor + excluded.estimated_cost_minor, updated_at = excluded.updated_at").bind(`usg_${crypto.randomUUID()}`, actor.tenantId, effectiveOrgId, quota.providerMode, turnResult.modelId, periodYm, inTok, outTok, costMinor, persistSec),
  ]);
  return { ok: true, status: 200, data: { ok: true as const, conversationId, reply, engine: turnResult.modelId, proposals: turnResult.proposals, navigationAction: turnResult.navigationAction, quota: buildPostStaffQuota(quota) } };
}

export async function handleCustomerConcierge(env: AiWorkerEnv, profileLoader: ProfileLoader, req: AiPublicRpcRequest): Promise<AiRpcResponse> {
  const parsed = PublicChatSchema.safeParse(req.body);
  if (!parsed.success) throw new AppError('VALIDATION_ERROR', 400, 'Invalid public chat payload', parsed.error.flatten());
  const d = parsed.data;
  const profile = await profileLoader.load(env.CONFIG_KV);
  if (profile.entitlements.aiProvider?.customerAgentEnabled === false) throw new AppError('MODULE_NOT_ENABLED', 403, 'Customer Concierge AI agent is disabled');
  const tenantId = d.tenantId || profile.tenantId;
  if (env.PUBLIC_AI_RATE_LIMITER && (!(await env.PUBLIC_AI_RATE_LIMITER.limit({ key: `${tenantId}:${req.clientIp}:${d.sessionId}` })).success || !(await env.PUBLIC_AI_RATE_LIMITER.limit({ key: `${tenantId}:${req.clientIp}` })).success)) {
    throw new AppError('RATE_LIMITED', 429, 'Public AI rate limit exceeded');
  }
  const periodYm = getCurrentPeriodYm(Math.floor(Date.now() / 1000));
  const reqOrg = d.orgId?.trim() ?? '';
  const orgAndProf = await env.DB.prepare(
    `SELECT o.id AS resolved_org_id, p.display_name, p.persona_prompt, p.tone, p.provider_mode, p.provider_id, p.model_id, p.api_key_enc, p.allowed_origins_json, p.is_enabled, p.config_json
     FROM iam_organizations o LEFT JOIN ai_agent_profiles p ON p.tenant_id = o.tenant_id AND p.org_id = o.id AND p.agent_kind = 'customer_concierge' AND p.deleted_at IS NULL
     WHERE o.tenant_id = ?1 AND o.is_active = 1 AND o.deleted_at IS NULL AND (?2 = '' OR o.id = ?2) ORDER BY o.is_primary DESC, o.depth ASC, o.created_at ASC LIMIT 1`,
  ).bind(tenantId, reqOrg).first<PublicActiveProfileRow & { resolved_org_id: string }>();
  if (reqOrg && !orgAndProf) throw new AppError('NOT_FOUND', 404, 'Organization not found');
  const effectiveOrgId = orgAndProf?.resolved_org_id ?? 'org_1';
  const activeProfile: PublicActiveProfileRow | null = orgAndProf?.provider_mode ? orgAndProf : null;
  const corsHeaders = computePublicCorsHeaders(req.origin, req.requestOrigin, activeProfile?.allowed_origins_json);
  if (activeProfile && activeProfile.is_enabled === 0) throw new AppError('CONCIERGE_DISABLED', 403, 'Customer Concierge is disabled');
  const preBatch = await env.DB.batch([
    env.DB.prepare('SELECT tenant_id, org_id, visitor_or_user_id, agent_kind FROM ai_conversations WHERE id = ?1 LIMIT 1').bind(d.sessionId),
    env.DB.prepare('SELECT role, content FROM ai_messages WHERE tenant_id = ?1 AND conversation_id = ?2 AND deleted_at IS NULL ORDER BY created_at DESC, rowid DESC LIMIT 12').bind(tenantId, d.sessionId),
    env.DB.prepare("SELECT provider_mode, turns_count FROM ai_usage_ledger WHERE tenant_id = ?1 AND org_id = ?2 AND agent_kind = 'customer_concierge' AND period_ym = ?3").bind(tenantId, effectiveOrgId, periodYm),
  ]);
  const visitorKey = d.visitorEmail?.toLowerCase() || d.visitorPhone || d.sessionId;
  const existingConv = (preBatch[0]?.results?.[0] ?? null) as ConvOwnerRow | null;
  if (existingConv) {
    if (existingConv.tenant_id !== tenantId) throw new AppError('NOT_FOUND', 404, 'Conversation not found');
    if (existingConv.org_id !== effectiveOrgId || existingConv.agent_kind !== 'customer_concierge' || existingConv.visitor_or_user_id !== visitorKey) throw new AppError('FORBIDDEN', 403, 'Session belongs to another visitor or agent');
  }
  const quota = computePublicPreQuota({ ...profile, tenantId }, activeProfile, (preBatch[2]?.results ?? []) as Array<{ provider_mode: string; turns_count: number }>, periodYm);
  const rawCfg = parseJsonRecord(activeProfile?.config_json);
  const [exposeExactStock, lowStockThreshold] = [rawCfg.exposeExactStock === true, typeof rawCfg.lowStockThreshold === 'number' && Number.isInteger(rawCfg.lowStockThreshold) ? rawCfg.lowStockThreshold : undefined];
  if (quota.fallbackDeterministic) {
    const fb = await buildDeterministicConciergeFallback({ db: createD1Client(env.DB), tenantId, orgId: effectiveOrgId, query: d.prompt, exposeExactStock, lowStockThreshold, aiSearch: wrapSafeAiSearch(env.AI_SEARCH), getStockByProductIds: (ids) => queryPublicStockSafe(env, tenantId, effectiveOrgId, ids) });
    return { ok: true, status: 200, headers: corsHeaders, data: { ok: true as const, mode: 'deterministic_fallback' as const, sessionId: d.sessionId, reply: fb.replyText, suggestLeadCapture: true as const, quota } };
  }
  if (!env.CUSTOMER_CONCIERGE_AGENT) throw new AppError('AI_AGENT_UNAVAILABLE', 503, 'CUSTOMER_CONCIERGE_AGENT Durable Object binding is not configured');
  const byokProvider: LlmProviderId = activeProfile && PROVIDER_IDS.has(activeProfile.provider_id as LlmProviderId) ? (activeProfile.provider_id as LlmProviderId) : 'workers-ai';
  const useByok = quota.bypassedManagedQuota && Boolean(activeProfile?.api_key_enc?.trim());
  const useManagedModel = activeProfile && (activeProfile.provider_mode === 'managed' || activeProfile.provider_id === 'workers-ai');
  const history = [...((preBatch[1]?.results ?? []) as Array<{ role: string; content: string }>)].reverse().filter((m): m is { role: 'user' | 'assistant'; content: string } => m.role === 'user' || m.role === 'assistant');
  const hints = [d.routeContext && `route=${d.routeContext}`, d.orderNumber && `orderNumber=${d.orderNumber}`, d.visitorName && `visitorName=${d.visitorName}`].filter(Boolean);
  const doStub = env.CUSTOMER_CONCIERGE_AGENT.get(env.CUSTOMER_CONCIERGE_AGENT.idFromName(`${tenantId}:${effectiveOrgId}:cust:${d.sessionId}`));
  const doRes = await doStub.fetch('https://concierge-agent/turn', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      tenantId, orgId: effectiveOrgId, sessionId: d.sessionId, visitorId: visitorKey, channel: d.channel ?? 'widget',
      prompt: hints.length > 0 ? `[Context: ${hints.join(', ')}]\n${d.prompt}` : d.prompt, exposeExactStock, ...(lowStockThreshold !== undefined ? { lowStockThreshold } : {}),
      ...(activeProfile?.display_name ? { displayName: activeProfile.display_name } : {}), ...(activeProfile?.tone ? { tone: activeProfile.tone } : {}), ...(activeProfile?.persona_prompt ? { personaPrompt: activeProfile.persona_prompt } : {}),
      ...(env.AI_GATEWAY_ID?.trim() ? { gatewayId: env.AI_GATEWAY_ID.trim() } : {}), ...(env.AI_GATEWAY_ACCOUNT_ID?.trim() ? { accountId: env.AI_GATEWAY_ACCOUNT_ID.trim() } : {}), ...(env.AI_GATEWAY_TOKEN?.trim() ? { gatewayToken: env.AI_GATEWAY_TOKEN.trim() } : {}),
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
  await env.DB.batch([
    env.DB.prepare("INSERT INTO ai_conversations (id, tenant_id, org_id, agent_kind, channel, visitor_or_user_id, route_context, status, last_message_at, version, created_at, updated_at) VALUES (?1, ?2, ?3, 'customer_concierge', ?4, ?5, ?6, ?7, ?8, 1, ?8, ?8) ON CONFLICT(id) DO UPDATE SET org_id = excluded.org_id, route_context = COALESCE(excluded.route_context, ai_conversations.route_context), status = CASE WHEN ?7 = 'handed_off' THEN 'handed_off' ELSE ai_conversations.status END, last_message_at = excluded.last_message_at, updated_at = excluded.updated_at, deleted_at = NULL, version = ai_conversations.version + 1 WHERE ai_conversations.tenant_id = ?2 AND ai_conversations.visitor_or_user_id = ?5 AND ai_conversations.agent_kind = 'customer_concierge'").bind(d.sessionId, tenantId, effectiveOrgId, d.channel ?? 'widget', visitorKey, d.routeContext ?? null, convStatus, persistSec),
    env.DB.prepare("INSERT INTO ai_messages (id, tenant_id, conversation_id, role, content, tool_calls_json, created_at) VALUES (?1, ?2, ?3, 'user', ?4, '[]', ?5)").bind(`msg_${crypto.randomUUID()}`, tenantId, d.sessionId, d.prompt, persistSec),
    env.DB.prepare("INSERT INTO ai_messages (id, tenant_id, conversation_id, role, content, tool_calls_json, model_id, input_tokens, output_tokens, estimated_cost_minor, created_at) VALUES (?1, ?2, ?3, 'assistant', ?4, ?5, ?6, ?7, ?8, ?9, ?10)").bind(`msg_${crypto.randomUUID()}`, tenantId, d.sessionId, reply, JSON.stringify(turnResult.executedTools.map((t) => ({ id: t.toolCallId, name: t.name }))), turnResult.modelId, inTok, outTok, costMinor, persistSec),
    ...(usedLlmTurn ? [env.DB.prepare("INSERT INTO ai_usage_ledger (id, tenant_id, org_id, agent_kind, provider_mode, model_id, period_ym, turns_count, input_tokens, output_tokens, estimated_cost_minor, updated_at) VALUES (?1, ?2, ?3, 'customer_concierge', ?4, ?5, ?6, 1, ?7, ?8, ?9, ?10) ON CONFLICT(tenant_id, org_id, agent_kind, provider_mode, period_ym) DO UPDATE SET model_id = excluded.model_id, turns_count = ai_usage_ledger.turns_count + 1, input_tokens = ai_usage_ledger.input_tokens + excluded.input_tokens, output_tokens = ai_usage_ledger.output_tokens + excluded.output_tokens, estimated_cost_minor = ai_usage_ledger.estimated_cost_minor + excluded.estimated_cost_minor, updated_at = excluded.updated_at").bind(`usg_${crypto.randomUUID()}`, tenantId, effectiveOrgId, quota.providerMode, turnResult.modelId, periodYm, inTok, outTok, costMinor, persistSec)] : []),
  ]);
  const quotaOut = !usedLlmTurn || quota.providerMode !== 'managed' ? quota : { ...quota, turnsUsed: quota.turnsUsed + 1, usagePct: quota.turnsLimit > 0 ? Math.floor(((quota.turnsUsed + 1) * 100) / quota.turnsLimit) : 100, warning80Pct: !quota.bypassedManagedQuota && (quota.turnsLimit <= 0 || (quota.turnsUsed + 1) * 100 >= quota.turnsLimit * 80) };
  return { ok: true, status: 200, headers: corsHeaders, data: { ok: true as const, mode: turnResult.mode, sessionId: d.sessionId, reply, toolsExecuted, quota: quotaOut } };
}

export async function runTextCompletion(env: AiWorkerEnv, req: AiTextCompletionRequest): Promise<AiRpcResponse<{ readonly text: string }>> {
  if (!env.AI) return { ok: true, status: 200, data: { text: '' } };
  const model = req.modelId?.trim() || '@cf/meta/llama-3.1-8b-instruct';
  const payload = req.systemPrompt
    ? { messages: [{ role: 'system', content: req.systemPrompt }, { role: 'user', content: req.prompt }], max_tokens: req.maxTokens ?? 400 }
    : { prompt: req.prompt, max_tokens: req.maxTokens ?? 400 };
  const aiOut = (await env.AI.run(model, payload)) as { response?: unknown };
  const text = typeof aiOut?.response === 'string' ? aiOut.response.trim() : '';
  return { ok: true, status: 200, data: { text } };
}
