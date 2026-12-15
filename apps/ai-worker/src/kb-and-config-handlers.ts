import { buildActionLogInsert, buildIdempotencyInsert, checkIdempotency, createD1Client, type ShacD1Database } from '@shac/db-d1';
import {
  AppError, createProfileLoader, enforceModuleGate, sha256Hex,
  type AiConfigRpcRequest, type AiKbRpcRequest, type AiRpcActor, type AiRpcResponse, type ProfileLoader,
} from '@shac/kernel';
import {
  DEFAULT_PLAN_LIMITS, DEFAULT_STAFF_MODEL_ID, decryptByokApiKey, encryptByokApiKey, getCurrentPeriodYm,
  maskByokKeyPreview, searchTenantKnowledgeBase, upsertTenantKbDocument,
  type AgentKind, type LlmProviderId, type LlmProviderMode,
} from '@shac/mod-ai-agents';
import { z } from 'zod';
import {
  resolveOrgScope, sanitizeBrandLogoUrl, sanitizePublicWidgetConfig, sanitizeWidgetText, wrapSafeAiSearch,
  type AiWorkerEnv,
} from './env.js';

const optStr = (max: number) => z.string().trim().min(1).max(max).optional();
const aiKbUpsertInputSchema = z.object({
  clientMutationId: z.string().min(1).max(128), docId: optStr(128), category: optStr(64), title: z.string().trim().min(1).max(240),
  mimeType: z.enum(['text/plain', 'text/markdown', 'application/pdf']).optional(),
  contentText: z.string().optional(), contentBase64: z.string().optional(),
  keywords: z.array(z.string().trim().min(1).max(64)).max(50).optional(),
  isPublic: z.boolean().optional(), priority: z.number().int().min(0).max(10_000).optional(),
  isActive: z.boolean().optional(), orgId: optStr(128),
});
const aiKbHttpInputSchema = aiKbUpsertInputSchema.extend({ clientMutationId: z.string().min(1).max(128).optional() });
const aiKbUpsertOutputSchema = z.object({
  ok: z.literal(true), docId: z.string(), orgId: z.string(), prefix: z.string(),
  version: z.number().int(), byteLength: z.number().int(), indexedInAiSearch: z.boolean(),
});
const kbSearchSchema = z.object({
  query: z.string().trim().min(1).max(1000), audience: z.enum(['public', 'staff']).default('staff'),
  orgId: optStr(128), maxContextTokens: z.number().int().min(64).max(16_000).optional(), forceDeterministic: z.boolean().optional(),
});
const agentProfileUpsertSchema = z.object({
  agentKind: z.enum(['staff_copilot', 'customer_concierge']), orgId: optStr(128),
  displayName: z.string().trim().min(1).max(120), personaPrompt: z.string().max(8000).default(''),
  tone: z.string().trim().min(1).max(64).default('professional'),
  providerMode: z.enum(['managed', 'byok']).default('managed'),
  providerId: z.enum(['workers-ai', 'openai', 'google-ai-studio', 'anthropic']).default('workers-ai'),
  modelId: z.string().trim().min(1).max(160).default(DEFAULT_STAFF_MODEL_ID),
  rawApiKey: optStr(512), clearApiKey: z.boolean().optional(),
  allowedOrigins: z.array(z.string().trim().min(1).max(256)).max(32).default([]),
  isEnabled: z.boolean().default(true), config: z.record(z.unknown()).default({}),
});

interface KbDocRow { id: string; tenant_id: string; org_id: string; category: string; title: string; content_text: string; keywords_json: string; is_public: number; priority: number; is_active: number; version: number; created_at: number; updated_at: number }
interface AgentProfileRow { id: string; tenant_id: string; org_id: string; agent_kind: AgentKind; display_name: string; persona_prompt: string; tone: string; provider_mode: LlmProviderMode; provider_id: LlmProviderId; model_id: string; api_key_enc?: string | null; allowed_origins_json: string; is_enabled: number; config_json: string; version: number; created_at: number; updated_at: number }
interface UsageRow { org_id: string; agent_kind: AgentKind; provider_mode: LlmProviderMode; turns_count: number }
interface PublicProfileRow { org_id: string; display_name: string; tone: string; allowed_origins_json: string; is_enabled: number; config_json: string }

