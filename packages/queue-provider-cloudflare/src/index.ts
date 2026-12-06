import {
  getCloudflareContextOrNull,
  getCloudflareContextOrThrow,
  type CloudflareD1Database,
  type CloudflareMessageBatch,
  type CloudflareQueue,
  type CloudflareQueueMessage,
} from '@open-mercato/cloudflare-runtime'
import {
  D1_QUEUE_JOBS_INDEX_DDL,
  D1_QUEUE_JOBS_TABLE_DDL,
  createCloudflareD1Queue,
  ensureD1QueueJobsSchema,
  recordD1QueueJobOutcome,
  registerCloudflareDefaultAsyncQueueProvider,
} from './d1-queue'
import {
  QUEUE_DRIVER_CONTRACT_VERSION,
  QueueDriverError,
  defineQueueDriver,
  type QueueDriverDisposition,
  type QueuePreparedRoute,
} from '@open-mercato/queue/driver'
import { z } from 'zod'

export const CLOUDFLARE_QUEUE_MAX_PAYLOAD_BYTES = 128 * 1024
export const CLOUDFLARE_QUEUE_MAX_DELAY_SECONDS = 43_200
export const CLOUDFLARE_QUEUE_MAX_DELAY_MS = CLOUDFLARE_QUEUE_MAX_DELAY_SECONDS * 1_000

const routeSettingsSchema = z
  .object({
    bindingName: z
      .string()
      .regex(/^[A-Za-z_][A-Za-z0-9_]{0,63}$/)
      .default('CRM_QUEUE'),
    deadLetterQueue: z
      .string()
      .regex(/^[a-zA-Z0-9_-]{1,63}$/)
      .default('crm-dlq'),
  })
  .strict()

export type CloudflareQueueRouteSettings = z.output<typeof routeSettingsSchema> & {
  readonly logicalQueueName: string
}

export type CloudflareQueueWireMessage = {
  readonly version: typeof QUEUE_DRIVER_CONTRACT_VERSION
  readonly queueName: string
  readonly encoded: string
}

export type CloudflareQueueBatchHandler = (
  encoded: string,
  attempt: number,
  message: CloudflareQueueMessage<CloudflareQueueWireMessage>,
) => Promise<QueueDriverDisposition>

export type DispatchCloudflareQueueBatchOptions = {
  readonly handlers: Readonly<Record<string, CloudflareQueueBatchHandler>>
  readonly defaultHandler?: CloudflareQueueBatchHandler
  readonly d1?: CloudflareD1Database
  readonly baseRetryDelaySeconds?: number
  readonly maxRetryDelaySeconds?: number
  readonly onQuarantine?: (
    message: CloudflareQueueMessage<CloudflareQueueWireMessage>,
  ) => Promise<void>
}

export type DispatchCloudflareQueueBatchSummary = {
  readonly acked: number
  readonly retried: number
  readonly quarantined: number
}

function computeExponentialBackoffSeconds(
  attempts: number,
  baseSeconds: number,
  maxSeconds: number,
): number {
  const exponent = Math.max(0, Math.min(10, attempts - 1))
  const computed = baseSeconds * 2 ** exponent
  return Math.min(maxSeconds, Math.max(1, Math.floor(computed)))
}

export async function dispatchCloudflareQueueBatch(
  batch: CloudflareMessageBatch<CloudflareQueueWireMessage>,
  options: DispatchCloudflareQueueBatchOptions,
): Promise<DispatchCloudflareQueueBatchSummary> {
  const baseDelay = Math.max(1, options.baseRetryDelaySeconds ?? 2)
  const maxDelay = Math.min(
    CLOUDFLARE_QUEUE_MAX_DELAY_SECONDS,
    Math.max(baseDelay, options.maxRetryDelaySeconds ?? 300),
  )

  let acked = 0
  let retried = 0
  let quarantined = 0

  const contextEnv = getCloudflareContextOrNull()?.env
  const activeD1 =
    options.d1 ??
    (contextEnv?.CRM_DB && typeof (contextEnv.CRM_DB as CloudflareD1Database).prepare === 'function'
      ? (contextEnv.CRM_DB as CloudflareD1Database)
      : undefined)

  for (const message of batch.messages) {
    const wire = message.body
    if (
      !wire
      || wire.version !== QUEUE_DRIVER_CONTRACT_VERSION
      || typeof wire.queueName !== 'string'
      || typeof wire.encoded !== 'string'
    ) {
      if (options.onQuarantine) {
        await options.onQuarantine(message)
      }
      message.ack()
      quarantined += 1
      continue
    }

    const handler = options.handlers[wire.queueName] ?? options.defaultHandler
    if (!handler) {
      message.retry({ delaySeconds: baseDelay })
      retried += 1
      continue
    }

    const startedAtMs = Date.now()
    try {
      const disposition = await handler(wire.encoded, message.attempts, message)
      const finishedAtMs = Date.now()
      if (disposition === 'ack') {
        if (activeD1) {
          await recordD1QueueJobOutcome(activeD1, {
            queueName: wire.queueName,
            encoded: wire.encoded,
            outcome: 'completed',
            attempts: message.attempts,
            startedAtMs,
            finishedAtMs,
          })
        }
        message.ack()
        acked += 1
      } else if (disposition === 'quarantine') {
        if (activeD1) {
          await recordD1QueueJobOutcome(activeD1, {
            queueName: wire.queueName,
            encoded: wire.encoded,
            outcome: 'failed',
            attempts: message.attempts,
            startedAtMs,
            finishedAtMs,
            errorCode: 'quarantined',
            failedReason: 'Message quarantined by queue handler',
          })
        }
        if (options.onQuarantine) {
          await options.onQuarantine(message)
        }
        message.ack()
        quarantined += 1
      } else {
        if (activeD1) {
          await recordD1QueueJobOutcome(activeD1, {
            queueName: wire.queueName,
            encoded: wire.encoded,
            outcome: 'retrying',
            attempts: message.attempts,
            startedAtMs,
            finishedAtMs,
          })
        }
        message.retry({
          delaySeconds: computeExponentialBackoffSeconds(message.attempts, baseDelay, maxDelay),
        })
        retried += 1
      }
    } catch (err) {
      if (activeD1) {
        await recordD1QueueJobOutcome(activeD1, {
          queueName: wire.queueName,
          encoded: wire.encoded,
          outcome: message.attempts >= 3 ? 'failed' : 'retrying',
          attempts: message.attempts,
          startedAtMs,
          finishedAtMs: Date.now(),
          errorCode: 'handler_error',
          failedReason: err instanceof Error ? err.message : 'Queue handler threw',
        })
      }
      message.retry({
        delaySeconds: computeExponentialBackoffSeconds(message.attempts, baseDelay, maxDelay),
      })
      retried += 1
    }
  }

  return { acked, retried, quarantined }
}

