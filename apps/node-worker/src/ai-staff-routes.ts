import { assertOrgScope, createD1Client } from '@shac/db-d1';
import { AppError, authenticateRequest, type AuthenticatedActor, type ProfileLoader, type TenantMarketProfile } from '@shac/kernel';
import {
  evaluateTenantAiQuota, getCurrentPeriodYm, proposeFaqFromResolvedHandoff, sanitizeInternalSpaPath,
  stripCodeFences, type LlmProviderId, type QuotaEvaluation, type StaffProposalCardMetadata,
} from '@shac/mod-ai-agents';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import type { HonoEnv, WorkerEnv } from './command-registry.js';

interface AiStaffBindings { STAFF_COPILOT_AGENT?: DurableObjectNamespace; AI_GATEWAY_ID?: string; AI_GATEWAY_ACCOUNT_ID?: string; AI_GATEWAY_TOKEN?: string }
interface StaffTurnPayload {
  readonly tenantId: string; readonly orgId: string; readonly orgPath: string; readonly conversationId: string; readonly routeContext?: string;
  readonly actor: { readonly id: string; readonly type?: 'staff' | 'delegated_staff'; readonly perms: readonly string[]; readonly delegatedById?: string };
  readonly prompt: string; readonly providerId?: LlmProviderId; readonly modelId?: string;
  readonly gatewayId?: string; readonly accountId?: string; readonly gatewayToken?: string;
  readonly byokProviderId?: LlmProviderId; readonly apiKeyEnc?: string;
  readonly displayName?: string; readonly personaPrompt?: string; readonly tone?: string;
  readonly history?: readonly { readonly role: 'user' | 'assistant'; readonly content: string }[];
}
interface StaffTurnResponse {
  readonly replyText: string; readonly modelId: string; readonly sandboxError?: string;
  readonly navigationAction: { readonly path: string } | null; readonly proposals: readonly StaffProposalCardMetadata[];
  readonly usage?: { readonly inputTokens?: number; readonly outputTokens?: number; readonly estimatedCostMinor?: number };
}
const ChatRequestSchema = z.object({
  prompt: z.string().trim().min(1).max(4000),
  conversationId: z.string().trim().min(1).max(128).optional(),
  routeContext: z.object({ pathname: z.string().max(512).optional(), activeOrgId: z.string().trim().min(1).max(128).optional(), editionPreset: z.string().trim().min(1).max(64).optional() }).optional(),
});
const ResolveHandoffSchema = z.object({
  resolutionTitle: z.string().trim().min(1).max(240).optional(),
  resolutionAnswer: z.string().trim().min(1).max(8000),
  category: z.string().trim().min(1).max(64).optional(),
  keywords: z.array(z.string().trim().min(1).max(64)).max(50).optional(),
});
const PROVIDER_IDS = new Set<LlmProviderId>(['workers-ai', 'openai', 'google-ai-studio', 'anthropic']);
type ChatCtx = Context<HonoEnv, '/chat', { in: { json: z.input<typeof ChatRequestSchema> }; out: { json: z.input<typeof ChatRequestSchema> } }>;
type ConvCtx = Context<HonoEnv, '/conversations', { in: { query: { conversationId?: string } }; out: { query: { conversationId?: string } } }>;
type ResolveCtx = Context<HonoEnv, '/handoffs/:conversationId/resolve', { in: { json: z.input<typeof ResolveHandoffSchema> }; out: { json: z.input<typeof ResolveHandoffSchema> } }>;
interface ProfileRow {
  provider_mode: string; provider_id: string; model_id: string; api_key_enc: string | null;
  display_name?: string | null; persona_prompt?: string | null; tone?: string | null;
}
interface ConvOwnerRow { tenant_id: string; org_id: string; visitor_or_user_id: string; agent_kind: string }
interface ConvRow { id: string; tenant_id: string; org_id: string; agent_kind: string; channel: string; visitor_or_user_id: string; route_context: string | null; status: string; last_message_at: number; created_at: number; updated_at: number }
interface MsgRow { id: string; tenant_id: string; conversation_id: string; role: string; content: string; tool_calls_json: string; proposal_id: string | null; model_id: string | null; input_tokens: number; output_tokens: number; estimated_cost_minor: number; created_at: number }
interface HandoffRow { id: string; org_id: string; channel: string; visitor_or_user_id: string; route_context: string | null; status: string; handoff_summary: string | null; last_message_at: number; created_at: number; updated_at: number }

