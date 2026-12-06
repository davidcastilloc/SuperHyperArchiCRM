import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type {
  CloudflareD1Database,
  CloudflareD1PreparedStatement,
  CloudflareExecutionContext,
  OpenMercatoCloudflareEnv,
} from '../bindings'
import {
  CloudflareRuntimeError,
  clearTenantD1RouterCacheForTests,
  getCloudflareContextOrThrow,
  invalidateTenantD1RouterCache,
  resolveTenantD1Database,
  runWithCloudflareContext,
} from '../index'

const openedSqlites: DatabaseSync[] = []

function createSqliteD1Binding(sqlite: DatabaseSync): CloudflareD1Database {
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

function createTenantRouterFixture() {
  const edgeSqlite = new DatabaseSync(':memory:')
  const sharedSqlite = new DatabaseSync(':memory:')
  const alphaSqlite = new DatabaseSync(':memory:')
  openedSqlites.push(edgeSqlite, sharedSqlite, alphaSqlite)

  const migrationPath = path.resolve(__dirname, '../../migrations/0002_tenant_databases.sql')
  const ddl = fs.existsSync(migrationPath)
    ? fs.readFileSync(migrationPath, 'utf8')
    : `CREATE TABLE IF NOT EXISTS edge_tenant_databases (
        tenant_id TEXT PRIMARY KEY, tier TEXT NOT NULL DEFAULT 'shared',
        binding_name TEXT, d1_database_id TEXT, account_id TEXT, jurisdiction TEXT,
        status TEXT NOT NULL DEFAULT 'active', updated_at TEXT NOT NULL
      );`
  edgeSqlite.exec(ddl)

  const insert = edgeSqlite.prepare(
    `INSERT INTO edge_tenant_databases (tenant_id, tier, binding_name, d1_database_id, account_id, jurisdiction, status, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  )
  const nowIso = '2026-12-06T00:00:00.000Z'
  insert.run('tenant-shared', 'shared', null, null, null, null, 'active', nowIso)
  insert.run('tenant-bound', 'dedicated', 'CRM_DB_ALPHA', null, null, 'eu', 'active', nowIso)
  insert.run('tenant-http', 'dedicated', null, 'db-uuid-9', 'acc-1', 'us', 'active', nowIso)
  insert.run('tenant-suspended', 'dedicated', 'CRM_DB_ALPHA', null, null, null, 'suspended', nowIso)
  insert.run('tenant-unconfigured-dedicated', 'dedicated', null, null, null, null, 'active', nowIso)

  const sharedDb = createSqliteD1Binding(sharedSqlite)
  const alphaDb = createSqliteD1Binding(alphaSqlite)
  const edgeDir = createSqliteD1Binding(edgeSqlite)
  const httpUrls: string[] = []
  const noopCtx: CloudflareExecutionContext = {
    waitUntil: () => undefined,
    passThroughOnException: () => undefined,
  }
  const env: OpenMercatoCloudflareEnv = {
    CRM_DB: sharedDb,
    CRM_DB_ALPHA: alphaDb,
    CRM_EDGE_DIRECTORY: edgeDir,
    CLOUDFLARE_D1_API_TOKEN: 'stub-d1-api-token',
  }
  return { env, sharedDb, alphaDb, httpUrls, noopCtx, edgeSqlite }
}

describe('TenantD1Router database-per-tenant horizontal scaling', () => {
  beforeEach(() => clearTenantD1RouterCacheForTests())
  afterEach(() => {
    while (openedSqlites.length > 0) {
      openedSqlites.pop()?.close()
    }
  })

  it('routes shared tenants to CRM_DB, bound dedicated tenants to binding, and unbound dedicated tenants to D1 HTTP API', async () => {
    const { env, sharedDb, alphaDb, httpUrls } = createTenantRouterFixture()
    await expect(resolveTenantD1Database('tenant-shared', env)).resolves.toMatchObject({
      tier: 'shared',
      source: 'default-binding',
      db: sharedDb,
    })
    await expect(resolveTenantD1Database('tenant-bound', env)).resolves.toMatchObject({
      tier: 'dedicated',
      source: 'worker-binding',
      db: alphaDb,
    })

    const httpRoute = await resolveTenantD1Database('tenant-http', env, {
      fetchImpl: async (u) => {
        httpUrls.push(String(u))
        return Response.json({
          success: true,
          result: [
            {
              results: [{ ok: 1 }],
              success: true,
              meta: { duration: 1, changes: 0, last_row_id: 0, rows_read: 1, rows_written: 0 },
            },
          ],
        })
      },
    })
    expect(httpRoute.source).toBe('http-api')
    await expect(httpRoute.db.prepare('SELECT 1 AS ok').first()).resolves.toEqual({ ok: 1 })
    expect(httpUrls[0]).toContain('/client/v4/accounts/acc-1/d1/database/db-uuid-9/query')
  })

  it('isolates concurrent AsyncLocalStorage tenantD1 stores and fails closed on suspended/missing dedicated DBs (Review Focus #5)', async () => {
    const { env, sharedDb, alphaDb, noopCtx } = createTenantRouterFixture()
    const [seenAlpha, seenShared] = await Promise.all([
      runWithCloudflareContext({ env, ctx: noopCtx, tenantD1: alphaDb }, async () => {
        await new Promise((r) => setTimeout(r, 10))
        return getCloudflareContextOrThrow().tenantD1
      }),
      runWithCloudflareContext({ env, ctx: noopCtx, tenantD1: sharedDb }, async () => {
        await new Promise((r) => setTimeout(r, 5))
        return getCloudflareContextOrThrow().tenantD1
      }),
    ])
    expect(seenAlpha).toBe(alphaDb)
    expect(seenShared).toBe(sharedDb)
    await expect(resolveTenantD1Database('tenant-suspended', env)).rejects.toMatchObject({
      code: 'tenant_db_unavailable',
    } satisfies Partial<CloudflareRuntimeError>)
    await expect(
      resolveTenantD1Database('tenant-unconfigured-dedicated', env),
    ).rejects.toMatchObject({
      code: 'tenant_db_unavailable',
    } satisfies Partial<CloudflareRuntimeError>)
  })

  it('supports cacheTtlMs: 0 bypass, invalidateTenantD1RouterCache, and scrubs apiToken on HTTP errors', async () => {
    const { env, edgeSqlite } = createTenantRouterFixture()
    await resolveTenantD1Database('tenant-bound', env)
    edgeSqlite
      .prepare("UPDATE edge_tenant_databases SET status = 'suspended' WHERE tenant_id = ?")
      .run('tenant-bound')
    await expect(resolveTenantD1Database('tenant-bound', env, { cacheTtlMs: 0 })).rejects.toMatchObject({
      code: 'tenant_db_unavailable',
    })
    await invalidateTenantD1RouterCache('tenant-bound', env)
    await expect(resolveTenantD1Database('tenant-bound', env)).rejects.toMatchObject({
      code: 'tenant_db_unavailable',
    })

    const httpRoute = await resolveTenantD1Database('tenant-http', env, {
      fetchImpl: async () => {
        throw new Error(`network fail with ${env.CLOUDFLARE_D1_API_TOKEN}`)
      },
    })
    await expect(httpRoute.db.prepare('SELECT 1').first()).rejects.toThrow(/\[REDACTED\]/)
  })

  it('serves repeated tenant lookups from value cache with <= 1 D1 query and zero cross-request Promise maps', async () => {
    const source = fs.readFileSync(path.resolve(__dirname, '../tenant-d1-router.ts'), 'utf8')
    expect(source).not.toMatch(/Map<[^,]+,\s*Promise</)

    const { env } = createTenantRouterFixture()
    clearTenantD1RouterCacheForTests()
    let prepareCalls = 0
    const origPrepare = env.CRM_EDGE_DIRECTORY!.prepare
    env.CRM_EDGE_DIRECTORY = {
      ...env.CRM_EDGE_DIRECTORY!,
      prepare: (q: string) => {
        prepareCalls += 1
        return origPrepare(q)
      },
    }
    await resolveTenantD1Database('tenant-shared', env)
    const routes = await Promise.all(
      Array.from({ length: 10 }, () => resolveTenantD1Database('tenant-shared', env)),
    )
    expect(routes).toHaveLength(10)
    expect(prepareCalls).toBe(1)
  })
})
