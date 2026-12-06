import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type {
  CloudflareD1Database,
  CloudflareD1PreparedStatement,
  CloudflareD1Result,
  CloudflareExecutionContext,
  CloudflareKvNamespace,
} from '@open-mercato/cloudflare-runtime'
import {
  bumpTenantMutationEpoch,
  isEdgeCacheableMetadataGet,
  maybePopulateEdgeCachesAfterUpstream,
  resetEdgeFastPathCachesForTests,
  resolveCacheDomainForReadPathname,
  resolveMutatedDomainsForPathname,
  tryServeEdgeFastPath,
  verifyEdgeStaffJwt,
  type EdgeFastPathEnv,
} from '../../cloudflare/edge-fast-paths'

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

function createMockCrmD1() {
  const TENANT_A = '6b6685a4-772b-49a0-a1f6-baa4231c8ab3'
  const TENANT_B = '99999999-9999-4999-8999-999999999999'
  const ORG_A1 = '80fdb999-bee9-447d-ad5e-93800e6f8719'
  const USER_ADMIN = '11111111-1111-4111-8111-111111111111'
  const USER_LIMITED = '33333333-3333-4333-8333-333333333333'
  const SESSION_LIVE = 'fd97a9df-51b5-41ce-8a50-25e95ff1eb57'
  const ROLE_SUPER = '22222222-2222-4222-8222-222222222222'
  const ROLE_VIEWER = '22222222-2222-4222-8222-222222222299'

  const deals = [
    {
      id: '908397a3-af2f-426f-8acd-552f4a965f55',
      tenant_id: TENANT_A,
      organization_id: ORG_A1,
      title: 'Licencia Anual AI CRM Edge (300 seats)',
      status: 'open',
      created_at: '2026-12-06T01:35:21.155Z',
      owner_user_id: null,
      value_amount: 96000,
      value_currency: 'USD',
    },
  ]

  const makeResult = <TRow>(results: TRow[]): CloudflareD1Result<TRow> => ({
    results,
    success: true,
    meta: { duration: 0.2, changes: 0, last_row_id: 0, rows_read: results.length, rows_written: 0 },
  })

  const makeStmt = (sql: string, binds: unknown[] = []): CloudflareD1PreparedStatement => ({
    bind(...values: unknown[]) {
      return makeStmt(sql, values)
    },
    async first<TRow = Record<string, unknown>>(col?: string): Promise<TRow | null> {
      const res = await this.all<Record<string, unknown>>()
      const row = res.results[0] ?? null
      if (!row) return null
      if (col) return (row[col] as unknown as TRow) ?? null
      return row as unknown as TRow
    },
    async run<TRow = Record<string, unknown>>(): Promise<CloudflareD1Result<TRow>> {
      return this.all<TRow>()
    },
    async raw<TRow = unknown[]>(): Promise<TRow[]> {
      return []
    },
    async all<TRow = Record<string, unknown>>(): Promise<CloudflareD1Result<TRow>> {
      const q = sql.replace(/\s+/g, ' ').trim()

      if (q.includes('FROM users WHERE id = ?')) {
        const uid = String(binds[0])
        if (uid === USER_ADMIN) {
          return makeResult([
            {
              id: USER_ADMIN,
              tenant_id: TENANT_A,
              organization_id: ORG_A1,
              email: 'admin@pc911.cloud',
              name: 'PC911 Cloud Admin',
              is_confirmed: 1,
            },
          ] as unknown as TRow[])
        }
        if (uid === USER_LIMITED) {
          return makeResult([
            {
              id: USER_LIMITED,
              tenant_id: TENANT_A,
              organization_id: ORG_A1,
              email: 'viewer@pc911.cloud',
              name: 'Sales Viewer',
              is_confirmed: 1,
            },
          ] as unknown as TRow[])
        }
        return makeResult([])
      }

      if (q.includes('FROM tenants WHERE deleted_at IS NULL')) {
        return makeResult([
          { id: TENANT_A, name: 'PC911 Global Cloud', is_active: 1 },
          { id: TENANT_B, name: 'Secondary Tenant', is_active: 1 },
        ] as unknown as TRow[])
      }

      if (q.includes('FROM sessions WHERE id = ?')) {
        const sid = String(binds[0])
        const uid = String(binds[1])
        if (sid === SESSION_LIVE && uid === USER_ADMIN) {
          return makeResult([
            {
              id: SESSION_LIVE,
              user_id: USER_ADMIN,
              expires_at: Date.now() + 3_600_000,
              sso_provenance: null,
            },
          ] as unknown as TRow[])
        }
        return makeResult([])
      }

      if (q.includes('FROM user_roles ur')) {
        const uid = String(binds[0])
        if (uid === USER_ADMIN) {
          return makeResult([
            {
              role_id: ROLE_SUPER,
              role_name: 'SuperAdmin',
              acl_tenant_id: TENANT_A,
              is_super_admin: 1,
              features_json: '[*]',
              organizations_json: null,
            },
          ] as unknown as TRow[])
        }
        if (uid === USER_LIMITED) {
          return makeResult([
            {
              role_id: ROLE_VIEWER,
              role_name: 'Viewer',
              acl_tenant_id: TENANT_A,
              is_super_admin: 0,
              features_json: '["dashboards.view","customers.widgets.new-customers"]',
              organizations_json: JSON.stringify([ORG_A1]),
            },
          ] as unknown as TRow[])
        }
        return makeResult([])
      }

      if (q.includes('FROM user_acls WHERE user_id = ?')) {
        return makeResult([])
      }

      if (q.includes('FROM organizations WHERE tenant_id = ?')) {
        const tid = String(binds[0])
        if (tid === TENANT_A) {
          return makeResult([
            {
              id: ORG_A1,
              tenant_id: TENANT_A,
              name: 'LATAM Enterprise Division',
              is_active: 1,
              parent_id: null,
              depth: 0,
              ancestor_ids: '[]',
              descendant_ids: '[]',
            },
          ] as unknown as TRow[])
        }
        return makeResult([])
      }

      if (q.includes('FROM notifications') && q.includes('COUNT(*) AS cnt')) {
        return makeResult([{ cnt: 3 }] as unknown as TRow[])
      }

      if (q.includes('SELECT id, type, title') && q.includes('FROM notifications')) {
        return makeResult([
          {
            id: 'a1a1a1a1-1111-4111-8111-111111111111',
            type: 'customers.deal.created',
            title: 'Nuevo deal asignado',
            body: 'Licencia Anual AI CRM Edge',
            title_key: null,
            body_key: null,
            title_variables: null,
            body_variables: null,
            icon: 'bell',
            severity: 'info',
            status: 'unread',
            action_data: null,
            action_taken: null,
            source_module: 'customers',
            source_entity_type: 'deal',
            source_entity_id: '908397a3-af2f-426f-8acd-552f4a965f55',
            link_href: '/backend/customers/deals/908397a3-af2f-426f-8acd-552f4a965f55',
            data: null,
            channels: '["in_app"]',
            created_at: '2026-12-06T05:00:00.000Z',
            read_at: null,
          },
        ] as unknown as TRow[])
      }

      if (q.includes('FROM message_recipients r INNER JOIN messages m')) {
        return makeResult([{ cnt: 2 }] as unknown as TRow[])
      }

      if (q.includes('FROM messages m LEFT JOIN message_recipients r') && q.includes('COUNT(*)')) {
        return makeResult([{ cnt: 0 }] as unknown as TRow[])
      }

      if (q.includes('FROM messages m LEFT JOIN message_recipients r')) {
        return makeResult([])
      }

      if (q.includes('FROM progress_jobs')) {
        return makeResult([])
      }

      if (q.includes('FROM customer_entities') && q.includes('next_interaction_at')) {
        return makeResult([])
      }

      if (q.includes('FROM customer_entities')) {
        const tid = String(binds[0])
        if (tid !== TENANT_A) return makeResult([])
        return makeResult([
          {
            id: 'e0777b7d-4289-49e1-9a7d-534fb1943319',
            display_name: 'Grupo Financiero Andino',
            kind: 'company',
            organization_id: ORG_A1,
            created_at: '2026-12-06T01:35:21.155Z',
            owner_user_id: null,
          },
        ] as unknown as TRow[])
      }

      if (q.includes('FROM customer_deals')) {
        const tid = String(binds[0])
        const rows = deals.filter((d) => d.tenant_id === tid)
        return makeResult(rows as unknown as TRow[])
      }

      if (q.includes('FROM customer_todo_links')) {
        return makeResult([{ cnt: 0 }] as unknown as TRow[])
      }

      if (q.includes('FROM customer_interactions ci')) {
        return makeResult([
          {
            id: 'c1c1c1c1-2222-4222-8222-222222222222',
            title: 'Enviar propuesta ejecutiva Q1',
            created_at: '2026-12-06T03:00:00.000Z',
            organization_id: ORG_A1,
            entity_id: 'e0777b7d-4289-49e1-9a7d-534fb1943319',
            entity_display_name: 'Grupo Financiero Andino',
            entity_kind: 'company',
          },
        ] as unknown as TRow[])
      }

      if (q.includes('FROM dashboard_layouts')) {
        return makeResult([
          {
            id: '6e90a5a8-5a11-401c-86a8-530ff5391e75',
            layout_json: JSON.stringify([
              {
                id: '9ee903e0-b5e7-4669-9572-a2b3ad590a0c',
                widgetId: 'customers.dashboard.todos',
                order: 0,
                priority: 0,
                size: 'md',
                settings: { pageSize: 5 },
              },
              {
                id: '021e2187-a17d-440c-84c0-76837a19d56c',
                widgetId: 'customers.dashboard.newDeals',
                order: 1,
                priority: 1,
                size: 'sm',
                settings: { pageSize: 5 },
              },
            ]),
          },
        ] as unknown as TRow[])
      }

      if (q.includes('FROM dashboard_user_widgets') || q.includes('FROM dashboard_role_widgets')) {
        return makeResult([])
      }

      if (q.includes('FROM ai_pending_actions') && q.includes('COUNT(*)')) {
        return makeResult([{ cnt: 0 }] as unknown as TRow[])
      }
      if (q.includes('FROM ai_pending_actions')) {
        return makeResult([])
      }
      if (q.includes('FROM ai_chat_conversations')) {
        return makeResult([])
      }

      if (q.includes('FROM customer_pipelines')) {
        return makeResult([
          {
            id: '77777777-7777-4777-8777-777777777777',
            name: 'Enterprise Sales Pipeline',
            is_default: 1,
            stage_probabilities_enabled: 1,
            organization_id: ORG_A1,
            tenant_id: TENANT_A,
            created_at: '2026-12-06T01:00:00.000Z',
            updated_at: '2026-12-06T01:00:00.000Z',
          },
        ] as unknown as TRow[])
      }

      if (q.includes('FROM customer_pipeline_stages')) {
        return makeResult([
          {
            id: '88888888-8888-4888-8888-888888888888',
            pipeline_id: '77777777-7777-4777-8777-777777777777',
            name: 'Qualification',
            position: 0,
            default_probability: 25,
            organization_id: ORG_A1,
            tenant_id: TENANT_A,
            created_at: '2026-12-06T01:00:00.000Z',
            updated_at: '2026-12-06T01:00:00.000Z',
          },
        ] as unknown as TRow[])
      }

      if (q.includes('FROM customer_settings')) {
        return makeResult([])
      }

      if (q.includes('FROM customer_dictionary_entries')) {
        if (q.includes("kind = 'pipeline_stage'")) {
          return makeResult([
            {
              normalized_value: 'qualification',
              color: '#38bdf8',
              icon: 'sparkles',
            },
          ] as unknown as TRow[])
        }
        return makeResult([])
      }

      if (q.includes('FROM roles WHERE deleted_at IS NULL')) {
        return makeResult([
          {
            id: ROLE_SUPER,
            name: 'SuperAdmin',
            tenant_id: TENANT_A,
          },
        ] as unknown as TRow[])
      }

      if (q.includes('FROM perspectives') || q.includes('FROM role_perspectives')) {
        return makeResult([])
      }

      if (q.includes("FROM custom_field_values WHERE entity_id = 'auth:user'")) {
        return makeResult([{ cnt: 0 }] as unknown as TRow[])
      }

      if (q.includes('SELECT COUNT(*) AS cnt FROM users u')) {
        return makeResult([{ cnt: 1 }] as unknown as TRow[])
      }

      if (q.includes('FROM users u LEFT JOIN organizations o')) {
        return makeResult([
          {
            id: USER_ADMIN,
            email: 'admin@pc911.cloud',
            name: 'PC911 Cloud Admin',
            organization_id: ORG_A1,
            org_name: 'LATAM Enterprise Division',
            tenant_id: TENANT_A,
            tenant_name: 'PC911 Global Cloud',
            password_hash: '$2b$10$hash',
            is_confirmed: 1,
            updated_at: '2026-12-06T01:00:00.000Z',
          },
        ] as unknown as TRow[])
      }

      if (q.includes('SELECT ur.user_id, r.id AS role_id, r.name AS role_name FROM user_roles ur')) {
        return makeResult([
          {
            user_id: USER_ADMIN,
            role_id: ROLE_SUPER,
            role_name: 'SuperAdmin',
          },
        ] as unknown as TRow[])
      }

      return makeResult([])
    },
  })

  const db: CloudflareD1Database = {
    prepare(query: string) {
      return makeStmt(query)
    },
    async batch(statements) {
      const out = []
      for (const s of statements) out.push(await s.all())
      return out
    },
    async exec() {
      return { count: 1, duration: 0.1 }
    },
  }

  return {
    db,
    deals,
    ids: { TENANT_A, TENANT_B, ORG_A1, USER_ADMIN, USER_LIMITED, SESSION_LIVE },
  }
}

