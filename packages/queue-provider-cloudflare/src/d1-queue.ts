import { randomUUID } from 'node:crypto'
import {
  getCloudflareContextOrNull,
  getCloudflareContextOrThrow,
  type CloudflareD1Database,
  type CloudflareQueue,
} from '@open-mercato/cloudflare-runtime'
import { QUEUE_DRIVER_CONTRACT_VERSION } from '@open-mercato/queue/driver'
import type {
  AsyncQueueOptions,
  EnqueueOptions,
  FailedJobSummary,
  InFlightJobSummary,
  JobHandler,
  ProcessOptions,
  ProcessResult,
  Queue,
  QueueJobScope,
  QueueProcessingStats,
  RecentJob,
} from '@open-mercato/queue'
import {
  CLOUDFLARE_QUEUE_MAX_DELAY_MS,
  CLOUDFLARE_QUEUE_MAX_PAYLOAD_BYTES,
  type CloudflareQueueWireMessage,
} from './index'

export const D1_QUEUE_JOBS_TABLE_DDL = `CREATE TABLE IF NOT EXISTS _om_cf_queue_jobs (
  id TEXT NOT NULL,
  queue_name TEXT NOT NULL,
  job_type TEXT,
  worker_id TEXT,
  state TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  tenant_id TEXT,
  organization_id TEXT,
  attempts_made INTEGER NOT NULL DEFAULT 0,
  error_code TEXT,
  failed_reason TEXT,
  created_at_ms INTEGER NOT NULL,
  delay_until_ms INTEGER,
  processed_on_ms INTEGER,
  finished_on_ms INTEGER,
  processing_ms INTEGER,
  PRIMARY KEY (queue_name, id)
);`

export const D1_QUEUE_JOBS_INDEX_DDL = `CREATE INDEX IF NOT EXISTS idx_om_cf_queue_jobs_state
  ON _om_cf_queue_jobs (queue_name, state, created_at_ms DESC);`

const initializedQueueDbs = new WeakSet<CloudflareD1Database>()

export async function ensureD1QueueJobsSchema(d1: CloudflareD1Database): Promise<void> {
  if (initializedQueueDbs.has(d1)) return
  await d1.prepare(D1_QUEUE_JOBS_TABLE_DDL).run()
  await d1.prepare(D1_QUEUE_JOBS_INDEX_DDL).run()
  initializedQueueDbs.add(d1)
}

