import type {
  CloudflareD1Database,
  CloudflareD1PreparedStatement,
  CloudflareD1Result,
  OpenMercatoCloudflareEnv,
} from './bindings'
import { resolveSecretValue } from './context'
import { CloudflareRuntimeError } from './errors'

export type TenantDatabaseTier = 'shared' | 'dedicated'

export interface ResolvedTenantD1Route {
  readonly tenantId: string | null
  readonly tier: TenantDatabaseTier
  readonly source: 'default-binding' | 'worker-binding' | 'http-api'
  readonly db: CloudflareD1Database
}

interface TenantDatabaseRecord {
  readonly tenant_id: string
  readonly tier: string
  readonly binding_name: string | null
  readonly d1_database_id: string | null
  readonly account_id: string | null
  readonly jurisdiction: string | null
  readonly status: string
}

interface CachedTenantRecord {
  readonly record: TenantDatabaseRecord | null
  readonly expiresAtMs: number
}

const DEFAULT_CACHE_TTL_MS = 60_000
const DEFAULT_HTTP_D1_TIMEOUT_MS = 8_000
const MAX_CACHE_ENTRIES = 1_024
const KV_CACHE_KEY_PREFIX = '_om:tenant_db:v1:'
const FORBIDDEN_RAW_TX_RE = /^(begin|commit|rollback|savepoint|release\s+savepoint)\b/i
const FORBIDDEN_PRAGMA_RE = /^pragma\s+foreign_keys\b/i

const tenantRouteMemoryCache = new Map<string, CachedTenantRecord>()
const tenantRouteInflight = new Map<string, Promise<TenantDatabaseRecord | null>>()

export function clearTenantD1RouterCacheForTests(): void {
  tenantRouteMemoryCache.clear()
  tenantRouteInflight.clear()
}

function setMemoryCacheBounded(tenantId: string, entry: CachedTenantRecord): void {
  if (!tenantRouteMemoryCache.has(tenantId) && tenantRouteMemoryCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = tenantRouteMemoryCache.keys().next().value
    if (oldestKey !== undefined) tenantRouteMemoryCache.delete(oldestKey)
  }
  tenantRouteMemoryCache.set(tenantId, entry)
}

export async function invalidateTenantD1RouterCache(
  tenantId: string,
  env?: OpenMercatoCloudflareEnv,
): Promise<void> {
  const key = tenantId.trim()
  if (!key) return
  tenantRouteMemoryCache.delete(key)
  tenantRouteInflight.delete(key)
  if (env?.CACHE_KV) {
    await env.CACHE_KV.delete(`${KV_CACHE_KEY_PREFIX}${key}`).catch(() => undefined)
  }
}

function scrubToken(message: string, token: string): string {
  return token ? message.split(token).join('[REDACTED]') : message
}

function isD1Binding(value: unknown): value is CloudflareD1Database {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as CloudflareD1Database).prepare === 'function' &&
    typeof (value as CloudflareD1Database).batch === 'function'
  )
}

function assertValidD1Sql(sql: string, boundCount = 0): void {
  const trimmed = sql.trim()
  if (FORBIDDEN_RAW_TX_RE.test(trimmed)) {
    throw new CloudflareRuntimeError(
      'tenant_db_unavailable',
      `Forbidden raw transaction statement in D1 query: ${trimmed.slice(0, 64)}`,
    )
  }
  if (FORBIDDEN_PRAGMA_RE.test(trimmed)) {
    throw new CloudflareRuntimeError(
      'tenant_db_unavailable',
      'Forbidden PRAGMA foreign_keys statement in D1 query',
    )
  }
  if (boundCount > 100) {
    throw new CloudflareRuntimeError(
      'tenant_db_unavailable',
      `D1 bound parameter count (${boundCount}) exceeds maximum of 100`,
    )
  }
}