const toNonNegInt = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.trunc(v)) : 0);

function normalizeHeaders(rawHeaders: Headers): Headers {
  const apiKey = rawHeaders.get('X-API-Key');
  if (!apiKey || rawHeaders.get('Authorization')) return rawHeaders;
  const next = new Headers(rawHeaders);
  next.set('Authorization', `Bearer ${apiKey}`);
  return next;
}

function parseJwk(raw?: string): JsonWebKey {
  if (!raw) return { kty: 'OKP' };
  try { return JSON.parse(raw) as JsonWebKey; } catch { throw new AppError('UNAUTHORIZED', 401, 'Invalid JWT public key config'); }
}

async function authenticateStaff(env: WorkerEnv, rawHeaders: Headers, profileLoader: ProfileLoader): Promise<{ profile: TenantMarketProfile; actor: AuthenticatedActor }> {
  const profile = await profileLoader.load(env.CONFIG_KV);
  const actor = await authenticateRequest(normalizeHeaders(rawHeaders), env.SESSION_KV, parseJwk(env.JWT_PUBLIC_KEY_JWK));
  if (actor.type !== 'staff' && actor.type !== 'delegated_staff') throw new AppError('FORBIDDEN', 403, 'Staff actor session required for AI Staff Copilot');
  if (!profile.entitlements.aiCopilotEnabled) throw new AppError('MODULE_NOT_ENABLED', 403, 'AI Copilot is disabled in active market profile');
  return { profile, actor };
}

async function resolveOrgScope(db: D1Database, actor: AuthenticatedActor, requestedOrgId?: string): Promise<{ orgId: string; orgPath: string }> {
  const targetOrgId = requestedOrgId?.trim();
  if (!targetOrgId || targetOrgId === actor.orgId) { assertOrgScope(actor, actor.tenantId, actor.orgPath); return { orgId: actor.orgId, orgPath: actor.orgPath }; }
  const org = await db.prepare('SELECT tenant_id, tree_path FROM iam_organizations WHERE id = ?1 AND tenant_id = ?2 AND deleted_at IS NULL LIMIT 1')
    .bind(targetOrgId, actor.tenantId).first<{ tenant_id: string; tree_path: string }>();
  if (!org) throw new AppError('NOT_FOUND', 404, 'Organization not found');
  assertOrgScope(actor, org.tenant_id, org.tree_path);
  return { orgId: targetOrgId, orgPath: org.tree_path };
}

function buildReplyText(turn: StaffTurnResponse): string {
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
    `• Clientes activos: ${parties}`,
    `• Órdenes registradas: ${orders.cnt ?? 0} ($${((orders.total ?? 0) / 100).toFixed(2)})`,
    `• Pipeline abierto: ${deals.cnt ?? 0} oportunidades ($${((deals.total ?? 0) / 100).toFixed(2)})`,
  ].join('\n');
}

function buildPostQuota(quota: QuotaEvaluation): QuotaEvaluation & { readonly exhausted: boolean } {
  const turnsUsed = quota.providerMode === 'managed' ? quota.turnsUsed + 1 : quota.turnsUsed;
  const usagePct = quota.turnsLimit > 0 ? Math.floor((turnsUsed * 100) / quota.turnsLimit) : 100;
  const warning80Pct = !quota.bypassedManagedQuota && (quota.turnsLimit <= 0 || turnsUsed * 100 >= quota.turnsLimit * 80);
  return { ...quota, turnsUsed, usagePct, warning80Pct, exhausted: false };
}

