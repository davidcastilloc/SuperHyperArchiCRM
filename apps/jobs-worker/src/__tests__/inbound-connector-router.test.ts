import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type {
  CloudflareD1Database,
  CloudflareD1PreparedStatement,
  CloudflareExecutionContext,
  CloudflareQueue,
  CloudflareR2Bucket,
  OpenMercatoCloudflareEnv,
} from '@open-mercato/cloudflare-runtime'
import jobsWorker, { drainEdgeMutationOutbox } from '../index'

const openedSqlites: DatabaseSync[] = []

function createSqliteD1(sqlite: DatabaseSync): CloudflareD1Database {
  const makeStmt = (sql: string, binds: unknown[] = []): CloudflareD1PreparedStatement => ({
    bind(...values: unknown[]) {
      return makeStmt(sql, values)
    },
    async first<TRow = Record<string, unknown>>(columnName?: string): Promise<TRow | null> {
      const row = sqlite.prepare(sql).get(...(binds as never[])) as Record<string, unknown> | undefined
      if (!row) return null
      if (columnName) return (row[columnName] as TRow) ?? null
      return row as TRow
    },
    async all<TRow = Record<string, unknown>>() {
      const results = sqlite.prepare(sql).all(...(binds as never[])) as TRow[]
      return {
        results,
        success: true,
        meta: { duration: 0.1, changes: 0, last_row_id: 0, rows_read: results.length, rows_written: 0 },
      }
    },
    async run<TRow = Record<string, unknown>>() {
      const info = sqlite.prepare(sql).run(...(binds as never[]))
      return {
        results: [] as TRow[],
        success: true,
        meta: {
          duration: 0.1,
          changes: Number(info.changes ?? 0),
          last_row_id: Number(info.lastInsertRowid ?? 0),
          rows_read: 0,
          rows_written: Number(info.changes ?? 0),
        },
      }
    },
    async raw<TRow = unknown[]>() {
      const rows = sqlite.prepare(sql).all(...(binds as never[])) as Record<string, unknown>[]
      return rows.map((r) => Object.values(r)) as TRow[]
    },
  })

  return {
    prepare: (query: string) => makeStmt(query),
    async batch<TRow = unknown>(statements: CloudflareD1PreparedStatement[]) {
      const out = []
      for (const s of statements) {
        out.push(await s.all<TRow>())
      }
      return out
    },
    async exec(query: string) {
      sqlite.exec(query)
      return { count: 1, duration: 0.1 }
    },
  }
}

function createWebhookWorkerFixture() {
  const edgeSqlite = new DatabaseSync(':memory:')
  const crmSqlite = new DatabaseSync(':memory:')
  openedSqlites.push(edgeSqlite, crmSqlite)

  const migDir = path.resolve(__dirname, '../../../../packages/cloudflare-runtime/migrations')
  edgeSqlite.exec(fs.readFileSync(path.join(migDir, '0001_edge_directory.sql'), 'utf8'))
  edgeSqlite.exec(fs.readFileSync(path.join(migDir, '0002_tenant_databases.sql'), 'utf8'))

  crmSqlite.exec(`
    CREATE TABLE IF NOT EXISTS action_logs (
      id TEXT PRIMARY KEY,
      tenant_id TEXT,
      organization_id TEXT,
      actor_user_id TEXT,
      command_id TEXT NOT NULL,
      action_label TEXT,
      action_type TEXT,
      resource_kind TEXT,
      resource_id TEXT,
      execution_state TEXT NOT NULL DEFAULT 'done',
      snapshot_after TEXT,
      changes_json TEXT,
      changed_fields TEXT,
      primary_changed_field TEXT,
      source_key TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS search_tokens (
      id TEXT PRIMARY KEY,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      organization_id TEXT,
      tenant_id TEXT,
      field TEXT NOT NULL,
      token_hash TEXT NOT NULL,
      token TEXT,
      created_at TEXT NOT NULL
    );
  `)

  const queued: Array<{ queueName: string; encoded: string }> = []
  const r2Keys: string[] = []

  const env: OpenMercatoCloudflareEnv = {
    CRM_EDGE_DIRECTORY: createSqliteD1(edgeSqlite),
    CRM_DB: createSqliteD1(crmSqlite),
    STRIPE_WEBHOOK_SECRET: 'whsec_test_stripe_secret',
    SHOPIFY_WEBHOOK_SECRET: 'shpss_test_shopify_secret',
    MS365_WEBHOOK_CLIENT_SECRET: 'ms365_test_client_secret',
    EMAIL_WEBHOOK_SECRET: 'emsec_test_email_secret',
    CRM_QUEUE: {
      async send(msg) {
        queued.push(msg as { queueName: string; encoded: string })
      },
      async sendBatch() {},
    } as CloudflareQueue,
    ATTACHMENTS_BUCKET: {
      async put(key: string) {
        r2Keys.push(key)
        return null
      },
    } as unknown as CloudflareR2Bucket,
  }

  const ctx: CloudflareExecutionContext = {
    waitUntil: () => undefined,
    passThroughOnException: () => undefined,
  }

  return { env, ctx, queued, r2Keys, crmSqlite }
}