export const parseJsonArray = (raw: string | null | undefined): string[] => { try { const v = JSON.parse(raw ?? '[]') as unknown; return Array.isArray(v) ? v.map((item) => String(item).trim()).filter(Boolean) : []; } catch { return []; } };
export const parseJsonRecord = (raw: string | null | undefined): Record<string, unknown> => { try { const v = JSON.parse(raw ?? '{}') as unknown; return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {}; } catch { return {}; } };

export function computePublicCorsHeaders(origin: string | null | undefined, requestOrigin: string | undefined, allowedOriginsJson?: string | null): Record<string, string> {
  const o = origin?.trim();
  if (!o) return {};
  if (requestOrigin && o === requestOrigin) {
    return { 'Access-Control-Allow-Origin': o, Vary: 'Origin', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' };
  }
  const allowed = parseJsonArray(allowedOriginsJson);
  if (!allowed.includes(o)) throw new AppError('ORIGIN_NOT_ALLOWED', 403, 'Origin is not permitted for this customer concierge');
  return { 'Access-Control-Allow-Origin': o, Vary: 'Origin', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' };
}

function validateAllowedOrigins(origins: readonly string[]): string[] {
  const normalized = new Set<string>();
  for (const raw of origins) {
    if (/\s/.test(raw)) throw new AppError('INVALID_ALLOWED_ORIGIN', 400, `Invalid origin: ${raw}`);
    let url: URL;
    try { url = new URL(raw); } catch { throw new AppError('INVALID_ALLOWED_ORIGIN', 400, `Invalid origin URL: ${raw}`); }
    const isDevLocal = url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1');
    if ((url.protocol !== 'https:' && !isDevLocal) || !url.hostname || url.username || url.password || url.search || url.hash || url.pathname !== '/') {
      throw new AppError('INVALID_ALLOWED_ORIGIN', 400, `Origin must be https:// or localhost/127.0.0.1: ${raw}`);
    }
    normalized.add(url.origin);
  }
  return Array.from(normalized);
}

function assertStaffActorSession(actor: AiRpcActor): void {
  if (actor.type !== 'staff' && actor.type !== 'delegated_staff') throw new AppError('FORBIDDEN', 403, 'Staff actor session required');
}

async function safeMaskStoredByok(apiKeyEnc: string | null | undefined, kek: string | undefined, tenantId: string, orgId: string, providerId: LlmProviderId) {
  const trimmed = apiKeyEnc?.trim();
  if (!trimmed) return { hasApiKey: false, maskedApiKey: null as string | null };
  if (!kek?.trim()) return { hasApiKey: true, maskedApiKey: 'configured:****' };
  try { return { hasApiKey: true, maskedApiKey: maskByokKeyPreview(await decryptByokApiKey(trimmed, kek, { tenantId, orgId, providerId })) }; }
  catch { return { hasApiKey: true, maskedApiKey: 'configured:****' }; }
}

function buildAgentQuota(usageRows: readonly UsageRow[], orgId: string, agentKind: AgentKind, periodYm: string, turnsLimit: number, allowByok: boolean, isActiveByok: boolean) {
  const turnsUsed = usageRows.find((u) => u.org_id === orgId && u.agent_kind === agentKind && u.provider_mode === 'managed')?.turns_count ?? 0;
  const bypassedManagedQuota = isActiveByok && allowByok;
  const usagePct = turnsLimit > 0 ? Math.floor((turnsUsed * 100) / turnsLimit) : 100;
  return {
    periodYm, turnsUsed, turnsLimit, usagePct,
    warning80Pct: !bypassedManagedQuota && (turnsLimit <= 0 || turnsUsed * 100 >= turnsLimit * 80),
    exhausted: !bypassedManagedQuota && (turnsLimit <= 0 || turnsUsed >= turnsLimit),
    allowByok, bypassedManagedQuota,
  };
}

function sanitizeProfileRow(row: AgentProfileRow, mask: { hasApiKey: boolean; maskedApiKey: string | null }) {
  return {
    id: row.id, tenantId: row.tenant_id, orgId: row.org_id, agentKind: row.agent_kind,
    displayName: sanitizeWidgetText(row.display_name, 'Agent', 120),
    personaPrompt: row.persona_prompt, tone: sanitizeWidgetText(row.tone, 'professional', 64),
    providerMode: row.provider_mode, providerId: row.provider_id,
    modelId: row.model_id, hasApiKey: mask.hasApiKey, maskedApiKey: mask.maskedApiKey,
    allowedOrigins: parseJsonArray(row.allowed_origins_json), isEnabled: Boolean(row.is_enabled),
    config: parseJsonRecord(row.config_json), version: row.version, createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

export async function handleKbRequest(env: AiWorkerEnv, profileLoader: ProfileLoader, req: AiKbRpcRequest): Promise<AiRpcResponse> {
  const actor = req.actor;
  const db = createD1Client(env.DB);
  if (req.action === 'upsert_command') {
    const parsed = aiKbUpsertInputSchema.safeParse(req.input);
    if (!parsed.success) throw new AppError('VALIDATION_ERROR', 400, 'Invalid KB document payload', parsed.error.flatten());
    const requestHash = await sha256Hex(JSON.stringify({ commandId: 'ai.kb.upsert', ...parsed.data, clientMutationId: undefined }));
    const replay = await checkIdempotency(db, actor.tenantId, parsed.data.clientMutationId, requestHash, aiKbUpsertOutputSchema);
    if (replay) return { ok: true, status: 200, data: replay };
    const { orgId: resolvedOrgId } = await resolveOrgScope(env.DB, actor, parsed.data.orgId);
    const out = await upsertTenantKbDocument({
      db, tenantId: actor.tenantId, orgId: resolvedOrgId, docId: parsed.data.docId, category: parsed.data.category,
      title: parsed.data.title, mimeType: parsed.data.mimeType, contentText: parsed.data.contentText, contentBase64: parsed.data.contentBase64,
      keywords: parsed.data.keywords, isPublic: parsed.data.isPublic, priority: parsed.data.priority, isActive: parsed.data.isActive,
      aiSearch: wrapSafeAiSearch(env.AI_SEARCH),
    });
    const result = { ok: true as const, orgId: resolvedOrgId, ...out };
    const nowSec = Math.floor(Date.now() / 1000);
    await db.batch([
      buildIdempotencyInsert(db, { tenantId: actor.tenantId, orgId: resolvedOrgId, clientMutationId: parsed.data.clientMutationId, commandId: 'ai.kb.upsert', requestHash, responseJson: JSON.stringify(result), nowSec }),
      buildActionLogInsert(db, { tenantId: actor.tenantId, orgId: resolvedOrgId, actor: { id: actor.id, type: actor.type ?? 'staff', perms: [...actor.perms], ...(actor.delegatedById ? { delegatedById: actor.delegatedById } : {}) }, commandId: 'ai.kb.upsert', resourceKind: 'ai_knowledge_docs', resourceId: out.docId, snapshotAfterJson: JSON.stringify(result), nowSec }),
    ]);
    return { ok: true, status: 200, data: result };
  }
  const profile = await profileLoader.load(env.CONFIG_KV);
  enforceModuleGate(profile, 'core');
  assertStaffActorSession(actor);

  if (req.action === 'list_docs') {
    const reqOrg = req.orgId?.trim();
    const scopedOrgId = reqOrg ? (await resolveOrgScope(env.DB, actor, reqOrg)).orgId : null;
    const sql = scopedOrgId
      ? 'SELECT id, tenant_id, org_id, category, title, content_text, keywords_json, is_public, priority, is_active, version, created_at, updated_at FROM ai_knowledge_docs WHERE tenant_id = ?1 AND org_id = ?2 AND deleted_at IS NULL ORDER BY priority ASC, updated_at DESC LIMIT 200'
      : 'SELECT id, tenant_id, org_id, category, title, content_text, keywords_json, is_public, priority, is_active, version, created_at, updated_at FROM ai_knowledge_docs WHERE tenant_id = ?1 AND deleted_at IS NULL ORDER BY priority ASC, updated_at DESC LIMIT 200';
    const res = await (scopedOrgId ? env.DB.prepare(sql).bind(actor.tenantId, scopedOrgId) : env.DB.prepare(sql).bind(actor.tenantId)).all<KbDocRow>();
    const items = (res.results ?? []).map((r) => ({ id: r.id, tenantId: r.tenant_id, orgId: r.org_id, category: r.category, title: r.title, contentText: r.content_text, keywords: parseJsonArray(r.keywords_json), isPublic: Boolean(r.is_public), priority: r.priority, isActive: Boolean(r.is_active), version: r.version, createdAt: r.created_at, updatedAt: r.updated_at }));
    return { ok: true, status: 200, data: { ok: true as const, items } };
  }
  if (req.action === 'upsert_doc') {
    const parsed = aiKbHttpInputSchema.safeParse(req.body);
    if (!parsed.success) throw new AppError('VALIDATION_ERROR', 400, 'Invalid KB document payload', parsed.error.flatten());
    const { orgId: resolvedOrgId } = await resolveOrgScope(env.DB, actor, parsed.data.orgId);
    const out = await upsertTenantKbDocument({
      db, tenantId: actor.tenantId, orgId: resolvedOrgId, docId: parsed.data.docId, category: parsed.data.category,
      title: parsed.data.title, mimeType: parsed.data.mimeType, contentText: parsed.data.contentText, contentBase64: parsed.data.contentBase64,
      keywords: parsed.data.keywords, isPublic: parsed.data.isPublic, priority: parsed.data.priority, isActive: parsed.data.isActive,
      aiSearch: wrapSafeAiSearch(env.AI_SEARCH),
    });
    return { ok: true, status: 201, data: { ok: true as const, orgId: resolvedOrgId, ...out } };
  }
  const parsed = kbSearchSchema.safeParse(req.body);
  if (!parsed.success) throw new AppError('VALIDATION_ERROR', 400, 'Invalid KB search payload', parsed.error.flatten());
  const scopedOrgId = parsed.data.orgId ? (await resolveOrgScope(env.DB, actor, parsed.data.orgId)).orgId : undefined;
  const result = await searchTenantKnowledgeBase({
    db, tenantId: actor.tenantId, orgId: scopedOrgId, query: parsed.data.query, audience: parsed.data.audience,
    maxContextTokens: parsed.data.maxContextTokens, forceDeterministic: parsed.data.forceDeterministic, aiSearch: wrapSafeAiSearch(env.AI_SEARCH),
  });
  return { ok: true, status: 200, data: { ok: true as const, ...result } };
}

export async function handleAiConfig(env: AiWorkerEnv, profileLoader: ProfileLoader, req: AiConfigRpcRequest): Promise<AiRpcResponse> {
  const profile = await profileLoader.load(env.CONFIG_KV);
  if (req.action === 'public_config') {
    const tenantId = req.tenantId?.trim() || profile.tenantId;
    const reqOrg = req.orgId?.trim();
    let orgId = reqOrg ?? 'org_1';
    let row: PublicProfileRow | null = null;
    if (reqOrg) {
      const [orgRes, profRes] = await env.DB.batch([
        env.DB.prepare('SELECT id FROM iam_organizations WHERE id = ?1 AND tenant_id = ?2 AND is_active = 1 AND deleted_at IS NULL LIMIT 1').bind(reqOrg, tenantId),
        env.DB.prepare("SELECT org_id, display_name, tone, allowed_origins_json, is_enabled, config_json FROM ai_agent_profiles WHERE tenant_id = ?1 AND org_id = ?2 AND agent_kind = 'customer_concierge' AND deleted_at IS NULL LIMIT 1").bind(tenantId, reqOrg),
      ]);
      if (!orgRes?.results?.[0]) throw new AppError('NOT_FOUND', 404, 'Organization not found');
      row = (profRes?.results?.[0] as PublicProfileRow | undefined) ?? null;
    } else {
      const [orgRes, profRes] = await env.DB.batch([
        env.DB.prepare('SELECT id FROM iam_organizations WHERE tenant_id = ?1 AND is_active = 1 AND deleted_at IS NULL ORDER BY is_primary DESC, depth ASC, created_at ASC LIMIT 1').bind(tenantId),
        env.DB.prepare("SELECT org_id, display_name, tone, allowed_origins_json, is_enabled, config_json FROM ai_agent_profiles WHERE tenant_id = ?1 AND agent_kind = 'customer_concierge' AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT 10").bind(tenantId),
      ]);
      const rootOrgId = (orgRes?.results?.[0] as { id?: string } | undefined)?.id ?? 'org_1';
      const rows = (profRes?.results ?? []) as PublicProfileRow[];
      row = rows.find((r) => r.org_id === rootOrgId) ?? rows[0] ?? null;
      orgId = row?.org_id ?? rootOrgId;
    }
    const headers = computePublicCorsHeaders(req.origin, req.requestOrigin, row?.allowed_origins_json);
    const customerEntitled = profile.entitlements.aiProvider?.customerAgentEnabled !== false;
    return {
      ok: true, status: 200, headers,
      data: {
        ok: true as const, tenantId, orgId,
        displayName: sanitizeWidgetText(row?.display_name, 'Customer Concierge', 120),
        tone: sanitizeWidgetText(row?.tone, 'friendly', 64),
        isEnabled: customerEntitled && (row ? Boolean(row.is_enabled) : true),
        config: sanitizePublicWidgetConfig(parseJsonRecord(row?.config_json)),
      },
    };
  }
  enforceModuleGate(profile, 'core');
  assertStaffActorSession(req.actor);
  const actor = req.actor;
  const aiProvider = profile.entitlements.aiProvider;
  const planTier = aiProvider?.planTier ?? 'starter';
  const defaults = DEFAULT_PLAN_LIMITS[planTier];
  const allowByok = aiProvider?.allowByok ?? defaults.allowByok;
  const kek = env.BYOK_KEK_SECRET?.trim() ?? '';

  if (req.action === 'list_profiles') {
    const periodYm = getCurrentPeriodYm();
    const [staffLimit, customerLimit] = [aiProvider?.monthlyStaffTurnsLimit ?? defaults.monthlyStaffTurnsLimit, aiProvider?.monthlyCustomerTurnsLimit ?? defaults.monthlyCustomerTurnsLimit];
    const [profilesRes, usageRes] = await env.DB.batch([
      env.DB.prepare('SELECT id, tenant_id, org_id, agent_kind, display_name, persona_prompt, tone, provider_mode, provider_id, model_id, api_key_enc, allowed_origins_json, is_enabled, config_json, version, created_at, updated_at FROM ai_agent_profiles WHERE tenant_id = ?1 AND deleted_at IS NULL ORDER BY org_id ASC, agent_kind ASC').bind(actor.tenantId),
      env.DB.prepare('SELECT org_id, agent_kind, provider_mode, turns_count FROM ai_usage_ledger WHERE tenant_id = ?1 AND period_ym = ?2').bind(actor.tenantId, periodYm),
    ]);
    const usageRows = (usageRes?.results ?? []) as UsageRow[];
    const items = await Promise.all(((profilesRes?.results ?? []) as AgentProfileRow[]).map(async (row) => {
      const mask = await safeMaskStoredByok(row.api_key_enc, kek, actor.tenantId, row.org_id, row.provider_id);
      const limit = row.agent_kind === 'staff_copilot' ? staffLimit : customerLimit;
      return { ...sanitizeProfileRow(row, mask), quota: buildAgentQuota(usageRows, row.org_id, row.agent_kind, periodYm, limit, allowByok, row.provider_mode === 'byok' && row.is_enabled === 1 && mask.hasApiKey) };
    }));
    const quotas = {
      staff_copilot: buildAgentQuota(usageRows, actor.orgId, 'staff_copilot', periodYm, staffLimit, allowByok, items.some((p) => p.orgId === actor.orgId && p.agentKind === 'staff_copilot' && p.isEnabled && p.providerMode === 'byok' && p.hasApiKey)),
      customer_concierge: buildAgentQuota(usageRows, actor.orgId, 'customer_concierge', periodYm, customerLimit, allowByok, items.some((p) => p.orgId === actor.orgId && p.agentKind === 'customer_concierge' && p.isEnabled && p.providerMode === 'byok' && p.hasApiKey)),
    };
    return { ok: true, status: 200, data: { ok: true as const, periodYm, planTier, allowByok, items, quotas } };
  }

  const parsed = agentProfileUpsertSchema.safeParse(req.body);
  if (!parsed.success) throw new AppError('VALIDATION_ERROR', 400, 'Invalid AI agent profile payload', parsed.error.flatten());
  const d = parsed.data;
  const allowedOrigins = validateAllowedOrigins(d.allowedOrigins);
  const { orgId: targetOrgId } = await resolveOrgScope(env.DB, actor, d.orgId);
  let apiKeyEnc: string | null = null;
  let mask: { hasApiKey: boolean; maskedApiKey: string | null } = { hasApiKey: false, maskedApiKey: null };
  if (d.providerMode === 'managed') {
    if (d.rawApiKey) throw new AppError('VALIDATION_ERROR', 400, 'rawApiKey is only valid when providerMode is byok');
  } else {
    if (!allowByok) throw new AppError('BYOK_NOT_ALLOWED', 403, 'BYOK is not enabled in active AI plan tier');
    if (d.rawApiKey) {
      if (!kek) throw new AppError('BYOK_KEK_NOT_CONFIGURED', 400, 'BYOK_KEK_SECRET is required to encrypt BYOK API keys');
      apiKeyEnc = await encryptByokApiKey(d.rawApiKey, kek, { tenantId: actor.tenantId, orgId: targetOrgId, providerId: d.providerId });
      mask = { hasApiKey: true, maskedApiKey: maskByokKeyPreview(d.rawApiKey) };
    } else {
      const existing = await env.DB.prepare('SELECT api_key_enc FROM ai_agent_profiles WHERE tenant_id = ?1 AND org_id = ?2 AND agent_kind = ?3 AND deleted_at IS NULL LIMIT 1').bind(actor.tenantId, targetOrgId, d.agentKind).first<{ api_key_enc: string | null }>();
      if (!existing?.api_key_enc?.trim() || d.clearApiKey) throw new AppError('BYOK_KEY_REQUIRED', 400, 'rawApiKey is required for BYOK profile');
      apiKeyEnc = existing.api_key_enc;
      mask = await safeMaskStoredByok(apiKeyEnc, kek, actor.tenantId, targetOrgId, d.providerId);
    }
  }
  const safeConfig: Record<string, unknown> = { ...d.config };
  if ('welcomeMessage' in safeConfig) safeConfig.welcomeMessage = sanitizeWidgetText(safeConfig.welcomeMessage, 'Hello! How can I help you today?', 500);
  if ('brandColor' in safeConfig) safeConfig.brandColor = sanitizePublicWidgetConfig(safeConfig).brandColor;
  if ('brandLogoUrl' in safeConfig) safeConfig.brandLogoUrl = sanitizeBrandLogoUrl(safeConfig.brandLogoUrl);
  const nowSec = Math.floor(Date.now() / 1000);
  const upserted = await env.DB.prepare(
    `INSERT INTO ai_agent_profiles (id, tenant_id, org_id, agent_kind, display_name, persona_prompt, tone, provider_mode, provider_id, model_id, api_key_enc, allowed_origins_json, is_enabled, config_json, version, created_at, updated_at, deleted_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, 1, ?15, ?15, NULL)
     ON CONFLICT(tenant_id, org_id, agent_kind) DO UPDATE SET
       display_name = excluded.display_name, persona_prompt = excluded.persona_prompt, tone = excluded.tone,
       provider_mode = excluded.provider_mode, provider_id = excluded.provider_id, model_id = excluded.model_id,
       api_key_enc = excluded.api_key_enc, allowed_origins_json = excluded.allowed_origins_json,
       is_enabled = excluded.is_enabled, config_json = excluded.config_json, version = ai_agent_profiles.version + 1, updated_at = excluded.updated_at, deleted_at = NULL
     RETURNING id, tenant_id, org_id, agent_kind, display_name, persona_prompt, tone, provider_mode, provider_id, model_id, allowed_origins_json, is_enabled, config_json, version, created_at, updated_at`,
  ).bind(`prof_${crypto.randomUUID()}`, actor.tenantId, targetOrgId, d.agentKind, sanitizeWidgetText(d.displayName, d.agentKind === 'customer_concierge' ? 'Customer Concierge' : 'Staff Copilot', 120), d.personaPrompt, sanitizeWidgetText(d.tone, 'professional', 64), d.providerMode, d.providerId, d.modelId, apiKeyEnc, JSON.stringify(allowedOrigins), d.isEnabled ? 1 : 0, JSON.stringify(safeConfig), nowSec).first<AgentProfileRow>();
  if (!upserted) throw new AppError('INTERNAL_ERROR', 500, 'Failed to persist AI agent profile');
  return { ok: true, status: 200, data: { ok: true as const, profile: sanitizeProfileRow(upserted, mask) } };
}