function createInMemoryKv(): CloudflareKvNamespace {
  const store = new Map<string, string>()
  return {
    async get(key: string) {
      return store.get(key) ?? null
    },
    async put(key: string, value: unknown) {
      store.set(key, String(value))
    },
    async delete(key: string) {
      store.delete(key)
    },
    async list() {
      return { keys: [], list_complete: true as const, cacheStatus: null }
    },
  } as unknown as CloudflareKvNamespace
}

describe('Cloudflare Edge Fast-Paths (D1 Direct, SSE, Epoch Cache Invalidation & RBAC)', () => {
  const jwtSecret = 'super-secure-edge-fast-path-secret-key-2026-test'

  beforeEach(() => {
    resetEdgeFastPathCachesForTests()
  })

  it('verifies Web Crypto HMAC-SHA256 staff JWTs and rejects expired, MFA-pending, or tampered tokens', async () => {
    const { ids } = createMockCrmD1()
    const validToken = signStaffDerivedJwt(
      {
        sub: ids.USER_ADMIN,
        sid: ids.SESSION_LIVE,
        tenantId: ids.TENANT_A,
        orgId: ids.ORG_A1,
        email: 'admin@pc911.cloud',
        roles: ['SuperAdmin'],
      },
      jwtSecret,
    )

    const verified = await verifyEdgeStaffJwt(validToken, jwtSecret)
    expect(verified).not.toBeNull()
    expect(verified?.sub).toBe(ids.USER_ADMIN)
    expect(verified?.tenantId).toBe(ids.TENANT_A)
    expect(verified?.isSuperAdminClaim).toBe(true)

    const tampered = `${validToken.slice(0, -4)}aaaa`
    expect(await verifyEdgeStaffJwt(tampered, jwtSecret)).toBeNull()

    const mfaPending = signStaffDerivedJwt(
      { sub: ids.USER_ADMIN, mfa_pending: true },
      jwtSecret,
    )
    expect(await verifyEdgeStaffJwt(mfaPending, jwtSecret)).toBeNull()

    const expired = signStaffDerivedJwt(
      { sub: ids.USER_ADMIN, exp: Math.floor(Date.now() / 1000) - 30 },
      jwtSecret,
    )
    expect(await verifyEdgeStaffJwt(expired, jwtSecret)).toBeNull()
  })

  it('serves hot dashboard, switcher, notifications, progress, layout, AI, and SSE routes with exact shapes', async () => {
    const { db, ids } = createMockCrmD1()
    const kv = createInMemoryKv()
    const pending: Promise<unknown>[] = []
    const ctx: CloudflareExecutionContext = {
      waitUntil(p) {
        pending.push(p)
      },
      passThroughOnException() {},
    }
    const env: EdgeFastPathEnv = {
      CRM_DB: db,
      CACHE_KV: kv,
      JWT_SECRET: jwtSecret,
      TENANT_DATA_ENCRYPTION: 'false',
    }

    const token = signStaffDerivedJwt(
      {
        sub: ids.USER_ADMIN,
        sid: ids.SESSION_LIVE,
        tenantId: ids.TENANT_A,
        orgId: ids.ORG_A1,
        email: 'admin@pc911.cloud',
        roles: ['SuperAdmin'],
      },
      jwtSecret,
    )
    const headers = { cookie: `auth_token=${token}` }

    // 1. Organization switcher
    const switcher = await tryServeEdgeFastPath({
      request: new Request('https://crm.pc911itglobal.com/api/directory/organization-switcher', { headers }),
      env,
      ctx,
    })
    expect(switcher?.slice).toBe('mercato-edge')
    expect(switcher?.response.headers.get('x-om-fast-path')).toBe('d1-edge')
    const switcherJson = (await switcher!.response.json()) as {
      items: Array<{ id: string; name: string }>
      selectedId: string
      isSuperAdmin: boolean
      canManage: boolean
      tenants: Array<{ id: string }>
    }
    expect(switcherJson.isSuperAdmin).toBe(true)
    expect(switcherJson.canManage).toBe(true)
    expect(switcherJson.selectedId).toBe(ids.ORG_A1)
    expect(switcherJson.items[0]?.name).toBe('LATAM Enterprise Division')
    expect(switcherJson.tenants.length).toBe(2)

    // 2. Notifications unread-count + list
    const unread = await tryServeEdgeFastPath({
      request: new Request('https://crm.pc911itglobal.com/api/notifications/unread-count', { headers }),
      env,
      ctx,
    })
    expect(await unread!.response.json()).toEqual({ unreadCount: 3 })

    // 3. New Customers, New Deals (valueAmount as string!), Customer Todos, Next Interactions
    const dealsRes = await tryServeEdgeFastPath({
      request: new Request('https://crm.pc911itglobal.com/api/customers/dashboard/widgets/new-deals?limit=5', {
        headers,
      }),
      env,
      ctx,
    })
    const dealsJson = (await dealsRes!.response.json()) as {
      items: Array<{ title: string; valueAmount: string; valueCurrency: string }>
    }
    expect(dealsJson.items).toHaveLength(1)
    expect(dealsJson.items[0]?.title).toBe('Licencia Anual AI CRM Edge (300 seats)')
    expect(dealsJson.items[0]?.valueAmount).toBe('96000')
    expect(dealsJson.items[0]?.valueCurrency).toBe('USD')

    const todosRes = await tryServeEdgeFastPath({
      request: new Request('https://crm.pc911itglobal.com/api/customers/dashboard/widgets/customer-todos?limit=5', {
        headers,
      }),
      env,
      ctx,
    })
    const todosJson = (await todosRes!.response.json()) as {
      items: Array<{ todoTitle: string; entity: { displayName: string } }>
    }
    expect(todosJson.items[0]?.todoTitle).toBe('Enviar propuesta ejecutiva Q1')
    expect(todosJson.items[0]?.entity.displayName).toBe('Grupo Financiero Andino')

    // 4. Dashboard layout
    const layoutRes = await tryServeEdgeFastPath({
      request: new Request('https://crm.pc911itglobal.com/api/dashboards/layout', { headers }),
      env,
      ctx,
    })
    const layoutJson = (await layoutRes!.response.json()) as {
      layout: { items: unknown[] }
      canConfigure: boolean
      widgets: Array<{ id: string }>
      context: { userEmail: string }
    }
    expect(layoutJson.canConfigure).toBe(true)
    expect(layoutJson.layout.items).toHaveLength(2)
    expect(layoutJson.widgets.length).toBeGreaterThanOrEqual(4)
    expect(layoutJson.context.userEmail).toBe('admin@pc911.cloud')

    // 5. POST /api/auth/feature-check
    const fcRes = await tryServeEdgeFastPath({
      request: new Request('https://crm.pc911itglobal.com/api/auth/feature-check', {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({ features: ['customers.deals.view', 'dashboards.configure'] }),
      }),
      env,
      ctx,
    })
    expect(await fcRes!.response.json()).toEqual({
      ok: true,
      granted: ['customers.deals.view', 'dashboards.configure'],
      userId: ids.USER_ADMIN,
    })

    // 6. GET /api/progress/active
    const progRes = await tryServeEdgeFastPath({
      request: new Request('https://crm.pc911itglobal.com/api/progress/active', { headers }),
      env,
      ctx,
    })
    expect(await progRes!.response.json()).toEqual({ active: [], recentlyCompleted: [] })

    // 7. GET /api/events/stream SSE immediate handshake
    const abortCtrl = new AbortController()
    const sseRes = await tryServeEdgeFastPath({
      request: new Request('https://crm.pc911itglobal.com/api/events/stream', {
        headers,
        signal: abortCtrl.signal,
      }),
      env,
      ctx,
    })
    expect(sseRes?.slice).toBe('edge-sse')
    expect(sseRes?.response.status).toBe(200)
    expect(sseRes?.response.headers.get('content-type')).toBe('text/event-stream')
    const reader = sseRes!.response.body!.getReader()
    const firstChunk = await reader.read()
    expect(new TextDecoder().decode(firstChunk.value)).toBe(': connected\n\n')
    abortCtrl.abort()
    await Promise.all(pending.splice(0))
  })

  it('enforces multi-tenant & RBAC isolation and rejects revoked sessions', async () => {
    const { db, ids } = createMockCrmD1()
    const ctx: CloudflareExecutionContext = { waitUntil() {}, passThroughOnException() {} }
    const env: EdgeFastPathEnv = { CRM_DB: db, JWT_SECRET: jwtSecret }

    // Limited viewer lacks customers.widgets.new-deals feature -> 403 Forbidden
    const limitedToken = signStaffDerivedJwt(
      {
        sub: ids.USER_LIMITED,
        tenantId: ids.TENANT_A,
        orgId: ids.ORG_A1,
        roles: ['Viewer'],
      },
      jwtSecret,
    )
    const deniedDeals = await tryServeEdgeFastPath({
      request: new Request('https://crm.pc911itglobal.com/api/customers/dashboard/widgets/new-deals', {
        headers: { cookie: `auth_token=${limitedToken}` },
      }),
      env,
      ctx,
    })
    expect(deniedDeals?.response.status).toBe(403)

    // Limited viewer attempting cross-tenant override on allowed widget -> 403 Forbidden
    const crossTenant = await tryServeEdgeFastPath({
      request: new Request(
        `https://crm.pc911itglobal.com/api/customers/dashboard/widgets/new-customers?tenantId=${ids.TENANT_B}`,
        { headers: { cookie: `auth_token=${limitedToken}` } },
      ),
      env,
      ctx,
    })
    expect(crossTenant?.response.status).toBe(403)

    // Revoked session sid -> 401 Unauthorized
    const revokedSidToken = signStaffDerivedJwt(
      {
        sub: ids.USER_ADMIN,
        sid: 'deadbeef-dead-4eef-8eef-deadbeefdead',
        tenantId: ids.TENANT_A,
      },
      jwtSecret,
    )
    const revokedRes = await tryServeEdgeFastPath({
      request: new Request('https://crm.pc911itglobal.com/api/notifications/unread-count', {
        headers: { cookie: `auth_token=${revokedSidToken}` },
      }),
      env,
      ctx,
    })
    expect(revokedRes?.response.status).toBe(401)
  })

  it('serves pipelines, pipeline-stages, dictionaries, perspectives, auth/users, session/refresh, and root router directly from Edge D1', async () => {
    const { db, ids } = createMockCrmD1()
    const ctx: CloudflareExecutionContext = { waitUntil() {}, passThroughOnException() {} }
    const env: EdgeFastPathEnv = { CRM_DB: db, JWT_SECRET: jwtSecret }
    const token = signStaffDerivedJwt(
      {
        sub: ids.USER_ADMIN,
        sid: ids.SESSION_LIVE,
        tenantId: ids.TENANT_A,
        orgId: ids.ORG_A1,
        roles: ['SuperAdmin'],
      },
      jwtSecret,
    )
    const headers = { cookie: `auth_token=${token}; session_token=live-sess-token` }

    // 1. Pipelines
    const pipeRes = await tryServeEdgeFastPath({
      request: new Request('https://crm.pc911itglobal.com/api/customers/pipelines', { headers }),
      env,
      ctx,
    })
    expect(pipeRes?.slice).toBe('mercato-edge')
    const pipeJson = (await pipeRes!.response.json()) as { items: Array<{ name: string; isDefault: boolean }>; total: number }
    expect(pipeJson.total).toBe(1)
    expect(pipeJson.items[0]?.name).toBe('Enterprise Sales Pipeline')
    expect(pipeJson.items[0]?.isDefault).toBe(true)

    // 2. Pipeline stages (physical name/position -> JSON label/order + dictionary color/icon)
    const stagesRes = await tryServeEdgeFastPath({
      request: new Request('https://crm.pc911itglobal.com/api/customers/pipeline-stages', { headers }),
      env,
      ctx,
    })
    expect(stagesRes?.slice).toBe('mercato-edge')
    const stagesJson = (await stagesRes!.response.json()) as {
      items: Array<{ label: string; order: number; defaultProbability: number; color: string }>
    }
    expect(stagesJson.items[0]).toMatchObject({
      label: 'Qualification',
      order: 0,
      defaultProbability: 25,
      color: '#38bdf8',
    })

    // 3. Customer dictionaries
    const dictRes = await tryServeEdgeFastPath({
      request: new Request('https://crm.pc911itglobal.com/api/customers/dictionaries/deal-statuses', {
        headers,
      }),
      env,
      ctx,
    })
    expect(dictRes?.slice).toBe('mercato-edge')
    expect(await dictRes!.response.json()).toEqual({ sortMode: 'label_asc', items: [] })

    // 4. Table perspectives
    const perspRes = await tryServeEdgeFastPath({
      request: new Request('https://crm.pc911itglobal.com/api/perspectives/customers.deals.list', {
        headers,
      }),
      env,
      ctx,
    })
    expect(perspRes?.slice).toBe('mercato-edge')
    const perspJson = (await perspRes!.response.json()) as {
      tableId: string
      canApplyToRoles: boolean
      roles: Array<{ name: string }>
    }
    expect(perspJson.tableId).toBe('customers.deals.list')
    expect(perspJson.canApplyToRoles).toBe(true)
    expect(perspJson.roles[0]?.name).toBe('SuperAdmin')

    // 5. Auth users list
    const usersRes = await tryServeEdgeFastPath({
      request: new Request('https://crm.pc911itglobal.com/api/auth/users?pageSize=100', {
        headers: { cookie: `${headers.cookie}; om_selected_tenant=${ids.TENANT_A}` },
      }),
      env,
      ctx,
    })
    expect(usersRes?.slice).toBe('mercato-edge')
    const usersJson = (await usersRes!.response.json()) as {
      items: Array<{ email: string; organizationName: string }>
      total: number
      isSuperAdmin: boolean
    }
    expect(usersJson.total).toBe(1)
    expect(usersJson.isSuperAdmin).toBe(true)
    expect(usersJson.items[0]?.email).toBe('admin@pc911.cloud')
    expect(usersJson.items[0]?.organizationName).toBe('LATAM Enterprise Division')

    // 6. Fast session/refresh redirect when auth_token + session_token are already valid
    const refreshRes = await tryServeEdgeFastPath({
      request: new Request(
        'https://crm.pc911itglobal.com/api/auth/session/refresh?redirect=%2Fbackend',
        { headers },
      ),
      env,
      ctx,
    })
    expect(refreshRes?.slice).toBe('mercato-edge')
    expect(refreshRes?.response.status).toBe(302)
    expect(refreshRes?.response.headers.get('location')).toBe(
      'https://crm.pc911itglobal.com/backend',
    )

    // 7. Root / pure router redirect (defaults to /login; /start only when OM_ENABLE_START_PAGE=true)
    const rootAnon = await tryServeEdgeFastPath({
      request: new Request('https://crm.pc911itglobal.com/'),
      env,
      ctx,
    })
    expect(rootAnon?.response.status).toBe(307)
    expect(rootAnon?.response.headers.get('location')).toBe('https://crm.pc911itglobal.com/login')

    const rootWithStartEnabled = await tryServeEdgeFastPath({
      request: new Request('https://crm.pc911itglobal.com/'),
      env: { ...env, OM_ENABLE_START_PAGE: 'true' },
      ctx,
    })
    expect(rootWithStartEnabled?.response.status).toBe(307)
    expect(rootWithStartEnabled?.response.headers.get('location')).toBe(
      'https://crm.pc911itglobal.com/start',
    )
  })

  it('guarantees domain-scoped read-your-writes invalidation, /login?role=superadmin cache hits, and RSC redirect safety', async () => {
    const { db, ids } = createMockCrmD1()
    const kv = createInMemoryKv()
    const pending: Promise<unknown>[] = []
    const ctx: CloudflareExecutionContext = {
      waitUntil(p) {
        pending.push(p)
      },
      passThroughOnException() {},
    }
    const env: EdgeFastPathEnv = { CRM_DB: db, CACHE_KV: kv, JWT_SECRET: jwtSecret }

    const token = signStaffDerivedJwt(
      {
        sub: ids.USER_ADMIN,
        sid: ids.SESSION_LIVE,
        tenantId: ids.TENANT_A,
        orgId: ids.ORG_A1,
        roles: ['SuperAdmin'],
      },
      jwtSecret,
    )

    // 1. Populate both entities/definitions ('entities') and deals ('deals') edge caches
    const defsReq = new Request(
      'https://crm.pc911itglobal.com/api/entities/definitions?entityId=customers%3Acustomer_deal',
      { headers: { cookie: `auth_token=${token}` } },
    )
    const dealsListReq = new Request(
      'https://crm.pc911itglobal.com/api/customers/deals?page=1&pageSize=20&search=edge',
      { headers: { cookie: `auth_token=${token}` } },
    )
    await maybePopulateEdgeCachesAfterUpstream({
      request: defsReq,
      env,
      ctx,
      response: Response.json({ items: [], fieldsetsByEntity: {} }),
    })
    await maybePopulateEdgeCachesAfterUpstream({
      request: dealsListReq,
      env,
      ctx,
      response: Response.json({ items: [{ id: 'd1' }], total: 1, totalPages: 1 }),
    })
    await Promise.all(pending.splice(0))

    expect((await tryServeEdgeFastPath({ request: defsReq, env, ctx }))?.slice).toBe('edge-cache')
    expect((await tryServeEdgeFastPath({ request: dealsListReq, env, ctx }))?.slice).toBe('edge-cache')

    // 2. Mutating interactions (todos) bumps ONLY 'interactions' — keeping 'entities' & 'deals' warm!
    const interactionMut = await bumpTenantMutationEpoch({
      request: new Request('https://crm.pc911itglobal.com/api/customers/interactions', {
        method: 'POST',
        headers: { cookie: `auth_token=${token}` },
      }),
      env,
      ctx,
      response: Response.json({ id: 'todo-1' }, { status: 201 }),
    })
    await Promise.all(pending.splice(0))
    expect(interactionMut.headers.get('x-om-mutated-domains')).toBe('interactions')
    expect((await tryServeEdgeFastPath({ request: defsReq, env, ctx }))?.slice).toBe('edge-cache')
    expect((await tryServeEdgeFastPath({ request: dealsListReq, env, ctx }))?.slice).toBe('edge-cache')

    // 3. Mutating deals bumps 'deals' (evicting dealsListReq immediately) while keeping 'entities' warm!
    const dealMut = await bumpTenantMutationEpoch({
      request: new Request('https://crm.pc911itglobal.com/api/customers/deals', {
        method: 'POST',
        headers: { cookie: `auth_token=${token}` },
      }),
      env,
      ctx,
      response: Response.json({ id: 'new-deal' }, { status: 201 }),
    })
    await Promise.all(pending.splice(0))
    expect(dealMut.headers.get('x-om-mutated-domains')).toBe('deals')
    expect(dealMut.headers.get('set-cookie')).toContain('om_edge_epochs=')
    expect(await tryServeEdgeFastPath({ request: dealsListReq, env, ctx })).toBeNull()
    expect((await tryServeEdgeFastPath({ request: defsReq, env, ctx }))?.slice).toBe('edge-cache')

    // 4. Unauthenticated /login?role=superadmin caches per-(locale, query) avoiding React #418 hydration mismatch
    const loginRoleReq = new Request('https://crm.pc911itglobal.com/login?role=superadmin', {
      headers: { 'accept-language': 'en-US,en;q=0.9' },
    })
    await maybePopulateEdgeCachesAfterUpstream({
      request: loginRoleReq,
      env,
      ctx,
      response: new Response('<!doctype html><html lang="en"><body>Login SuperAdmin EN</body></html>', {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      }),
    })
    await Promise.all(pending.splice(0))

    // Spanish visitor or bare /login does NOT receive ?role=superadmin English HTML
    const loginEsMiss = await tryServeEdgeFastPath({
      request: new Request('https://crm.pc911itglobal.com/login?role=superadmin', {
        headers: { 'accept-language': 'es-ES,es;q=0.9' },
      }),
      env,
      ctx,
    })
    expect(loginEsMiss).toBeNull()
    const loginBareMiss = await tryServeEdgeFastPath({
      request: new Request('https://crm.pc911itglobal.com/login', {
        headers: { 'accept-language': 'en-US,en;q=0.9' },
      }),
      env,
      ctx,
    })
    expect(loginBareMiss).toBeNull()

    const loginRoleHit = await tryServeEdgeFastPath({
      request: new Request('https://crm.pc911itglobal.com/login?role=superadmin', {
        headers: { 'accept-language': 'en-US,en;q=0.9' },
      }),
      env,
      ctx,
    })
    expect(loginRoleHit?.slice).toBe('edge-cache')
    expect(await loginRoleHit!.response.text()).toContain('Login SuperAdmin EN')

    // 5. Authenticated /backend RSC refuses to cache poisoned NEXT_REDIRECT streams, caches clean RSC
    const backendRscReq = new Request('https://crm.pc911itglobal.com/backend?_rsc=abc12', {
      headers: {
        cookie: `auth_token=${token}`,
        rsc: '1',
        'next-router-state-tree': '%5B%22%22%5D',
      },
    })
    await maybePopulateEdgeCachesAfterUpstream({
      request: backendRscReq,
      env,
      ctx,
      response: new Response('0:["$","NEXT_REDIRECT;/api/auth/session/refresh?redirect=/backend"]', {
        status: 200,
        headers: { 'content-type': 'text/x-component; charset=utf-8' },
      }),
    })
    await Promise.all(pending.splice(0))
    expect(await tryServeEdgeFastPath({ request: backendRscReq, env, ctx })).toBeNull()

    await maybePopulateEdgeCachesAfterUpstream({
      request: backendRscReq,
      env,
      ctx,
      response: new Response('0:["$","main",null,{"children":"DashboardScreen"}]', {
        status: 200,
        headers: { 'content-type': 'text/x-component; charset=utf-8' },
      }),
    })
    await Promise.all(pending.splice(0))
    const cleanRscHit = await tryServeEdgeFastPath({
      request: new Request('https://crm.pc911itglobal.com/backend?_rsc=xyz99', {
        headers: {
          cookie: `auth_token=${token}`,
          rsc: '1',
          'next-router-state-tree': '%5B%22%22%5D',
        },
      }),
      env,
      ctx,
    })
    expect(cleanRscHit?.slice).toBe('edge-cache')
    expect(await cleanRscHit!.response.text()).toContain('DashboardScreen')
  })

  it('fast-paths customer dictionaries with ?locale=en while delegating ?locale=es upstream', async () => {
    const { db: baseDb, ids } = createMockCrmD1()
    const dbWithEntries: CloudflareD1Database = {
      ...baseDb,
      prepare(sql: string) {
        const stmt = baseDb.prepare(sql)
        if (!sql.includes('FROM customer_dictionary_entries')) return stmt
        return {
          ...stmt,
          bind(...binds: unknown[]) {
            return {
              ...stmt.bind(...binds),
              async all<TRow = Record<string, unknown>>() {
                return {
                  results: [
                    {
                      id: 'dict-deal-status-1',
                      value: 'open',
                      normalized_value: 'open',
                      label: 'Open',
                      color: '#22c55e',
                      icon: 'check',
                      activity_type_behavior: null,
                      organization_id: ids.ORG_A1,
                      created_at: '2026-12-06T00:00:00.000Z',
                      updated_at: '2026-12-06T00:00:00.000Z',
                    },
                  ] as unknown as TRow[],
                  success: true,
                  meta: { duration: 0.1, changes: 0, last_row_id: 0, rows_read: 1, rows_written: 0 },
                }
              },
            }
          },
        }
      },
    }
    const env: EdgeFastPathEnv = {
      CRM_DB: dbWithEntries,
      JWT_SECRET: jwtSecret,
    }
    const ctx: CloudflareExecutionContext = {
      waitUntil() {},
      passThroughOnException() {},
    }
    const token = signStaffDerivedJwt(
      {
        sub: ids.USER_ADMIN,
        sid: ids.SESSION_LIVE,
        tenantId: ids.TENANT_A,
        orgId: ids.ORG_A1,
        roles: ['SuperAdmin'],
      },
      jwtSecret,
    )

    const enRes = await tryServeEdgeFastPath({
      request: new Request('https://crm.pc911itglobal.com/api/customers/dictionaries/deal-statuses?locale=en', {
        headers: { cookie: `auth_token=${token}` },
      }),
      env,
      ctx,
    })
    expect(enRes?.slice).toBe('mercato-edge')
    expect(enRes?.response.status).toBe(200)
    await expect(enRes?.response.json()).resolves.toMatchObject({
      items: [expect.objectContaining({ value: 'open', label: 'Open' })],
    })

    const esRes = await tryServeEdgeFastPath({
      request: new Request('https://crm.pc911itglobal.com/api/customers/dictionaries/deal-statuses?locale=es', {
        headers: { cookie: `auth_token=${token}` },
      }),
      env,
      ctx,
    })
    expect(esRes).toBeNull()
  })

  it('serves /api/customers/deals/aggregate directly from Edge D1 for single-currency scopes and delegates complex filters', async () => {
    const { db: baseDb, ids } = createMockCrmD1()
    const pipelineId = 'b1000000-0000-4000-8000-000000000001'
    const stageNegotiation = 'b2000000-0000-4000-8000-000000000003'
    const stageWon = 'b2000000-0000-4000-8000-000000000004'

    const dbWithAggregate: CloudflareD1Database = {
      ...baseDb,
      prepare(sql: string) {
        const stmt = baseDb.prepare(sql)
        if (!sql.includes('FROM currencies') && !sql.includes('SUM(value_amount)')) return stmt
        return {
          ...stmt,
          bind(...binds: unknown[]) {
            return {
              ...stmt.bind(...binds),
              async all<TRow = Record<string, unknown>>() {
                if (sql.includes('FROM currencies')) {
                  return {
                    results: [{ code: 'USD' }] as unknown as TRow[],
                    success: true,
                    meta: { duration: 0.1, changes: 0, last_row_id: 0, rows_read: 1, rows_written: 0 },
                  }
                }
                return {
                  results: [
                    {
                      stage_id: stageNegotiation,
                      currency: 'USD',
                      total: 221000,
                      count: 2,
                      open_count: 2,
                    },
                    {
                      stage_id: stageWon,
                      currency: 'USD',
                      total: 68500,
                      count: 1,
                      open_count: 0,
                    },
                  ] as unknown as TRow[],
                  success: true,
                  meta: { duration: 0.1, changes: 0, last_row_id: 0, rows_read: 2, rows_written: 0 },
                }
              },
            }
          },
        }
      },
    }
    const env: EdgeFastPathEnv = { CRM_DB: dbWithAggregate, JWT_SECRET: jwtSecret }
    const ctx: CloudflareExecutionContext = { waitUntil() {}, passThroughOnException() {} }
    const token = signStaffDerivedJwt(
      {
        sub: ids.USER_ADMIN,
        sid: ids.SESSION_LIVE,
        tenantId: ids.TENANT_A,
        orgId: ids.ORG_A1,
        roles: ['SuperAdmin'],
      },
      jwtSecret,
    )

    const okRes = await tryServeEdgeFastPath({
      request: new Request(
        `https://crm.pc911itglobal.com/api/customers/deals/aggregate?pipelineId=${pipelineId}`,
        { headers: { cookie: `auth_token=${token}` } },
      ),
      env,
      ctx,
    })
    expect(okRes?.slice).toBe('mercato-edge')
    expect(okRes?.response.status).toBe(200)
    await expect(okRes?.response.json()).resolves.toEqual({
      baseCurrencyCode: 'USD',
      perStage: [
        {
          stageId: stageNegotiation,
          count: 2,
          openCount: 2,
          totalInBaseCurrency: 221000,
          totalInBaseCurrencyExact: '221000',
          byCurrency: [{ currency: 'USD', total: 221000, totalExact: '221000', count: 2 }],
          convertedAll: true,
          missingRateCurrencies: [],
        },
        {
          stageId: stageWon,
          count: 1,
          openCount: 0,
          totalInBaseCurrency: 68500,
          totalInBaseCurrencyExact: '68500',
          byCurrency: [{ currency: 'USD', total: 68500, totalExact: '68500', count: 1 }],
          convertedAll: true,
          missingRateCurrencies: [],
        },
      ],
    })

    const filteredRes = await tryServeEdgeFastPath({
      request: new Request(
        `https://crm.pc911itglobal.com/api/customers/deals/aggregate?pipelineId=${pipelineId}&isStuck=true`,
        { headers: { cookie: `auth_token=${token}` } },
      ),
      env,
      ctx,
    })
    expect(filteredRes).toBeNull()
  })

  it('serves standard GET /api/customers/deals and GET /api/customers/companies directly from Edge D1 and delegates complex queries', async () => {
    const { db: baseDb, ids } = createMockCrmD1()
    const pipelineId = 'b1000000-0000-4000-8000-000000000001'
    const stageNegotiation = 'b2000000-0000-4000-8000-000000000003'
    const dealId = '908397a3-af2f-426f-8acd-552f4a965f55'
    const companyId = 'e0777b7d-4289-49e1-9a7d-534fb1943319'

    const dbWithList: CloudflareD1Database = {
      ...baseDb,
      prepare(sql: string) {
        const stmt = baseDb.prepare(sql)
        const q = sql.replace(/\s+/g, ' ').trim()
        const isDealsOrCompaniesMock =
          q.includes('FROM custom_field_values') ||
          q.includes('FROM customer_deals') ||
          q.includes('FROM customer_settings') ||
          q.includes('FROM customer_deal_people') ||
          q.includes('FROM customer_deal_companies') ||
          q.includes('FROM customer_interactions') ||
          q.includes('FROM customer_deal_stage_transitions') ||
          q.includes('FROM customer_entities ce')
        if (!isDealsOrCompaniesMock) return stmt

        return {
          ...stmt,
          bind(...binds: unknown[]) {
            const boundStmt = stmt.bind(...binds)
            return {
              ...boundStmt,
              async all<TRow = Record<string, unknown>>() {
                if (q.includes('FROM custom_field_values') || q.includes('FROM customer_settings')) {
                  return {
                    results: [{ cnt: 0 }] as unknown as TRow[],
                    success: true,
                    meta: { duration: 0.1, changes: 0, last_row_id: 0, rows_read: 1, rows_written: 0 },
                  }
                }
                if (q.includes('COUNT(*) AS cnt FROM customer_deals')) {
                  return {
                    results: [{ cnt: 1 }] as unknown as TRow[],
                    success: true,
                    meta: { duration: 0.1, changes: 0, last_row_id: 0, rows_read: 1, rows_written: 0 },
                  }
                }
                if (q.includes('FROM customer_deals')) {
                  return {
                    results: [
                      {
                        id: dealId,
                        title: 'Licencia Anual AI CRM Edge (300 seats)',
                        description: 'Enterprise AI CRM',
                        status: 'open',
                        pipeline_stage: 'Negotiation',
                        pipeline_id: pipelineId,
                        pipeline_stage_id: stageNegotiation,
                        value_amount: 96000,
                        value_currency: 'USD',
                        probability: 87,
                        expected_close_at: null,
                        owner_user_id: null,
                        created_by_user_id: null,
                        source: 'Direct Enterprise',
                        closure_outcome: null,
                        loss_reason_id: null,
                        loss_notes: null,
                        organization_id: ids.ORG_A1,
                        tenant_id: ids.TENANT_A,
                        created_at: new Date().toISOString(),
                        updated_at: '2026-12-06T05:57:56.240Z',
                      },
                    ] as unknown as TRow[],
                    success: true,
                    meta: { duration: 0.1, changes: 0, last_row_id: 0, rows_read: 1, rows_written: 0 },
                  }
                }
                if (q.includes('FROM customer_deal_companies')) {
                  return {
                    results: [
                      {
                        deal_id: dealId,
                        entity_id: companyId,
                        display_name: 'Grupo Financiero Andino',
                      },
                    ] as unknown as TRow[],
                    success: true,
                    meta: { duration: 0.1, changes: 0, last_row_id: 0, rows_read: 1, rows_written: 0 },
                  }
                }
                if (q.includes('FROM customer_interactions')) {
                  return {
                    results: [{ deal_id: dealId, cnt: 2 }] as unknown as TRow[],
                    success: true,
                    meta: { duration: 0.1, changes: 0, last_row_id: 0, rows_read: 1, rows_written: 0 },
                  }
                }
                if (q.includes('COUNT(*) AS cnt FROM customer_entities ce')) {
                  return {
                    results: [{ cnt: 1 }] as unknown as TRow[],
                    success: true,
                    meta: { duration: 0.1, changes: 0, last_row_id: 0, rows_read: 1, rows_written: 0 },
                  }
                }
                if (q.includes('FROM customer_entities ce')) {
                  return {
                    results: [
                      {
                        id: companyId,
                        display_name: 'Grupo Financiero Andino',
                        description: null,
                        owner_user_id: null,
                        created_by_user_id: null,
                        primary_email: null,
                        primary_phone: null,
                        status: 'active',
                        is_active: 1,
                        lifecycle_stage: null,
                        source: null,
                        next_interaction_at: null,
                        next_interaction_name: null,
                        next_interaction_ref_id: null,
                        next_interaction_icon: null,
                        next_interaction_color: null,
                        organization_id: ids.ORG_A1,
                        tenant_id: ids.TENANT_A,
                        created_at: '2026-12-06T01:35:21.155Z',
                        updated_at: '2026-12-06 13:07:50',
                        legal_name: 'Grupo Financiero Andino S.A.',
                        brand_name: 'Grupo Financiero Andino',
                        domain: 'grupofinancieroandino.com',
                        website_url: 'https://grupofinancieroandino.com',
                        industry: 'Financial Services',
                        size_bucket: '250-1000',
                        annual_revenue: '48000000',
                        tax_id: null,
                        parent_company_id: null,
                      },
                    ] as unknown as TRow[],
                    success: true,
                    meta: { duration: 0.1, changes: 0, last_row_id: 0, rows_read: 1, rows_written: 0 },
                  }
                }
                return {
                  results: [] as TRow[],
                  success: true,
                  meta: { duration: 0.1, changes: 0, last_row_id: 0, rows_read: 0, rows_written: 0 },
                }
              },
            }
          },
        }
      },
    }

    const env: EdgeFastPathEnv = { CRM_DB: dbWithList, JWT_SECRET: jwtSecret }
    const ctx: CloudflareExecutionContext = { waitUntil() {}, passThroughOnException() {} }
    const token = signStaffDerivedJwt(
      {
        sub: ids.USER_ADMIN,
        sid: ids.SESSION_LIVE,
        tenantId: ids.TENANT_A,
        orgId: ids.ORG_A1,
        roles: ['SuperAdmin'],
      },
      jwtSecret,
    )

    const dealsRes = await tryServeEdgeFastPath({
      request: new Request(
        `https://crm.pc911itglobal.com/api/customers/deals?page=1&pageSize=25&pipelineId=${pipelineId}&pipelineStageId=${stageNegotiation}&sortField=updatedAt&sortDir=desc`,
        { headers: { cookie: `auth_token=${token}` } },
      ),
      env,
      ctx,
    })
    expect(dealsRes?.slice).toBe('mercato-edge')
    expect(dealsRes?.response.status).toBe(200)
    await expect(dealsRes?.response.json()).resolves.toMatchObject({
      total: 1,
      page: 1,
      pageSize: 25,
      totalPages: 1,
      _meta: { enrichedBy: ['customers.deal-pipeline-state', 'integrations.external-id-mapping'] },
      items: [
        expect.objectContaining({
          id: dealId,
          value_amount: 96000,
          probability: 87,
          companyIds: [companyId],
          companies: [{ id: companyId, label: 'Grupo Financiero Andino' }],
          _pipeline: expect.objectContaining({
            openActivitiesCount: 2,
            isStuck: false,
            isOverdue: false,
          }),
          _integrations: {},
        }),
      ],
    })

    const companiesRes = await tryServeEdgeFastPath({
      request: new Request('https://crm.pc911itglobal.com/api/customers/companies?page=1&pageSize=20', {
        headers: { cookie: `auth_token=${token}` },
      }),
      env,
      ctx,
    })
    expect(companiesRes?.slice).toBe('mercato-edge')
    expect(companiesRes?.response.status).toBe(200)
    await expect(companiesRes?.response.json()).resolves.toMatchObject({
      total: 1,
      page: 1,
      pageSize: 20,
      totalPages: 1,
      _meta: { enrichedBy: ['integrations.external-id-mapping'] },
      items: [
        expect.objectContaining({
          id: companyId,
          display_name: 'Grupo Financiero Andino',
          legal_name: 'Grupo Financiero Andino S.A.',
          annual_revenue: '48000000',
          _integrations: {},
        }),
      ],
    })

    expect(
      await tryServeEdgeFastPath({
        request: new Request('https://crm.pc911itglobal.com/api/customers/deals?isStuck=true', {
          headers: { cookie: `auth_token=${token}` },
        }),
        env,
        ctx,
      }),
    ).toBeNull()
    expect(
      await tryServeEdgeFastPath({
        request: new Request('https://crm.pc911itglobal.com/api/customers/companies?search=Andino', {
          headers: { cookie: `auth_token=${token}` },
        }),
        env,
        ctx,
      }),
    ).toBeNull()
  })
})

