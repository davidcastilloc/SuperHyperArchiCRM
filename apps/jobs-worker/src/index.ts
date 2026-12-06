import { DurableObject, WorkflowEntrypoint } from 'cloudflare:workers'
import {
  handleTenantCacheTagDoRequest,
  type SqliteStorageLike,
} from '@open-mercato/cache-provider-cloudflare-kv/tag-coordinator'
import {
  resolveTenantD1Database,
  runWithCloudflareContext,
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

function buildActiveQueueHandlers(
  env?: OpenMercatoCloudflareEnv,
): Record<string, CloudflareQueueBatchHandler> {
  const defaultAckHandler = async (): Promise<QueueDriverDisposition> => 'ack'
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
      await route.db
        .prepare(
          `INSERT OR IGNORE INTO action_logs (
             id, tenant_id, organization_id, actor_user_id, command_id, action_label,
             resource_kind, resource_id, execution_state, changes_json, source_key, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'done', ?, 'edge-fast-path', ?, ?)`,
        )
        .bind(
          logId,
          p.tenantId ?? null,
          p.organizationId ?? null,
          p.actorUserId ?? null,
          p.mutationKind ?? 'edge.mutation',
          p.mutationKind ?? 'edge.mutation',
          p.resourceKind ?? null,
          p.resourceId ?? null,
          JSON.stringify(p.changes ?? {}),
          nowIso,
          nowIso,
        )
        .run()
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (!/no such table:\s*action_logs/i.test(msg)) {
        return 'retry'
      }
    }
    return 'ack'
  }
  const handlers: Record<string, CloudflareQueueBatchHandler> = {
    'inbox_ops:inbound_email': defaultAckHandler,
    'marketing_automation:execute_action': defaultAckHandler,
    'scheduler:tick': defaultAckHandler,
    'webhooks:deliver': defaultAckHandler,
    'webhooks:inbound:stripe': defaultAckHandler,
    'webhooks:inbound:shopify': defaultAckHandler,
    'webhooks:inbound:ms365': defaultAckHandler,
    'edge_mutation:side_effects': edgeSideEffectsHandler,
    'search:index_record': defaultAckHandler,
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