function asObject(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function extractStringField(obj: Record<string, unknown> | null, keys: readonly string[]): string | null {
  if (!obj) return null
  for (const key of keys) {
    const val = obj[key]
    if (typeof val === 'string' && val.trim().length > 0) return val.trim()
  }
  const nestedScope = asObject(obj.scope)
  if (nestedScope) {
    for (const key of keys) {
      const val = nestedScope[key]
      if (typeof val === 'string' && val.trim().length > 0) return val.trim()
    }
  }
  return null
}

function resolveD1FromContext(bindingName = 'CRM_DB'): CloudflareD1Database | null {
  const ctx = getCloudflareContextOrNull()
  const candidate = ctx?.env?.[bindingName] as CloudflareD1Database | undefined
  return candidate && typeof candidate.prepare === 'function' ? candidate : null
}

export async function recordD1QueueJobOutcome(
  d1: CloudflareD1Database,
  input: {
    readonly queueName: string
    readonly encoded: string
    readonly outcome: 'completed' | 'failed' | 'retrying'
    readonly attempts: number
    readonly startedAtMs: number
    readonly finishedAtMs: number
    readonly errorCode?: string
    readonly failedReason?: string
  },
): Promise<void> {
  await ensureD1QueueJobsSchema(d1)
  let parsedEnvelope: Record<string, unknown> | null = null
  try {
    parsedEnvelope = asObject(JSON.parse(input.encoded))
  } catch {
    parsedEnvelope = null
  }
  const jobId =
    (typeof parsedEnvelope?.id === 'string' && parsedEnvelope.id.trim()) || `cf-${randomUUID()}`
  const payload = parsedEnvelope && 'payload' in parsedEnvelope ? parsedEnvelope.payload : parsedEnvelope
  const payloadObj = asObject(payload)
  const metaObj = asObject(parsedEnvelope?.metadata)
  const jobType =
    extractStringField(metaObj, ['jobType', 'type']) ??
    extractStringField(payloadObj, ['jobType', 'eventName', 'type'])
  const tenantId = extractStringField(payloadObj, ['tenantId', 'tenant_id'])
  const organizationId = extractStringField(payloadObj, ['organizationId', 'organization_id'])
  const createdAtMs =
    typeof parsedEnvelope?.createdAt === 'string'
      ? Date.parse(parsedEnvelope.createdAt) || input.startedAtMs
      : input.startedAtMs
  const processingMs = Math.max(0, input.finishedAtMs - input.startedAtMs)

  const targetState =
    input.outcome === 'completed'
      ? 'completed'
      : input.outcome === 'failed'
        ? 'failed'
        : 'waiting'

  await d1
    .prepare(
      `INSERT INTO _om_cf_queue_jobs (
         id, queue_name, job_type, state, payload_json, tenant_id, organization_id,
         attempts_made, error_code, failed_reason, created_at_ms, processed_on_ms, finished_on_ms, processing_ms
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(queue_name, id) DO UPDATE SET
         state = excluded.state,
         attempts_made = excluded.attempts_made,
         error_code = excluded.error_code,
         failed_reason = excluded.failed_reason,
         processed_on_ms = excluded.processed_on_ms,
         finished_on_ms = excluded.finished_on_ms,
         processing_ms = excluded.processing_ms`,
    )
    .bind(
      jobId,
      input.queueName,
      jobType,
      targetState,
      JSON.stringify(payload ?? {}),
      tenantId,
      organizationId,
      input.attempts,
      input.errorCode ?? null,
      input.failedReason ?? null,
      createdAtMs,
      input.startedAtMs,
      input.outcome === 'retrying' ? null : input.finishedAtMs,
      input.outcome === 'completed' ? processingMs : null,
    )
    .run()
}

export function createCloudflareD1Queue<T = unknown>(
  name: string,
  _options?: AsyncQueueOptions<T>,
  bindingNames: { readonly queueBinding?: string; readonly d1Binding?: string } = {},
): Queue<T> {
  const queueBinding = bindingNames.queueBinding ?? 'CRM_QUEUE'
  const d1Binding = bindingNames.d1Binding ?? 'CRM_DB'

  return {
    name,
    strategy: 'async',

    async enqueue(data: T, enqueueOptions?: EnqueueOptions): Promise<string> {
      const { env } = getCloudflareContextOrThrow()
      const jobId = enqueueOptions?.jobId?.trim() || randomUUID()
      const delayMs = Math.max(0, Math.min(CLOUDFLARE_QUEUE_MAX_DELAY_MS, enqueueOptions?.delayMs ?? 0))
      const now = Date.now()
      const payloadObj = asObject(data)
      const jobType =
        enqueueOptions?.jobType?.trim() ||
        extractStringField(payloadObj, ['jobType', 'eventName', 'type']) ||
        undefined
      const tenantId = extractStringField(payloadObj, ['tenantId', 'tenant_id'])
      const organizationId = extractStringField(payloadObj, ['organizationId', 'organization_id'])

      const envelope = {
        version: QUEUE_DRIVER_CONTRACT_VERSION,
        queueName: name,
        id: jobId,
        createdAt: new Date(now).toISOString(),
        payload: data,
        ...(jobType ? { metadata: { jobType } } : {}),
      }
      const encoded = JSON.stringify(envelope)
      if (Buffer.byteLength(encoded, 'utf8') > CLOUDFLARE_QUEUE_MAX_PAYLOAD_BYTES) {
        throw new Error(`Queue "${name}" payload exceeds 128 KiB Cloudflare Queues limit`)
      }

      const d1 = env[d1Binding] as CloudflareD1Database | undefined
      if (d1 && typeof d1.prepare === 'function') {
        await ensureD1QueueJobsSchema(d1)
        const initialState = delayMs > 0 ? 'delayed' : 'waiting'
        await d1
          .prepare(
            `INSERT INTO _om_cf_queue_jobs (
               id, queue_name, job_type, state, payload_json, tenant_id, organization_id,
               attempts_made, created_at_ms, delay_until_ms
             ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
             ON CONFLICT(queue_name, id) DO UPDATE SET
               payload_json = excluded.payload_json,
               state = CASE WHEN _om_cf_queue_jobs.state IN ('completed', 'failed') THEN excluded.state ELSE _om_cf_queue_jobs.state END`,
          )
          .bind(
            jobId,
            name,
            jobType ?? null,
            initialState,
            JSON.stringify(data ?? null),
            tenantId,
            organizationId,
            now,
            delayMs > 0 ? now + delayMs : null,
          )
          .run()
      }

      const cfQueue = env[queueBinding] as CloudflareQueue<CloudflareQueueWireMessage> | undefined
      if (cfQueue && typeof cfQueue.send === 'function') {
        const delaySeconds = delayMs > 0 ? Math.ceil(delayMs / 1000) : 0
        await cfQueue.send(
          {
            version: QUEUE_DRIVER_CONTRACT_VERSION,
            queueName: name,
            encoded,
          },
          {
            contentType: 'json',
            ...(delaySeconds > 0 ? { delaySeconds } : {}),
          },
        )
      }

      return jobId
    },

    async process(_handler: JobHandler<T>, _processOptions?: ProcessOptions): Promise<ProcessResult> {
      return { processed: -1, failed: 0 }
    },

    async clear(): Promise<{ removed: number }> {
      const d1 = resolveD1FromContext(d1Binding)
      if (!d1) return { removed: 0 }
      await ensureD1QueueJobsSchema(d1)
      const res = await d1
        .prepare(
          `DELETE FROM _om_cf_queue_jobs WHERE queue_name = ? AND state IN ('waiting', 'delayed')`,
        )
        .bind(name)
        .run()
      return { removed: Number(res.meta?.changes ?? 0) }
    },

    async removeQueuedJobsByScope(scope: QueueJobScope): Promise<{ removed: number }> {
      const d1 = resolveD1FromContext(d1Binding)
      if (!d1) return { removed: 0 }
      await ensureD1QueueJobsSchema(d1)
      const res = await d1
        .prepare(
          `DELETE FROM _om_cf_queue_jobs
           WHERE queue_name = ? AND state IN ('waiting', 'delayed') AND tenant_id = ?`,
        )
        .bind(name, scope.tenantId)
        .run()
      return { removed: Number(res.meta?.changes ?? 0) }
    },

    async close(): Promise<void> {},

    async getJobCounts() {
      const d1 = resolveD1FromContext(d1Binding)
      if (!d1) {
        return { waiting: 0, active: 0, completed: 0, failed: 0, delayed: 0 }
      }
      await ensureD1QueueJobsSchema(d1)
      const now = Date.now()
      const rows = await d1
        .prepare(
          `SELECT
             CASE WHEN state = 'delayed' AND delay_until_ms IS NOT NULL AND delay_until_ms <= ? THEN 'waiting' ELSE state END AS eff_state,
             COUNT(*) AS cnt
           FROM _om_cf_queue_jobs
           WHERE queue_name = ?
           GROUP BY 1`,
        )
        .bind(now, name)
        .all<{ eff_state: string; cnt: number }>()

      const counts = { waiting: 0, active: 0, completed: 0, failed: 0, delayed: 0 }
      for (const row of rows.results ?? []) {
        const n = Number(row.cnt ?? 0)
        if (row.eff_state === 'waiting') counts.waiting += n
        else if (row.eff_state === 'active') counts.active += n
        else if (row.eff_state === 'completed') counts.completed += n
        else if (row.eff_state === 'failed') counts.failed += n
        else if (row.eff_state === 'delayed') counts.delayed += n
      }
      return counts
    },

    async getFailedJobsSummary(
      limit: number,
      offset = 0,
      opts?: { type?: string },
    ): Promise<FailedJobSummary[]> {
      if (limit <= 0) return []
      const d1 = resolveD1FromContext(d1Binding)
      if (!d1) return []
      await ensureD1QueueJobsSchema(d1)
      const hasType = Boolean(opts?.type?.trim())
      const sql = hasType
        ? `SELECT id, job_type, worker_id, error_code, attempts_made, finished_on_ms
           FROM _om_cf_queue_jobs
           WHERE queue_name = ? AND state = 'failed' AND job_type = ?
           ORDER BY finished_on_ms DESC, created_at_ms DESC
           LIMIT ? OFFSET ?`
        : `SELECT id, job_type, worker_id, error_code, attempts_made, finished_on_ms
           FROM _om_cf_queue_jobs
           WHERE queue_name = ? AND state = 'failed'
           ORDER BY finished_on_ms DESC, created_at_ms DESC
           LIMIT ? OFFSET ?`
      const binds = hasType ? [name, opts!.type!.trim(), limit, offset] : [name, limit, offset]
      const res = await d1
        .prepare(sql)
        .bind(...binds)
        .all<{
          id: string
          job_type: string | null
          worker_id: string | null
          error_code: string | null
          attempts_made: number
          finished_on_ms: number | null
        }>()

      return (res.results ?? []).map((r) => ({
        id: r.id,
        queue: name,
        ...(r.job_type ? { type: r.job_type } : {}),
        ...(r.worker_id ? { workerId: r.worker_id } : {}),
        errorCode: r.error_code ?? 'handler_error',
        attemptsMade: Number(r.attempts_made ?? 1),
        ...(r.finished_on_ms ? { failedAt: Number(r.finished_on_ms) } : {}),
      }))
    },

    async getProcessingStats(opts?: {
      type?: string
      sampleSize?: number
    }): Promise<QueueProcessingStats> {
      const sampleCap = Math.max(1, Math.min(200, opts?.sampleSize ?? 50))
      const d1 = resolveD1FromContext(d1Binding)
      if (!d1) return { sampleSize: 0, fidelity: 'exact' }
      await ensureD1QueueJobsSchema(d1)
      const hasType = Boolean(opts?.type?.trim())
      const sql = hasType
        ? `SELECT created_at_ms, processed_on_ms, finished_on_ms, processing_ms
           FROM _om_cf_queue_jobs
           WHERE queue_name = ? AND state = 'completed' AND job_type = ?
           ORDER BY finished_on_ms DESC
           LIMIT ?`
        : `SELECT created_at_ms, processed_on_ms, finished_on_ms, processing_ms
           FROM _om_cf_queue_jobs
           WHERE queue_name = ? AND state = 'completed'
           ORDER BY finished_on_ms DESC
           LIMIT ?`
      const binds = hasType ? [name, opts!.type!.trim(), sampleCap] : [name, sampleCap]
      const res = await d1
        .prepare(sql)
        .bind(...binds)
        .all<{
          created_at_ms: number
          processed_on_ms: number | null
          finished_on_ms: number | null
          processing_ms: number | null
        }>()

      const rows = res.results ?? []
      if (rows.length === 0) {
        return { sampleSize: 0, fidelity: 'exact' }
      }

      const durations = rows.map((r) => Math.max(0, Number(r.processing_ms ?? 0)))
      const sorted = [...durations].sort((a, b) => a - b)
      const avg = durations.reduce((acc, v) => acc + v, 0) / durations.length
      const p95Idx = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))
      const waits = rows
        .filter((r) => r.processed_on_ms !== null)
        .map((r) => Math.max(0, Number(r.processed_on_ms!) - Number(r.created_at_ms)))
      const avgWait = waits.length > 0 ? waits.reduce((a, b) => a + b, 0) / waits.length : undefined
      const newestFinished = rows[0]?.finished_on_ms ? Number(rows[0].finished_on_ms) : undefined

      return {
        sampleSize: rows.length,
        lastProcessingMs: durations[0],
        avgProcessingMs: avg,
        p95ProcessingMs: sorted[p95Idx],
        ...(avgWait !== undefined ? { avgWaitMs: avgWait } : {}),
        ...(newestFinished !== undefined ? { lastCompletedAt: newestFinished } : {}),
        fidelity: 'exact',
      }
    },

    async getInFlightJobsSummary(opts: {
      state?: 'active' | 'waiting' | 'delayed'
      type?: string
      limit: number
    }): Promise<InFlightJobSummary[]> {
      if (opts.limit <= 0) return []
      const targetState = opts.state ?? 'active'
      const d1 = resolveD1FromContext(d1Binding)
      if (!d1) return []
      await ensureD1QueueJobsSchema(d1)
      const hasType = Boolean(opts.type?.trim())
      const sql = hasType
        ? `SELECT id, job_type, worker_id, created_at_ms, processed_on_ms, attempts_made
           FROM _om_cf_queue_jobs
           WHERE queue_name = ? AND state = ? AND job_type = ?
           ORDER BY created_at_ms ASC, rowid ASC
           LIMIT ?`
        : `SELECT id, job_type, worker_id, created_at_ms, processed_on_ms, attempts_made
           FROM _om_cf_queue_jobs
           WHERE queue_name = ? AND state = ?
           ORDER BY created_at_ms ASC, rowid ASC
           LIMIT ?`
      const binds = hasType
        ? [name, targetState, opts.type!.trim(), opts.limit]
        : [name, targetState, opts.limit]
      const res = await d1
        .prepare(sql)
        .bind(...binds)
        .all<{
          id: string
          job_type: string | null
          worker_id: string | null
          created_at_ms: number
          processed_on_ms: number | null
          attempts_made: number
        }>()

      const now = Date.now()
      return (res.results ?? []).map((r) => ({
        id: r.id,
        queue: name,
        ...(r.job_type ? { type: r.job_type } : {}),
        ...(r.worker_id ? { workerId: r.worker_id } : {}),
        state: targetState,
        enqueuedAt: Number(r.created_at_ms),
        ...(targetState === 'active' && r.processed_on_ms
          ? {
              startedAt: Number(r.processed_on_ms),
              runningMs: Math.max(0, now - Number(r.processed_on_ms)),
            }
          : {
              ageMs: Math.max(0, now - Number(r.created_at_ms)),
            }),
        attemptsMade: Number(r.attempts_made ?? 0),
      }))
    },

    async getRecentJobs(opts: {
      state?: 'waiting' | 'active' | 'completed' | 'failed' | 'delayed'
      type?: string
      id?: string
      limit: number
      offset?: number
    }): Promise<RecentJob[]> {
      if (opts.limit <= 0) return []
      const d1 = resolveD1FromContext(d1Binding)
      if (!d1) return []
      await ensureD1QueueJobsSchema(d1)

      const clauses = ['queue_name = ?']
      const binds: unknown[] = [name]
      if (opts.id?.trim()) {
        clauses.push('id = ?')
        binds.push(opts.id.trim())
      }
      if (opts.state) {
        clauses.push('state = ?')
        binds.push(opts.state)
      }
      if (opts.type?.trim()) {
        clauses.push('job_type = ?')
        binds.push(opts.type.trim())
      }
      binds.push(opts.limit, opts.offset ?? 0)

      const res = await d1
        .prepare(
          `SELECT id, state, job_type, attempts_made, created_at_ms, processed_on_ms, finished_on_ms, failed_reason, payload_json
           FROM _om_cf_queue_jobs
           WHERE ${clauses.join(' AND ')}
           ORDER BY created_at_ms DESC, rowid DESC
           LIMIT ? OFFSET ?`,
        )
        .bind(...binds)
        .all<{
          id: string
          state: string
          job_type: string | null
          attempts_made: number
          created_at_ms: number
          processed_on_ms: number | null
          finished_on_ms: number | null
          failed_reason: string | null
          payload_json: string
        }>()

      return (res.results ?? []).map((r) => {
        let parsed: unknown = null
        try {
          parsed = JSON.parse(r.payload_json)
        } catch {
          parsed = r.payload_json
        }
        return {
          id: r.id,
          queue: name,
          state: r.state,
          ...(r.job_type ? { type: r.job_type } : {}),
          attemptsMade: Number(r.attempts_made ?? 0),
          timestamp: Number(r.created_at_ms),
          ...(r.processed_on_ms ? { processedOn: Number(r.processed_on_ms) } : {}),
          ...(r.finished_on_ms ? { finishedOn: Number(r.finished_on_ms) } : {}),
          ...(r.failed_reason ? { failedReason: r.failed_reason } : {}),
          data: parsed,
        }
      })
    },
  }
}

