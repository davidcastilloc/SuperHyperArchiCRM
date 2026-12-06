import crypto from 'node:crypto'
import type {
  CloudflareD1Database,
  CloudflareD1PreparedStatement,
  CloudflareD1Result,
  CloudflareExecutionContext,
  CloudflareKvNamespace,
} from '@open-mercato/cloudflare-runtime'
import {
  bumpTenantMutationEpoch,
  maybePopulateEdgeCachesAfterUpstream,
  resetEdgeFastPathCachesForTests,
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

  it('guarantees read-your-writes consistency via per-tenant mutation epoch invalidation', async () => {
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

    // 1. Populate AI tools metadata edge cache
    const toolsReq = new Request('https://crm.pc911itglobal.com/api/ai_assistant/tools', {
      headers: { cookie: `auth_token=${token}` },
    })
    expect(await tryServeEdgeFastPath({ request: toolsReq, env, ctx })).toBeNull()

    await maybePopulateEdgeCachesAfterUpstream({
      request: toolsReq,
      env,
      ctx,
      response: Response.json({ tools: [{ name: 'customers.search_deals' }] }),
    })
    await Promise.all(pending.splice(0))

    // Second GET hits edge-cache immediately
    const cachedHit = await tryServeEdgeFastPath({ request: toolsReq, env, ctx })
    expect(cachedHit?.slice).toBe('edge-cache')
    expect(cachedHit?.response.headers.get('x-om-fast-path')).toBe('edge-cache')
    expect(await cachedHit!.response.json()).toEqual({ tools: [{ name: 'customers.search_deals' }] })

    // 2. Any mutating POST bumps the tenant epoch and evicts stale cached responses
    const mutRes = await bumpTenantMutationEpoch({
      request: new Request('https://crm.pc911itglobal.com/api/customers/deals', {
        method: 'POST',
        headers: { cookie: `auth_token=${token}` },
      }),
      env,
      ctx,
      response: Response.json({ id: 'new-deal' }, { status: 201 }),
    })
    await Promise.all(pending.splice(0))
    expect(mutRes.headers.get('x-om-tenant-epoch')).toBeTruthy()
    expect(mutRes.headers.get('set-cookie')).toContain('om_edge_epoch=')

    // Subsequent GET misses old epoch cache so fresh upstream data is fetched
    expect(await tryServeEdgeFastPath({ request: toolsReq, env, ctx })).toBeNull()

    // 3. Unauthenticated public HTML shell (/start) caches cleanly and skips authenticated users
    const startReq = new Request('https://crm.pc911itglobal.com/start')
    expect(await tryServeEdgeFastPath({ request: startReq, env, ctx })).toBeNull()
    await maybePopulateEdgeCachesAfterUpstream({
      request: startReq,
      env,
      ctx,
      response: new Response('<!doctype html><html><body>Start</body></html>', {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      }),
    })
    await Promise.all(pending.splice(0))

    const startHit = await tryServeEdgeFastPath({ request: startReq, env, ctx })
    expect(startHit?.slice).toBe('edge-cache')
    expect(await startHit!.response.text()).toContain('Start')

    // Authenticated request to /start is NEVER served from anonymous HTML cache
    const authedStart = await tryServeEdgeFastPath({
      request: new Request('https://crm.pc911itglobal.com/start', {
        headers: { cookie: `auth_token=${token}` },
      }),
      env,
      ctx,
    })
    expect(authedStart).toBeNull()
  })
})
