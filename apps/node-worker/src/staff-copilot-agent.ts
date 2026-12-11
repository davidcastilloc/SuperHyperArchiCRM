import { createD1Client, type ShacD1Database } from '@shac/db-d1';
import { AppError, createProfileLoader, type ExecutionContext, type TenantMarketProfile } from '@shac/kernel';
import {
  AiGatewayAdapter, buildStaffCodemodeToolset, DEFAULT_STAFF_MODEL_ID, decryptByokApiKey,
  runStaffCodemodeSandbox, sanitizeInternalSpaPath, type LlmProviderId, type LlmToolCall,
  type StaffProposalCardMetadata, type WorkersAiLike,
} from '@shac/mod-ai-agents';
import { Agent } from 'agents';
import { z } from 'zod';
import { ALL_COMMANDS } from './command-registry.js';
import type { AiAgentPlatformBindings, WorkerLoaderBinding } from './env.js';

interface StaffCopilotTurnSummary {
  readonly promptPreview: string; readonly routeContext: string; readonly modelId: string;
  readonly proposalIds: readonly string[]; readonly createdAt: number;
}

export interface StaffCopilotDoState {
  readonly tenantId: string; readonly orgId: string; readonly conversationId: string;
  readonly lastRoutePath: string; readonly turnsCount: number; readonly updatedAt: number;
  readonly recentTurns?: readonly StaffCopilotTurnSummary[];
}

export interface StaffCopilotTurnResult {
  readonly conversationId: string; readonly tenantId: string; readonly orgId: string;
  readonly lastRoutePath: string; readonly turnsCount: number; readonly replyText: string;
  readonly modelId: string; readonly snippet: string | null; readonly result: unknown;
  readonly logs?: readonly string[]; readonly sandboxError?: string;
  readonly navigationAction: { readonly path: string } | null;
  readonly proposals: readonly StaffProposalCardMetadata[];
  readonly usage: { readonly inputTokens: number; readonly outputTokens: number; readonly estimatedCostMinor: number };
}

interface StaffCopilotRuntimeEnv {
  readonly DB: D1Database; readonly CONFIG_KV: KVNamespace; readonly SESSION_KV: KVNamespace;
  readonly BRANCH_DO?: DurableObjectNamespace; readonly AI?: WorkersAiLike;
  readonly LOADER?: WorkerLoaderBinding; readonly AI_GATEWAY_ID?: string; readonly BYOK_KEK_SECRET?: string;
}

const providerEnum = z.enum(['workers-ai', 'openai', 'google-ai-studio', 'anthropic']);
const turnInputSchema = z.object({
  tenantId: z.string().min(1), orgId: z.string().min(1), orgPath: z.string().min(1),
  conversationId: z.string().min(1), routeContext: z.string().min(1).optional(),
  actor: z.object({
    id: z.string().min(1), type: z.enum(['staff', 'delegated_staff', 'api_key', 'system']).optional(),
    perms: z.array(z.string()), delegatedById: z.string().min(1).optional(),
  }),
  prompt: z.string().min(1), codeOverride: z.string().min(1).optional(),
  providerId: providerEnum.optional(), modelId: z.string().min(1).optional(),
  gatewayId: z.string().min(1).optional(), gatewayBaseUrl: z.string().min(1).optional(),
  gatewayToken: z.string().min(1).optional(), accountId: z.string().min(1).optional(),
  byokProviderId: providerEnum.optional(), apiKeyEnc: z.string().min(1).optional(),
  storedByokKeyAlias: z.string().min(1).optional(),
  history: z.array(z.object({ role: z.enum(['system', 'user', 'assistant', 'tool']), content: z.string(), toolCallId: z.string().optional() })).optional(),
});
export type StaffCopilotTurnInput = z.infer<typeof turnInputSchema>;

const TAGGED_FENCE_RE = /```(?:js|javascript|ts|typescript)\s*\r?\n([\s\S]*?)```/i;
const GENERIC_FENCE_RE = /```\s*\r?\n([\s\S]*?)```/;

