import crypto from 'node:crypto'
import type {
  CloudflareD1Database,
  CloudflareD1PreparedStatement,
  CloudflareD1Result,
  CloudflareExecutionContext,
} from '@open-mercato/cloudflare-runtime'
import {
  computeIssueFingerprint,
  handleOpsRoute,
  injectOpsBeaconIntoHtml,
  recordGatewayTelemetryAndErrors,
  scrubSensitiveText,
  type OpsGatewayEnv,
} from '../../cloudflare/observability'

type TelemetryRow = {
  id: string
  ts_ms: number
  kind: string
  method: string
  pathname: string
  slice: string
  status: number
  duration_ms: number
  colo: string | null
  cf_ray: string | null
  lcp_ms: number | null
  cls: number | null
  user_role: string | null
}

type IssueRow = {
  fingerprint: string
  kind: string
  severity: string
  title: string
  route: string
  status_code: number
  error_code: string | null
  message: string
  details: string
  colo: string | null
  cf_ray: string | null
  occurrences: number
  first_seen_ms: number
  last_seen_ms: number
  state: string
  github_issue_number: number | null
  github_issue_url: string | null
}

function createInMemoryOpsD1() {
  const telemetry: TelemetryRow[] = []
  const issues = new Map<string, IssueRow>()

  const makeStmt = (query: string, bound: unknown[] = []): CloudflareD1PreparedStatement => ({
    bind(...values: unknown[]) {
      return makeStmt(query, values)
    },
    async first<TRow = Record<string, unknown>>(): Promise<TRow | null> {
      const allRes = await this.all<TRow>()
      return allRes.results[0] ?? null
    },
    async run<TRow = Record<string, unknown>>(): Promise<CloudflareD1Result<TRow>> {
      const q = query.trim()
      if (q.startsWith('CREATE TABLE') || q.startsWith('CREATE INDEX')) {
        return {
          results: [],
          success: true,
          meta: { duration: 0.1, changes: 0, last_row_id: 0, rows_read: 0, rows_written: 0 },
        }
      }
      if (q.includes('INSERT INTO _om_ops_telemetry_events')) {
        const [
          id,
          ts_ms,
          kind,
          method,
          pathname,
          slice,
          status,
          duration_ms,
          colo,
          cf_ray,
          lcp_ms,
          cls,
          user_role,
        ] = bound
        telemetry.push({
          id: String(id),
          ts_ms: Number(ts_ms),
          kind: String(kind),
          method: String(method),
          pathname: String(pathname),
          slice: String(slice),
          status: Number(status),
          duration_ms: Number(duration_ms),
          colo: colo == null ? null : String(colo),
          cf_ray: cf_ray == null ? null : String(cf_ray),
          lcp_ms: lcp_ms == null ? null : Number(lcp_ms),
          cls: cls == null ? null : Number(cls),
          user_role: user_role == null ? null : String(user_role),
        })
        return {
          results: [],
          success: true,
          meta: { duration: 0.1, changes: 1, last_row_id: telemetry.length, rows_read: 0, rows_written: 1 },
        }
      }
      if (q.includes('INSERT INTO _om_ops_issues')) {
        const [
          fingerprint,
          kind,
          severity,
          title,
          route,
          status_code,
          error_code,
          message,
          details,
          colo,
          cf_ray,
          nowMs,
        ] = bound
        const fp = String(fingerprint)
        const existing = issues.get(fp)
        if (existing) {
          existing.occurrences += 1
          existing.last_seen_ms = Number(nowMs)
          existing.state = 'open'
          existing.message = String(message)
          existing.details = String(details)
        } else {
          issues.set(fp, {
            fingerprint: fp,
            kind: String(kind),
            severity: String(severity),
            title: String(title),
            route: String(route),
            status_code: Number(status_code ?? 0),
            error_code: error_code == null ? null : String(error_code),
            message: String(message),
            details: String(details),
            colo: colo == null ? null : String(colo),
            cf_ray: cf_ray == null ? null : String(cf_ray),
            occurrences: 1,
            first_seen_ms: Number(nowMs),
            last_seen_ms: Number(nowMs),
            state: 'open',
            github_issue_number: null,
            github_issue_url: null,
          })
        }
        return {
          results: [],
          success: true,
          meta: { duration: 0.1, changes: 1, last_row_id: issues.size, rows_read: 1, rows_written: 1 },
        }
      }
      if (q.includes('UPDATE _om_ops_issues SET github_issue_number')) {
        const [num, url, fp] = bound
        const row = issues.get(String(fp))
        if (row) {
          row.github_issue_number = Number(num)
          row.github_issue_url = String(url)
        }
        return {
          results: [],
          success: true,
          meta: { duration: 0.1, changes: row ? 1 : 0, last_row_id: 0, rows_read: 1, rows_written: row ? 1 : 0 },
        }
      }
      if (q.includes("UPDATE _om_ops_issues SET state = 'resolved'")) {
        const [nowMs, fp] = bound
        const row = issues.get(String(fp))
        if (row) {
          row.state = 'resolved'
          row.last_seen_ms = Number(nowMs)
        }
        return {
          results: [],
          success: true,
          meta: { duration: 0.1, changes: row ? 1 : 0, last_row_id: 0, rows_read: 1, rows_written: row ? 1 : 0 },
        }
      }
      return {
        results: [],
        success: true,
        meta: { duration: 0.1, changes: 0, last_row_id: 0, rows_read: 0, rows_written: 0 },
      }
    },
    async all<TRow = Record<string, unknown>>(): Promise<CloudflareD1Result<TRow>> {
      const q = query.trim()
      if (q.includes('FROM _om_ops_issues WHERE fingerprint = ?')) {
        const row = issues.get(String(bound[0]))
        return {
          results: (row ? [{ ...row }] : []) as unknown as TRow[],
          success: true,
          meta: { duration: 0.1, changes: 0, last_row_id: 0, rows_read: 1, rows_written: 0 },
        }
      }
      if (q.includes('FROM _om_ops_issues')) {
        const sorted = [...issues.values()].sort((a, b) => b.last_seen_ms - a.last_seen_ms)
        return {
          results: sorted.map((r) => ({ ...r })) as unknown as TRow[],
          success: true,
          meta: { duration: 0.1, changes: 0, last_row_id: 0, rows_read: sorted.length, rows_written: 0 },
        }
      }
      if (q.includes('FROM _om_ops_telemetry_events')) {
        const cutoff = typeof bound[0] === 'number' ? bound[0] : 0
        const rows = telemetry.filter((t) => t.ts_ms >= cutoff)
        return {
          results: rows.map((r) => ({ ...r })) as unknown as TRow[],
          success: true,
          meta: { duration: 0.1, changes: 0, last_row_id: 0, rows_read: rows.length, rows_written: 0 },
        }
      }
      return {
        results: [],
        success: true,
        meta: { duration: 0.1, changes: 0, last_row_id: 0, rows_read: 0, rows_written: 0 },
      }
    },
    async raw<TRow = unknown[]>(): Promise<TRow[]> {
      return []
    },
  })

  const db: CloudflareD1Database = {
    prepare(query: string) {
      return makeStmt(query)
    },
    async batch(statements) {
      const out = []
      for (const s of statements) out.push(await s.run())
      return out
    },
    async exec() {
      return { count: 1, duration: 0.1 }
    },
  }

  return { db, telemetry, issues }
}

