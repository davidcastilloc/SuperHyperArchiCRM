import crypto from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import type {
  CloudflareD1Database,
  CloudflareD1PreparedStatement,
  CloudflareExecutionContext,
  CloudflareQueue,
} from '@open-mercato/cloudflare-runtime'
import {
  resetEdgeFastPathCachesForTests,
  type EdgeFastPathEnv,
} from '../../cloudflare/edge-fast-paths'
import { tryServeEdgeWriteFastPath } from '../../cloudflare/edge-write-fast-paths'

const openedSqlites: DatabaseSync[] = []

function signStaffDerivedJwt(payload: Record<string, unknown>, baseSecret: string): string {
  const b64url = (input: Buffer | string) =>
    (typeof input === 'string' ? Buffer.from(input, 'utf8') : input)
      .toString('base64')
      .replace(/=/g, '')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
  const derivedHex = crypto
    .createHmac('sha256', baseSecret)
    .update('open-mercato:jwt:v1:staff')
    .digest('hex')
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
  const body = b64url(
    JSON.stringify({
      iss: 'open-mercato',
      aud: 'staff',
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 3600,
      ...payload,
    }),
  )
  const sig = b64url(crypto.createHmac('sha256', derivedHex).update(`${header}.${body}`).digest())
  return `${header}.${body}.${sig}`
}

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

