import { createLocalAiWorkerRpc, type AiWorkerEnv, type WorkerLoaderBinding } from '@shac/ai-worker/testing';
import { createD1Client, type ShacD1Database } from '@shac/db-d1';
import {
  AppError,
  createProfileLoader,
  enforceModuleGate,
  type ExecutionContext,
  type NodeGreenCommandRequest,
  type NodeWorkerRpcContract,
} from '@shac/kernel';
import { ALL_COMMANDS, hasPermission, type WorkerEnv } from '../src/command-registry.js';
import { queryPublicStockByProductIds } from '../src/env.js';

/** Test-only in-process `NodeWorkerRpcContract` executing GREEN commands against the test D1/BRANCH_DO. */
export function createLocalNodeWorkerRpc(baseEnv: {
  readonly DB: D1Database;
  readonly CONFIG_KV: KVNamespace;
  readonly SESSION_KV: KVNamespace;
  readonly BRANCH_DO?: DurableObjectNamespace;
}): NodeWorkerRpcContract {
  const profileLoader = createProfileLoader(0);
  return {
    async executeStaffGreenCommand(req: NodeGreenCommandRequest) {
      try {
        const cmd = ALL_COMMANDS.find((c) => c.id === req.commandId);
        if (!cmd) return { ok: false, status: 404, code: 'NOT_FOUND', message: `Unknown command: ${req.commandId}` };
        if (!cmd.mcp?.expose || cmd.mcp.readOnlyHint !== true) {
          return { ok: false, status: 403, code: 'FORBIDDEN', message: `Only GREEN commands allowed (${cmd.id})` };
        }
        const profile = await profileLoader.load(baseEnv.CONFIG_KV);
        enforceModuleGate(profile, cmd.moduleId);
        if (!hasPermission(req.actor.perms, cmd.requiredPermission)) {
          return { ok: false, status: 403, code: 'FORBIDDEN', message: `Missing required permission: ${cmd.requiredPermission}` };
        }
        const parsed = cmd.inputSchema.safeParse(req.args);
        if (!parsed.success) return { ok: false, status: 400, code: 'VALIDATION_ERROR', message: 'Invalid command input', details: parsed.error.flatten() };
        const ctx: ExecutionContext<ShacD1Database> = {
          tenantId: req.actor.tenantId,
          orgId: req.actor.orgId,
          orgPath: req.actor.orgPath,
          actor: { id: req.actor.id, type: req.actor.type === 'delegated_staff' ? 'delegated_staff' : 'staff', perms: [...req.actor.perms] },
          profile,
          db: createD1Client(baseEnv.DB),
          sessionKv: baseEnv.SESSION_KV,
          configKv: baseEnv.CONFIG_KV,
          branchDo: {
            getByBranchKey: (key: string) => baseEnv.BRANCH_DO!.get(baseEnv.BRANCH_DO!.idFromName(key)),
          },
          requestId: req.requestId ?? 'test_rpc_req',
        };
        return { ok: true, status: 200, data: await cmd.handler(ctx, parsed.data) };
      } catch (err) {
        if (err instanceof AppError) return { ok: false, status: err.status, code: err.code, message: err.message, details: err.details };
        return { ok: false, status: 500, code: 'INTERNAL_ERROR', message: err instanceof Error ? err.message : 'RPC error' };
      }
    },
    queryPublicStock: (req) => queryPublicStockByProductIds(baseEnv, req.tenantId, req.orgId, req.productIds),
  };
}

/** Wraps a `WorkerEnv` with a configurable `createLocalAiWorkerRpc` shim for unit/HTTP integration tests. */
export function createTestAiWorkerEnv(
  baseEnv: WorkerEnv,
  aiOverrides: Partial<AiWorkerEnv> = {},
): WorkerEnv {
  const rawTestEnv = baseEnv as WorkerEnv & { LOADER?: WorkerLoaderBinding };
  const mergedAiEnv: AiWorkerEnv = {
    DB: baseEnv.DB,
    CONFIG_KV: baseEnv.CONFIG_KV,
    SESSION_KV: baseEnv.SESSION_KV,
    NODE_WORKER: createLocalNodeWorkerRpc(baseEnv),
    ...(rawTestEnv.LOADER ? { LOADER: rawTestEnv.LOADER } : {}),
    ...aiOverrides,
  };
  return {
    ...baseEnv,
    AI_WORKER: createLocalAiWorkerRpc(mergedAiEnv),
  };
}
