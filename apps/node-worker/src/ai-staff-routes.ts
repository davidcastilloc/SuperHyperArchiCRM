import { AppError, type AuthenticatedActor, type ProfileLoader } from '@shac/kernel';
import { Hono, type Context } from 'hono';
import { buildRpcActor, requireAiWorker, serializeStaffCommandsForAi, unwrapAiRpc } from './ai-rpc-helpers.js';
import { ALL_COMMANDS, resolveWorkerActor, type HonoEnv, type WorkerEnv } from './command-registry.js';

type ChatCtx = Context<HonoEnv, '/chat', {
  in: { json: { prompt: string; conversationId?: string; routeContext?: { pathname?: string; activeOrgId?: string; editionPreset?: string } } };
  out: { json: { prompt: string; conversationId?: string; routeContext?: { pathname?: string; activeOrgId?: string; editionPreset?: string } } };
}>;
type ConvCtx = Context<HonoEnv, '/conversations', { in: { query: { conversationId?: string } }; out: { query: { conversationId?: string } } }>;
type ResolveCtx = Context<HonoEnv, '/handoffs/:conversationId/resolve', {
  in: { json: { resolutionTitle?: string; resolutionAnswer: string; category?: string; keywords?: string[] } };
  out: { json: { resolutionTitle?: string; resolutionAnswer: string; category?: string; keywords?: string[] } };
}>;

interface StaffChatReply {
  ok: true;
  conversationId: string;
  reply: string;
  engine: string;
  proposals: Array<{
    proposalId: string;
    targetCommandId: string;
    targetRecordId: string | null;
    riskLevel: 'YELLOW' | 'RED';
    requiresDiffPreview: boolean;
    disposition: 'PENDING' | 'APPROVED' | 'REJECTED' | 'FAILED';
    proposedDiff: Record<string, unknown>;
  }>;
  navigationAction: { path: string } | null;
  quota: {
    turnsUsed: number;
    turnsLimit: number;
    usagePct: number;
    warning80Pct: boolean;
    fallbackDeterministic: boolean;
    bypassedManagedQuota: boolean;
    providerMode: 'managed' | 'byok';
    exhausted: boolean;
  };
}
interface StaffConversationsReply {
  ok: true;
  conversations: Array<{ id: string; tenantId: string; orgId: string; agentKind: string; channel: string; visitorOrUserId: string; routeContext: string | null; status: string; lastMessageAt: number; createdAt: number; updatedAt: number }>;
  messages: Array<{ id: string; tenantId: string; conversationId: string; role: string; content: string; toolCallsJson: string; proposalId: string | null; modelId: string | null; inputTokens: number; outputTokens: number; estimatedCostMinor: number; createdAt: number }>;
}
interface ResolveHandoffReply {
  ok: true;
  conversationId: string;
  status: string;
  proposal: { proposalId: string; targetCommandId: string; riskLevel: string; disposition: string; proposedDiff: Record<string, unknown> };
}
interface HandoffsReply {
  ok: true;
  items: Array<{ id: string; orgId: string; channel: string; visitorOrUserId: string; routeContext: string | null; status: string; handoffSummary: string | null; lastMessageAt: number; createdAt: number; updatedAt: number }>;
}

async function authenticateStaffCopilot(
  env: WorkerEnv,
  rawHeaders: Headers,
  profileLoader: ProfileLoader,
): Promise<AuthenticatedActor> {
  const profile = await profileLoader.load(env.CONFIG_KV);
  const actor = await resolveWorkerActor(env, rawHeaders, profile);
  if (actor.type !== 'staff' && actor.type !== 'delegated_staff') {
    throw new AppError('FORBIDDEN', 403, 'Staff actor session required for AI Staff Copilot');
  }
  if (!profile.entitlements.aiCopilotEnabled) {
    throw new AppError('MODULE_NOT_ENABLED', 403, 'AI Copilot is disabled in active market profile');
  }
  return actor;
}

/** Thin Service Binding RPC facade for `/api/ai/staff` -> `shac-ai-worker`. */
export function createAiStaffRoutes(profileLoader: ProfileLoader) {
  return new Hono<HonoEnv>()
    .post('/chat', async (c: ChatCtx) => {
      const actor = await authenticateStaffCopilot(c.env, c.req.raw.headers, profileLoader);
      const aiWorker = requireAiWorker(c.env);
      const body = await c.req.json().catch(() => null);
      const res = await aiWorker.handleStaffCopilot({
        action: 'chat',
        actor: buildRpcActor(actor),
        body,
        commandDescriptors: serializeStaffCommandsForAi(ALL_COMMANDS),
      });
      return c.json(unwrapAiRpc<StaffChatReply>(c, res), 200);
    })
    .get('/conversations', async (c: ConvCtx) => {
      const actor = await authenticateStaffCopilot(c.env, c.req.raw.headers, profileLoader);
      const aiWorker = requireAiWorker(c.env);
      const res = await aiWorker.handleStaffCopilot({
        action: 'conversations',
        actor: buildRpcActor(actor),
        conversationId: c.req.query('conversationId')?.trim(),
      });
      return c.json(unwrapAiRpc<StaffConversationsReply>(c, res), 200);
    })
    .post('/handoffs/:conversationId/resolve', async (c: ResolveCtx) => {
      const actor = await authenticateStaffCopilot(c.env, c.req.raw.headers, profileLoader);
      const aiWorker = requireAiWorker(c.env);
      const body = await c.req.json().catch(() => null);
      const res = await aiWorker.handleStaffCopilot({
        action: 'resolve_handoff',
        actor: buildRpcActor(actor),
        conversationId: c.req.param('conversationId').trim(),
        body,
      });
      return c.json(unwrapAiRpc<ResolveHandoffReply>(c, res), 200);
    })
    .get('/handoffs', async (c) => {
      const actor = await authenticateStaffCopilot(c.env, c.req.raw.headers, profileLoader);
      const aiWorker = requireAiWorker(c.env);
      const res = await aiWorker.handleStaffCopilot({
        action: 'handoffs',
        actor: buildRpcActor(actor),
        status: c.req.query('status')?.trim(),
      });
      return c.json(unwrapAiRpc<HandoffsReply>(c, res), 200);
    });
}