function prepareCloudflareRoute(input: {
  queueName: string
  settings: unknown
}): QueuePreparedRoute<CloudflareQueueRouteSettings> {
  const trimmedQueueName = input.queueName.trim()
  if (!trimmedQueueName || !/^[a-zA-Z0-9:._-]{1,128}$/.test(trimmedQueueName)) {
    throw new QueueDriverError('invalid_route', { queueName: input.queueName })
  }

  const parsed = routeSettingsSchema.safeParse(input.settings ?? {})
  if (!parsed.success) {
    throw new QueueDriverError('invalid_route', { queueName: trimmedQueueName })
  }

  const resolvedSettings: CloudflareQueueRouteSettings = {
    ...parsed.data,
    logicalQueueName: trimmedQueueName,
  }

  return {
    settings: resolvedSettings,
    sourceIdentity: `cf-queue:${resolvedSettings.bindingName}:${trimmedQueueName}`,
    deadLetterIdentity: `cf-queue:${resolvedSettings.deadLetterQueue}:${trimmedQueueName}`,
    capabilities: {
      maxPayloadBytes: CLOUDFLARE_QUEUE_MAX_PAYLOAD_BYTES,
      maxDelayMs: CLOUDFLARE_QUEUE_MAX_DELAY_MS,
      leaseRenewal: false,
      abandonment: false,
      deadLetter: 'guaranteed',
      statusMetrics: ['waiting'],
    },
  }
}

export const queueDriver = defineQueueDriver<CloudflareQueueRouteSettings>({
  contractVersion: QUEUE_DRIVER_CONTRACT_VERSION,
  edition: 'oss',
  packageVersion: '0.11.0',
  prepareRoute: prepareCloudflareRoute,
  createDriver() {
    return {
      async publish(route, encoded, { delayMs, signal }) {
        if (signal.aborted) {
          throw new QueueDriverError('timeout', { queueName: route.settings.logicalQueueName })
        }
        const byteLength = Buffer.byteLength(encoded, 'utf8')
        if (byteLength > route.capabilities.maxPayloadBytes) {
          throw new QueueDriverError('payload_too_large', {
            queueName: route.settings.logicalQueueName,
          })
        }
        if (!Number.isFinite(delayMs) || delayMs < 0 || delayMs > route.capabilities.maxDelayMs) {
          throw new QueueDriverError('unsupported_delay', {
            queueName: route.settings.logicalQueueName,
          })
        }

        const { env } = getCloudflareContextOrThrow()
        const queueCandidate = env[route.settings.bindingName] as
          | CloudflareQueue<CloudflareQueueWireMessage>
          | undefined

        if (!queueCandidate || typeof queueCandidate.send !== 'function') {
          throw new QueueDriverError('unavailable', {
            queueName: route.settings.logicalQueueName,
          })
        }

        const delaySeconds = delayMs > 0 ? Math.ceil(delayMs / 1_000) : 0
        const wireMessage: CloudflareQueueWireMessage = {
          version: QUEUE_DRIVER_CONTRACT_VERSION,
          queueName: route.settings.logicalQueueName,
          encoded,
        }

        try {
          await queueCandidate.send(wireMessage, {
            contentType: 'json',
            ...(delaySeconds > 0 ? { delaySeconds } : {}),
          })
        } catch {
          throw new QueueDriverError('publish_uncertain', {
            queueName: route.settings.logicalQueueName,
          })
        }
      },
      async startConsumer() {
        return {
          close: async () => undefined,
          stopped: Promise.resolve(),
        }
      },
      async close() {
        return undefined
      },
    }
  },
})

export {
  D1_QUEUE_JOBS_INDEX_DDL,
  D1_QUEUE_JOBS_TABLE_DDL,
  createCloudflareD1Queue,
  ensureD1QueueJobsSchema,
  recordD1QueueJobOutcome,
  registerCloudflareDefaultAsyncQueueProvider,
}

export default queueDriver
