import type {
  CloudflareExecutionContext,
  CloudflareMessageBatch,
  CloudflareQueue,
  CloudflareR2Bucket,
} from '@open-mercato/cloudflare-runtime'
import type { CloudflareQueueWireMessage } from '@open-mercato/queue-provider-cloudflare'
import jobsWorker, {
  TenantCacheTagDO,
  runMarketingCampaignWorkflow,
  type MarketingCampaignStepSpec,
} from '../index'

const noopCtx: CloudflareExecutionContext = {
  waitUntil: () => undefined,
  passThroughOnException: () => undefined,
}

describe('@open-mercato/jobs-worker (mercato-jobs Cloudflare Worker)', () => {
  it('processes Cloudflare Queue batches and routes messages to registered module handlers', async () => {
    const acked: string[] = []
    const batch: CloudflareMessageBatch<CloudflareQueueWireMessage> = {
      queue: 'crm-main-queue',
      ackAll: () => undefined,
      retryAll: () => undefined,
      messages: [
        {
          id: 'job-msg-1',
          timestamp: new Date(),
          attempts: 1,
          body: {
            version: 1,
            queueName: 'inbox_ops:inbound_email',
            encoded: JSON.stringify({ id: 'job-1', payload: { subject: 'Hola' } }),
          },
          ack: () => acked.push('job-msg-1'),
          retry: () => undefined,
        },
      ],
    }

    await jobsWorker.queue(batch, {}, noopCtx)
    expect(acked).toEqual(['job-msg-1'])
  })

  it('ingests inbound RFC-5322 emails via Cloudflare Email Routing into R2 and CRM_QUEUE', async () => {
    const storedKeys: string[] = []
    const queuedMessages: unknown[] = []

    const r2Bucket = {
      async put(key: string) {
        storedKeys.push(key)
        return null
      },
    } as unknown as CloudflareR2Bucket

    const crmQueue: CloudflareQueue = {
      async send(body) {
        queuedMessages.push(body)
      },
      async sendBatch() {
        return undefined
      },
    }

    const rawMime = [
      'From: Ana Perez <ana@cliente.com>',
      'To: ventas@tenant-alpha.mercato.cloud',
      'Subject: Cotizacion plan enterprise',
      'Message-ID: <msg-9001@cliente.com>',
      '',
      'Hola equipo, necesitamos 50 asientos.',
    ].join('\r\n')

    await jobsWorker.email(
      {
        from: 'ana@cliente.com',
        to: 'ventas@tenant-alpha.mercato.cloud',
        raw: new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(rawMime))
            controller.close()
          },
        }),
        rawSize: rawMime.length,
        setReject: () => undefined,
      },
      {
        ATTACHMENTS_BUCKET: r2Bucket,
        CRM_QUEUE: crmQueue,
      },
      noopCtx,
    )

    expect(storedKeys).toHaveLength(1)
    expect(storedKeys[0]).toContain('inbound_emails/')
    expect(queuedMessages).toHaveLength(1)
    expect(JSON.stringify(queuedMessages[0])).toContain('Cotizacion plan enterprise')
  })

  it('executes Marketing Automation delayed action chains durably with zero-CPU step.sleep()', async () => {
    const sleptSteps: Array<{ id: string; duration: string }> = []
    const executedActions: string[] = []

    const steps: MarketingCampaignStepSpec[] = [
      { id: 'send-welcome', kind: 'action', actionType: 'send_email', templateId: 'tpl-welcome' },
      { id: 'wait-3-days', kind: 'sleep', duration: '3 days' },
      {
        id: 'check-opened',
        kind: 'condition',
        attribute: 'openedWelcome',
        equals: true,
        thenAction: { id: 'send-offer', actionType: 'send_discount', templateId: 'tpl-10pct' },
      },
    ]

    const summary = await runMarketingCampaignWorkflow(
      {
        campaignId: 'camp-1',
        tenantId: 'tenant-alpha',
        recipientId: 'cust-77',
        attributes: { openedWelcome: true },
        steps,
      },
      {
        async do<TResult>(stepName: string, callback: () => Promise<TResult>) {
          void stepName
          return callback()
        },
        async sleep(stepName: string, duration: string) {
          sleptSteps.push({ id: stepName, duration })
        },
      },
      async (action) => {
        executedActions.push(`${action.actionType}:${action.templateId ?? ''}`)
      },
    )

    expect(sleptSteps).toEqual([{ id: 'wait-3-days', duration: '3 days' }])
    expect(executedActions).toEqual(['send_email:tpl-welcome', 'send_discount:tpl-10pct'])
    expect(summary.completedStepIds).toEqual(['send-welcome', 'wait-3-days', 'check-opened'])
  })

  it('serves O(1) SQLite tag epoch bumps via TenantCacheTagDO', async () => {
    const rows = new Map<string, number>()
    const fakeState = {
      storage: {
        sql: {
          exec<TRow = Record<string, unknown>>(query: string, ...bindings: unknown[]): Iterable<TRow> {
            if (query.includes('SELECT epoch')) {
              const tag = String(bindings[0] ?? '')
              const epoch = rows.get(tag)
              return (epoch !== undefined ? [{ epoch }] : []) as unknown as Iterable<TRow>
            }
            if (query.includes('INSERT INTO cache_tag_epochs')) {
              const tag = String(bindings[0] ?? '')
              rows.set(tag, (rows.get(tag) ?? 0) + 1)
            }
            return []
          },
        },
      },
    }

    const tagDo = new TenantCacheTagDO(fakeState, {})
    const bumpRes = await tagDo.fetch(
      new Request('https://cache-tags.internal/epochs/bump', {
        method: 'POST',
        body: JSON.stringify({ tags: ['customers', 'deals'] }),
      }),
    )
    expect(await bumpRes.json()).toEqual({ bumped: 2 })

    const readRes = await tagDo.fetch(
      new Request('https://cache-tags.internal/epochs/read', {
        method: 'POST',
        body: JSON.stringify({ tags: ['customers', 'untouched'] }),
      }),
    )
    expect(await readRes.json()).toEqual({ epochs: { customers: 1, untouched: 0 } })
  })
})
