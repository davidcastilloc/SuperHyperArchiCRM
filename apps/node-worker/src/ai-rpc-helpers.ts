import type { ShacD1Database } from '@shac/db-d1';
import {
  AppError,
  type AiRpcActor,
  type AiRpcResponse,
  type AiStaffCommandDescriptor,
  type AiTextCompletionRequest,
  type AiWorkerRpcContract,
  type CommandSpec,
} from '@shac/kernel';
import type { Context } from 'hono';
import type { z } from 'zod';
import { zodToJsonSchemaNode } from './mcp-schema.js';

const contextAiWorkerMap = new WeakMap<object, AiWorkerRpcContract>();

/** Registers `env.AI_WORKER` for command handlers invoked inside `executeCommand` (including proposal dispatch). */
export function registerAiWorkerForContext(configKv: object | undefined, aiWorker?: AiWorkerRpcContract): void {
  if (configKv && aiWorker) contextAiWorkerMap.set(configKv, aiWorker);
}

/** Retrieves `env.AI_WORKER` registered for the active request's `CONFIG_KV`. */
export function getAiWorkerForContext(configKv: object | undefined): AiWorkerRpcContract {
  const rpc = configKv ? contextAiWorkerMap.get(configKv) : undefined;
  if (!rpc) throw new AppError('AI_WORKER_UNAVAILABLE', 503, 'AI_WORKER Service Binding is not configured');
  return rpc;
}

export function requireAiWorker(env: { AI_WORKER?: AiWorkerRpcContract }): AiWorkerRpcContract {
  if (!env.AI_WORKER) {
    throw new AppError('AI_WORKER_UNAVAILABLE', 503, 'AI_WORKER Service Binding is not configured');
  }
  return env.AI_WORKER;
}

export function buildRpcActor(actor: {
  id: string;
  tenantId: string;
  orgId: string;
  orgPath: string;
  type?: string;
  perms: readonly string[];
  delegatedById?: string;
}): AiRpcActor {
  const type =
    actor.type === 'delegated_staff' || actor.type === 'api_key' || actor.type === 'system'
      ? actor.type
      : 'staff';
  return {
    id: actor.id,
    tenantId: actor.tenantId,
    orgId: actor.orgId,
    orgPath: actor.orgPath,
    type,
    perms: [...actor.perms],
    ...(actor.delegatedById ? { delegatedById: actor.delegatedById } : {}),
  };
}

export function unwrapAiRpc<T>(c: Context, res: AiRpcResponse): T {
  if (res.headers) {
    for (const [k, v] of Object.entries(res.headers)) c.header(k, v);
  }
  if (!res.ok) {
    throw new AppError(res.code, res.status, res.message, res.details);
  }
  return res.data as T;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function serializeStaffCommandsForAi(commands: readonly CommandSpec<z.ZodTypeAny, any, ShacD1Database>[]): AiStaffCommandDescriptor[] {
  const out: AiStaffCommandDescriptor[] = [];
  for (const cmd of commands) {
    if (!cmd.mcp?.expose) continue;
    out.push({
      id: cmd.id,
      moduleId: cmd.moduleId,
      method: cmd.method,
      summary: cmd.summary,
      requiredPermission: cmd.requiredPermission,
      mcp: {
        expose: true,
        readOnlyHint: cmd.mcp.readOnlyHint,
        description: cmd.mcp.description,
      },
      inputJsonSchema: zodToJsonSchemaNode(cmd.inputSchema),
    });
  }
  return out;
}

/** Optional text completion across `AI_WORKER` RPC with silent fallback so deterministic routes never 500. */
export async function runOptionalAiText(
  env: { AI_WORKER?: AiWorkerRpcContract },
  req: AiTextCompletionRequest,
): Promise<string> {
  if (!env.AI_WORKER) return '';
  try {
    const res = await env.AI_WORKER.runTextCompletion(req);
    return res.ok ? res.data.text.trim() : '';
  } catch {
    return '';
  }
}
