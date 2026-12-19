import type { McpServer } from '@modelcontextprotocol/server';
import {
  studioBlueprintKvKey,
  type AuthenticatedActor,
  type ProfileLoader,
  type TenantMarketProfile,
} from '@shac/kernel';
import { z } from 'zod';
import { authenticateWorkerActor, hasPermission, type WorkerEnv } from './command-registry.js';
import { zod3ToStandardSchema } from './mcp-schema.js';
import { loadTenantStudioDoc } from './studio-blueprint-routes.js';

type ResultFn = {
  ok: (data: unknown) => { content: Array<{ type: 'text'; text: string }>; structuredContent: Record<string, unknown> };
  err: (e: unknown, msg: string) => { isError: boolean; content: Array<{ type: 'text'; text: string }> };
};

/** Registers read-only QA & Automation visibility MCP tools within Worker budget. */
export function registerMcpQaTools(
  server: McpServer,
  env: WorkerEnv,
  rawHeaders: Headers,
  profileLoader: ProfileLoader,
  profile: TenantMarketProfile,
  actor: AuthenticatedActor | null,
  res: ResultFn,
): void {
  const canAutomation =
    (profile.activeModules.includes('automation') || profile.entitlements.aiCopilotEnabled) &&
    (!actor || hasPermission(actor.perms, 'core.read'));

  if (canAutomation) {
    const proposalsListSchema = z.object({
      disposition: z.enum(['PENDING', 'APPROVED', 'REJECTED', 'ALL']).default('PENDING'),
      limit: z.number().int().min(1).max(100).default(25),
    });
    server.registerTool(
      'automation.proposals.list',
      {
        title: 'automation.proposals.list',
        description: 'List AI/MCP Proposal Cards in kernel_ai_proposals scoped by tenant and org.',
        inputSchema: zod3ToStandardSchema(proposalsListSchema),
        annotations: { readOnlyHint: true, idempotentHint: true },
      },
      async (args: Record<string, unknown>) => {
        try {
          const auth = await authenticateWorkerActor(env, rawHeaders, profileLoader, 'core', 'core.read');
          const parsed = proposalsListSchema.parse(args ?? {});
          const whereDisp = parsed.disposition === 'ALL' ? '' : ' AND disposition = ?3';
          const stmt = env.DB.prepare(
            `SELECT id, agent_id, model_id, target_command_id, confidence_bps, disposition, created_at, updated_at
             FROM kernel_ai_proposals
             WHERE tenant_id = ?1 AND org_id = ?2${whereDisp}
             ORDER BY created_at DESC LIMIT ${parsed.limit}`,
          );
          const rows = parsed.disposition === 'ALL'
            ? await stmt.bind(auth.actor.tenantId, auth.actor.orgId).all()
            : await stmt.bind(auth.actor.tenantId, auth.actor.orgId, parsed.disposition).all();
          return res.ok({ items: rows.results ?? [] });
        } catch (err) {
          return res.err(err, 'Unexpected automation.proposals.list error');
        }
      },
    );
  }

  if (!actor || hasPermission(actor.perms, 'core.read')) {
    const qaInvariantsSchema = z.object({});
    server.registerTool(
      'system.qa.invariants',
      {
        title: 'system.qa.invariants',
        description: 'Read-only E2E QA invariant check: FX rates, active stock/products, Studio publishedRevision, and pending proposals.',
        inputSchema: zod3ToStandardSchema(qaInvariantsSchema),
        annotations: { readOnlyHint: true, idempotentHint: true },
      },
      async () => {
        try {
          const auth = await authenticateWorkerActor(env, rawHeaders, profileLoader, 'core', 'core.read');
          const [fxRow, prodRow, propRow, studioDoc] = await Promise.all([
            env.DB.prepare(
              `SELECT from_currency, to_currency, rate_micros, effective_at
               FROM cat_exchange_rates WHERE tenant_id = ?1 ORDER BY effective_at DESC LIMIT 1`,
            ).bind(auth.actor.tenantId).first(),
            env.DB.prepare(
              `SELECT COUNT(*) AS active_products FROM cat_products WHERE tenant_id = ?1 AND deleted_at IS NULL`,
            ).bind(auth.actor.tenantId).first<{ active_products: number }>(),
            env.DB.prepare(
              `SELECT COUNT(*) AS pending_proposals FROM kernel_ai_proposals WHERE tenant_id = ?1 AND org_id = ?2 AND disposition = 'PENDING'`,
            ).bind(auth.actor.tenantId, auth.actor.orgId).first<{ pending_proposals: number }>(),
            loadTenantStudioDoc(env.CONFIG_KV, auth.actor.tenantId),
          ]);
          return res.ok({
            tenantId: auth.actor.tenantId,
            orgId: auth.actor.orgId,
            editionPreset: profile.editionPreset,
            studioKvKey: studioBlueprintKvKey(auth.actor.tenantId),
            publishedRevision: studioDoc.current
              ? { version: studioDoc.current.version, revisionId: studioDoc.current.revisionId, publishedAt: studioDoc.current.publishedAt }
              : null,
            latestFxRate: fxRow ?? null,
            activeProductsCount: Number(prodRow?.active_products ?? 0),
            pendingProposalsCount: Number(propRow?.pending_proposals ?? 0),
          });
        } catch (err) {
          return res.err(err, 'Unexpected system.qa.invariants error');
        }
      },
    );
  }
}
