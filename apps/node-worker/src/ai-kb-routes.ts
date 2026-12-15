import type { ShacD1Database } from '@shac/db-d1';
import { AppError, defineCommand, type ProfileLoader } from '@shac/kernel';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { buildRpcActor, getAiWorkerForContext, requireAiWorker, unwrapAiRpc } from './ai-rpc-helpers.js';
import { authenticateWorkerActor, type HonoEnv } from './command-registry.js';

const optStr = (max: number) => z.string().trim().min(1).max(max).optional();
const aiKbUpsertInputSchema = z.object({
  clientMutationId: z.string().min(1).max(128), docId: optStr(128), category: optStr(64),
  title: z.string().trim().min(1).max(240), mimeType: z.enum(['text/plain', 'text/markdown', 'application/pdf']).optional(),
  contentText: z.string().optional(), contentBase64: z.string().optional(),
  keywords: z.array(z.string().trim().min(1).max(64)).max(50).optional(),
  isPublic: z.boolean().optional(), priority: z.number().int().min(0).max(10_000).optional(), isActive: z.boolean().optional(), orgId: optStr(128),
});
const aiKbUpsertOutputSchema = z.object({
  ok: z.literal(true), docId: z.string(), orgId: z.string(), prefix: z.string(),
  version: z.number().int(), byteLength: z.number().int(), indexedInAiSearch: z.boolean(),
});

interface KbDocReplyItem { id: string; tenantId: string; orgId: string; category: string; title: string; contentText: string; keywords: string[]; isPublic: boolean; priority: number; isActive: boolean; version: number; createdAt: number; updatedAt: number }
interface KbSearchHitReply { id: string; orgId: string; category: string; title: string; contentText: string; isPublic: boolean; priority: number; rrfScore: number; lexicalRank: number | null; vectorRank: number | null }
interface AgentQuotaReply { periodYm: string; turnsUsed: number; turnsLimit: number; usagePct: number; warning80Pct: boolean; exhausted: boolean; allowByok: boolean; bypassedManagedQuota: boolean }
interface AgentProfileReply {
  id: string; tenantId: string; orgId: string; agentKind: 'staff_copilot' | 'customer_concierge';
  displayName: string; personaPrompt: string; tone: string; providerMode: 'managed' | 'byok';
  providerId: 'workers-ai' | 'openai' | 'google-ai-studio' | 'anthropic'; modelId: string;
  hasApiKey: boolean; maskedApiKey: string | null; allowedOrigins: string[]; isEnabled: boolean;
  config: Record<string, unknown>; version: number; createdAt: number; updatedAt: number; quota?: AgentQuotaReply;
}
interface ProfilesListReply { ok: true; periodYm: string; planTier: string; allowByok: boolean; items: AgentProfileReply[]; quotas: { staff_copilot: AgentQuotaReply; customer_concierge: AgentQuotaReply } }
type KbSearchJson = { query: string; audience?: 'public' | 'staff'; orgId?: string; maxContextTokens?: number; forceDeterministic?: boolean };
type ProfileUpsertJson = {
  agentKind: 'staff_copilot' | 'customer_concierge'; orgId?: string; displayName: string; personaPrompt?: string; tone?: string;
  providerMode?: 'managed' | 'byok'; providerId?: 'workers-ai' | 'openai' | 'google-ai-studio' | 'anthropic'; modelId?: string;
  rawApiKey?: string; clearApiKey?: boolean; allowedOrigins?: string[]; isEnabled?: boolean; config?: Record<string, unknown>;
};
type KbDocCtx = Context<HonoEnv, '/docs', { in: { json: z.input<typeof aiKbUpsertInputSchema> }; out: { json: z.input<typeof aiKbUpsertInputSchema> } }>;
type KbSearchCtx = Context<HonoEnv, '/search', { in: { json: KbSearchJson }; out: { json: KbSearchJson } }>;
type ProfileCtx = Context<HonoEnv, '/profiles', { in: { json: ProfileUpsertJson }; out: { json: ProfileUpsertJson } }>;