describe('shell cfCache Vary invariant and work-inbox / AI settings metadata cache', () => {
  const jwtSecret = 'unit-test-edge-fast-path-secret-0123456789'

  beforeEach(() => {
    resetEdgeFastPathCachesForTests()
  })

  it('caches /api/ai_assistant/settings and /api/workflows/work-inbox with scoped invalidation', async () => {
    expect(isEdgeCacheableMetadataGet('/api/ai_assistant/settings')).toBe('ai')
    expect(resolveCacheDomainForReadPathname('/api/ai_assistant/settings')).toBe('ai_meta')
    expect(isEdgeCacheableMetadataGet('/api/workflows/work-inbox')).toBe('meta')

    const { db, ids } = createMockCrmD1()
    const pending: Promise<unknown>[] = []
    const ctx: CloudflareExecutionContext = {
      waitUntil(p) {
        pending.push(p)
      },
      passThroughOnException() {},
    }
    const env: EdgeFastPathEnv = { CRM_DB: db, JWT_SECRET: jwtSecret }
    const token = signStaffDerivedJwt(
      {
        sub: ids.USER_ADMIN,
        sid: ids.SESSION_LIVE,
        tenantId: ids.TENANT_A,
        orgId: ids.ORG_A1,
        roles: ['SuperAdmin'],
      },
      jwtSecret,
    )

    const aiSettingsReq = new Request('https://crm.pc911itglobal.com/api/ai_assistant/settings', {
      headers: { cookie: `auth_token=${token}` },
    })
    const workInboxReq = new Request(
      'https://crm.pc911itglobal.com/api/workflows/work-inbox?limit=50&offset=0&myWork=true',
      { headers: { cookie: `auth_token=${token}` } },
    )

    await maybePopulateEdgeCachesAfterUpstream({
      request: aiSettingsReq,
      env,
      ctx,
      response: Response.json(
        { enabled: true, model: 'workers-ai' },
        { status: 200, headers: { 'cache-control': 'private, no-store' } },
      ),
    })
    await maybePopulateEdgeCachesAfterUpstream({
      request: workInboxReq,
      env,
      ctx,
      response: Response.json(
        { items: [], total: 0 },
        { status: 200, headers: { 'cache-control': 'private, no-store' } },
      ),
    })
    await Promise.all(pending.splice(0))

    const aiHit = await tryServeEdgeFastPath({ request: aiSettingsReq, env, ctx })
    expect(aiHit?.slice).toBe('edge-cache')
    expect(aiHit?.response.headers.get('x-om-fast-path')).toBe('edge-cache')
    expect(aiHit?.response.headers.get('cache-control')).toBe('private, no-store')

    const inboxHit = await tryServeEdgeFastPath({ request: workInboxReq, env, ctx })
    expect(inboxHit?.slice).toBe('edge-cache')
    expect(inboxHit?.response.headers.get('x-om-fast-path')).toBe('edge-cache')
    expect(inboxHit?.response.headers.get('cache-control')).toBe('private, no-store')

    const aiMut = await bumpTenantMutationEpoch({
      request: new Request('https://crm.pc911itglobal.com/api/ai_assistant/settings', {
        method: 'POST',
        headers: { cookie: `auth_token=${token}` },
      }),
      env,
      ctx,
      response: Response.json({ ok: true }, { status: 200 }),
    })
    await Promise.all(pending.splice(0))
    expect(aiMut.headers.get('x-om-mutated-domains')).toBe('ai_meta')
    expect(await tryServeEdgeFastPath({ request: aiSettingsReq, env, ctx })).toBeNull()
    expect((await tryServeEdgeFastPath({ request: workInboxReq, env, ctx }))?.slice).toBe(
      'edge-cache',
    )
  })

  it('omits Vary headers from internal cfCache.put responses while preserving Vary on client responses', async () => {
    const sourcePath = path.resolve(__dirname, '../../cloudflare/edge-fast-paths.ts')
    const source = fs.readFileSync(sourcePath, 'utf8')
    const putBlocks = source.match(/await cfCache\.put\([\s\S]*?\n\s*\)/g) ?? []
    expect(putBlocks.length).toBeGreaterThanOrEqual(3)
    for (const block of putBlocks) {
      expect(block).not.toMatch(/\bvary\s*:/i)
    }

    const { db, ids } = createMockCrmD1()
    const pending: Promise<unknown>[] = []
    const ctx: CloudflareExecutionContext = {
      waitUntil(p) {
        pending.push(p)
      },
      passThroughOnException() {},
    }
    const env: EdgeFastPathEnv = { CRM_DB: db, JWT_SECRET: jwtSecret }
    const token = signStaffDerivedJwt(
      {
        sub: ids.USER_ADMIN,
        sid: ids.SESSION_LIVE,
        tenantId: ids.TENANT_A,
        orgId: ids.ORG_A1,
        roles: ['SuperAdmin'],
      },
      jwtSecret,
    )

    const loginClientRes = await maybePopulateEdgeCachesAfterUpstream({
      request: new Request('https://crm.pc911itglobal.com/login', {
        headers: { 'accept-language': 'en-US,en;q=0.9' },
      }),
      env,
      ctx,
      response: new Response('<!doctype html><html><body>Login</body></html>', {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      }),
    })
    const loginVary = loginClientRes.headers.get('vary') ?? ''
    expect(loginVary).toContain('RSC')
    expect(loginVary).toContain('Accept-Language')

    const backendClientRes = await maybePopulateEdgeCachesAfterUpstream({
      request: new Request('https://crm.pc911itglobal.com/backend', {
        headers: { cookie: `auth_token=${token}` },
      }),
      env,
      ctx,
      response: new Response('<!doctype html><html><body>Backend</body></html>', {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      }),
    })
    const backendVary = backendClientRes.headers.get('vary') ?? ''
    expect(backendVary).toContain('RSC')
    expect(backendVary).toContain('Cookie')

    await Promise.all(pending.splice(0))
  })
})