function signTestJwt(payload: Record<string, unknown>, secret: string): string {
  const b64url = (input: string) =>
    Buffer.from(input, 'utf8')
      .toString('base64')
      .replace(/=/g, '')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
  const body = b64url(JSON.stringify(payload))
  const sig = crypto
    .createHmac('sha256', secret)
    .update(`${header}.${body}`)
    .digest('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
  return `${header}.${body}.${sig}`
}

describe('Cloudflare Edge Observability, Auto GitHub Issues & Ops Dashboard', () => {
  const jwtSecret = 'test-ops-jwt-secret-key-2026'

  it('scrubs cookies, JWTs, API keys, query tokens, and masks emails before public GitHub export', () => {
    const sampleOauthToken = ['gho', 'TestFixtureRedactionValue1234567890'].join('_')
    const sampleBearerHeader = ['Bearer', sampleOauthToken].join(' ')
    const sampleApiKey = ['sk-test', '9876543210abcdef'].join('-')
    const raw = [
      'Cookie: auth_token=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjMifQ.sig123; session_token=abcdef123456',
      `Authorization: ${sampleBearerHeader}`,
      `User admin@pc911.cloud hit https://crm.pc911itglobal.com/api/test?token=mySecret999&apiKey=${sampleApiKey}`,
    ].join('\n')

    const scrubbed = scrubSensitiveText(raw)
    expect(scrubbed).not.toContain('eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9')
    expect(scrubbed).not.toContain(sampleOauthToken)
    expect(scrubbed).not.toContain('mySecret999')
    expect(scrubbed).not.toContain(sampleApiKey)
    expect(scrubbed).not.toContain('admin@pc911.cloud')
    expect(scrubbed).toContain('a***@pc911.cloud')
  })

  it('deduplicates 5xx gateway errors by deterministic sha256 fingerprint and creates one GitHub Issue on first occurrence', async () => {
    const { db, telemetry, issues } = createInMemoryOpsD1()
    const githubCalls: Array<{ url: string; body: Record<string, unknown> }> = []
    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
      githubCalls.push({ url, body })
      return Response.json(
        { number: 42, html_url: 'https://github.com/davidcastilloc/SuperHyperArchiCRM/issues/42' },
        { status: 201 },
      )
    }

    const pending: Promise<unknown>[] = []
    const ctx: CloudflareExecutionContext = {
      waitUntil(p) {
        pending.push(p)
      },
      passThroughOnException() {},
    }

    const env: OpsGatewayEnv = {
      CRM_DB: db,
      JWT_SECRET: jwtSecret,
      GITHUB_ISSUES_TOKEN: process.env.TEST_GITHUB_ISSUES_TOKEN ?? 'unit-test-memory-token',
      GITHUB_ISSUES_REPO: 'davidcastilloc/SuperHyperArchiCRM',
    }

    const req1 = new Request('https://crm.pc911itglobal.com/api/customers/deals/6b6685a4-772b-49a0-a1f6-baa4231c8ab3?token=secret123', {
      method: 'GET',
      headers: { 'cf-ray': 'ray-1-MIA', cookie: 'auth_token=secret' },
    })
    recordGatewayTelemetryAndErrors({
      request: req1,
      env,
      ctx,
      status: 502,
      slice: 'mercato-api-ops',
      durationMs: 312.5,
      errorMessage: 'D1 query timeout for admin@pc911.cloud',
      fetchImpl: mockFetch,
    })
    await Promise.all(pending.splice(0))

    // Second identical 502 on another UUID under same route -> increments occurrences, does NOT open duplicate GitHub issue
    const req2 = new Request('https://crm.pc911itglobal.com/api/customers/deals/80fdb999-bee9-447d-ad5e-93800e6f8719', {
      method: 'GET',
      headers: { 'cf-ray': 'ray-2-MIA' },
    })
    recordGatewayTelemetryAndErrors({
      request: req2,
      env,
      ctx,
      status: 502,
      slice: 'mercato-api-ops',
      durationMs: 280.1,
      errorMessage: 'D1 query timeout for admin@pc911.cloud',
      fetchImpl: mockFetch,
    })
    await Promise.all(pending.splice(0))

    expect(telemetry).toHaveLength(2)
    expect(githubCalls).toHaveLength(1)
    expect(String(githubCalls[0]?.body.body)).not.toContain('admin@pc911.cloud')
    expect(String(githubCalls[0]?.body.body)).toContain('a***@pc911.cloud')

    const fp = computeIssueFingerprint('gateway_5xx', 'GET', '/api/customers/deals/:id', 502)
    const saved = issues.get(fp)
    expect(saved?.occurrences).toBe(2)
    expect(saved?.github_issue_number).toBe(42)
    expect(saved?.github_issue_url).toBe('https://github.com/davidcastilloc/SuperHyperArchiCRM/issues/42')
  })

  it('serves /ops auth guard, submits user feedback creating immediate GitHub Issue, and computes /api/ops/summary KPIs', async () => {
    const { db } = createInMemoryOpsD1()
    const mockFetch: typeof fetch = async () =>
      Response.json(
        { number: 77, html_url: 'https://github.com/davidcastilloc/SuperHyperArchiCRM/issues/77' },
        { status: 201 },
      )

    const ctx: CloudflareExecutionContext = {
      waitUntil() {},
      passThroughOnException() {},
    }
    const env: OpsGatewayEnv = {
      CRM_DB: db,
      JWT_SECRET: jwtSecret,
      GITHUB_ISSUES_TOKEN: process.env.TEST_GITHUB_ISSUES_TOKEN ?? 'unit-test-memory-token',
      GITHUB_ISSUES_REPO: 'davidcastilloc/SuperHyperArchiCRM',
    }

    // 1. Unauthenticated GET /ops redirects to /login?redirect=/ops
    const unauthRes = await handleOpsRoute(new Request('https://crm.pc911itglobal.com/ops'), env, ctx, mockFetch)
    expect(unauthRes?.status).toBe(302)
    expect(unauthRes?.headers.get('location')).toContain('/login?redirect=')

    // 2. Submit user feedback -> creates GitHub issue #77 and returns live URL
    const token = signTestJwt(
      {
        sub: '11111111-1111-4111-8111-111111111111',
        email: 'admin@pc911.cloud',
        roles: ['SuperAdmin', 'superadmin'],
        exp: Math.floor(Date.now() / 1000) + 3600,
      },
      jwtSecret,
    )
    const fbRes = await handleOpsRoute(
      new Request('https://crm.pc911itglobal.com/api/ops/feedback', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: `auth_token=${token}`,
        },
        body: JSON.stringify({
          category: 'IA',
          message: 'El asistente tarda un poco al consultar muchos deals de admin@pc911.cloud',
          route: '/backend/customers/deals',
        }),
      }),
      env,
      ctx,
      mockFetch,
    )
    expect(fbRes?.status).toBe(201)
    const fbJson = (await fbRes!.json()) as { ok: boolean; githubIssueUrl: string; githubIssueNumber: number }
    expect(fbJson.ok).toBe(true)
    expect(fbJson.githubIssueNumber).toBe(77)
    expect(fbJson.githubIssueUrl).toBe('https://github.com/davidcastilloc/SuperHyperArchiCRM/issues/77')

    // 3. Authenticated GET /api/ops/summary returns KPIs and issues
    const summaryRes = await handleOpsRoute(
      new Request('https://crm.pc911itglobal.com/api/ops/summary', {
        headers: { cookie: `auth_token=${token}` },
      }),
      env,
      ctx,
      mockFetch,
    )
    expect(summaryRes?.status).toBe(200)
    const summary = (await summaryRes!.json()) as {
      kpis: { userFeedbackCount: number; githubIssuesCount: number }
      issues: Array<{ github_issue_number: number }>
    }
    expect(summary.kpis.userFeedbackCount).toBe(1)
    expect(summary.kpis.githubIssuesCount).toBe(1)
    expect(summary.issues[0]?.github_issue_number).toBe(77)

    // 4. HTML beacon injection adds /ops/beacon.js before </body>
    const htmlRes = new Response('<html><body><h1>CRM</h1></body></html>', {
      status: 200,
      headers: { 'content-type': 'text/html; charset=utf-8' },
    })
    const injected = injectOpsBeaconIntoHtml(new URL('https://crm.pc911itglobal.com/backend'), htmlRes)
    const injectedHtml = await injected.text()
    expect(injectedHtml).toContain('<script src="/ops/beacon.js" defer></script>')

    // 5. Windowed /api/ops/summary (?window=15m) computes fastPathPct and classifies SSE handshake cleanly
    const pendingSse: Promise<unknown>[] = []
    recordGatewayTelemetryAndErrors({
      request: new Request('https://crm.pc911itglobal.com/api/events/stream', {
        headers: { cookie: `auth_token=${token}` },
      }),
      env,
      ctx: { waitUntil: (p) => pendingSse.push(p), passThroughOnException() {} },
      status: 200,
      slice: 'edge-sse',
      durationMs: 3.2,
    })
    recordGatewayTelemetryAndErrors({
      request: new Request('https://crm.pc911itglobal.com/api/directory/organization-switcher', {
        headers: { cookie: `auth_token=${token}` },
      }),
      env,
      ctx: { waitUntil: (p) => pendingSse.push(p), passThroughOnException() {} },
      status: 200,
      slice: 'mercato-edge',
      durationMs: 14.8,
    })
    await Promise.all(pendingSse)

    const summary15mRes = await handleOpsRoute(
      new Request('https://crm.pc911itglobal.com/api/ops/summary?window=15m', {
        headers: { cookie: `auth_token=${token}` },
      }),
      env,
      ctx,
      mockFetch,
    )
    expect(summary15mRes?.status).toBe(200)
    const summary15m = (await summary15mRes!.json()) as {
      window: string
      kpis: { totalRequests: number; fastPathPct: number; p95Ms: number }
    }
    expect(summary15m.window).toBe('15m')
    expect(summary15m.kpis.totalRequests).toBe(2)
    expect(summary15m.kpis.fastPathPct).toBe(100)
    expect(summary15m.kpis.p95Ms).toBeLessThan(20)

    // 6. Non-superadmin tenant admin sessions must receive 403 on /ops, /api/ops/summary, and /api/ops/issues/resolve
    const tenantAdminToken = signTestJwt(
      {
        sub: '55555555-5555-4555-8555-555555555555',
        email: 'admin@pc911itglobal.com',
        roles: ['admin'],
        exp: Math.floor(Date.now() / 1000) + 3600,
      },
      jwtSecret,
    )
    const adminOpsHtmlRes = await handleOpsRoute(
      new Request('https://crm.pc911itglobal.com/ops', {
        headers: { cookie: `auth_token=${tenantAdminToken}` },
      }),
      env,
      ctx,
      mockFetch,
    )
    expect(adminOpsHtmlRes?.status).toBe(403)

    const adminOpsSummaryRes = await handleOpsRoute(
      new Request('https://crm.pc911itglobal.com/api/ops/summary?window=15m', {
        headers: { cookie: `auth_token=${tenantAdminToken}` },
      }),
      env,
      ctx,
      mockFetch,
    )
    expect(adminOpsSummaryRes?.status).toBe(403)

    const adminOpsResolveRes = await handleOpsRoute(
      new Request('https://crm.pc911itglobal.com/api/ops/issues/resolve', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: `auth_token=${tenantAdminToken}`,
        },
        body: JSON.stringify({ fingerprint: 'fp-test' }),
      }),
      env,
      ctx,
      mockFetch,
    )
    expect(adminOpsResolveRes?.status).toBe(403)
  })
})