export function createHttpD1DatabaseAdapter(config: {
  readonly accountId: string
  readonly databaseId: string
  readonly apiToken: string
  readonly fetchImpl?: typeof fetch
}): CloudflareD1Database {
  const accountId = config.accountId.trim()
  const databaseId = config.databaseId.trim()
  const apiToken = config.apiToken.trim()
  if (!accountId || !databaseId || !apiToken) {
    throw new CloudflareRuntimeError(
      'tenant_db_unavailable',
      'D1 HTTP adapter requires non-empty accountId, databaseId, and apiToken',
    )
  }

  const fetchImpl = config.fetchImpl ?? globalThis.fetch
  const endpoint = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/d1/database/${encodeURIComponent(databaseId)}/query`

  async function executeHttpQuery<TRow = Record<string, unknown>>(
    sql: string,
    params: unknown[],
  ): Promise<CloudflareD1Result<TRow>> {
    assertValidD1Sql(sql, params.length)
    let res: Response
    try {
      res = await fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${apiToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ sql, params }),
        signal: AbortSignal.timeout(DEFAULT_HTTP_D1_TIMEOUT_MS),
      })
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      throw new CloudflareRuntimeError(
        'tenant_db_unavailable',
        scrubToken(`D1 HTTP query request failed: ${msg}`, apiToken),
      )
    }

    const payload = (await res.json().catch(() => null)) as {
      success?: boolean
      errors?: Array<{ message?: string }>
      result?: Array<CloudflareD1Result<TRow>>
    } | null

    if (!res.ok || !payload?.success || !Array.isArray(payload.result) || !payload.result[0]) {
      const errDetail =
        payload?.errors?.map((e) => e.message).filter(Boolean).join('; ') || `HTTP ${res.status}`
      throw new CloudflareRuntimeError(
        'tenant_db_unavailable',
        scrubToken(`D1 HTTP query failed: ${errDetail}`, apiToken),
      )
    }
    return payload.result[0]
  }

  const createStatement = (sql: string, binds: unknown[] = []): CloudflareD1PreparedStatement => {
    assertValidD1Sql(sql, binds.length)
    return {
      bind(...values: unknown[]) {
        return createStatement(sql, values)
      },
      async first<TRow = Record<string, unknown>>(columnName?: string): Promise<TRow | null> {
        const res = await executeHttpQuery<Record<string, unknown>>(sql, binds)
        const row = res.results[0] ?? null
        if (!row) return null
        if (columnName) return (row[columnName] as TRow) ?? null
        return row as TRow
      },
      async run<TRow = Record<string, unknown>>(): Promise<CloudflareD1Result<TRow>> {
        return executeHttpQuery<TRow>(sql, binds)
      },
      async all<TRow = Record<string, unknown>>(): Promise<CloudflareD1Result<TRow>> {
        return executeHttpQuery<TRow>(sql, binds)
      },
      async raw<TRow = unknown[]>(): Promise<TRow[]> {
        const res = await executeHttpQuery<Record<string, unknown>>(sql, binds)
        return res.results.map((r) => Object.values(r)) as TRow[]
      },
    }
  }

  return {
    prepare: (query: string) => createStatement(query),
    async batch<TRow = unknown>(statements: CloudflareD1PreparedStatement[]) {
      const out: CloudflareD1Result<TRow>[] = []
      for (const stmt of statements) {
        out.push(await stmt.all<TRow>())
      }
      return out
    },
    async exec(query: string) {
      const started = Date.now()
      const res = await executeHttpQuery(query, [])
      return { count: res.meta?.changes ?? 0, duration: Date.now() - started }
    },
  }
}

async function lookupTenantDatabaseRecord(
  tenantId: string,
  env: OpenMercatoCloudflareEnv,
  cacheTtlMs: number,
): Promise<TenantDatabaseRecord | null> {
  const now = Date.now()
  const useCache = cacheTtlMs > 0
  if (useCache) {
    const memHit = tenantRouteMemoryCache.get(tenantId)
    if (memHit && memHit.expiresAtMs > now) {
      return memHit.record
    }
    const pending = tenantRouteInflight.get(tenantId)
    if (pending) {
      return pending
    }
  }

  const runLookup = async (): Promise<TenantDatabaseRecord | null> => {
    const kvKey = `${KV_CACHE_KEY_PREFIX}${tenantId}`
    if (useCache && env.CACHE_KV) {
      const rawKv = await env.CACHE_KV.get(kvKey).catch(() => null)
      if (rawKv) {
        try {
          const parsed = JSON.parse(rawKv) as { record?: TenantDatabaseRecord | null }
          if (parsed && 'record' in parsed) {
            const record = parsed.record ?? null
            setMemoryCacheBounded(tenantId, { record, expiresAtMs: Date.now() + cacheTtlMs })
            return record
          }
        } catch {
          // Ignore malformed cache entries and query authoritative CRM_EDGE_DIRECTORY
        }
      }
    }

    if (!env.CRM_EDGE_DIRECTORY) {
      return null
    }

    let row: TenantDatabaseRecord | null = null
    try {
      row = await env.CRM_EDGE_DIRECTORY.prepare(
        `SELECT tenant_id, tier, binding_name, d1_database_id, account_id, jurisdiction, status
         FROM edge_tenant_databases WHERE tenant_id = ? LIMIT 1`,
      )
        .bind(tenantId)
        .first<TenantDatabaseRecord>()
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (/no such table:\s*edge_tenant_databases/i.test(msg)) {
        return null
      }
      throw new CloudflareRuntimeError(
        'tenant_db_unavailable',
        `Failed querying CRM_EDGE_DIRECTORY for tenant "${tenantId}": ${msg}`,
        { cause: err },
      )
    }

    if (useCache) {
      setMemoryCacheBounded(tenantId, { record: row ?? null, expiresAtMs: Date.now() + cacheTtlMs })
      if (env.CACHE_KV && cacheTtlMs >= 1_000) {
        const ttlSeconds = Math.max(60, Math.floor(cacheTtlMs / 1_000))
        void env.CACHE_KV
          .put(kvKey, JSON.stringify({ record: row ?? null }), { expirationTtl: ttlSeconds })
          .catch(() => undefined)
      }
    }

    return row ?? null
  }

  if (!useCache) {
    return runLookup()
  }

  const lookupPromise = runLookup().finally(() => {
    tenantRouteInflight.delete(tenantId)
  })
  tenantRouteInflight.set(tenantId, lookupPromise)
  return lookupPromise
}

function requireSharedBinding(env: OpenMercatoCloudflareEnv): CloudflareD1Database {
  if (isD1Binding(env.CRM_DB)) return env.CRM_DB
  throw new CloudflareRuntimeError(
    'missing_binding',
    'Required Cloudflare Worker binding "CRM_DB" is not configured.',
    { bindingName: 'CRM_DB' },
  )
}

export async function resolveTenantD1Database(
  tenantId: string | null | undefined,
  env: OpenMercatoCloudflareEnv,
  options?: { readonly fetchImpl?: typeof fetch; readonly cacheTtlMs?: number },
): Promise<ResolvedTenantD1Route> {
  const normalizedTenantId = typeof tenantId === 'string' ? tenantId.trim() : ''
  if (!normalizedTenantId) {
    return {
      tenantId: null,
      tier: 'shared',
      source: 'default-binding',
      db: requireSharedBinding(env),
    }
  }

  const cacheTtlMs = Math.max(0, options?.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS)
  const record = await lookupTenantDatabaseRecord(normalizedTenantId, env, cacheTtlMs)
  if (!record) {
    return {
      tenantId: normalizedTenantId,
      tier: 'shared',
      source: 'default-binding',
      db: requireSharedBinding(env),
    }
  }

  if (record.status !== 'active') {
    throw new CloudflareRuntimeError(
      'tenant_db_unavailable',
      `Tenant database for "${normalizedTenantId}" is unavailable (status: ${record.status}).`,
    )
  }

  if (record.tier !== 'dedicated') {
    return {
      tenantId: normalizedTenantId,
      tier: 'shared',
      source: 'default-binding',
      db: requireSharedBinding(env),
    }
  }

  const bindingName = record.binding_name?.trim()
  if (bindingName) {
    const candidateBinding = env[bindingName]
    if (isD1Binding(candidateBinding)) {
      return {
        tenantId: normalizedTenantId,
        tier: 'dedicated',
        source: 'worker-binding',
        db: candidateBinding,
      }
    }
  }

  const databaseId = record.d1_database_id?.trim()
  const accountId = record.account_id?.trim() || (typeof env.CLOUDFLARE_ACCOUNT_ID === 'string' ? env.CLOUDFLARE_ACCOUNT_ID.trim() : '')
  const apiToken = await resolveSecretValue(env.CLOUDFLARE_D1_API_TOKEN).catch(() => null)
  if (databaseId && accountId && apiToken) {
    return {
      tenantId: normalizedTenantId,
      tier: 'dedicated',
      source: 'http-api',
      db: createHttpD1DatabaseAdapter({
        accountId,
        databaseId,
        apiToken,
        fetchImpl: options?.fetchImpl,
      }),
    }
  }

  throw new CloudflareRuntimeError(
    'tenant_db_unavailable',
    `Dedicated D1 database for tenant "${normalizedTenantId}" has no active Worker binding or D1 HTTP API credentials.`,
  )
}
