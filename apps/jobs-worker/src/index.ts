import { DurableObject, WorkflowEntrypoint } from 'cloudflare:workers'
import {
  handleTenantCacheTagDoRequest,
  type SqliteStorageLike,
} from '@open-mercato/cache-provider-cloudflare-kv/tag-coordinator'
import {
  resolveTenantD1Database,
  runWithCloudflareContext,
  type CloudflareD1Database,
  type CloudflareExecutionContext,
  type CloudflareMessageBatch,
  type OpenMercatoCloudflareEnv,
} from '@open-mercato/cloudflare-runtime'
import { QUEUE_DRIVER_CONTRACT_VERSION, type QueueDriverDisposition } from '@open-mercato/queue/driver'
import {
  dispatchCloudflareQueueBatch,
  type CloudflareQueueBatchHandler,
  type CloudflareQueueWireMessage,
} from '@open-mercato/queue-provider-cloudflare'
import { ingestInboundEmailToCrm, type ForwardableEmailMessage } from './email/inbound-email'
import { handleInboundConnectorWebhook } from './webhooks/inbound-connector-router'
import {
  runMarketingCampaignWorkflow,
  type CloudflareWorkflowStepRunner,
  type MarketingCampaignWorkflowPayload,
} from './workflows/marketing-campaign.workflow'

export { ingestInboundEmailToCrm, type ForwardableEmailMessage, type ParsedInboundEmailSummary } from './email/inbound-email'
export {
  runMarketingCampaignWorkflow,
  type CloudflareWorkflowStepRunner,
  type MarketingActionExecutor,
  type MarketingActionNode,
  type MarketingCampaignStepSpec,
  type MarketingCampaignWorkflowPayload,
  type MarketingCampaignWorkflowSummary,
} from './workflows/marketing-campaign.workflow'

export interface DurableObjectStateWithSql {
  readonly storage: {
    readonly sql: SqliteStorageLike
  }
}

export class TenantCacheTagDO extends DurableObject<OpenMercatoCloudflareEnv> {
  constructor(
    state: DurableObjectStateWithSql,
    env: OpenMercatoCloudflareEnv,
  ) {
    super(state, env)
  }

  override async fetch(request: Request): Promise<Response> {
    return handleTenantCacheTagDoRequest(request, this.ctx.storage.sql)
  }
}

export class MarketingCampaignWorkflow extends WorkflowEntrypoint<
  OpenMercatoCloudflareEnv,
  MarketingCampaignWorkflowPayload
> {
  override async run(
    event: { readonly payload: MarketingCampaignWorkflowPayload },
    step: CloudflareWorkflowStepRunner,
  ) {
    return runMarketingCampaignWorkflow(event.payload, step, async (action, context) => {
      if (this.env.CRM_QUEUE) {
        const wireMessage: CloudflareQueueWireMessage = {
          version: QUEUE_DRIVER_CONTRACT_VERSION,
          queueName: 'marketing_automation:execute_action',
          encoded: JSON.stringify({
            id: `${context.campaignId}:${context.recipientId}:${action.id}`,
            createdAt: new Date().toISOString(),
            payload: {
              ...context,
              action,
            },
          }),
        }
        await this.env.CRM_QUEUE.send(wireMessage, { contentType: 'json' })
      }
    })
  }
}

export interface ScheduledController {
  readonly cron: string
  readonly scheduledTime: number
}

const customQueueHandlers = new Map<string, CloudflareQueueBatchHandler>()

export function registerJobsWorkerQueueHandler(
  queueName: string,
  handler: CloudflareQueueBatchHandler,
): void {
  customQueueHandlers.set(queueName, handler)
}

async function sha256Hex(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value)
  const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', buf))
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('')
}