describe('login redirect shell normalization, KV syncedEpoch, query_index/status cache & interactions D1 fast-path', () => {
  const jwtSecret = 'unit-test-edge-fast-path-secret-0123456789'

  beforeEach(() => {
    resetEdgeFastPathCachesForTests()
  })

  it('normalizes /login?redirect= shell cache key while keeping ?role=superadmin distinct and caching query_index/status', async () => {
    expect(isEdgeCacheableMetadataGet('/api/query_index/status')).toBe('meta')

    const { db } = createMockCrmD1()
    const pending: Promise<unknown>[] = []
    const ctx: CloudflareExecutionContext = {
      waitUntil(p) {
        pending.push(p)
      },
      passThroughOnException() {},
    }
    const env: EdgeFastPathEnv = { CRM_DB: db, JWT_SECRET: jwtSecret }

    await maybePopulateEdgeCachesAfterUpstream({
      request: new Request('https://crm.pc911itglobal.com/login', {
        headers: { 'accept-language': 'en-US,en;q=0.9' },
      }),
      env,
      ctx,
      response: new Response('<!doctype html><html lang="en"><body>Bare Login EN</body></html>', {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      }),
    })
    await Promise.all(pending.splice(0))

    const redirectHit = await tryServeEdgeFastPath({
      request: new Request('https://crm.pc911itglobal.com/login?redirect=%2Fbackend%2Fcustomers%2Fdeals', {
        headers: { 'accept-language': 'en-US,en;q=0.9' },
      }),
      env,
      ctx,
    })
    expect(redirectHit?.slice).toBe('edge-cache')
    expect(await redirectHit!.response.text()).toContain('Bare Login EN')

    const roleSuperadminMiss = await tryServeEdgeFastPath({
      request: new Request('https://crm.pc911itglobal.com/login?role=superadmin', {
        headers: { 'accept-language': 'en-US,en;q=0.9' },
      }),
      env,
      ctx,
    })
    expect(roleSuperadminMiss).toBeNull()
  })

  it('uses KV syncedEpoch on the first request in a cold isolate when resolving /backend shell cache', async () => {
    const { db, ids } = createMockCrmD1()
    const kv = createInMemoryKv()
    await kv.put(`_om:epoch:v2:${ids.TENANT_A.toLowerCase()}:shell`, '42')
    await kv.put(
      `_om:auth_shell:v2:html:${ids.USER_ADMIN}:${ids.TENANT_A}:${ids.ORG_A1}:en:0:42:/backend`,
      '<!doctype html><html><body>Backend Epoch 42</body></html>',
    )

    const env: EdgeFastPathEnv = { CRM_DB: db, CACHE_KV: kv, JWT_SECRET: jwtSecret }
    const ctx: CloudflareExecutionContext = { waitUntil() {}, passThroughOnException() {} }
    const token = signStaffDerivedJwt(
      {
        sub: ids.USER_ADMIN,
        sid: ids.SESSION_LIVE,
        tenantId: ids.TENANT_A,
        orgId: ids.ORG_A1,
        roles: ['SuperAdmin'],
      },
      jwtSecret,
    )

    const coldFirstHit = await tryServeEdgeFastPath({
      request: new Request('https://crm.pc911itglobal.com/backend', {
        headers: {
          cookie: `auth_token=${token}`,
          'accept-language': 'en-US,en;q=0.9',
        },
      }),
      env,
      ctx,
    })
    expect(coldFirstHit?.slice).toBe('edge-cache')
    expect(await coldFirstHit!.response.text()).toContain('Backend Epoch 42')
  })

  it('serves standard GET /api/customers/interactions directly from Edge D1 and delegates complex queries', async () => {
    const { db: baseDb, ids } = createMockCrmD1()
    const companyId = 'e0777b7d-4289-49e1-9a7d-534fb1943319'
    const dealId = '908397a3-af2f-426f-8acd-552f4a965f55'
    const interactionId = 'a5555555-5555-4555-8555-555555555555'

    const dbWithInteractions: CloudflareD1Database = {
      ...baseDb,
      prepare(sql: string) {
        const stmt = baseDb.prepare(sql)
        const q = sql.replace(/\s+/g, ' ').trim()
        if (!q.includes('FROM custom_field_values') && !q.includes('FROM customer_interactions ci')) {
          return stmt
        }
        return {
          ...stmt,
          bind(...binds: unknown[]) {
            const boundStmt = stmt.bind(...binds)
            return {
              ...boundStmt,
              async all<TRow = Record<string, unknown>>() {
                if (q.includes('FROM custom_field_values')) {
                  return {
                    results: [{ cnt: 0 }] as unknown as TRow[],
                    success: true,
                    meta: { duration: 0.1, changes: 0, last_row_id: 0, rows_read: 1, rows_written: 0 },
                  }
                }
                return {
                  results: [
                    {
                      id: interactionId,
                      entity_id: companyId,
                      deal_id: dealId,
                      interaction_type: 'note',
                      title: 'QA Edge Write Probe',
                      body: 'E2E automated check',
                      body_format: null,
                      status: 'planned',
                      scheduled_at: null,
                      occurred_at: '2026-12-06T08:00:00.000Z',
                      priority: 1,
                      author_user_id: ids.USER_ADMIN,
                      owner_user_id: ids.USER_ADMIN,
                      external_message_id: null,
                      appearance_icon: null,
                      appearance_color: null,
                      source: null,
                      duration_minutes: null,
                      timezone: null,
                      location: null,
                      all_day: null,
                      recurrence_rule: null,
                      recurrence_end: null,
                      participants: null,
                      reminder_minutes: null,
                      visibility: null,
                      channel_id: null,
                      linked_entities: null,
                      guest_permissions: null,
                      pinned: 0,
                      organization_id: ids.ORG_A1,
                      tenant_id: ids.TENANT_A,
                      created_at: '2026-12-06T08:00:00.000Z',
                      updated_at: '2026-12-06T08:00:00.000Z',
                      author_name: 'PC911 Cloud Admin',
                      author_email: 'admin@pc911.cloud',
                      deal_title: 'Licencia Anual AI CRM Edge (300 seats)',
                    },
                  ] as unknown as TRow[],
                  success: true,
                  meta: { duration: 0.1, changes: 0, last_row_id: 0, rows_read: 1, rows_written: 0 },
                }
              },
            }
          },
        }
      },
    }

    const env: EdgeFastPathEnv = { CRM_DB: dbWithInteractions, JWT_SECRET: jwtSecret }
    const ctx: CloudflareExecutionContext = { waitUntil() {}, passThroughOnException() {} }
    const token = signStaffDerivedJwt(
      {
        sub: ids.USER_ADMIN,
        sid: ids.SESSION_LIVE,
        tenantId: ids.TENANT_A,
        orgId: ids.ORG_A1,
        roles: ['SuperAdmin'],
      },
      jwtSecret,
    )

    const fastRes = await tryServeEdgeFastPath({
      request: new Request(
        `https://crm.pc911itglobal.com/api/customers/interactions?entityId=${companyId}`,
        { headers: { cookie: `auth_token=${token}` } },
      ),
      env,
      ctx,
    })
    expect(fastRes?.slice).toBe('mercato-edge')
    expect(fastRes?.response.status).toBe(200)
    await expect(fastRes?.response.json()).resolves.toMatchObject({
      _meta: { enrichedBy: ['integrations.external-id-mapping'] },
      items: [
        expect.objectContaining({
          id: interactionId,
          entityId: companyId,
          dealId,
          interactionType: 'note',
          title: 'QA Edge Write Probe',
          body: 'E2E automated check',
          status: 'planned',
          pinned: false,
          authorName: 'PC911 Cloud Admin',
          authorEmail: 'admin@pc911.cloud',
          dealTitle: 'Licencia Anual AI CRM Edge (300 seats)',
          customValues: null,
          _integrations: {},
        }),
      ],
    })

    expect(
      await tryServeEdgeFastPath({
        request: new Request(
          `https://crm.pc911itglobal.com/api/customers/interactions?entityId=${companyId}&search=foo`,
          { headers: { cookie: `auth_token=${token}` } },
        ),
        env,
        ctx,
      }),
    ).toBeNull()
    expect(
      await tryServeEdgeFastPath({
        request: new Request(
          `https://crm.pc911itglobal.com/api/customers/interactions?entityId=${companyId}&cursor=abc`,
          { headers: { cookie: `auth_token=${token}` } },
        ),
        env,
        ctx,
      }),
    ).toBeNull()
  })
})

