import { createD1Client } from '@shac/db-d1';
import { AppError, createProfileLoader, type TenantMarketProfile } from '@shac/kernel';
import {
  decryptByokApiKey, executeCustomerConciergeTurn,
  type AiChannelKind, type LlmChatMessage, type LlmProviderId,
} from '@shac/mod-ai-agents';
import { z } from 'zod';
import { SqlStateDurableObject, wrapSafeAiSearch, type AiWorkerEnv } from './env.js';

export const MAX_CONCIERGE_TURNS = 40;
export interface CustomerConciergeDoState {
  readonly tenantId: string; readonly orgId: string; readonly sessionId: string; readonly turnsCount: number; readonly updatedAt: number;
}

const providerEnum = z.enum(['workers-ai', 'openai', 'google-ai-studio', 'anthropic']);
const conciergeTurnSchema = z.object({
  tenantId: z.string().min(1), orgId: z.string().min(1), sessionId: z.string().min(1),
  visitorId: z.string().min(1).optional(), channel: z.enum(['web_app', 'widget', 'whatsapp', 'api']).optional(),
  prompt: z.string().min(1), personaPrompt: z.string().optional(), displayName: z.string().optional(), tone: z.string().optional(),
  exposeExactStock: z.boolean().optional(), lowStockThreshold: z.number().int().nonnegative().optional(),
  providerId: providerEnum.optional(), modelId: z.string().min(1).optional(),
  gatewayId: z.string().min(1).optional(), accountId: z.string().min(1).optional(), gatewayToken: z.string().min(1).optional(),
  gatewayBaseUrl: z.string().min(1).optional(), byokProviderId: providerEnum.optional(), apiKeyEnc: z.string().min(1).optional(),
  storedByokKeyAlias: z.string().min(1).optional(), periodYm: z.string().optional(),
  skipQuotaCheck: z.boolean().optional(), recordUsage: z.boolean().optional(),
  history: z.array(z.object({ role: z.enum(['user', 'assistant', 'tool']), content: z.string(), toolCallId: z.string().optional() })).optional(),
});

function assertConciergeTurnAllowed(state: CustomerConciergeDoState, tenantId: string, orgId: string): void {
  if (state.tenantId && (state.tenantId !== tenantId || (state.orgId && state.orgId !== orgId))) {
    throw new AppError('DO_TENANT_MISMATCH', 403, 'Durable Object is locked to a different tenant or organization');
  }
  if (state.turnsCount >= MAX_CONCIERGE_TURNS) {
    throw new AppError('CONVERSATION_TURN_LIMIT_EXCEEDED', 429, `Customer concierge conversation exceeded ${MAX_CONCIERGE_TURNS} turns`);
  }
}

export async function queryPublicStockSafe(
  agentEnv: Pick<AiWorkerEnv, 'DB' | 'NODE_WORKER'>, tenantId: string, orgId: string, productIds: readonly string[],
): Promise<Record<string, number>> {
  if (productIds.length === 0) return {};
  if (agentEnv.NODE_WORKER) {
    try { return await agentEnv.NODE_WORKER.queryPublicStock({ tenantId, orgId, productIds: [...productIds] }); }
    catch { /* fall back to safe D1 aggregate */ }
  }
  const wanted = new Set(productIds);
  const out: Record<string, number> = {};
  const rows = await agentEnv.DB.prepare(
    `SELECT product_id, COALESCE(SUM(remaining_qty_micros), 0) AS total_micros FROM wms_valuation_and_landed_costs
     WHERE tenant_id = ?1 AND org_id = ?2 AND record_kind = 'valuation_layer' AND deleted_at IS NULL GROUP BY product_id`,
  ).bind(tenantId, orgId).all<{ product_id: string | null; total_micros: number }>();
  for (const r of rows.results ?? []) {
    if (r.product_id && wanted.has(r.product_id) && Number(r.total_micros ?? 0) > 0) {
      out[r.product_id] = Math.max(1, Math.floor(Number(r.total_micros) / 1_000_000));
    }
  }
  return out;
}