async function indexEdgeSearchTokens(
  db: CloudflareD1Database,
  params: {
    readonly entityType: string
    readonly entityId: string
    readonly tenantId: string | null
    readonly organizationId: string | null
    readonly changes: Record<string, unknown>
    readonly nowIso: string
  },
): Promise<void> {
  try {
    await db
      .prepare('DELETE FROM search_tokens WHERE entity_type = ? AND entity_id = ?')
      .bind(params.entityType, params.entityId)
      .run()
    const indexableFields = ['title', 'body', 'pipelineStage', 'status']
    for (const field of indexableFields) {
      const rawVal = params.changes[field]
      if (typeof rawVal !== 'string' || !rawVal.trim()) continue
      const tokens = Array.from(
        new Set(
          rawVal
            .toLowerCase()
            .split(/[^a-z0-9]+/)
            .filter((t) => t.length >= 2)
            .slice(0, 32),
        ),
      )
      for (const token of tokens) {
        const tokenHash = await sha256Hex(token)
        await db
          .prepare(
            `INSERT INTO search_tokens (id, entity_type, entity_id, organization_id, tenant_id, field, token_hash, token, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            crypto.randomUUID(),
            params.entityType,
            params.entityId,
            params.organizationId,
            params.tenantId,
            field,
            tokenHash,
            token,
            params.nowIso,
          )
          .run()
      }
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    if (!/no such table:\s*search_tokens/i.test(msg)) throw err
  }
}

export async function drainEdgeMutationOutbox(env: OpenMercatoCloudflareEnv): Promise<number> {
  if (!env.CRM_QUEUE) return 0
  const candidateDbs: CloudflareD1Database[] = []
  if (env.CRM_DB) candidateDbs.push(env.CRM_DB)
  if (env.CRM_EDGE_DIRECTORY) {
    try {
      const rows = await env.CRM_EDGE_DIRECTORY.prepare(
        `SELECT tenant_id FROM edge_tenant_databases WHERE tier = 'dedicated' AND status = 'active'`,
      ).all<{ tenant_id: string }>()
      for (const row of rows.results ?? []) {
        const route = await resolveTenantD1Database(row.tenant_id, env).catch(() => null)
        if (route?.db && !candidateDbs.includes(route.db)) candidateDbs.push(route.db)
      }
    } catch {
      // Directory table may not exist in minimal unit test harnesses
    }
  }

  let drained = 0
  for (const db of candidateDbs) {
    let outboxRows: Array<{ id: string; queue_name: string; payload_json: string }> = []
    try {
      const res = await db
        .prepare(
          'SELECT id, queue_name, payload_json FROM _om_edge_mutation_outbox ORDER BY created_at ASC LIMIT 50',
        )
        .all<{ id: string; queue_name: string; payload_json: string }>()
      outboxRows = res.results ?? []
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (/no such table:\s*_om_edge_mutation_outbox/i.test(msg)) continue
      throw err
    }

    for (const row of outboxRows) {
      await env.CRM_QUEUE.send(
        {
          version: QUEUE_DRIVER_CONTRACT_VERSION,
          queueName: row.queue_name,
          encoded: row.payload_json,
        },
        { contentType: 'json' },
      )
      await db.prepare('DELETE FROM _om_edge_mutation_outbox WHERE id = ?').bind(row.id).run()
      drained += 1
    }
  }
  return drained
}

function resolveActionType(mutationKind: string | undefined): string {
  if (!mutationKind) return 'update'
  if (mutationKind.endsWith('.created')) return 'create'
  if (mutationKind.endsWith('.deleted')) return 'delete'
  return 'update'
}

function buildActiveQueueHandlers(
  env?: OpenMercatoCloudflareEnv,
): Record<string, CloudflareQueueBatchHandler> {
  const defaultAckHandler = async (): Promise<QueueDriverDisposition> => 'ack'
  const persistAuditEvent = async (params: {
    id: string
    tenantId: string | null
    organizationId: string | null
    actorUserId: string | null
    commandId: string
    actionLabel: string
    actionType: string
    resourceKind: string | null
    resourceId: string | null
    changes: Record<string, unknown>
    sourceKey: string
    nowIso: string
  }): Promise<void> => {
    if (!env || (!env.CRM_DB && !env.CRM_EDGE_DIRECTORY)) return
    const route = await resolveTenantD1Database(params.tenantId, env)
    const changedFields = Object.keys(params.changes)
    await route.db
      .prepare(
        `INSERT OR IGNORE INTO action_logs (
           id, tenant_id, organization_id, actor_user_id, command_id, action_label, action_type,
           resource_kind, resource_id, execution_state, snapshot_after, changes_json,
           changed_fields, primary_changed_field, source_key, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'done', ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        params.id,
        params.tenantId,
        params.organizationId,
        params.actorUserId,
        params.commandId,
        params.actionLabel,
        params.actionType,
        params.resourceKind,
        params.resourceId,
        JSON.stringify(params.changes),
        JSON.stringify(params.changes),
        JSON.stringify(changedFields),
        changedFields[0] ?? null,
        params.sourceKey,
        params.nowIso,
        params.nowIso,
      )
      .run()
  }

  const edgeSideEffectsHandler: CloudflareQueueBatchHandler = async (encoded) => {
    if (!env || (!env.CRM_DB && !env.CRM_EDGE_DIRECTORY)) return 'ack'
    try {
      const envelope = JSON.parse(encoded) as {
        id?: string
        payload?: {
          mutationKind?: string
          resourceKind?: string
          resourceId?: string
          tenantId?: string | null
          organizationId?: string | null
          actorUserId?: string
          occurredAt?: string
          changes?: Record<string, unknown>
        }
      }
      const p = envelope?.payload
      if (!p) return 'ack'
      const route = await resolveTenantD1Database(p.tenantId ?? null, env)
      const nowIso = p.occurredAt ?? new Date().toISOString()
      const logId = envelope.id || crypto.randomUUID()
      const changes = p.changes ?? {}
      await persistAuditEvent({
        id: logId,
        tenantId: p.tenantId ?? null,
        organizationId: p.organizationId ?? null,
        actorUserId: p.actorUserId ?? null,
        commandId: p.mutationKind ?? 'edge.mutation',
        actionLabel: p.mutationKind ?? 'edge.mutation',
        actionType: resolveActionType(p.mutationKind),
        resourceKind: p.resourceKind ?? null,
        resourceId: p.resourceId ?? null,
        changes,
        sourceKey: 'edge-fast-path',
        nowIso,
      })
      if (p.resourceKind && p.resourceId) {
        await indexEdgeSearchTokens(route.db, {
          entityType: p.resourceKind,
          entityId: p.resourceId,
          tenantId: p.tenantId ?? null,
          organizationId: p.organizationId ?? null,
          changes,
          nowIso,
        })
      }
    } catch {
      return 'retry'
    }
    return 'ack'
  }

  const createInboundAuditHandler = (sourceKey: string): CloudflareQueueBatchHandler => async (encoded) => {
    if (!env || (!env.CRM_DB && !env.CRM_EDGE_DIRECTORY)) return 'ack'
    try {
      const envelope = JSON.parse(encoded) as { id?: string; createdAt?: string; payload?: Record<string, unknown> }
      const p = envelope?.payload ?? {}
      await persistAuditEvent({
        id: envelope?.id || crypto.randomUUID(),
        tenantId: typeof p.tenantId === 'string' ? p.tenantId : null,
        organizationId: null,
        actorUserId: null,
        commandId: sourceKey,
        actionLabel: sourceKey,
        actionType: 'create',
        resourceKind: sourceKey,
        resourceId: typeof p.deliveryId === 'string' ? p.deliveryId : typeof p.messageId === 'string' ? p.messageId : null,
        changes: p,
        sourceKey,
        nowIso: envelope?.createdAt ?? new Date().toISOString(),
      })
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (!/no such table:\s*action_logs/i.test(msg)) return 'retry'
    }
    return 'ack'
  }

  const handlers: Record<string, CloudflareQueueBatchHandler> = {
    'inbox_ops:inbound_email': createInboundAuditHandler('inbox_ops:inbound_email'),
    'marketing_automation:execute_action': defaultAckHandler,
    'scheduler:tick': defaultAckHandler,
    'webhooks:deliver': defaultAckHandler,
    'webhooks:inbound:stripe': createInboundAuditHandler('webhooks:inbound:stripe'),
    'webhooks:inbound:shopify': createInboundAuditHandler('webhooks:inbound:shopify'),
    'webhooks:inbound:ms365': createInboundAuditHandler('webhooks:inbound:ms365'),
    'edge_mutation:side_effects': edgeSideEffectsHandler,
    'search:index_record': async (encoded) => {
      if (!env || (!env.CRM_DB && !env.CRM_EDGE_DIRECTORY)) return 'ack'
      try {
        const envelope = JSON.parse(encoded) as { payload?: Record<string, unknown> }
        const p = envelope?.payload ?? {}
        if (typeof p.entityType === 'string' && typeof p.entityId === 'string') {
          const tenantId = typeof p.tenantId === 'string' ? p.tenantId : null
          const route = await resolveTenantD1Database(tenantId, env)
          await indexEdgeSearchTokens(route.db, {
            entityType: p.entityType,
            entityId: p.entityId,
            tenantId,
            organizationId: typeof p.organizationId === 'string' ? p.organizationId : null,
            changes: (p.changes as Record<string, unknown>) ?? p,
            nowIso: new Date().toISOString(),
          })
        }
      } catch {
        return 'retry'
      }
      return 'ack'
    },
    'data_sync:batch': defaultAckHandler,
  }
  for (const [name, fn] of customQueueHandlers.entries()) {
    handlers[name] = fn
  }
  return handlers
}

export const jobsWorker = {
  async fetch(
    request: Request,
    env: OpenMercatoCloudflareEnv,
    ctx: CloudflareExecutionContext,
  ): Promise<Response> {
    return runWithCloudflareContext({ env, ctx }, async () => {
      const url = new URL(request.url)
      if (url.pathname === '/health') {
        return Response.json({
          status: 'ok',
          worker: 'mercato-jobs',
          database: env.CRM_DB ? 'cloudflare-d1' : 'unconfigured',
        })
      }
      if (url.pathname.startsWith('/webhooks/')) {
        return handleInboundConnectorWebhook(request, env)
      }
      return Response.json({ error: 'Not Found' }, { status: 404 })
    })
  },

  async queue(
    batch: CloudflareMessageBatch<CloudflareQueueWireMessage>,
    env: OpenMercatoCloudflareEnv,
    ctx: CloudflareExecutionContext,
  ): Promise<void> {
    await runWithCloudflareContext({ env, ctx }, async () => {
      await dispatchCloudflareQueueBatch(batch, {
        handlers: buildActiveQueueHandlers(env),
        defaultHandler: async () => 'ack',
        d1: env.CRM_DB,
      })
    })
  },

  async scheduled(
    controller: ScheduledController,
    env: OpenMercatoCloudflareEnv,
    ctx: CloudflareExecutionContext,
  ): Promise<void> {
    await runWithCloudflareContext({ env, ctx }, async () => {
      await drainEdgeMutationOutbox(env)
      if (env.CRM_QUEUE) {
        const tickEnvelope: CloudflareQueueWireMessage = {
          version: QUEUE_DRIVER_CONTRACT_VERSION,
          queueName: 'scheduler:tick',
          encoded: JSON.stringify({
            id: `cron:${controller.scheduledTime}`,
            createdAt: new Date(controller.scheduledTime).toISOString(),
            payload: { cron: controller.cron, scheduledTime: controller.scheduledTime },
          }),
        }
        await env.CRM_QUEUE.send(tickEnvelope, { contentType: 'json' })
      }
    })
  },

  async email(
    message: ForwardableEmailMessage,
    env: OpenMercatoCloudflareEnv,
    ctx: CloudflareExecutionContext,
  ): Promise<void> {
    await runWithCloudflareContext({ env, ctx }, async () => {
      await ingestInboundEmailToCrm(message, env)
    })
  },
}

export default jobsWorker