describe('Unified InboundConnectorRouter (Stripe, Shopify, MS365, Email Routing)', () => {
  afterEach(() => {
    while (openedSqlites.length > 0) {
      openedSqlites.pop()?.close()
    }
  })

  it('verifies Stripe t,v1 HMAC-SHA256, rejects stale/forged signatures with 401, and suppresses replays', async () => {
    const { env, ctx, queued } = createWebhookWorkerFixture()
    const body = JSON.stringify({ id: 'evt_1001', type: 'invoice.paid' })
    const ts = Math.floor(Date.now() / 1000)
    const v1 = crypto
      .createHmac('sha256', String(env.STRIPE_WEBHOOK_SECRET))
      .update(`${ts}.${body}`)
      .digest('hex')
    const mkReq = (tVal: number) =>
      new Request('https://mercato-jobs.internal/webhooks/stripe', {
        method: 'POST',
        headers: { 'stripe-signature': `t=${tVal},v1=${v1}` },
        body,
      })

    const first = await jobsWorker.fetch(mkReq(ts), env, ctx)
    await expect(first.json()).resolves.toMatchObject({ ok: true, deduplicated: false })
    const replay = await jobsWorker.fetch(mkReq(ts), env, ctx)
    await expect(replay.json()).resolves.toMatchObject({ ok: true, deduplicated: true })
    expect(queued).toHaveLength(1)
    expect((await jobsWorker.fetch(mkReq(ts - 900), env, ctx)).status).toBe(401)
  })

  it('verifies Shopify base64 HMAC, validates MS365 handshake tokens, and deduplicates inbound Email Message-IDs', async () => {
    const { env, ctx, queued, r2Keys, crmSqlite } = createWebhookWorkerFixture()
    const shopBody = JSON.stringify({ id: 901 })
    const shopHmac = crypto
      .createHmac('sha256', String(env.SHOPIFY_WEBHOOK_SECRET))
      .update(shopBody)
      .digest('base64')
    const shopRes = await jobsWorker.fetch(
      new Request('https://mercato-jobs.internal/webhooks/shopify', {
        method: 'POST',
        headers: { 'x-shopify-hmac-sha256': shopHmac, 'x-shopify-webhook-id': 'wh-shop-1' },
        body: shopBody,
      }),
      env,
      ctx,
    )
    expect(shopRes.status).toBe(200)
    expect(queued.some((m) => m.queueName === 'webhooks:inbound:shopify')).toBe(true)

    const msOk = await jobsWorker.fetch(
      new Request('https://mercato-jobs.internal/webhooks/ms365?validationToken=Validation-123', {
        method: 'POST',
      }),
      env,
      ctx,
    )
    expect(await msOk.text()).toBe('Validation-123')
    const msBad = await jobsWorker.fetch(
      new Request('https://mercato-jobs.internal/webhooks/ms365?validationToken=%3Cscript%3Ex', {
        method: 'POST',
      }),
      env,
      ctx,
    )
    expect(msBad.status).toBe(400)

    const mkMime = () => ({
      from: 'a@cliente.com',
      to: 'ventas@tenant-alpha.mercato.cloud',
      rawSize: 64,
      setReject: () => undefined,
      raw: new ReadableStream<Uint8Array>({
        start(c) {
          c.enqueue(new TextEncoder().encode('Message-ID: <dup-1@cliente.com>\r\n\r\nHi'))
          c.close()
        },
      }),
    })
    await jobsWorker.email(mkMime(), env, ctx)
    await jobsWorker.email(mkMime(), env, ctx)
    expect(r2Keys).toHaveLength(1)

    const acked: string[] = []
    await jobsWorker.queue(
      {
        queue: 'crm-main-queue',
        ackAll: () => undefined,
        retryAll: () => undefined,
        messages: [
          {
            id: 'm-side-1',
            timestamp: new Date(),
            attempts: 1,
            ack: () => acked.push('m-side-1'),
            retry: () => undefined,
            body: {
              version: 1,
              queueName: 'edge_mutation:side_effects',
              encoded: JSON.stringify({
                id: 'e1',
                payload: {
                  mutationKind: 'deal.updated',
                  resourceKind: 'customers.deal',
                  resourceId: 'd-1',
                  tenantId: 't-1',
                  organizationId: 'o-1',
                  actorUserId: 'u-1',
                  occurredAt: '2026-12-06T00:00:00.000Z',
                  changes: { status: 'won', title: 'Enterprise Renewal' },
                },
              }),
            },
          },
        ],
      },
      env,
      ctx,
    )
    expect(acked).toEqual(['m-side-1'])
    const auditRow = crmSqlite
      .prepare('SELECT resource_kind, resource_id, action_type FROM action_logs WHERE id = ?')
      .get('e1') as { resource_kind: string; resource_id: string; action_type: string | null } | undefined
    expect(auditRow).toEqual({
      resource_kind: 'customers.deal',
      resource_id: 'd-1',
      action_type: 'update',
    })
    const searchRows = crmSqlite
      .prepare('SELECT token FROM search_tokens WHERE entity_id = ?')
      .all('d-1') as Array<{ token: string }>
    expect(searchRows.some((r) => r.token === 'renewal')).toBe(true)
  })

  it('requires HMAC on POST /webhooks/email, rolls back failed queue claims, fans out MS365 batches, and drains _om_edge_mutation_outbox', async () => {
    const { env, ctx, queued, crmSqlite } = createWebhookWorkerFixture()

    const unauthEmail = await jobsWorker.fetch(
      new Request('https://mercato-jobs.internal/webhooks/email', {
        method: 'POST',
        body: JSON.stringify({ messageId: 'forged-1', tenantId: 'victim-tenant' }),
      }),
      env,
      ctx,
    )
    expect(unauthEmail.status).toBe(401)

    const validEmailBody = JSON.stringify({ messageId: 'em-auth-1', tenantId: 't-1', subject: 'OK' })
    const validEmailSig = crypto
      .createHmac('sha256', String(env.EMAIL_WEBHOOK_SECRET))
      .update(validEmailBody)
      .digest('hex')
    const authEmail = await jobsWorker.fetch(
      new Request('https://mercato-jobs.internal/webhooks/email', {
        method: 'POST',
        headers: { 'x-email-webhook-signature': validEmailSig },
        body: validEmailBody,
      }),
      env,
      ctx,
    )
    expect(authEmail.status).toBe(200)

    const msBatchBody = JSON.stringify({
      value: [
        { subscriptionId: 'sub-1', id: 'n-1', clientState: env.MS365_WEBHOOK_CLIENT_SECRET },
        { subscriptionId: 'sub-1', id: 'n-2', clientState: env.MS365_WEBHOOK_CLIENT_SECRET },
      ],
    })
    const msBatchRes = await jobsWorker.fetch(
      new Request('https://mercato-jobs.internal/webhooks/ms365', {
        method: 'POST',
        body: msBatchBody,
      }),
      env,
      ctx,
    )
    expect(msBatchRes.status).toBe(200)
    expect(queued.filter((m) => m.queueName === 'webhooks:inbound:ms365')).toHaveLength(2)

    let failOnce = true
    const flakyEnv: OpenMercatoCloudflareEnv = {
      ...env,
      CRM_QUEUE: {
        async send(msg) {
          if (failOnce) {
            failOnce = false
            throw new Error('transient queue failure')
          }
          queued.push(msg as { queueName: string; encoded: string })
        },
        async sendBatch() {},
      },
    }
    const stripeBody = JSON.stringify({ id: 'evt_retry_1' })
    const ts = Math.floor(Date.now() / 1000)
    const v1 = crypto
      .createHmac('sha256', String(env.STRIPE_WEBHOOK_SECRET))
      .update(`${ts}.${stripeBody}`)
      .digest('hex')
    const mkStripeReq = () =>
      new Request('https://mercato-jobs.internal/webhooks/stripe', {
        method: 'POST',
        headers: { 'stripe-signature': `t=${ts},v1=${v1}` },
        body: stripeBody,
      })
    await expect(jobsWorker.fetch(mkStripeReq(), flakyEnv, ctx)).rejects.toThrow(/transient queue/)
    const retryRes = await jobsWorker.fetch(mkStripeReq(), flakyEnv, ctx)
    await expect(retryRes.json()).resolves.toMatchObject({ ok: true, deduplicated: false })

    crmSqlite.exec(`
      CREATE TABLE _om_edge_mutation_outbox (
        id TEXT PRIMARY KEY,
        queue_name TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `)
    crmSqlite
      .prepare('INSERT INTO _om_edge_mutation_outbox VALUES (?, ?, ?, ?)')
      .run(
        'out-1',
        'edge_mutation:side_effects',
        JSON.stringify({ id: 'out-1', payload: { mutationKind: 'deal.updated', resourceId: 'd-2' } }),
        '2026-12-06T00:00:00.000Z',
      )
    const drained = await drainEdgeMutationOutbox(env)
    expect(drained).toBe(1)
    expect(crmSqlite.prepare('SELECT COUNT(*) AS cnt FROM _om_edge_mutation_outbox').get()).toEqual({
      cnt: 0,
    })
  })
})