/** Command registered in ALL_COMMANDS & MCP for human-approved or direct KB document upserts. */
export const aiKbUpsertCommand = defineCommand<typeof aiKbUpsertInputSchema, z.infer<typeof aiKbUpsertOutputSchema>, ShacD1Database>({
  id: 'ai.kb.upsert', moduleId: 'core', method: 'POST', path: '/api/ai/kb/docs',
  summary: 'Upsert a tenant-scoped AI Knowledge Base document', requiredPermission: 'iam.orgs.write',
  mcp: { expose: true, idempotentHint: true, description: 'Upsert a tenant-scoped AI Knowledge Base document (text, markdown, or PDF)' },
  inputSchema: aiKbUpsertInputSchema, outputSchema: aiKbUpsertOutputSchema,
  async handler(ctx, input) {
    const aiWorker = getAiWorkerForContext(ctx.configKv);
    const res = await aiWorker.handleKbRequest({
      action: 'upsert_command',
      actor: buildRpcActor({ ...ctx.actor, tenantId: ctx.tenantId, orgId: ctx.orgId, orgPath: ctx.orgPath }),
      input: input as unknown as Record<string, unknown>,
    });
    if (!res.ok) throw new AppError(res.code, res.status, res.message, res.details);
    return res.data as z.infer<typeof aiKbUpsertOutputSchema>;
  },
});

async function authenticateStaffKb(c: Context<HonoEnv>, profileLoader: ProfileLoader, requiredPerm: 'iam.orgs.read' | 'iam.orgs.write') {
  const auth = await authenticateWorkerActor(c.env, c.req.raw.headers, profileLoader, 'core', requiredPerm);
  if (auth.actor.type !== 'staff' && auth.actor.type !== 'delegated_staff') throw new AppError('FORBIDDEN', 403, 'Staff actor session required');
  return auth;
}

/** Thin Service Binding RPC facade for `/api/ai/kb` -> `shac-ai-worker`. */
export function createAiKbRoutes(profileLoader: ProfileLoader) {
  return new Hono<HonoEnv>()
    .get('/docs', async (c) => {
      const { actor } = await authenticateStaffKb(c, profileLoader, 'iam.orgs.read');
      const res = await requireAiWorker(c.env).handleKbRequest({ action: 'list_docs', actor: buildRpcActor(actor), orgId: c.req.query('orgId')?.trim() });
      return c.json(unwrapAiRpc<{ ok: true; items: KbDocReplyItem[] }>(c, res), 200);
    })
    .post('/docs', async (c: KbDocCtx) => {
      const { actor } = await authenticateStaffKb(c, profileLoader, 'iam.orgs.write');
      const body = await c.req.json().catch(() => null);
      const res = await requireAiWorker(c.env).handleKbRequest({ action: 'upsert_doc', actor: buildRpcActor(actor), body });
      return c.json(unwrapAiRpc<z.infer<typeof aiKbUpsertOutputSchema>>(c, res), 201);
    })
    .post('/search', async (c: KbSearchCtx) => {
      const { actor } = await authenticateStaffKb(c, profileLoader, 'iam.orgs.read');
      const body = await c.req.json().catch(() => null);
      const res = await requireAiWorker(c.env).handleKbRequest({ action: 'search', actor: buildRpcActor(actor), body });
      return c.json(unwrapAiRpc<{ ok: true; mode: 'hybrid-rrf' | 'sql-deterministic'; results: KbSearchHitReply[] }>(c, res), 200);
    })
    .get('/profiles', async (c) => {
      const { actor } = await authenticateStaffKb(c, profileLoader, 'iam.orgs.read');
      const res = await requireAiWorker(c.env).handleAiConfig({ action: 'list_profiles', actor: buildRpcActor(actor) });
      return c.json(unwrapAiRpc<ProfilesListReply>(c, res), 200);
    })
    .post('/profiles', async (c: ProfileCtx) => {
      const { actor } = await authenticateStaffKb(c, profileLoader, 'iam.orgs.write');
      const body = await c.req.json().catch(() => null);
      const res = await requireAiWorker(c.env).handleAiConfig({ action: 'upsert_profile', actor: buildRpcActor(actor), body });
      return c.json(unwrapAiRpc<{ ok: true; profile: AgentProfileReply }>(c, res), 200);
    });
}