describe('dashboards domain isolation and .txt synthetic Cache API keys', () => {
  const jwtSecret = 'unit-test-edge-fast-path-secret-0123456789'

  beforeEach(() => {
    resetEdgeFastPathCachesForTests()
  })

  it('isolates /api/dashboards/layout into the dashboards cache domain so mutations preserve /backend shell and nav', async () => {
    expect(resolveMutatedDomainsForPathname('/api/dashboards/layout')).toEqual(['dashboards'])
    expect(resolveCacheDomainForReadPathname('/api/dashboards/layout')).toBe('dashboards')

    const { db: baseDb, ids } = createMockCrmD1()
    let dashboardLayoutQueries = 0
    const db: CloudflareD1Database = {
      ...baseDb,
      prepare(sql: string) {
        const stmt = baseDb.prepare(sql)
        if (!sql.includes('FROM dashboard_layouts')) return stmt
        return {
          ...stmt,
          bind(...binds: unknown[]) {
            const bound = stmt.bind(...binds)
            return {
              ...bound,
              async all<TRow = Record<string, unknown>>() {
                dashboardLayoutQueries += 1
                return bound.all<TRow>()
              },
            }
          },
        }
      },
    }

    const kv = createInMemoryKv()
    const pending: Promise<unknown>[] = []
    const ctx: CloudflareExecutionContext = {
      waitUntil(p) {
        pending.push(p)
      },
      passThroughOnException() {},
    }
    const env: EdgeFastPathEnv = { CRM_DB: db, CACHE_KV: kv, JWT_SECRET: jwtSecret }
    const token = signStaffDerivedJwt(
      {
        sub: ids.USER_ADMIN,
        sid: ids.SESSION_LIVE,
        tenantId: ids.TENANT_A,
        orgId: ids.ORG_A1,
        roles: ['SuperAdmin'],
      },
      jwtSecret,
    )

    const backendReq = new Request('https://crm.pc911itglobal.com/backend', {
      headers: { cookie: `auth_token=${token}`, 'accept-language': 'en-US,en;q=0.9' },
    })
    const navReq = new Request('https://crm.pc911itglobal.com/api/auth/admin/nav', {
      headers: { cookie: `auth_token=${token}`, 'accept-language': 'en-US,en;q=0.9' },
    })
    const layoutReq = new Request('https://crm.pc911itglobal.com/api/dashboards/layout', {
      headers: { cookie: `auth_token=${token}`, 'accept-language': 'en-US,en;q=0.9' },
    })

    await maybePopulateEdgeCachesAfterUpstream({
      request: backendReq,
      env,
      ctx,
      response: new Response('<!doctype html><html><body>Backend Warm</body></html>', {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      }),
    })
    await maybePopulateEdgeCachesAfterUpstream({
      request: navReq,
      env,
      ctx,
      response: Response.json({ sections: [{ title: 'CRM' }] }),
    })
    await Promise.all(pending.splice(0))

    // Warm GET /api/dashboards/layout (1 D1 read), then repeat (0 D1 reads from layoutMemoKey cache)
    const firstLayoutRes = await tryServeEdgeFastPath({ request: layoutReq, env, ctx })
    expect(firstLayoutRes?.slice).toBe('mercato-edge')
    expect(dashboardLayoutQueries).toBe(1)

    const cachedLayoutRes = await tryServeEdgeFastPath({ request: layoutReq, env, ctx })
    expect(cachedLayoutRes?.slice).toBe('mercato-edge')
    expect(dashboardLayoutQueries).toBe(1)

    // Mutate PUT /api/dashboards/layout -> bumps ONLY 'dashboards'
    const putMut = await bumpTenantMutationEpoch({
      request: new Request('https://crm.pc911itglobal.com/api/dashboards/layout', {
        method: 'PUT',
        headers: { cookie: `auth_token=${token}` },
      }),
      env,
      ctx,
      response: Response.json({ ok: true }),
    })
    await Promise.all(pending.splice(0))
    expect(putMut.headers.get('x-om-mutated-domains')).toBe('dashboards')

    // /backend shell and /api/auth/admin/nav MUST remain warm in edge-cache!
    expect((await tryServeEdgeFastPath({ request: backendReq, env, ctx }))?.slice).toBe('edge-cache')
    expect((await tryServeEdgeFastPath({ request: navReq, env, ctx }))?.slice).toBe('edge-cache')

    // layoutMemoKey MUST have been evicted and re-read from D1
    const afterPutLayoutRes = await tryServeEdgeFastPath({ request: layoutReq, env, ctx })
    expect(afterPutLayoutRes?.slice).toBe('mercato-edge')
    expect(dashboardLayoutQueries).toBe(2)
  })

  it('uses .txt synthetic Cache API URLs without query strings for cfCache.put and cfCache.match', async () => {
    const store = new Map<string, Response>()
    const putUrls: string[] = []
    const matchUrls: string[] = []
    const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'caches')

    Object.defineProperty(globalThis, 'caches', {
      configurable: true,
      writable: true,
      value: {
        default: {
          async put(req: Request, res: Response) {
            putUrls.push(req.url)
            store.set(req.url, res)
          },
          async match(req: Request) {
            matchUrls.push(req.url)
            const hit = store.get(req.url)
            return hit ? hit.clone() : undefined
          },
        },
      },
    })

    try {
      const { db, ids } = createMockCrmD1()
      const pending: Promise<unknown>[] = []
      const ctx: CloudflareExecutionContext = {
        waitUntil(p) {
          pending.push(p)
        },
        passThroughOnException() {},
      }
      const env: EdgeFastPathEnv = { CRM_DB: db, JWT_SECRET: jwtSecret }
      const token = signStaffDerivedJwt(
        {
          sub: ids.USER_ADMIN,
          sid: ids.SESSION_LIVE,
          tenantId: ids.TENANT_A,
          orgId: ids.ORG_A1,
          roles: ['SuperAdmin'],
        },
        jwtSecret,
      )

      const loginReq = new Request('https://crm.pc911itglobal.com/login?role=superadmin', {
        headers: { 'accept-language': 'en-US,en;q=0.9' },
      })
      const backendReq = new Request('https://crm.pc911itglobal.com/backend', {
        headers: { cookie: `auth_token=${token}`, 'accept-language': 'en-US,en;q=0.9' },
      })
      const navReq = new Request('https://crm.pc911itglobal.com/api/auth/admin/nav', {
        headers: { cookie: `auth_token=${token}`, 'accept-language': 'en-US,en;q=0.9' },
      })

      await maybePopulateEdgeCachesAfterUpstream({
        request: loginReq,
        env,
        ctx,
        response: new Response('<!doctype html><html><body>Login SuperAdmin</body></html>', {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        }),
      })
      await maybePopulateEdgeCachesAfterUpstream({
        request: backendReq,
        env,
        ctx,
        response: new Response('<!doctype html><html><body>Backend Shell</body></html>', {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        }),
      })
      await maybePopulateEdgeCachesAfterUpstream({
        request: navReq,
        env,
        ctx,
        response: Response.json({ sections: [{ title: 'CRM' }] }),
      })
      await Promise.all(pending.splice(0))

      expect(putUrls).toHaveLength(3)
      for (const putUrl of putUrls) {
        const parsed = new URL(putUrl)
        expect(parsed.pathname).toMatch(/\.txt$/)
        expect(parsed.search).toBe('')
      }

      // Reset isolate-local memory caches to simulate a second MIA isolate reading from caches.default
      resetEdgeFastPathCachesForTests()

      const loginHit = await tryServeEdgeFastPath({ request: loginReq, env, ctx })
      const backendHit = await tryServeEdgeFastPath({ request: backendReq, env, ctx })
      const navHit = await tryServeEdgeFastPath({ request: navReq, env, ctx })

      expect(loginHit?.slice).toBe('edge-cache')
      expect(backendHit?.slice).toBe('edge-cache')
      expect(navHit?.slice).toBe('edge-cache')
      expect(matchUrls.length).toBeGreaterThanOrEqual(3)
      for (const matchUrl of matchUrls) {
        const parsed = new URL(matchUrl)
        expect(parsed.pathname).toMatch(/\.txt$/)
        expect(parsed.search).toBe('')
      }
    } finally {
      if (originalDescriptor) {
        Object.defineProperty(globalThis, 'caches', originalDescriptor)
      } else {
        delete (globalThis as Record<string, unknown>).caches
      }
    }
  })
})