/** Extracts an executable async arrow function from a `codemode` tool call or fenced JS/TS block. */
export function extractCodemodeSnippet(llmText: string, toolCalls?: readonly LlmToolCall[]): string | null {
  for (const call of toolCalls ?? []) {
    if (call.name !== 'codemode') continue;
    try {
      const parsed = JSON.parse(call.argumentsJson) as unknown;
      if (typeof parsed === 'string' && parsed.trim()) return parsed.trim();
      if (typeof parsed === 'object' && parsed !== null) {
        const raw = (parsed as Record<string, unknown>).code ?? (parsed as Record<string, unknown>).script;
        if (typeof raw === 'string' && raw.trim()) return raw.trim();
      }
    } catch {
      if (call.argumentsJson.trim()) return call.argumentsJson.trim();
    }
  }
  const tagged = llmText.match(TAGGED_FENCE_RE)?.[1]?.trim();
  if (tagged) return tagged;
  const generic = llmText.match(GENERIC_FENCE_RE)?.[1]?.trim();
  return generic && /^(?:async\s*)?(?:\(|function\b)/.test(generic) ? generic : null;
}

function findNavigationAction(value: unknown, depth = 0): { readonly path: string } | null {
  if (depth > 2 || typeof value !== 'object' || value === null) return null;
  const rec = value as Record<string, unknown>;
  if (rec.ok === true && typeof rec.path === 'string') {
    try { return { path: sanitizeInternalSpaPath(rec.path) }; } catch { return null; }
  }
  for (const child of Object.values(rec)) {
    const nested = findNavigationAction(child, depth + 1);
    if (nested) return nested;
  }
  return null;
}

/** Runs one Staff Copilot turn: builds RBAC Code Mode toolset, queries AI Gateway if needed, and executes in isolated LOADER. */
export async function executeStaffCopilotTurn(
  agentEnv: StaffCopilotRuntimeEnv,
  profile: TenantMarketProfile,
  state: StaffCopilotDoState,
  input: StaffCopilotTurnInput,
): Promise<StaffCopilotTurnResult> {
  const lastRoutePath = input.routeContext ? sanitizeInternalSpaPath(input.routeContext) : state.lastRoutePath || '/';
  const db = createD1Client(agentEnv.DB);
  let modelId = input.modelId?.trim() || DEFAULT_STAFF_MODEL_ID;

  const toolset = buildStaffCodemodeToolset({
    db, profile, commands: ALL_COMMANDS, modelId,
    actor: { id: input.actor.id, tenantId: input.tenantId, orgId: input.orgId, orgPath: input.orgPath, perms: input.actor.perms },
    executeGreenCommand: async (commandId, args) => {
      const cmd = ALL_COMMANDS.find((c) => c.id === commandId);
      if (!cmd) throw new AppError('NOT_FOUND', 404, `Unknown command: ${commandId}`);
      const parsed = cmd.inputSchema.safeParse(args);
      if (!parsed.success) throw new AppError('VALIDATION_ERROR', 400, 'Invalid command input', parsed.error.flatten());
      const execCtx: ExecutionContext<ShacD1Database> = {
        tenantId: input.tenantId, orgId: input.orgId, orgPath: input.orgPath, profile, db,
        actor: { id: input.actor.id, type: input.actor.type ?? 'staff', perms: [...input.actor.perms], ...(input.actor.delegatedById ? { delegatedById: input.actor.delegatedById } : {}) },
        sessionKv: agentEnv.SESSION_KV, configKv: agentEnv.CONFIG_KV, requestId: crypto.randomUUID(),
        branchDo: agentEnv.BRANCH_DO ? { getByBranchKey: (key) => agentEnv.BRANCH_DO!.get(agentEnv.BRANCH_DO!.idFromName(key)) } : undefined,
      };
      return cmd.handler(execCtx, parsed.data);
    },
  });

  let replyText = '';
  let snippet: string | null = input.codeOverride?.trim() || null;
  let usage = { inputTokens: 0, outputTokens: 0, estimatedCostMinor: 0 };

  if (!snippet) {
    const providerId: LlmProviderId = input.providerId ?? input.byokProviderId ?? 'workers-ai';
    const apiKey = input.apiKeyEnc
      ? await decryptByokApiKey(input.apiKeyEnc, agentEnv.BYOK_KEK_SECRET ?? '', { tenantId: input.tenantId, orgId: input.orgId, providerId: input.byokProviderId ?? providerId })
      : undefined;
    const adapter = new AiGatewayAdapter({
      aiBinding: agentEnv.AI, gatewayId: input.gatewayId?.trim() || agentEnv.AI_GATEWAY_ID?.trim() || 'shac-ai-gateway',
      accountId: input.accountId, gatewayToken: input.gatewayToken, gatewayBaseUrl: input.gatewayBaseUrl,
      storedByokKeyAlias: input.storedByokKeyAlias, providerId,
      metadata: { tenantId: input.tenantId, orgId: input.orgId, agentKind: 'staff_copilot', planTier: profile.entitlements.aiProvider?.planTier ?? 'starter' },
    });
    const systemPrompt = `You are SHAC Staff Copilot (tenant=${input.tenantId}, org=${input.orgId}, route=${lastRoutePath}). Emit an async JS arrow function inside \`\`\`js calling codemode.* when action is needed.\n\n${toolset.typesText}`;
    const llmResp = await adapter.generateTurn({
      modelId,
      messages: [{ role: 'system', content: systemPrompt }, ...(input.history ?? []), { role: 'user', content: input.prompt }],
      ...(apiKey ? { apiKey } : {}),
    });
    replyText = llmResp.content;
    modelId = llmResp.modelId;
    usage = { inputTokens: llmResp.inputTokens, outputTokens: llmResp.outputTokens, estimatedCostMinor: llmResp.estimatedCostMinor };
    snippet = extractCodemodeSnippet(llmResp.content, llmResp.toolCalls);
  }

  let result: unknown = null;
  let logs: readonly string[] | undefined;
  let sandboxError: string | undefined;
  if (snippet) {
    try {
      const execOut = await runStaffCodemodeSandbox({ loader: agentEnv.LOADER, code: snippet, provider: toolset.provider });
      result = execOut.result;
      logs = execOut.logs;
    } catch (err) {
      if (err instanceof AppError) throw err;
      sandboxError = err instanceof Error ? err.message : String(err);
      result = { blocked: true, error: sandboxError };
    }
  }

  return {
    conversationId: input.conversationId, tenantId: input.tenantId, orgId: input.orgId, lastRoutePath,
    turnsCount: state.turnsCount + 1, replyText, modelId, snippet, result,
    ...(logs ? { logs } : {}), ...(sandboxError ? { sandboxError } : {}),
    navigationAction: findNavigationAction(result), proposals: toolset.createdProposals, usage,
  };
}

function errorResponse(err: unknown): Response {
  if (err instanceof AppError) {
    return Response.json({ error: { code: err.code, message: err.message, ...(err.details !== undefined ? { details: err.details } : {}) } }, { status: err.status });
  }
  return Response.json({ error: { code: 'INTERNAL_ERROR', message: 'Internal StaffCopilotAgent error' } }, { status: 500 });
}

/** SQLite-backed Durable Object for the Staff Copilot conversation & Code Mode turn loop. */
export class StaffCopilotAgent extends Agent<Cloudflare.Env & AiAgentPlatformBindings, StaffCopilotDoState> {
  initialState: StaffCopilotDoState = { tenantId: '', orgId: '', conversationId: '', lastRoutePath: '/', turnsCount: 0, updatedAt: 0, recentTurns: [] };
  private turnQueue: Promise<void> = Promise.resolve();

  private runSerialized<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.turnQueue.then(fn, fn);
    this.turnQueue = next.then(() => undefined, () => undefined);
    return next;
  }

  override async fetch(request: Request): Promise<Response> {
    if (!request.headers.get('x-partykit-room')) {
      const headers = new Headers(request.headers);
      if (!headers.get('x-partykit-namespace')) headers.set('x-partykit-namespace', 'staff-copilot-agent');
      headers.set('x-partykit-room', this.ctx.id.toString());
      return super.fetch(new Request(request, { headers }));
    }
    return super.fetch(request);
  }

  override async onRequest(request: Request): Promise<Response> {
    try {
      const url = new URL(request.url);
      if (request.method === 'GET' && url.pathname === '/state') {
        const tenantParam = url.searchParams.get('tenantId');
        const orgParam = url.searchParams.get('orgId');
        if ((tenantParam && this.state.tenantId && this.state.tenantId !== tenantParam) || (orgParam && this.state.orgId && this.state.orgId !== orgParam)) {
          throw new AppError('DO_TENANT_MISMATCH', 403, 'Durable Object is locked to a different tenant or organization');
        }
        return Response.json(this.state, { status: 200 });
      }
      if (request.method !== 'POST' || url.pathname !== '/turn') return Response.json({ error: { code: 'NOT_FOUND', message: 'Unknown StaffCopilotAgent route' } }, { status: 404 });

      let rawBody: unknown;
      try { rawBody = await request.json(); } catch { throw new AppError('BAD_REQUEST', 400, 'Invalid JSON request body'); }
      const parsed = turnInputSchema.safeParse(rawBody);
      if (!parsed.success) throw new AppError('VALIDATION_ERROR', 400, 'Invalid StaffCopilot turn payload', parsed.error.flatten());

      const turnResult = await this.runSerialized(async () => {
        const existing = this.state;
        if (existing.tenantId && (existing.tenantId !== parsed.data.tenantId || (existing.orgId && existing.orgId !== parsed.data.orgId))) {
          throw new AppError('DO_TENANT_MISMATCH', 403, 'Durable Object is locked to a different tenant or organization');
        }
        const profile = await createProfileLoader(0).load(this.env.CONFIG_KV);
        const out = await executeStaffCopilotTurn(this.env, profile, existing, parsed.data);
        const nowSec = Math.floor(Date.now() / 1000);
        this.setState({
          tenantId: parsed.data.tenantId, orgId: parsed.data.orgId, conversationId: parsed.data.conversationId,
          lastRoutePath: out.lastRoutePath, turnsCount: out.turnsCount, updatedAt: nowSec,
          recentTurns: [
            ...(existing.recentTurns ?? []).slice(-9),
            { promptPreview: parsed.data.prompt.slice(0, 120), routeContext: out.lastRoutePath, modelId: out.modelId, proposalIds: out.proposals.map((p) => p.proposalId), createdAt: nowSec },
          ],
        });
        return out;
      });
      return Response.json(turnResult, { status: 200 });
    } catch (err) {
      return errorResponse(err);
    }
  }
}