function setupWriteFastPathHarness(options?: { readonly failQueueSend?: boolean }) {
  const sqlite = new DatabaseSync(':memory:')
  openedSqlites.push(sqlite)

  const tenantId = '6b6685a4-772b-49a0-a1f6-baa4231c8ab3'
  const orgId = '80fdb999-bee9-447d-ad5e-93800e6f8719'
  const userId = '11111111-1111-4111-8111-111111111111'
  const roleId = '22222222-2222-4222-8222-222222222222'
  const entityId = '44444444-4444-4444-8444-444444444444'
  const dealId = '55555555-5555-4555-8555-555555555555'
  const pipelineId = '66666666-6666-4666-8666-666666666666'
  const stageId = '77777777-7777-4777-8777-777777777777'
  const jwtSecret = 'write-fast-path-test-secret'

  sqlite.exec(`
    CREATE TABLE tenants (id TEXT PRIMARY KEY, name TEXT, is_active INTEGER, deleted_at TEXT);
    CREATE TABLE organizations (id TEXT PRIMARY KEY, tenant_id TEXT, name TEXT, is_active INTEGER, parent_id TEXT, depth INTEGER, ancestor_ids TEXT, descendant_ids TEXT, deleted_at TEXT);
    CREATE TABLE users (id TEXT PRIMARY KEY, tenant_id TEXT, organization_id TEXT, email TEXT, name TEXT, is_confirmed INTEGER, deleted_at TEXT);
    CREATE TABLE roles (id TEXT PRIMARY KEY, name TEXT, deleted_at TEXT);
    CREATE TABLE user_roles (user_id TEXT, role_id TEXT, deleted_at TEXT);
    CREATE TABLE role_acls (role_id TEXT, tenant_id TEXT, is_super_admin INTEGER, features_json TEXT, organizations_json TEXT, deleted_at TEXT);
    CREATE TABLE user_acls (user_id TEXT, tenant_id TEXT, is_super_admin INTEGER, features_json TEXT, organizations_json TEXT, deleted_at TEXT);
    CREATE TABLE customer_entities (id TEXT PRIMARY KEY, tenant_id TEXT, organization_id TEXT, kind TEXT, display_name TEXT, deleted_at TEXT);
    CREATE TABLE customer_interactions (
      id TEXT PRIMARY KEY, organization_id TEXT, tenant_id TEXT, entity_id TEXT,
      interaction_type TEXT, title TEXT, body TEXT, body_format TEXT, status TEXT,
      visibility TEXT, scheduled_at TEXT, occurred_at TEXT, priority INTEGER, author_user_id TEXT,
      owner_user_id TEXT, deal_id TEXT, pinned INTEGER, created_at TEXT, updated_at TEXT, deleted_at TEXT
    );
    CREATE TABLE customer_pipeline_stages (id TEXT PRIMARY KEY, pipeline_id TEXT, tenant_id TEXT, organization_id TEXT, name TEXT, position INTEGER);
    CREATE TABLE customer_deals (
      id TEXT PRIMARY KEY, organization_id TEXT, tenant_id TEXT, title TEXT, status TEXT,
      pipeline_id TEXT, pipeline_stage_id TEXT, pipeline_stage TEXT, probability INTEGER,
      expected_close_at TEXT, updated_at TEXT, deleted_at TEXT
    );
    CREATE TABLE dashboard_layouts (
      id TEXT PRIMARY KEY, user_id TEXT, tenant_id TEXT, organization_id TEXT,
      layout_json TEXT, created_at TEXT, updated_at TEXT, deleted_at TEXT
    );
  `)

  sqlite.prepare('INSERT INTO tenants VALUES (?, ?, 1, NULL)').run(tenantId, 'Acme')
  sqlite
    .prepare('INSERT INTO organizations VALUES (?, ?, ?, 1, NULL, 0, ?, ?, NULL)')
    .run(orgId, tenantId, 'HQ', '[]', '[]')
  sqlite
    .prepare('INSERT INTO users VALUES (?, ?, ?, ?, ?, 1, NULL)')
    .run(userId, tenantId, orgId, 'admin@pc911.cloud', 'Admin')
  sqlite.prepare('INSERT INTO roles VALUES (?, ?, NULL)').run(roleId, 'CRM Admin')
  sqlite.prepare('INSERT INTO user_roles VALUES (?, ?, NULL)').run(userId, roleId)
  sqlite
    .prepare('INSERT INTO role_acls VALUES (?, ?, 0, ?, NULL, NULL)')
    .run(
      roleId,
      tenantId,
      JSON.stringify([
        'customers.interactions.manage',
        'customers.deals.manage',
        'dashboards.configure',
      ]),
    )
  sqlite
    .prepare('INSERT INTO customer_entities VALUES (?, ?, ?, ?, ?, NULL)')
    .run(entityId, tenantId, orgId, 'company', 'Client Corp')
  sqlite
    .prepare('INSERT INTO customer_pipeline_stages VALUES (?, ?, ?, ?, ?, 1)')
    .run(stageId, pipelineId, tenantId, orgId, 'Negotiation')
  sqlite
    .prepare(
      'INSERT INTO customer_deals VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, 25, NULL, ?, NULL)',
    )
    .run(dealId, orgId, tenantId, 'Enterprise Rollout', 'open', pipelineId, '2026-12-06T00:00:00.000Z')

  const otherOrgId = '99999999-9999-4999-8999-999999999999'
  const otherStageId = '88888888-8888-4888-8888-888888888888'
  const privateEmailId = 'abababab-abab-4aba-8aba-abababababab'
  const otherUserId = 'cdcdcdcd-cdcd-4cdc-8cdc-cdcdcdcdcdcd'
  sqlite
    .prepare('INSERT INTO customer_pipeline_stages VALUES (?, ?, ?, ?, ?, 2)')
    .run(otherStageId, pipelineId, tenantId, otherOrgId, 'Foreign Org Stage')
  sqlite
    .prepare(
      'INSERT INTO customer_interactions (id, organization_id, tenant_id, entity_id, interaction_type, visibility, author_user_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .run(privateEmailId, orgId, tenantId, entityId, 'email', 'private', otherUserId, '2026-12-06T00:00:00.000Z', '2026-12-06T00:00:00.000Z')
  sqlite
    .prepare('INSERT INTO dashboard_layouts VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run('dead-layout-1', userId, tenantId, orgId, '[]', '2026-12-05T00:00:00.000Z', '2026-12-05T00:00:00.000Z', '2026-12-05T00:00:00.000Z')

  const queued: Array<Record<string, unknown>> = []
  const queue: CloudflareQueue = {
    async send(msg) {
      if (options?.failQueueSend) {
        throw new Error('CRM_QUEUE unavailable')
      }
      queued.push(msg as Record<string, unknown>)
    },
    async sendBatch() {},
  }

  const d1 = createSqliteD1(sqlite)
  const pending: Promise<unknown>[] = []
  const ctx: CloudflareExecutionContext = {
    waitUntil: (p) => pending.push(p),
    passThroughOnException: () => undefined,
  }
  const env: EdgeFastPathEnv = {
    CRM_DB: d1,
    CRM_QUEUE: queue,
    JWT_SECRET: jwtSecret,
  }
  const jwt = signStaffDerivedJwt({ sub: userId, tenantId, orgId, roles: ['CRM Admin'] }, jwtSecret)
  return {
    env,
    ctx,
    sqlite,
    queued,
    authCookie: `auth_token=${jwt}`,
    entityId,
    dealId,
    stageId,
    otherStageId,
    privateEmailId,
  }
}

describe('Edge D1 write fast-paths (interactions, deals stage, dashboard layout)', () => {
  beforeEach(() => resetEdgeFastPathCachesForTests())
  afterEach(() => {
    while (openedSqlites.length > 0) {
      openedSqlites.pop()?.close()
    }
  })
  const base = 'https://crm.pc911itglobal.com'

  it('executes POST/DELETE /api/customers/interactions, PATCH /api/customers/deals, and delegates customFields & safety boundaries', async () => {
    const {
      env,
      ctx,
      queued,
      authCookie,
      entityId,
      dealId,
      stageId,
      otherStageId,
      privateEmailId,
    } = setupWriteFastPathHarness()
    const postRes = await tryServeEdgeWriteFastPath({
      request: new Request(`${base}/api/customers/interactions`, {
        method: 'POST',
        headers: { cookie: authCookie, 'content-type': 'application/json' },
        body: JSON.stringify({ entityId, interactionType: 'task', title: 'Follow up Q4' }),
      }),
      env,
      ctx,
    })
    expect(postRes?.response.status).toBe(201)
    expect(postRes?.response.headers.get('x-om-fast-path')).toBe('d1-edge-write')
    expect(postRes?.response.headers.get('set-cookie')).toContain('interactions~')
    const { id } = (await postRes!.response.json()) as { id: string }
    expect(queued[0]).toMatchObject({ queueName: 'edge_mutation:side_effects' })

    const delRes = await tryServeEdgeWriteFastPath({
      request: new Request(`${base}/api/customers/interactions?id=${id}`, {
        method: 'DELETE',
        headers: { cookie: authCookie },
      }),
      env,
      ctx,
    })
    expect(delRes?.response.status).toBe(200)

    const patchRes = await tryServeEdgeWriteFastPath({
      request: new Request(`${base}/api/customers/deals`, {
        method: 'PATCH',
        headers: { cookie: authCookie, 'content-type': 'application/json' },
        body: JSON.stringify({
          id: dealId,
          pipelineStageId: stageId,
          status: 'open',
          probability: 75,
        }),
      }),
      env,
      ctx,
    })
    expect(patchRes?.response.status).toBe(200)
    expect(patchRes?.response.headers.get('set-cookie')).toContain('deals~')

    const cfReq = new Request(`${base}/api/customers/interactions`, {
      method: 'POST',
      headers: { cookie: authCookie, 'content-type': 'application/json' },
      body: JSON.stringify({
        entityId,
        interactionType: 'note',
        customFields: { cf_tier: 'vip' },
      }),
    })
    expect(await tryServeEdgeWriteFastPath({ request: cfReq, env, ctx })).toBeNull()
    expect(cfReq.bodyUsed).toBe(false)

    const richReq = new Request(`${base}/api/customers/interactions`, {
      method: 'POST',
      headers: { cookie: authCookie, 'content-type': 'application/json' },
      body: JSON.stringify({ entityId, interactionType: 'meeting', durationMinutes: 30, location: 'Zoom' }),
    })
    expect(await tryServeEdgeWriteFastPath({ request: richReq, env, ctx })).toBeNull()
    expect(richReq.bodyUsed).toBe(false)

    const privDel = await tryServeEdgeWriteFastPath({
      request: new Request(`${base}/api/customers/interactions?id=${privateEmailId}`, {
        method: 'DELETE',
        headers: { cookie: authCookie },
      }),
      env,
      ctx,
    })
    expect(privDel).toBeNull()

    const foreignStageRes = await tryServeEdgeWriteFastPath({
      request: new Request(`${base}/api/customers/deals`, {
        method: 'PATCH',
        headers: { cookie: authCookie, 'content-type': 'application/json' },
        body: JSON.stringify({ id: dealId, pipelineStageId: otherStageId }),
      }),
      env,
      ctx,
    })
    expect(foreignStageRes?.response.status).toBe(400)

    const wonReq = new Request(`${base}/api/customers/deals`, {
      method: 'PATCH',
      headers: { cookie: authCookie, 'content-type': 'application/json' },
      body: JSON.stringify({ id: dealId, status: 'won' }),
    })
    expect(await tryServeEdgeWriteFastPath({ request: wonReq, env, ctx })).toBeNull()
  })

  it('persists side-effect envelope to _om_edge_mutation_outbox when CRM_QUEUE fails (Review Focus #3)', async () => {
    const { env, ctx, sqlite, authCookie } = setupWriteFastPathHarness({ failQueueSend: true })
    const res = await tryServeEdgeWriteFastPath({
      request: new Request(`${base}/api/dashboards/layout`, {
        method: 'POST',
        headers: { cookie: authCookie, 'content-type': 'application/json' },
        body: JSON.stringify({
          items: [{ id: 'w1', widgetId: 'customers.dashboard.todos', order: 0 }],
        }),
      }),
      env,
      ctx,
    })
    expect(res?.response.status).toBe(200)
    const row = sqlite
      .prepare('SELECT queue_name, payload_json FROM _om_edge_mutation_outbox LIMIT 1')
      .get() as { queue_name: string; payload_json: string }
    expect(row.queue_name).toBe('edge_mutation:side_effects')
    expect(JSON.parse(row.payload_json).payload.mutationKind).toBe('dashboard.layout.saved')
  })
})
