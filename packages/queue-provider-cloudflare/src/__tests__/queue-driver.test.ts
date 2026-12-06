import { DatabaseSync } from 'node:sqlite'
import {
  runWithCloudflareContext,
  type CloudflareD1Database,
  type CloudflareD1PreparedStatement,
  type CloudflareExecutionContext,
  type CloudflareMessageBatch,
  type CloudflareQueue,
  type CloudflareQueueSendOptions,
} from '@open-mercato/cloudflare-runtime'
import { createModuleQueue } from '@open-mercato/queue'
import { QueueDriverError } from '@open-mercato/queue/driver'
import {
  CLOUDFLARE_QUEUE_MAX_DELAY_MS,
  CLOUDFLARE_QUEUE_MAX_PAYLOAD_BYTES,
  createCloudflareD1Queue,
  dispatchCloudflareQueueBatch,
  queueDriver,
  registerCloudflareDefaultAsyncQueueProvider,
  type CloudflareQueueWireMessage,
} from '../index'

const noopCtx: CloudflareExecutionContext = {
  waitUntil: () => undefined,
  passThroughOnException: () => undefined,
}

describe('@open-mercato/queue-provider-cloudflare', () => {
  it('prepares qualified routes with Cloudflare Queues 128 KB and 12h limits', () => {
    const prepared = queueDriver.prepareRoute({
      queueName: 'inbox_ops:ingest',
      settings: { bindingName: 'CRM_QUEUE', deadLetterQueue: 'crm-dlq' },
    })

    expect(prepared.sourceIdentity).toBe('cf-queue:CRM_QUEUE:inbox_ops:ingest')
    expect(prepared.deadLetterIdentity).toBe('cf-queue:crm-dlq:inbox_ops:ingest')
    expect(prepared.capabilities.maxPayloadBytes).toBe(CLOUDFLARE_QUEUE_MAX_PAYLOAD_BYTES)
    expect(prepared.capabilities.maxDelayMs).toBe(CLOUDFLARE_QUEUE_MAX_DELAY_MS)
    expect(prepared.capabilities.deadLetter).toBe('guaranteed')
  })

  it('publishes envelopes to the Cloudflare Queue binding and enforces payload/delay limits', async () => {
    const sentMessages: Array<{ body: CloudflareQueueWireMessage; options?: CloudflareQueueSendOptions }> = []
    const mockQueue: CloudflareQueue<CloudflareQueueWireMessage> = {
      async send(body, options) {
        sentMessages.push({ body, options })
      },
      async sendBatch() {
        return undefined
      },
    }

    const route = queueDriver.prepareRoute({
      queueName: 'webhooks:deliver',
      settings: { bindingName: 'CRM_QUEUE', deadLetterQueue: 'crm-dlq' },
    })
    const runtime = await queueDriver.createDriver({
      routes: new Map([['webhooks:deliver', route]]),
      timeoutMs: 5_000,
      signal: new AbortController().signal,
    })

    await runWithCloudflareContext({ env: { CRM_QUEUE: mockQueue }, ctx: noopCtx }, async () => {
      await runtime.publish(route, '{"id":"job-1","payload":{"hello":true}}', {
        delayMs: 2_500,
        signal: new AbortController().signal,
      })

      expect(sentMessages).toHaveLength(1)
      expect(sentMessages[0]?.body).toEqual({
        version: 1,
        queueName: 'webhooks:deliver',
        encoded: '{"id":"job-1","payload":{"hello":true}}',
      })
      expect(sentMessages[0]?.options).toEqual({
        contentType: 'json',
        delaySeconds: 3,
      })

      const oversizedPayload = 'x'.repeat(CLOUDFLARE_QUEUE_MAX_PAYLOAD_BYTES + 10)
      await expect(
        runtime.publish(route, oversizedPayload, {
          delayMs: 0,
          signal: new AbortController().signal,
        }),
      ).rejects.toThrow(QueueDriverError)

      await expect(
        runtime.publish(route, '{"ok":true}', {
          delayMs: CLOUDFLARE_QUEUE_MAX_DELAY_MS + 1_000,
          signal: new AbortController().signal,
        }),
      ).rejects.toThrow(QueueDriverError)
    })
  })

  it('dispatches push batches in mercato-jobs with ack, retry backoff, and quarantine handling', async () => {
    const ackedIds: string[] = []
    const retriedIds: Array<{ id: string; delaySeconds?: number }> = []
    const quarantinedIds: string[] = []

    const batch: CloudflareMessageBatch<CloudflareQueueWireMessage> = {
      queue: 'crm-main-queue',
      ackAll: () => undefined,
      retryAll: () => undefined,
      messages: [
        {
          id: 'msg-ack',
          timestamp: new Date(),
          attempts: 1,
          body: { version: 1, queueName: 'sales:sync', encoded: '{"id":"1"}' },
          ack: () => ackedIds.push('msg-ack'),
          retry: (opts) => retriedIds.push({ id: 'msg-ack', delaySeconds: opts?.delaySeconds }),
        },
        {
          id: 'msg-retry',
          timestamp: new Date(),
          attempts: 2,
          body: { version: 1, queueName: 'sales:sync', encoded: '{"id":"2"}' },
          ack: () => ackedIds.push('msg-retry'),
          retry: (opts) => retriedIds.push({ id: 'msg-retry', delaySeconds: opts?.delaySeconds }),
        },
        {
          id: 'msg-quarantine',
          timestamp: new Date(),
          attempts: 3,
          body: { version: 1, queueName: 'sales:sync', encoded: '{"id":"bad"}' },
          ack: () => ackedIds.push('msg-quarantine'),
          retry: (opts) => retriedIds.push({ id: 'msg-quarantine', delaySeconds: opts?.delaySeconds }),
        },
      ],
    }

    const summary = await dispatchCloudflareQueueBatch(batch, {
      handlers: {
        'sales:sync': async (encoded) => {
          if (encoded.includes('"1"')) return 'ack'
          if (encoded.includes('"2"')) return 'retry'
          return 'quarantine'
        },
      },
      onQuarantine: async (message) => {
        quarantinedIds.push(message.id)
      },
    })

    expect(summary).toEqual({ acked: 1, retried: 1, quarantined: 1 })
    expect(ackedIds).toEqual(['msg-ack', 'msg-quarantine'])
    expect(retriedIds).toHaveLength(1)
    expect(retriedIds[0]?.id).toBe('msg-retry')
    expect((retriedIds[0]?.delaySeconds ?? 0) >= 2).toBe(true)
    expect(quarantinedIds).toEqual(['msg-quarantine'])
  })

  it('tracks full Queue Status introspection (counts, in-flight, completed latency, failed jobs, Tier-2 recent jobs) in Cloudflare D1', async () => {
    const sqlite = new DatabaseSync(':memory:')
    const makeStmt = (sql: string, bound: unknown[] = []): CloudflareD1PreparedStatement => ({
      bind: (...vals: unknown[]) => makeStmt(sql, vals),
      first: async <T = Record<string, unknown>>(col?: string) => {
        const row = sqlite.prepare(sql).get(...(bound as never[])) as Record<string, unknown> | undefined
        if (!row) return null
        return (col ? row[col] : row) as T
      },
      all: async <T = Record<string, unknown>>() => {
        const results = sqlite.prepare(sql).all(...(bound as never[])) as T[]
        return { results, success: true, meta: { duration: 0.1, changes: 0, last_row_id: 0, rows_read: results.length, rows_written: 0 } }
      },
      run: async <T = Record<string, unknown>>() => {
        const info = sqlite.prepare(sql).run(...(bound as never[]))
        return { results: [] as T[], success: true, meta: { duration: 0.1, changes: Number(info.changes ?? 0), last_row_id: Number(info.lastInsertRowid ?? 0), rows_read: 0, rows_written: Number(info.changes ?? 0) } }
      },
      raw: async <T = unknown[]>() => sqlite.prepare(sql).all(...(bound as never[])).map((r) => Object.values(r as object)) as T[],
    })
    const d1: CloudflareD1Database = {
      prepare: (q) => makeStmt(q),
      batch: async (stmts) => Promise.all(stmts.map((s) => s.run())),
      exec: async (q) => {
        for (const s of q.split(';').map((x) => x.trim()).filter(Boolean)) sqlite.exec(`${s};`)
        return { count: 1, duration: 0.1 }
      },
    }

    const sentWire: CloudflareQueueWireMessage[] = []
    const mockQueue: CloudflareQueue<CloudflareQueueWireMessage> = {
      async send(body) { sentWire.push(body) },
      async sendBatch() {},
    }

    const prevStrategy = process.env.QUEUE_STRATEGY
    process.env.QUEUE_STRATEGY = 'async'
    registerCloudflareDefaultAsyncQueueProvider()

    try {
      await runWithCloudflareContext({ env: { CRM_QUEUE: mockQueue, CRM_DB: d1 }, ctx: noopCtx }, async () => {
        const q = createModuleQueue<{ tenantId: string; dealId: string }>('events')
        expect(q.strategy).toBe('async')

        const jobId1 = await q.enqueue({ tenantId: 't-1', dealId: 'd-1' }, { jobType: 'deal.created' })
        const jobId2 = await q.enqueue({ tenantId: 't-1', dealId: 'd-2' }, { jobType: 'deal.failed' })
        expect(sentWire).toHaveLength(2)

        const initialCounts = await q.getJobCounts()
        expect(initialCounts).toEqual({ waiting: 2, active: 0, completed: 0, failed: 0, delayed: 0 })

        const waitingRows = await q.getInFlightJobsSummary!({ state: 'waiting', limit: 10 })
        expect(waitingRows.map((r) => r.id)).toEqual([jobId1, jobId2])

        // Simulate mercato-jobs consuming both messages (1 ack, 1 quarantine/fail)
        const batch: CloudflareMessageBatch<CloudflareQueueWireMessage> = {
          queue: 'crm-main-queue',
          ackAll: () => undefined,
          retryAll: () => undefined,
          messages: [
            {
              id: 'cf-1',
              timestamp: new Date(),
              attempts: 1,
              body: sentWire[0]!,
              ack: () => undefined,
              retry: () => undefined,
            },
            {
              id: 'cf-2',
              timestamp: new Date(),
              attempts: 3,
              body: sentWire[1]!,
              ack: () => undefined,
              retry: () => undefined,
            },
          ],
        }

        await dispatchCloudflareQueueBatch(batch, {
          handlers: {
            events: async (encoded) => (encoded.includes(jobId1) ? 'ack' : 'quarantine'),
          },
        })

        const finalCounts = await q.getJobCounts()
        expect(finalCounts).toEqual({ waiting: 0, active: 0, completed: 1, failed: 1, delayed: 0 })

        const stats = await q.getProcessingStats!({ sampleSize: 10 })
        expect(stats.sampleSize).toBe(1)
        expect(stats.fidelity).toBe('exact')

        const failed = await q.getFailedJobsSummary!(10)
        expect(failed).toHaveLength(1)
        expect(failed[0]?.id).toBe(jobId2)

        const recent = await q.getRecentJobs!({ id: jobId1, limit: 5 })
        expect(recent).toHaveLength(1)
        expect(recent[0]?.data).toEqual({ tenantId: 't-1', dealId: 'd-1' })
      })
    } finally {
      process.env.QUEUE_STRATEGY = prevStrategy
      sqlite.close()
    }
  })
})
