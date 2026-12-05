import {
  runWithCloudflareContext,
  type CloudflareExecutionContext,
  type CloudflareMessageBatch,
  type CloudflareQueue,
  type CloudflareQueueSendOptions,
} from '@open-mercato/cloudflare-runtime'
import { QueueDriverError } from '@open-mercato/queue/driver'
import {
  CLOUDFLARE_QUEUE_MAX_DELAY_MS,
  CLOUDFLARE_QUEUE_MAX_PAYLOAD_BYTES,
  dispatchCloudflareQueueBatch,
  queueDriver,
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
})
