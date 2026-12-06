import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { CloudflareD1Database, CloudflareD1PreparedStatement } from '@open-mercato/cloudflare-runtime'
import {
  buildPasswordRotationSql,
  enforceStartAndRotationGates,
  sanitizeStartRedirectTarget,
} from '../../cloudflare/credential-rotation-guard'
import {
  resolveRequestTenantD1,
  toTenantUnavailableResponse,
} from '../../cloudflare/request-tenant-d1'
import { tryServeEdgeFastPath } from '../../cloudflare/edge-fast-paths'

function signTestStaffJwt(payload: Record<string, unknown>, baseSecret: string): string {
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

describe('Production /start gate and credential rotation guard', () => {
  const origin = 'https://crm.pc911itglobal.com'

  it('gates /start to 302 /login unless OM_ENABLE_START_PAGE=true and blocks open redirects (Review Focus #1)', async () => {
    const blocked = await enforceStartAndRotationGates({
      request: new Request(`${origin}/start`),
      env: {},
      url: new URL(`${origin}/start`),
    })
    expect(blocked?.status).toBe(302)
    expect(blocked?.headers.get('location')).toBe(`${origin}/login`)
    const allowed = await enforceStartAndRotationGates({
      request: new Request(`${origin}/start`),
      env: { OM_ENABLE_START_PAGE: 'true' },
      url: new URL(`${origin}/start`),
    })
    expect(allowed).toBeNull()

    for (const bad of [
      '//evil.example/phish',
      '/\\evil.example',
      '/%0d%0aSet-Cookie:pwn=1',
      'https://evil.example',
    ]) {
      expect(sanitizeStartRedirectTarget(bad, origin)).toBeNull()
      const u = new URL(`${origin}/start?redirect=${encodeURIComponent(bad)}`)
      const res = await enforceStartAndRotationGates({ request: new Request(u), env: {}, url: u })
      expect(res?.headers.get('location')).toBe(`${origin}/login`)
    }
    expect(sanitizeStartRedirectTarget('/backend/customers/deals', origin)).toBe('/backend/customers/deals')
  })

  it('enforces OM_FORCE_CREDENTIAL_ROTATION via sub/global KV keys, allows /backend/profile*, and builds D1 rotation SQL', async () => {
    const sub = '11111111-1111-4111-8111-111111111111'
    const hmacKey = 'unit-test-hmac-material'
    const jwt = signTestStaffJwt({ sub, roles: ['superadmin'] }, hmacKey)
    const env = {
      OM_FORCE_CREDENTIAL_ROTATION: 'true',
      JWT_SECRET: hmacKey,
      CACHE_KV: { get: async (k: string) => (k.endsWith(sub) ? '1' : null) } as never,
    }

    const apiRes = await enforceStartAndRotationGates({
      request: new Request(`${origin}/api/customers/deals`, {
        method: 'POST',
        headers: { authorization: `Bearer ${jwt}` },
      }),
      env,
      url: new URL(`${origin}/api/customers/deals`),
    })
    expect(apiRes?.status).toBe(403)
    await expect(apiRes?.json()).resolves.toMatchObject({ code: 'credential_rotation_required' })

    const pageRes = await enforceStartAndRotationGates({
      request: new Request(`${origin}/backend`, { headers: { cookie: `auth_token=${jwt}` } }),
      env,
      url: new URL(`${origin}/backend`),
    })
    expect(pageRes?.headers.get('location')).toBe(`${origin}/login?reason=password_rotation_required`)

    const profileRes = await enforceStartAndRotationGates({
      request: new Request(`${origin}/backend/profile/security`, {
        headers: { cookie: `auth_token=${jwt}` },
      }),
      env,
      url: new URL(`${origin}/backend/profile/security`),
    })
    expect(profileRes).toBeNull()

    const globalEnv = {
      OM_FORCE_CREDENTIAL_ROTATION: 'true',
      JWT_SECRET: hmacKey,
      CACHE_KV: { get: async (k: string) => (k === '_om:sec:force_rotate:global' ? '1' : null) } as never,
    }
    const globalRes = await enforceStartAndRotationGates({
      request: new Request(`${origin}/api/customers/deals`, {
        method: 'POST',
        headers: { authorization: `Bearer ${jwt}` },
      }),
      env: globalEnv,
      url: new URL(`${origin}/api/customers/deals`),
    })
    expect(globalRes?.status).toBe(403)

    const plan = buildPasswordRotationSql({
      email: 'Admin@Example.com',
      passwordHash: `$2b$10$${'a'.repeat(53)}`,
      nowIso: '2026-12-06T00:00:00.000Z',
    })
    expect(plan.sql).toContain(
      'UPDATE users SET password_hash = ?, updated_at = ? WHERE lower(email) = lower(?) AND deleted_at IS NULL',
    )

    const usersPost = await enforceStartAndRotationGates({
      request: new Request(`${origin}/api/auth/users`, {
        method: 'POST',
        headers: { authorization: `Bearer ${jwt}` },
      }),
      env,
      url: new URL(`${origin}/api/auth/users`),
    })
    expect(usersPost?.status).toBe(403)
    const profilePut = await enforceStartAndRotationGates({
      request: new Request(`${origin}/api/auth/profile`, {
        method: 'PUT',
        headers: { authorization: `Bearer ${jwt}` },
      }),
      env,
      url: new URL(`${origin}/api/auth/profile`),
    })
    expect(profilePut).toBeNull()
  })

  it('resolves API-key tenant D1 routing fail-closed and maps tenant_db_unavailable to 503', async () => {
    const edgeSqlite = new DatabaseSync(':memory:')
    const sharedSqlite = new DatabaseSync(':memory:')
    const alphaSqlite = new DatabaseSync(':memory:')
    try {
      const migDir = path.resolve(__dirname, '../../../../packages/cloudflare-runtime/migrations')
      edgeSqlite.exec(fs.readFileSync(path.join(migDir, '0001_edge_directory.sql'), 'utf8'))
      edgeSqlite.exec(fs.readFileSync(path.join(migDir, '0002_tenant_databases.sql'), 'utf8'))
      edgeSqlite
        .prepare('INSERT INTO edge_api_key_prefixes VALUES (?, ?, NULL, 600, 0, ?)')
        .run('omk_alpha123', 'tenant-alpha', '2026-12-06T00:00:00.000Z')
      edgeSqlite
        .prepare('INSERT INTO edge_api_key_prefixes VALUES (?, ?, NULL, 600, 0, ?)')
        .run('omk_susp1234', 'tenant-susp', '2026-12-06T00:00:00.000Z')
      edgeSqlite
        .prepare('INSERT INTO edge_tenant_databases VALUES (?, ?, ?, NULL, NULL, NULL, ?, ?)')
        .run('tenant-alpha', 'dedicated', 'CRM_DB_ALPHA', 'active', '2026-12-06T00:00:00.000Z')
      edgeSqlite
        .prepare('INSERT INTO edge_tenant_databases VALUES (?, ?, ?, NULL, NULL, NULL, ?, ?)')
        .run('tenant-susp', 'dedicated', 'CRM_DB_ALPHA', 'suspended', '2026-12-06T00:00:00.000Z')

      const wrap = (sqlite: DatabaseSync): CloudflareD1Database => {
        const mk = (sql: string, binds: unknown[] = []): CloudflareD1PreparedStatement => ({
          bind: (...v: unknown[]) => mk(sql, v),
          first: async <T>(c?: string) => {
            const row = sqlite.prepare(sql).get(...(binds as never[])) as Record<string, unknown> | undefined
            return !row ? null : c ? ((row[c] as T) ?? null) : (row as T)
          },
          all: async <T>() => {
            const results = sqlite.prepare(sql).all(...(binds as never[])) as T[]
            return { results, success: true, meta: { duration: 0, changes: 0, last_row_id: 0, rows_read: 0, rows_written: 0 } }
          },
          run: async <T>() => ({ results: [] as T[], success: true, meta: { duration: 0, changes: 0, last_row_id: 0, rows_read: 0, rows_written: 0 } }),
          raw: async <T>() => [] as T[],
        })
        return { prepare: (q) => mk(q), batch: async () => [], exec: async () => ({ count: 0, duration: 0 }) }
      }

      const sharedDb = wrap(sharedSqlite)
      const alphaDb = wrap(alphaSqlite)
      const edgeDb = wrap(edgeSqlite)
      const env = { CRM_DB: sharedDb, CRM_DB_ALPHA: alphaDb, CRM_EDGE_DIRECTORY: edgeDb }

      const resolved = await resolveRequestTenantD1(
        new Request(`${origin}/api/customers/deals`, { headers: { 'x-api-key': 'omk_alpha123_secret_suffix' } }),
        env,
      )
      expect(resolved).toBe(alphaDb)

      let caught: unknown
      try {
        await resolveRequestTenantD1(
          new Request(`${origin}/api/customers/deals`, { headers: { authorization: 'ApiKey omk_susp1234_secret' } }),
          env,
        )
      } catch (err) {
        caught = err
      }
      const errRes = toTenantUnavailableResponse(caught)
      expect(errRes?.status).toBe(503)
    } finally {
      edgeSqlite.close()
      sharedSqlite.close()
      alphaSqlite.close()
    }
  })

  it('routes unauthenticated HEAD / directly to 307 /login when OM_ENABLE_START_PAGE is false', async () => {
    const result = await tryServeEdgeFastPath({
      request: new Request(`${origin}/`, { method: 'HEAD' }),
      env: { OM_ENABLE_START_PAGE: 'false' },
      ctx: { waitUntil() {}, passThroughOnException() {} },
    })
    expect(result?.response.status).toBe(307)
    expect(result?.response.headers.get('location')).toBe(`${origin}/login`)
  })

  it('bootstraps DI and ORM at module scope in BackendIndex (and template mirror) for cold SSR isolates', () => {
    const appBackendIndex = path.resolve(__dirname, '../app/(backend)/backend/page.tsx')
    const templateBackendIndex = path.resolve(
      __dirname,
      '../../../../packages/create-app/template/src/app/(backend)/backend/page.tsx',
    )
    for (const filePath of [appBackendIndex, templateBackendIndex]) {
      const source = fs.readFileSync(filePath, 'utf8')
      const importMatch = source.match(/^import \{ bootstrap \} from '@\/bootstrap'$/m)
      const callMatch = source.match(/^bootstrap\(\)$/m)
      const handlerIdx = source.indexOf('export default async function BackendIndex')
      expect(importMatch).not.toBeNull()
      expect(callMatch).not.toBeNull()
      expect(handlerIdx).toBeGreaterThan(-1)
      expect(importMatch!.index!).toBeLessThan(callMatch!.index!)
      expect(callMatch!.index!).toBeLessThan(handlerIdx)
    }
  })
})