const QUEUE_DRIVER_RUNTIME_HOST_SYMBOL = Symbol.for('@open-mercato/queue/driver-runtime/v1')

export function registerCloudflareDefaultAsyncQueueProvider(
  bindingNames: { readonly queueBinding?: string; readonly d1Binding?: string } = {},
): void {
  const scope = globalThis as Record<symbol, unknown>
  const host = (scope[QUEUE_DRIVER_RUNTIME_HOST_SYMBOL] ??= {
    defaultRegistrations: new Map(),
    defaultSettings: new Map(),
    defaultPromises: new Map(),
    resolvedDefault: new Map(),
  }) as {
    resolvedDefault: Map<string, unknown>
  }

  host.resolvedDefault.set('async', {
    driver: {
      contractVersion: QUEUE_DRIVER_CONTRACT_VERSION,
      edition: 'oss',
      strategy: 'async',
      packageVersion: '0.11.0',
      createQueue: <T = unknown>(queueName: string, options?: AsyncQueueOptions<T>) =>
        createCloudflareD1Queue<T>(queueName, options, bindingNames),
      probe: async () => undefined,
      resourceIdentity: async (queueName: string) =>
        `cf-d1-queue:${bindingNames.queueBinding ?? 'CRM_QUEUE'}:${queueName}`,
    },
  })
}