/** Runs one hard-firewalled Customer Concierge turn with DO tenant lock, 40-turn circuit breaker, & BYOK support. */
export async function executeCustomerConciergeDoTurn(
  agentEnv: Partial<AiWorkerEnv> & Pick<AiWorkerEnv, 'DB' | 'CONFIG_KV'>,
  profile: TenantMarketProfile, state: CustomerConciergeDoState, rawInput: unknown,
) {
  const parsed = conciergeTurnSchema.safeParse(rawInput);
  if (!parsed.success) throw new AppError('VALIDATION_ERROR', 400, 'Invalid CustomerConcierge turn payload', parsed.error.flatten());
  const d = parsed.data;
  assertConciergeTurnAllowed(state, d.tenantId, d.orgId);
  const providerId: LlmProviderId = d.providerId ?? d.byokProviderId ?? 'workers-ai';
  const apiKey = d.apiKeyEnc
    ? await decryptByokApiKey(d.apiKeyEnc, agentEnv.BYOK_KEK_SECRET ?? '', { tenantId: d.tenantId, orgId: d.orgId, providerId: d.byokProviderId ?? providerId })
    : undefined;
  const out = await executeCustomerConciergeTurn({
    db: createD1Client(agentEnv.DB), profile: { ...profile, tenantId: d.tenantId }, orgId: d.orgId, userMessage: d.prompt,
    conversationId: d.sessionId, visitorId: d.visitorId ?? d.sessionId, channel: (d.channel ?? 'widget') as AiChannelKind,
    history: d.history as readonly LlmChatMessage[] | undefined, personaPrompt: d.personaPrompt, displayName: d.displayName, tone: d.tone,
    exposeExactStock: d.exposeExactStock, lowStockThreshold: d.lowStockThreshold, aiSearch: wrapSafeAiSearch(agentEnv.AI_SEARCH),
    aiBinding: agentEnv.AI, gatewayId: d.gatewayId?.trim() || agentEnv.AI_GATEWAY_ID?.trim() || 'shac-ai-gateway',
    accountId: d.accountId?.trim() || agentEnv.AI_GATEWAY_ACCOUNT_ID?.trim() || undefined,
    gatewayToken: d.gatewayToken?.trim() || agentEnv.AI_GATEWAY_TOKEN?.trim() || undefined, gatewayBaseUrl: d.gatewayBaseUrl,
    providerId, modelId: d.modelId, apiKey, storedByokKeyAlias: d.storedByokKeyAlias, periodYm: d.periodYm,
    skipQuotaCheck: d.skipQuotaCheck, recordUsage: d.recordUsage,
    getStockByProductIds: (ids) => queryPublicStockSafe(agentEnv, d.tenantId, d.orgId, ids),
  });
  return {
    mode: out.mode, sessionId: d.sessionId, tenantId: d.tenantId, orgId: d.orgId, turnsCount: state.turnsCount + 1,
    replyText: out.replyText, modelId: out.modelId, toolCallsExecuted: out.toolCallsExecuted,
    executedTools: out.executedTools, ignoredToolNames: out.ignoredToolNames, usage: out.usage, ...(out.quota ? { quota: out.quota } : {}),
  };
}

/** SQLite-backed Durable Object for hard-firewalled Customer Concierge public sessions. */
export class CustomerConciergeAgent extends SqlStateDurableObject<CustomerConciergeDoState> {
  initialState: CustomerConciergeDoState = { tenantId: '', orgId: '', sessionId: '', turnsCount: 0, updatedAt: 0 };

  override async onRequest(request: Request): Promise<Response> {
    try {
      const url = new URL(request.url);
      if (request.method === 'GET' && url.pathname === '/state') {
        const [tenantParam, orgParam] = [url.searchParams.get('tenantId'), url.searchParams.get('orgId')];
        if ((tenantParam && this.state.tenantId && this.state.tenantId !== tenantParam) || (orgParam && this.state.orgId && this.state.orgId !== orgParam)) {
          throw new AppError('DO_TENANT_MISMATCH', 403, 'Durable Object is locked to a different tenant or organization');
        }
        return Response.json(this.state, { status: 200 });
      }
      if (request.method !== 'POST' || url.pathname !== '/turn') {
        return Response.json({ error: { code: 'NOT_FOUND', message: 'Unknown CustomerConciergeAgent route' } }, { status: 404 });
      }
      let rawBody: unknown;
      try { rawBody = await request.json(); } catch { throw new AppError('BAD_REQUEST', 400, 'Invalid JSON request body'); }
      const out = await this.runSerialized(async () => {
        const existing = this.state;
        const parsed = conciergeTurnSchema.safeParse(rawBody);
        if (!parsed.success) throw new AppError('VALIDATION_ERROR', 400, 'Invalid CustomerConcierge turn payload', parsed.error.flatten());
        assertConciergeTurnAllowed(existing, parsed.data.tenantId, parsed.data.orgId);
        const profile = await createProfileLoader(0).load(this.env.CONFIG_KV);
        const result = await executeCustomerConciergeDoTurn(this.env, profile, existing, parsed.data);
        this.setState({ tenantId: result.tenantId, orgId: result.orgId, sessionId: result.sessionId, turnsCount: result.turnsCount, updatedAt: Math.floor(Date.now() / 1000) });
        return result;
      });
      return Response.json(out, { status: 200 });
    } catch (err) {
      if (err instanceof AppError) {
        return Response.json({ error: { code: err.code, message: err.message, ...(err.details !== undefined ? { details: err.details } : {}) } }, { status: err.status });
      }
      return Response.json({ error: { code: 'INTERNAL_ERROR', message: 'Internal CustomerConciergeAgent error' } }, { status: 500 });
    }
  }
}
