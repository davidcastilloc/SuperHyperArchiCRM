import { assertOrgScope, buildActionLogInsert, buildIdempotencyInsert, checkIdempotency, createD1Client, type ShacD1Database } from '@shac/db-d1';
import { AppError, defineCommand, sha256Hex, type ProfileLoader } from '@shac/kernel';
import {
  DEFAULT_PLAN_LIMITS, DEFAULT_STAFF_MODEL_ID, decryptByokApiKey, encryptByokApiKey, getCurrentPeriodYm,
  maskByokKeyPreview, searchTenantKnowledgeBase, upsertTenantKbDocument,
  type AgentKind, type AiSearchLike, type LlmProviderId, type LlmProviderMode,
} from '@shac/mod-ai-agents';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { authenticateWorkerActor, type HonoEnv, type WorkerEnv } from './command-registry.js';

interface AiKbBindings { AI_SEARCH?: AiSearchLike; BYOK_KEK_SECRET?: string }

const optStr = (max: number) => z.string().trim().min(1).max(max).optional();
const aiKbUpsertInputSchema = z.object({
  clientMutationId: z.string().min(1).max(128),
  docId: optStr(128), category: optStr(64), title: z.string().trim().min(1).max(240),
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

const parseJsonArray = (raw: string): string[] => { try { const v = JSON.parse(raw) as unknown; return Array.isArray(v) ? v.map(String) : []; } catch { return []; } };
const parseJsonRecord = (raw: string): Record<string, unknown> => { try { const v = JSON.parse(raw) as unknown; return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {}; } catch { return {}; } };

function wrapSafeAiSearch(binding: AiKbBindings['AI_SEARCH']): AiSearchLike | undefined {
  if (!binding) return undefined;
  const raw = binding as AiSearchLike;
  const putFn = raw.put ?? raw.upsert;
  const searchFn = raw.search ?? raw.aiSearch;
  return {
    ...(typeof putFn === 'function' ? { put: (doc) => putFn.call(raw, doc) } : {}),
    ...(typeof searchFn === 'function' ? { search: async (opts) => { try { return await searchFn.call(raw, opts); } catch { return { data: [] }; } } } : {}),
  };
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

async function resolveScopedOrgId(db: D1Database, scope: { tenantId: string; orgId: string; orgPath: string }, requestedOrgId?: string): Promise<string> {
  const targetOrgId = requestedOrgId?.trim();
  if (!targetOrgId || targetOrgId === scope.orgId) { assertOrgScope(scope, scope.tenantId, scope.orgPath); return scope.orgId; }
  const org = await db.prepare('SELECT tenant_id, tree_path FROM iam_organizations WHERE id = ?1 AND tenant_id = ?2 AND deleted_at IS NULL LIMIT 1')
    .bind(targetOrgId, scope.tenantId).first<{ tenant_id: string; tree_path: string }>();
  if (!org) throw new AppError('NOT_FOUND', 404, 'Organization not found');
  assertOrgScope(scope, org.tenant_id, org.tree_path);
  return targetOrgId;
}

async function authenticateStaffKb(c: Context<HonoEnv>, profileLoader: ProfileLoader, requiredPerm: 'iam.orgs.read' | 'iam.orgs.write') {
  const auth = await authenticateWorkerActor(c.env, c.req.raw.headers, profileLoader, 'core', requiredPerm);
  if (auth.actor.type !== 'staff' && auth.actor.type !== 'delegated_staff') throw new AppError('FORBIDDEN', 403, 'Staff actor session required');
  return auth;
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
  const warning80Pct = !bypassedManagedQuota && (turnsLimit <= 0 || turnsUsed * 100 >= turnsLimit * 80);
  const exhausted = !bypassedManagedQuota && (turnsLimit <= 0 || turnsUsed >= turnsLimit);
  return { periodYm, turnsUsed, turnsLimit, usagePct, warning80Pct, exhausted, allowByok, bypassedManagedQuota };
}

const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

/** Strip HTML/script markup from public widget display text with bounded fallback. */
export function sanitizeWidgetText(raw: unknown, fallback: string, maxLen: number): string {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.replace(/<script\b[\s\S]*?(?:<\/script>|$)/gi, '').replace(/<[^>]*>?/g, '').replace(/[<>]/g, '').trim().slice(0, maxLen);
  return cleaned || fallback;
}

function sanitizeBrandLogoUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const u = new URL(raw.trim());
    const isLocal = u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1');
    return (u.protocol === 'https:' || isLocal) && !u.username && !u.password ? u.toString() : null;
  } catch { return null; }
}

/** Sanitize public widget config keys with strict hex color and https-only logo constraints. */
export function sanitizePublicWidgetConfig(raw: Record<string, unknown>) {
  return {
    welcomeMessage: sanitizeWidgetText(raw.welcomeMessage, 'Hello! How can I help you today?', 500),
    brandColor: typeof raw.brandColor === 'string' && HEX_COLOR_RE.test(raw.brandColor.trim()) ? raw.brandColor.trim() : '#0f172a',
    brandLogoUrl: sanitizeBrandLogoUrl(raw.brandLogoUrl),
    requirePreChatForm: Boolean(raw.requirePreChatForm),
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

/** Command registered in ALL_COMMANDS & MCP for human-approved or direct KB document upserts. */
export const aiKbUpsertCommand = defineCommand<typeof aiKbUpsertInputSchema, z.infer<typeof aiKbUpsertOutputSchema>, ShacD1Database>({
  id: 'ai.kb.upsert', moduleId: 'core', method: 'POST', path: '/api/ai/kb/docs',
  summary: 'Upsert a tenant-scoped AI Knowledge Base document', requiredPermission: 'iam.orgs.write',
  mcp: { expose: true, idempotentHint: true, description: 'Upsert a tenant-scoped AI Knowledge Base document (text, markdown, or PDF)' },
  inputSchema: aiKbUpsertInputSchema, outputSchema: aiKbUpsertOutputSchema,
  async handler(ctx, input) {
    const requestHash = await sha256Hex(JSON.stringify({ commandId: 'ai.kb.upsert', ...input, clientMutationId: undefined }));
    const replay = await checkIdempotency(ctx.db, ctx.tenantId, input.clientMutationId, requestHash, aiKbUpsertOutputSchema);
    if (replay) return replay;
    const rawD1 = (ctx.db as unknown as { $client: D1Database }).$client;
    const resolvedOrgId = await resolveScopedOrgId(rawD1, ctx, input.orgId);
    const out = await upsertTenantKbDocument({
      db: ctx.db, tenantId: ctx.tenantId, orgId: resolvedOrgId, docId: input.docId, category: input.category,
      title: input.title, mimeType: input.mimeType, contentText: input.contentText, contentBase64: input.contentBase64,
      keywords: input.keywords, isPublic: input.isPublic, priority: input.priority, isActive: input.isActive,
    });
    const result = { ok: true as const, orgId: resolvedOrgId, ...out };
    const nowSec = Math.floor(Date.now() / 1000);
    await ctx.db.batch([
      buildIdempotencyInsert(ctx.db, { tenantId: ctx.tenantId, orgId: resolvedOrgId, clientMutationId: input.clientMutationId, commandId: 'ai.kb.upsert', requestHash, responseJson: JSON.stringify(result), nowSec }),
      buildActionLogInsert(ctx.db, { tenantId: ctx.tenantId, orgId: resolvedOrgId, actor: ctx.actor, commandId: 'ai.kb.upsert', resourceKind: 'ai_knowledge_docs', resourceId: out.docId, snapshotAfterJson: JSON.stringify(result), nowSec }),
    ]);
    return result;
  },
});

/** Mounts authenticated Staff KB & masked BYOK agent profile routes under /api/ai/kb. */
export function createAiKbRoutes(profileLoader: ProfileLoader) {
  return new Hono<HonoEnv>()
    .get('/docs', async (c) => {
      const { actor } = await authenticateStaffKb(c, profileLoader, 'iam.orgs.read');
      const reqOrg = c.req.query('orgId')?.trim();
      const scopedOrgId = reqOrg ? await resolveScopedOrgId(c.env.DB, actor, reqOrg) : null;
      const sql = scopedOrgId
        ? 'SELECT id, tenant_id, org_id, category, title, content_text, keywords_json, is_public, priority, is_active, version, created_at, updated_at FROM ai_knowledge_docs WHERE tenant_id = ?1 AND org_id = ?2 AND deleted_at IS NULL ORDER BY priority ASC, updated_at DESC LIMIT 200'
        : 'SELECT id, tenant_id, org_id, category, title, content_text, keywords_json, is_public, priority, is_active, version, created_at, updated_at FROM ai_knowledge_docs WHERE tenant_id = ?1 AND deleted_at IS NULL ORDER BY priority ASC, updated_at DESC LIMIT 200';
      const res = await (scopedOrgId ? c.env.DB.prepare(sql).bind(actor.tenantId, scopedOrgId) : c.env.DB.prepare(sql).bind(actor.tenantId)).all<KbDocRow>();
      return c.json({ ok: true as const, items: (res.results ?? []).map((r) => ({ id: r.id, tenantId: r.tenant_id, orgId: r.org_id, category: r.category, title: r.title, contentText: r.content_text, keywords: parseJsonArray(r.keywords_json), isPublic: Boolean(r.is_public), priority: r.priority, isActive: Boolean(r.is_active), version: r.version, createdAt: r.created_at, updatedAt: r.updated_at })) }, 200);
    })
    .post('/docs', async (c) => {
      const { actor } = await authenticateStaffKb(c, profileLoader, 'iam.orgs.write');
      const parsed = aiKbHttpInputSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) throw new AppError('VALIDATION_ERROR', 400, 'Invalid KB document payload', parsed.error.flatten());
      const resolvedOrgId = await resolveScopedOrgId(c.env.DB, actor, parsed.data.orgId);
      const out = await upsertTenantKbDocument({
        db: createD1Client(c.env.DB), tenantId: actor.tenantId, orgId: resolvedOrgId, docId: parsed.data.docId,
        category: parsed.data.category, title: parsed.data.title, mimeType: parsed.data.mimeType,
        contentText: parsed.data.contentText, contentBase64: parsed.data.contentBase64, keywords: parsed.data.keywords,
        isPublic: parsed.data.isPublic, priority: parsed.data.priority, isActive: parsed.data.isActive,
        aiSearch: wrapSafeAiSearch((c.env as WorkerEnv & AiKbBindings).AI_SEARCH),
      });
      return c.json({ ok: true as const, orgId: resolvedOrgId, ...out }, 201);
    })
    .post('/search', async (c) => {
      const { actor } = await authenticateStaffKb(c, profileLoader, 'iam.orgs.read');
      const parsed = kbSearchSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) throw new AppError('VALIDATION_ERROR', 400, 'Invalid KB search payload', parsed.error.flatten());
      const scopedOrgId = parsed.data.orgId ? await resolveScopedOrgId(c.env.DB, actor, parsed.data.orgId) : undefined;
      const result = await searchTenantKnowledgeBase({
        db: createD1Client(c.env.DB), tenantId: actor.tenantId, orgId: scopedOrgId, query: parsed.data.query,
        audience: parsed.data.audience, maxContextTokens: parsed.data.maxContextTokens,
        forceDeterministic: parsed.data.forceDeterministic, aiSearch: wrapSafeAiSearch((c.env as WorkerEnv & AiKbBindings).AI_SEARCH),
      });
      return c.json({ ok: true as const, ...result }, 200);
    })
    .get('/profiles', async (c) => {
      const { profile, actor } = await authenticateStaffKb(c, profileLoader, 'iam.orgs.read');
      const periodYm = getCurrentPeriodYm();
      const aiProvider = profile.entitlements.aiProvider;
      const planTier = aiProvider?.planTier ?? 'starter';
      const defaults = DEFAULT_PLAN_LIMITS[planTier];
      const allowByok = aiProvider?.allowByok ?? defaults.allowByok;
      const [staffLimit, customerLimit] = [aiProvider?.monthlyStaffTurnsLimit ?? defaults.monthlyStaffTurnsLimit, aiProvider?.monthlyCustomerTurnsLimit ?? defaults.monthlyCustomerTurnsLimit];
      const kek = (c.env as WorkerEnv & AiKbBindings).BYOK_KEK_SECRET?.trim();
      const [profilesRes, usageRes] = await c.env.DB.batch([
        c.env.DB.prepare('SELECT id, tenant_id, org_id, agent_kind, display_name, persona_prompt, tone, provider_mode, provider_id, model_id, api_key_enc, allowed_origins_json, is_enabled, config_json, version, created_at, updated_at FROM ai_agent_profiles WHERE tenant_id = ?1 AND deleted_at IS NULL ORDER BY org_id ASC, agent_kind ASC').bind(actor.tenantId),
        c.env.DB.prepare('SELECT org_id, agent_kind, provider_mode, turns_count FROM ai_usage_ledger WHERE tenant_id = ?1 AND period_ym = ?2').bind(actor.tenantId, periodYm),
      ]);
      const rows = (profilesRes?.results ?? []) as AgentProfileRow[];
      const usageRows = (usageRes?.results ?? []) as UsageRow[];
      const items = await Promise.all(rows.map(async (row) => {
        const mask = await safeMaskStoredByok(row.api_key_enc, kek, actor.tenantId, row.org_id, row.provider_id);
        const limit = row.agent_kind === 'staff_copilot' ? staffLimit : customerLimit;
        return { ...sanitizeProfileRow(row, mask), quota: buildAgentQuota(usageRows, row.org_id, row.agent_kind, periodYm, limit, allowByok, row.provider_mode === 'byok' && row.is_enabled === 1 && mask.hasApiKey) };
      }));
      const quotas = {
        staff_copilot: buildAgentQuota(usageRows, actor.orgId, 'staff_copilot', periodYm, staffLimit, allowByok, items.some((p) => p.orgId === actor.orgId && p.agentKind === 'staff_copilot' && p.isEnabled && p.providerMode === 'byok' && p.hasApiKey)),
        customer_concierge: buildAgentQuota(usageRows, actor.orgId, 'customer_concierge', periodYm, customerLimit, allowByok, items.some((p) => p.orgId === actor.orgId && p.agentKind === 'customer_concierge' && p.isEnabled && p.providerMode === 'byok' && p.hasApiKey)),
      };
      return c.json({ ok: true as const, periodYm, planTier, allowByok, items, quotas }, 200);
    })
    .post('/profiles', async (c) => {
      const { profile, actor } = await authenticateStaffKb(c, profileLoader, 'iam.orgs.write');
      const parsed = agentProfileUpsertSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) throw new AppError('VALIDATION_ERROR', 400, 'Invalid AI agent profile payload', parsed.error.flatten());
      const d = parsed.data;
      const allowedOrigins = validateAllowedOrigins(d.allowedOrigins);
      const targetOrgId = await resolveScopedOrgId(c.env.DB, actor, d.orgId);
      const aiProvider = profile.entitlements.aiProvider;
      const allowByok = aiProvider?.allowByok ?? DEFAULT_PLAN_LIMITS[aiProvider?.planTier ?? 'starter'].allowByok;
      const kek = (c.env as WorkerEnv & AiKbBindings).BYOK_KEK_SECRET?.trim() ?? '';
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
          const existing = await c.env.DB.prepare('SELECT api_key_enc FROM ai_agent_profiles WHERE tenant_id = ?1 AND org_id = ?2 AND agent_kind = ?3 AND deleted_at IS NULL LIMIT 1')
            .bind(actor.tenantId, targetOrgId, d.agentKind).first<{ api_key_enc: string | null }>();
          if (!existing?.api_key_enc?.trim() || d.clearApiKey) throw new AppError('BYOK_KEY_REQUIRED', 400, 'rawApiKey is required for BYOK profile');
          apiKeyEnc = existing.api_key_enc;
          mask = await safeMaskStoredByok(apiKeyEnc, kek, actor.tenantId, targetOrgId, d.providerId);
        }
      }
      const safeDisplayName = sanitizeWidgetText(d.displayName, d.agentKind === 'customer_concierge' ? 'Customer Concierge' : 'Staff Copilot', 120);
      const safeTone = sanitizeWidgetText(d.tone, 'professional', 64);
      const safeConfig: Record<string, unknown> = { ...d.config };
      if ('welcomeMessage' in safeConfig) safeConfig.welcomeMessage = sanitizeWidgetText(safeConfig.welcomeMessage, 'Hello! How can I help you today?', 500);
      if ('brandColor' in safeConfig) safeConfig.brandColor = sanitizePublicWidgetConfig(safeConfig).brandColor;
      if ('brandLogoUrl' in safeConfig) safeConfig.brandLogoUrl = sanitizeBrandLogoUrl(safeConfig.brandLogoUrl);
      const nowSec = Math.floor(Date.now() / 1000);
      const upserted = await c.env.DB.prepare(
        `INSERT INTO ai_agent_profiles (id, tenant_id, org_id, agent_kind, display_name, persona_prompt, tone, provider_mode, provider_id, model_id, api_key_enc, allowed_origins_json, is_enabled, config_json, version, created_at, updated_at, deleted_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, 1, ?15, ?15, NULL)
         ON CONFLICT(tenant_id, org_id, agent_kind) DO UPDATE SET
           display_name = excluded.display_name, persona_prompt = excluded.persona_prompt, tone = excluded.tone,
           provider_mode = excluded.provider_mode, provider_id = excluded.provider_id, model_id = excluded.model_id,
           api_key_enc = excluded.api_key_enc, allowed_origins_json = excluded.allowed_origins_json,
           is_enabled = excluded.is_enabled, config_json = excluded.config_json,
           version = ai_agent_profiles.version + 1, updated_at = excluded.updated_at, deleted_at = NULL
         RETURNING id, tenant_id, org_id, agent_kind, display_name, persona_prompt, tone, provider_mode, provider_id, model_id, allowed_origins_json, is_enabled, config_json, version, created_at, updated_at`,
      ).bind(`prof_${crypto.randomUUID()}`, actor.tenantId, targetOrgId, d.agentKind, safeDisplayName, d.personaPrompt, safeTone, d.providerMode, d.providerId, d.modelId, apiKeyEnc, JSON.stringify(allowedOrigins), d.isEnabled ? 1 : 0, JSON.stringify(safeConfig), nowSec).first<AgentProfileRow>();
      if (!upserted) throw new AppError('INTERNAL_ERROR', 500, 'Failed to persist AI agent profile');
      return c.json({ ok: true as const, profile: sanitizeProfileRow(upserted, mask) }, 200);
    });
}
