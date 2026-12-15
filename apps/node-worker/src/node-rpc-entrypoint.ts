import { createD1Client, type ShacD1Database } from '@shac/db-d1';
import {
  AppError,
  createProfileLoader,
  enforceModuleGate,
  type AiRpcResponse,
  type ExecutionContext,
  type NodeGreenCommandRequest,
  type NodeWorkerRpcContract,
} from '@shac/kernel';
import { WorkerEntrypoint } from 'cloudflare:workers';
import { ALL_COMMANDS, hasPermission, type WorkerEnv } from './command-registry.js';
import { queryPublicStockByProductIds } from './env.js';

/** Service Binding RPC entrypoint exposed by `shac-node-worker` for `shac-ai-worker`. */
export class NodeWorkerCommandEntrypoint extends WorkerEntrypoint<WorkerEnv> implements NodeWorkerRpcContract {
  private readonly profileLoader = createProfileLoader(0);

  async executeStaffGreenCommand(req: NodeGreenCommandRequest): Promise<AiRpcResponse> {
    try {
      const cmd = ALL_COMMANDS.find((c) => c.id === req.commandId);
      if (!cmd) {
        return { ok: false, status: 404, code: 'NOT_FOUND', message: `Unknown command: ${req.commandId}` };
      }
      if (!cmd.mcp?.expose || cmd.mcp.readOnlyHint !== true) {
        return {
          ok: false,
          status: 403,
          code: 'FORBIDDEN',
          message: `Only GREEN readOnlyHint commands can run directly via RPC (${cmd.id})`,
        };
      }
      const profile = await this.profileLoader.load(this.env.CONFIG_KV);
      enforceModuleGate(profile, cmd.moduleId);
      if (!hasPermission(req.actor.perms, cmd.requiredPermission)) {
        return { ok: false, status: 403, code: 'FORBIDDEN', message: `Missing required permission: ${cmd.requiredPermission}` };
      }
      const parsed = cmd.inputSchema.safeParse(req.args);
      if (!parsed.success) {
        return { ok: false, status: 400, code: 'VALIDATION_ERROR', message: 'Invalid command input', details: parsed.error.flatten() };
      }
      const ctx: ExecutionContext<ShacD1Database> = {
        tenantId: req.actor.tenantId,
        orgId: req.actor.orgId,
        orgPath: req.actor.orgPath,
        actor: {
          id: req.actor.id,
          type: req.actor.type === 'delegated_staff' ? 'delegated_staff' : req.actor.type === 'api_key' ? 'api_key' : req.actor.type === 'system' ? 'system' : 'staff',
          perms: [...req.actor.perms],
          ...(req.actor.delegatedById ? { delegatedById: req.actor.delegatedById } : {}),
        },
        profile,
        db: createD1Client(this.env.DB),
        sessionKv: this.env.SESSION_KV,
        configKv: this.env.CONFIG_KV,
        branchDo: {
          getByBranchKey: (key: string) => this.env.BRANCH_DO.get(this.env.BRANCH_DO.idFromName(key)),
        },
        requestId: req.requestId ?? crypto.randomUUID(),
      };
      const data = await cmd.handler(ctx, parsed.data);
      return { ok: true, status: 200, data };
    } catch (err) {
      if (err instanceof AppError) {
        return { ok: false, status: err.status, code: err.code, message: err.message, ...(err.details !== undefined ? { details: err.details } : {}) };
      }
      return { ok: false, status: 500, code: 'INTERNAL_ERROR', message: err instanceof Error ? err.message : 'Node worker RPC failed' };
    }
  }

  async queryPublicStock(req: {
    readonly tenantId: string;
    readonly orgId: string;
    readonly productIds: readonly string[];
  }): Promise<Record<string, number>> {
    return queryPublicStockByProductIds(this.env, req.tenantId, req.orgId, req.productIds);
  }
}
