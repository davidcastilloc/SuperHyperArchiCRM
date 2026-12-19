import { McpServer } from '@modelcontextprotocol/server';
import type { ShacD1Database } from '@shac/db-d1';
import {
  AppError,
  type CommandSpec,
  type ProfileLoader,
} from '@shac/kernel';
import { z } from 'zod';
import { AUDIT_CHAIN_STREAMS, verifyAuditChainStream } from './audit-chain-routes.js';
import {
  ALL_COMMANDS,
  authenticateWorkerActor,
  executeCommand,
  hasExplicitAuthHeader,
  hasPermission,
  resolveWorkerActor,
  type WorkerEnv,
} from './command-registry.js';
import { registerMcpQaTools } from './mcp-qa-tools.js';
import { zod3ToStandardSchema } from './mcp-schema.js';

function mcpErrorResult(err: unknown, fallbackMessage: string) {
  const appErr = err instanceof AppError ? err : new AppError('INTERNAL_ERROR', 500, fallbackMessage);
  return {
    isError: true,
    content: [
      {
        type: 'text' as const,
        text: JSON.stringify({
          error: { code: appErr.code, status: appErr.status, message: appErr.message },
        }),
      },
    ],
  };
}

function mcpSuccessResult(result: unknown) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(result) }],
    structuredContent: result as Record<string, unknown>,
  };
}

const PROPOSAL_ONLY_BLOCKED_COMMANDS = new Set(['automation.proposals.decide']);

async function createProposalFromMcp(
  cmd: CommandSpec<z.ZodTypeAny, unknown, ShacD1Database>,
  env: WorkerEnv,
  rawHeaders: Headers,
  profileLoader: ProfileLoader,
  args: Record<string, unknown>,
) {
  if (PROPOSAL_ONLY_BLOCKED_COMMANDS.has(cmd.id)) {
    throw new AppError(
      'FORBIDDEN',
      403,
      `Command '${cmd.id}' cannot be queued or executed in proposal_only mode; a human must review proposals in /automation.`,
    );
  }
  const auth = await authenticateWorkerActor(env, rawHeaders, profileLoader, cmd.moduleId, cmd.requiredPermission);
  const parsed = cmd.inputSchema.safeParse(args);
  if (!parsed.success) {
    throw new AppError('VALIDATION_ERROR', 400, 'Invalid command input', parsed.error.flatten());
  }
  const proposalId = `prop_mcp_${crypto.randomUUID()}`;
  const nowSec = Math.floor(Date.now() / 1000);
  const diffJson = JSON.stringify(parsed.data);
  await env.DB.prepare(
    `INSERT INTO kernel_ai_proposals (
       id, tenant_id, org_id, owner_user_id, agent_id, model_id,
       target_command_id, proposed_diff_json, confidence_bps, disposition, created_at, updated_at
     ) VALUES (?1, ?2, ?3, ?4, 'mcp_external', 'mcp-proposal-only', ?5, ?6, 9000, 'PENDING', ?7, ?7)`,
  )
    .bind(proposalId, auth.actor.tenantId, auth.actor.orgId, auth.actor.id, cmd.id, diffJson, nowSec)
    .run();

  return {
    status: 'REQUIRES_HUMAN_APPROVAL',
    proposalId,
    riskLevel: 'YELLOW',
    targetCommandId: cmd.id,
    proposedDiff: parsed.data,
    humanActionRequired: 'A human staff member must approve or reject this proposal in /automation. Do not attempt to approve it via MCP.',
  };
}

/** Builds a stateless MCP server scoped by active modules, actor RBAC, and proposalOnly mode. */
export async function buildMcpServerForRequest(
  env: WorkerEnv,
  rawHeaders: Headers,
  profileLoader: ProfileLoader,
  requestId: string,
): Promise<McpServer> {
  const profile = await profileLoader.load(env.CONFIG_KV);
  const actor = hasExplicitAuthHeader(rawHeaders)
    ? await resolveWorkerActor(env, rawHeaders, profile)
    : null;
  const headerProposalOnly = rawHeaders.get('X-SHAC-Proposal-Only')?.trim().toLowerCase() === 'true';
  const isProposalOnly = headerProposalOnly || (actor?.perms.includes('mcp.proposal_only') ?? false);

  const server = new McpServer({ name: 'shac-node-worker', version: '0.1.0' });

  for (const cmd of ALL_COMMANDS) {
    if (!cmd.mcp.expose) continue;
    if (isProposalOnly && PROPOSAL_ONLY_BLOCKED_COMMANDS.has(cmd.id)) continue;
    const moduleEnabled =
      profile.activeModules.includes(cmd.moduleId) ||
      (cmd.id === 'automation.proposals.decide' && profile.entitlements.aiCopilotEnabled);
    if (!moduleEnabled) continue;
    if (actor && !hasPermission(actor.perms, cmd.requiredPermission)) continue;

    const isWriteCommand = !cmd.mcp.readOnlyHint && cmd.method.toUpperCase() !== 'GET';
    server.registerTool(
      cmd.id,
      {
        title: cmd.id,
        description: cmd.mcp.description ?? cmd.summary,
        inputSchema: zod3ToStandardSchema(cmd.inputSchema),
        annotations: {
          readOnlyHint: cmd.mcp.readOnlyHint,
          destructiveHint: cmd.mcp.destructiveHint,
          idempotentHint: cmd.mcp.idempotentHint,
        },
      },
      async (args: Record<string, unknown>) => {
        try {
          if (isProposalOnly && isWriteCommand) {
            const proposed = await createProposalFromMcp(
              cmd as CommandSpec<z.ZodTypeAny, unknown, ShacD1Database>,
              env,
              rawHeaders,
              profileLoader,
              args ?? {},
            );
            return mcpSuccessResult(proposed);
          }
          const result = await executeCommand(
            cmd as CommandSpec<z.ZodTypeAny, unknown, ShacD1Database>,
            env,
            rawHeaders,
            args ?? {},
            profileLoader,
            requestId,
          );
          return mcpSuccessResult(result);
        } catch (err) {
          return mcpErrorResult(err, 'Unexpected MCP tool error');
        }
      },
    );
  }

  if (profile.activeModules.includes('iam') && (!actor || hasPermission(actor.perms, 'iam.orgs.read'))) {
    const verifyAuditInputSchema = z.object({
      streamKey: z.enum(AUDIT_CHAIN_STREAMS),
      limit: z.number().int().min(1).max(500).default(500),
    });
    server.registerTool(
      'audit_verify_hash_chain',
      {
        title: 'audit_verify_hash_chain',
        description:
          'Verify SHA-256 hash-chain integrity of immutable_audit_chain_ledger for a regulated stream.',
        inputSchema: zod3ToStandardSchema(verifyAuditInputSchema),
        annotations: { readOnlyHint: true, idempotentHint: true },
      },
      async (args: Record<string, unknown>) => {
        try {
          const auth = await authenticateWorkerActor(env, rawHeaders, profileLoader, 'iam', 'iam.orgs.read');
          const parsed = verifyAuditInputSchema.parse(args ?? {});
          const result = await verifyAuditChainStream(env.DB, auth.actor.orgId, parsed.streamKey, parsed.limit);
          return mcpSuccessResult(result);
        } catch (err) {
          return mcpErrorResult(err, 'Unexpected MCP audit verify error');
        }
      },
    );
  }

  registerMcpQaTools(server, env, rawHeaders, profileLoader, profile, actor, {
    ok: mcpSuccessResult,
    err: mcpErrorResult,
  });

  return server;
}