/** Mounts authenticated Staff Copilot routes under /api/ai/staff. */
export function createAiStaffRoutes(profileLoader: ProfileLoader) {
  return new Hono<HonoEnv>()
    .post('/chat', async (c: ChatCtx) => {
      const { profile, actor } = await authenticateStaff(c.env, c.req.raw.headers, profileLoader);
      const parsed = ChatRequestSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) throw new AppError('VALIDATION_ERROR', 400, 'Invalid Staff Copilot chat payload', parsed.error.flatten());

      const sanitizedRoutePath = parsed.data.routeContext?.pathname !== undefined
        ? sanitizeInternalSpaPath(parsed.data.routeContext.pathname) : '/';
      const { orgId: effectiveOrgId, orgPath: effectiveOrgPath } = await resolveOrgScope(c.env.DB, actor, parsed.data.routeContext?.activeOrgId);
      const nowSec = Math.floor(Date.now() / 1000);
      const periodYm = getCurrentPeriodYm(nowSec);
      const conversationId = parsed.data.conversationId ?? `conv_${crypto.randomUUID()}`;
      const quota = await evaluateTenantAiQuota(createD1Client(c.env.DB), { ...profile, tenantId: actor.tenantId }, { orgId: effectiveOrgId, agentKind: 'staff_copilot', periodYm });

      if (!quota.allowed) {
        const reply = await buildQuotaFallbackReply(c.env.DB, actor.tenantId, quota);
        return c.json({
          ok: true as const, conversationId, reply, engine: 'deterministic-quota-fallback',
          proposals: [] as StaffProposalCardMetadata[], navigationAction: null as { readonly path: string } | null,
          quota: { ...quota, exhausted: true },
        }, 200);
      }

      const hasConvId = Boolean(parsed.data.conversationId);
      const preStmts = [
        c.env.DB.prepare(
          `SELECT provider_mode, provider_id, model_id, api_key_enc, display_name, persona_prompt, tone FROM ai_agent_profiles
           WHERE tenant_id = ?1 AND org_id = ?2 AND agent_kind = 'staff_copilot' AND is_enabled = 1 AND deleted_at IS NULL LIMIT 1`,
        ).bind(actor.tenantId, effectiveOrgId),
        ...(hasConvId
          ? [
              c.env.DB.prepare('SELECT tenant_id, org_id, visitor_or_user_id, agent_kind FROM ai_conversations WHERE id = ?1 LIMIT 1').bind(conversationId),
              c.env.DB.prepare(
                `SELECT role, content FROM ai_messages WHERE tenant_id = ?1 AND conversation_id = ?2 AND deleted_at IS NULL ORDER BY created_at DESC, rowid DESC LIMIT 12`,
              ).bind(actor.tenantId, conversationId),
            ]
          : []),
      ];
      const preBatch = await c.env.DB.batch(preStmts);
      const activeProfile = (preBatch[0]?.results?.[0] ?? null) as ProfileRow | null;
      const existingConv = (hasConvId ? (preBatch[1]?.results?.[0] ?? null) : null) as ConvOwnerRow | null;
      if (existingConv) {
        if (existingConv.tenant_id !== actor.tenantId) throw new AppError('NOT_FOUND', 404, 'Conversation not found');
        if (existingConv.visitor_or_user_id !== actor.id || existingConv.agent_kind !== 'staff_copilot') {
          throw new AppError('FORBIDDEN', 403, 'Conversation belongs to another actor or agent');
        }
      }
      const historyRows = (hasConvId ? (preBatch[2]?.results ?? []) : []) as Array<{ role: string; content: string }>;

      const bindings = c.env as WorkerEnv & AiStaffBindings;
      if (!bindings.STAFF_COPILOT_AGENT) {
        throw new AppError('AI_AGENT_UNAVAILABLE', 503, 'STAFF_COPILOT_AGENT Durable Object binding is not configured');
      }
      const byokProvider: LlmProviderId = activeProfile && PROVIDER_IDS.has(activeProfile.provider_id as LlmProviderId)
        ? (activeProfile.provider_id as LlmProviderId) : 'workers-ai';
      const useByok = quota.bypassedManagedQuota && Boolean(activeProfile?.api_key_enc?.trim());
      const useManagedModel = activeProfile && (activeProfile.provider_mode === 'managed' || activeProfile.provider_id === 'workers-ai');
      const history = [...historyRows].reverse()
        .filter((m): m is { role: 'user' | 'assistant'; content: string } => m.role === 'user' || m.role === 'assistant')
        .map((m) => ({ role: m.role, content: m.content }));

      const turnInput: StaffTurnPayload = {
        tenantId: actor.tenantId, orgId: effectiveOrgId, orgPath: effectiveOrgPath, conversationId, routeContext: sanitizedRoutePath,
        actor: { id: actor.id, type: actor.type === 'delegated_staff' ? 'delegated_staff' : 'staff', perms: [...actor.perms], ...(actor.delegatedById ? { delegatedById: actor.delegatedById } : {}) },
        prompt: parsed.data.prompt,
        ...(bindings.AI_GATEWAY_ID?.trim() ? { gatewayId: bindings.AI_GATEWAY_ID.trim() } : {}),
        ...(bindings.AI_GATEWAY_ACCOUNT_ID?.trim() ? { accountId: bindings.AI_GATEWAY_ACCOUNT_ID.trim() } : {}),
        ...(bindings.AI_GATEWAY_TOKEN?.trim() ? { gatewayToken: bindings.AI_GATEWAY_TOKEN.trim() } : {}),
        ...(activeProfile?.display_name?.trim() ? { displayName: activeProfile.display_name.trim() } : {}),
        ...(activeProfile?.persona_prompt?.trim() ? { personaPrompt: activeProfile.persona_prompt.trim() } : {}),
        ...(activeProfile?.tone?.trim() ? { tone: activeProfile.tone.trim() } : {}),
        ...(useByok && activeProfile
          ? { providerId: byokProvider, byokProviderId: byokProvider, modelId: activeProfile.model_id, apiKeyEnc: activeProfile.api_key_enc! }
          : useManagedModel ? { providerId: 'workers-ai' as const, modelId: activeProfile.model_id } : { providerId: 'workers-ai' as const }),
        ...(history.length > 0 ? { history } : {}),
      };

      const doStub = bindings.STAFF_COPILOT_AGENT.get(bindings.STAFF_COPILOT_AGENT.idFromName(`${actor.tenantId}:${effectiveOrgId}:${conversationId}`));
      const doRes = await doStub.fetch('https://staff-agent/turn', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(turnInput) });
      if (!doRes.ok) {
        const err = (await doRes.json().catch(() => null)) as { error?: { code?: unknown; message?: unknown; details?: unknown } } | null;
        throw new AppError(
          typeof err?.error?.code === 'string' && err.error.code ? err.error.code : 'AI_AGENT_ERROR',
          doRes.status,
          typeof err?.error?.message === 'string' && err.error.message ? err.error.message : 'StaffCopilotAgent request failed',
          err?.error?.details,
        );
      }

      const turnResult = (await doRes.json()) as StaffTurnResponse;
      const reply = buildReplyText(turnResult);
      const persistSec = Math.floor(Date.now() / 1000);
      const inTok = toNonNegInt(turnResult.usage?.inputTokens);
      const outTok = toNonNegInt(turnResult.usage?.outputTokens);
      const costMinor = toNonNegInt(turnResult.usage?.estimatedCostMinor);
      const toolCallsJson = JSON.stringify(turnResult.proposals.map((p) => ({ proposalId: p.proposalId, targetCommandId: p.targetCommandId, riskLevel: p.riskLevel, disposition: p.disposition })));

      await c.env.DB.batch([
        c.env.DB.prepare(
          `INSERT INTO ai_conversations (id, tenant_id, org_id, agent_kind, channel, visitor_or_user_id, route_context, status, last_message_at, version, created_at, updated_at)
           VALUES (?1, ?2, ?3, 'staff_copilot', 'web_app', ?4, ?5, 'active', ?6, 1, ?6, ?6)
           ON CONFLICT(id) DO UPDATE SET org_id = excluded.org_id, route_context = excluded.route_context,
             last_message_at = excluded.last_message_at, updated_at = excluded.updated_at, deleted_at = NULL, version = ai_conversations.version + 1
           WHERE ai_conversations.tenant_id = ?2 AND ai_conversations.visitor_or_user_id = ?4`,
        ).bind(conversationId, actor.tenantId, effectiveOrgId, actor.id, sanitizedRoutePath, persistSec),
        c.env.DB.prepare(
          `INSERT INTO ai_messages (id, tenant_id, conversation_id, role, content, tool_calls_json, created_at)
           VALUES (?1, ?2, ?3, 'user', ?4, '[]', ?5)`,
        ).bind(`msg_${crypto.randomUUID()}`, actor.tenantId, conversationId, parsed.data.prompt, persistSec),
        c.env.DB.prepare(
          `INSERT INTO ai_messages (id, tenant_id, conversation_id, role, content, tool_calls_json, proposal_id, model_id, input_tokens, output_tokens, estimated_cost_minor, created_at)
           VALUES (?1, ?2, ?3, 'assistant', ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)`,
        ).bind(`msg_${crypto.randomUUID()}`, actor.tenantId, conversationId, reply, toolCallsJson, turnResult.proposals[0]?.proposalId ?? null, turnResult.modelId, inTok, outTok, costMinor, persistSec),
        c.env.DB.prepare(
          `INSERT INTO ai_usage_ledger (id, tenant_id, org_id, agent_kind, provider_mode, model_id, period_ym, turns_count, input_tokens, output_tokens, estimated_cost_minor, updated_at)
           VALUES (?1, ?2, ?3, 'staff_copilot', ?4, ?5, ?6, 1, ?7, ?8, ?9, ?10)
           ON CONFLICT(tenant_id, org_id, agent_kind, provider_mode, period_ym) DO UPDATE SET
             model_id = excluded.model_id, turns_count = ai_usage_ledger.turns_count + 1,
             input_tokens = ai_usage_ledger.input_tokens + excluded.input_tokens, output_tokens = ai_usage_ledger.output_tokens + excluded.output_tokens,
             estimated_cost_minor = ai_usage_ledger.estimated_cost_minor + excluded.estimated_cost_minor, updated_at = excluded.updated_at`,
        ).bind(`usg_${crypto.randomUUID()}`, actor.tenantId, effectiveOrgId, quota.providerMode, turnResult.modelId, periodYm, inTok, outTok, costMinor, persistSec),
      ]);

      return c.json({
        ok: true as const, conversationId, reply, engine: turnResult.modelId,
        proposals: turnResult.proposals, navigationAction: turnResult.navigationAction, quota: buildPostQuota(quota),
      }, 200);
    })
    .get('/conversations', async (c: ConvCtx) => {
      const { actor } = await authenticateStaff(c.env, c.req.raw.headers, profileLoader);
      const convId = c.req.query('conversationId')?.trim();
      const binds = convId ? [actor.tenantId, actor.id, convId] : [actor.tenantId, actor.id];
      const [convRes, msgRes] = await c.env.DB.batch([
        c.env.DB.prepare(
          `SELECT id, tenant_id, org_id, agent_kind, channel, visitor_or_user_id, route_context, status, last_message_at, created_at, updated_at
           FROM ai_conversations WHERE tenant_id = ?1 AND visitor_or_user_id = ?2 AND agent_kind = 'staff_copilot' AND deleted_at IS NULL${convId ? ' AND id = ?3' : ''}
           ORDER BY last_message_at DESC LIMIT 50`,
        ).bind(...binds),
        c.env.DB.prepare(
          `SELECT id, tenant_id, conversation_id, role, content, tool_calls_json, proposal_id, model_id, input_tokens, output_tokens, estimated_cost_minor, created_at
           FROM ai_messages WHERE tenant_id = ?1 AND deleted_at IS NULL
             AND conversation_id IN (SELECT id FROM ai_conversations WHERE tenant_id = ?1 AND visitor_or_user_id = ?2 AND agent_kind = 'staff_copilot' AND deleted_at IS NULL)${convId ? ' AND conversation_id = ?3' : ''}
           ORDER BY created_at DESC, rowid DESC LIMIT 200`,
        ).bind(...binds),
      ]);
      const conversations = ((convRes?.results ?? []) as ConvRow[]).map((r) => ({
        id: r.id, tenantId: r.tenant_id, orgId: r.org_id, agentKind: r.agent_kind, channel: r.channel,
        visitorOrUserId: r.visitor_or_user_id, routeContext: r.route_context, status: r.status,
        lastMessageAt: r.last_message_at, createdAt: r.created_at, updatedAt: r.updated_at,
      }));
      const allowedIds = new Set(conversations.map((cv) => cv.id));
      const messages = ((msgRes?.results ?? []) as MsgRow[]).filter((m) => allowedIds.has(m.conversation_id)).reverse().map((m) => ({
        id: m.id, tenantId: m.tenant_id, conversationId: m.conversation_id, role: m.role, content: m.content,
        toolCallsJson: m.tool_calls_json, proposalId: m.proposal_id, modelId: m.model_id,
        inputTokens: m.input_tokens, outputTokens: m.output_tokens, estimatedCostMinor: m.estimated_cost_minor, createdAt: m.created_at,
      }));
      return c.json({ ok: true as const, conversations, messages }, 200);
    })
    .post('/handoffs/:conversationId/resolve', async (c: ResolveCtx) => {
      const { actor } = await authenticateStaff(c.env, c.req.raw.headers, profileLoader);
      const conversationId = c.req.param('conversationId').trim();
      if (!conversationId) throw new AppError('VALIDATION_ERROR', 400, 'conversationId is required');
      const parsed = ResolveHandoffSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) throw new AppError('VALIDATION_ERROR', 400, 'Invalid handoff resolution payload', parsed.error.flatten());
      const { orgId, orgPath } = await resolveOrgScope(c.env.DB, actor);
      const result = await proposeFaqFromResolvedHandoff({
        db: createD1Client(c.env.DB), tenantId: actor.tenantId, conversationId,
        staffActorId: actor.id, actorOrgId: orgId, actorOrgPath: orgPath, ...parsed.data,
      });
      return c.json(result, 200);
    })
    .get('/handoffs', async (c) => {
      const { actor } = await authenticateStaff(c.env, c.req.raw.headers, profileLoader);
      const rawSt = c.req.query('status')?.trim() || 'handed_off';
      const status = rawSt === 'closed' || rawSt === 'all' ? rawSt : 'handed_off';
      const prefix = actor.orgPath === '/' ? '/%' : `${actor.orgPath}/%`;
      const res = await c.env.DB.prepare(
        `SELECT c.id, c.org_id, c.channel, c.visitor_or_user_id, c.route_context, c.status, c.handoff_summary, c.last_message_at, c.created_at, c.updated_at
         FROM ai_conversations c LEFT JOIN iam_organizations o ON o.id = c.org_id AND o.tenant_id = c.tenant_id AND o.deleted_at IS NULL
         WHERE c.tenant_id = ?1 AND c.agent_kind = 'customer_concierge' AND c.deleted_at IS NULL
           AND (?2 = 'all' OR c.status = ?2) AND (c.org_id = ?3 OR o.tree_path = ?4 OR o.tree_path LIKE ?5)
         ORDER BY c.last_message_at DESC, c.created_at DESC LIMIT 50`,
      ).bind(actor.tenantId, status, actor.orgId, actor.orgPath, prefix).all<HandoffRow>();
      c.header('Cache-Control', 'no-store');
      const items = (res.results ?? []).map((r) => ({
        id: r.id, orgId: r.org_id, channel: r.channel, visitorOrUserId: r.visitor_or_user_id,
        routeContext: r.route_context, status: r.status, handoffSummary: r.handoff_summary,
        lastMessageAt: r.last_message_at, createdAt: r.created_at, updatedAt: r.updated_at,
      }));
      return c.json({ ok: true as const, items }, 200);
    });
}
