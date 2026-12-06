import { randomUUID } from 'node:crypto'
import { MemoryCacheAdapter, MikroORM, type EventSubscriber } from '@mikro-orm/core'
import { ReflectMetadataProvider } from '@mikro-orm/decorators/legacy'
import {
  AbstractSqlDriver,
  BaseSqliteConnection,
  SqlitePlatform,
} from '@mikro-orm/postgresql'
import {
  SqliteAdapter,
  SqliteIntrospector,
  SqliteQueryCompiler,
  type CompiledQuery,
  type DatabaseConnection,
  type Dialect,
  type Driver,
  type Kysely,
  type QueryResult,
} from 'kysely'

export interface D1ResultMetaLike {
  readonly duration: number
  readonly changes: number
  readonly last_row_id: number
  readonly rows_read: number
  readonly rows_written: number
}

export interface D1ResultLike<TRow = Record<string, unknown>> {
  readonly results: TRow[]
  readonly success: boolean
  readonly meta: D1ResultMetaLike
}

export interface D1PreparedStatementLike {
  bind(...values: unknown[]): D1PreparedStatementLike
  first<TRow = Record<string, unknown>>(columnName?: string): Promise<TRow | null>
  run<TRow = Record<string, unknown>>(): Promise<D1ResultLike<TRow>>
  all<TRow = Record<string, unknown>>(): Promise<D1ResultLike<TRow>>
  raw<TRow = unknown[]>(): Promise<TRow[]>
}

export interface D1DatabaseBindingLike {
  prepare(query: string): D1PreparedStatementLike
  batch<TRow = unknown>(statements: D1PreparedStatementLike[]): Promise<D1ResultLike<TRow>[]>
  exec(query: string): Promise<{ readonly count: number; readonly duration: number }>
}

const SQLITE_UUID_V4_DEFAULT_EXPR =
  "(lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-' || substr('89ab',abs(random()) % 4 + 1, 1) || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6))))"

export const D1_ADVISORY_LOCK_TABLE_DDL = `CREATE TABLE IF NOT EXISTS _om_d1_advisory_locks (
  lock_key TEXT PRIMARY KEY,
  holder_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);`

/**
 * Converts PostgreSQL-flavored `defaultRaw` and typecast fragments inside
 * MikroORM-generated SQLite DDL into 100% valid Cloudflare D1 SQLite DDL.
 */
export function sanitizeDdlForCloudflareD1(ddl: string): string {
  const sanitized = ddl
    .replace(/\bdefault\s+\(?gen_random_uuid\(\)\)?/gi, `default ${SQLITE_UUID_V4_DEFAULT_EXPR}`)
    .replace(/\bdefault\s+\(?uuid_generate_v4\(\)\)?/gi, `default ${SQLITE_UUID_V4_DEFAULT_EXPR}`)
    .replace(/\bdefault\s+now\(\)/gi, 'default CURRENT_TIMESTAMP')
    .replace(/::(?:jsonb|json|text|uuid|varchar|timestamptz|timestamp|integer|int|bigint|numeric|boolean)\b(\[\])?/gi, '')
    .replace(/\s+nulls\s+(?:not\s+)?distinct\b/gi, '')
    .replace(/\s+include\s*\([^)]+\)/gi, '')
    .replace(/\s+using\s+(?:gin|gist|btree|hash|brin)\b/gi, '')
    .replace(/\s+(?:jsonb_path_ops|jsonb_ops|gin_trgm_ops|varchar_pattern_ops|text_pattern_ops)\b/gi, '')
    .replace(/\bcollate\s+"?C"?\b/gi, 'collate BINARY')
    .replace(/\bmd5\s*\(\s*([^)]+)\s*\)/gi, 'lower(hex(cast($1 as blob)))')
    .replace(/\bnum_nonnulls\s*\(([^()]+)\)/gi, (_match, argsRaw: string) => {
      const cols = argsRaw
        .split(',')
        .map((c) => c.trim())
        .filter((c) => c.length > 0)
      return `(${cols.map((c) => `(${c} is not null)`).join(' + ')})`
    })
    .replace(
      /\balter\s+table\s+([`"']?\w+[`"']?)\s+add\s+constraint\s+([`"']?\w+[`"']?)\s+unique\s*\(([^)]+)\)/gi,
      'create unique index if not exists $2 on $1 ($3)',
    )
    .replace(/\bcreate\s+table\s+(?!if\s+not\s+exists\b)/gi, 'create table if not exists ')
    .replace(/\bcreate\s+unique\s+index\s+(?!if\s+not\s+exists\b)/gi, 'create unique index if not exists ')
    .replace(/\bcreate\s+index\s+(?!if\s+not\s+exists\b)/gi, 'create index if not exists ')

  return `${sanitized.trim()}\n\n${D1_ADVISORY_LOCK_TABLE_DDL}\n`
}

/**
 * Normalizes PostgreSQL runtime SQL idioms (`ILIKE`, `::type` casts, `$1` params)
 * into Cloudflare D1 / SQLite syntax when raw queries execute through Kysely/MikroORM.
 */
export function normalizeRuntimeSqlForD1(sql: string): string {
  return sql
    .replace(/\bILIKE\b/gi, 'LIKE')
    .replace(/::(?:jsonb|json|text|uuid|varchar|timestamptz|timestamp|integer|int|bigint|numeric|boolean)\b(\[\])?/gi, '')
    .replace(/\$(\d+)\b/g, '?$1')
}

function normalizeD1BindParam(value: unknown): unknown {
  if (value === undefined || value === null) return null
  if (typeof value === 'boolean') return value ? 1 : 0
  if (value instanceof Date) return value.toISOString()
  if (typeof value === 'bigint') {
    const asNum = Number(value)
    return Number.isSafeInteger(asNum) ? asNum : value.toString()
  }
  if (value instanceof Uint8Array) return value
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
  }
  if (typeof value === 'object') return JSON.stringify(value)
  return value
}

function isReaderSql(sql: string): boolean {
  return /^\s*(select|pragma|explain|with)\b/i.test(sql) || /\breturning\b/i.test(sql)
}

const ADVISORY_LOCK_QUERY_RE =
  /pg_try_advisory_xact_lock\s*\(\s*hashtextextended\s*\(\s*(?:\?|'((?:[^']|'')*)')\s*,\s*0\s*\)\s*\)/i

const initializedLockTableDbs = new WeakSet<D1DatabaseBindingLike>()

async function ensureAdvisoryLockTable(d1: D1DatabaseBindingLike): Promise<void> {
  if (initializedLockTableDbs.has(d1)) return
  await d1.prepare(D1_ADVISORY_LOCK_TABLE_DDL).run()
  initializedLockTableDbs.add(d1)
}

class CloudflareD1KyselyConnection implements DatabaseConnection {
  readonly holderId = randomUUID()
  readonly heldLockKeys = new Set<string>()

  constructor(private readonly d1: D1DatabaseBindingLike) {}

  async releaseAllHeldLocks(): Promise<void> {
    if (this.heldLockKeys.size === 0) return
    const keys = [...this.heldLockKeys]
    this.heldLockKeys.clear()
    const statements = keys.map((key) =>
      this.d1
        .prepare('DELETE FROM _om_d1_advisory_locks WHERE lock_key = ? AND holder_id = ?')
        .bind(key, this.holderId),
    )
    await this.d1.batch(statements)
  }

  async executeQuery<TRow>(compiledQuery: CompiledQuery): Promise<QueryResult<TRow>> {
    const rawSql = compiledQuery.sql
    const lockMatch = ADVISORY_LOCK_QUERY_RE.exec(rawSql)
    if (lockMatch) {
      const extractedLiteral = lockMatch[1]?.replace(/''/g, "'")
      const paramKey = compiledQuery.parameters[0]
      const lockKey =
        extractedLiteral !== undefined
          ? extractedLiteral
          : typeof paramKey === 'string'
            ? paramKey
            : String(paramKey ?? '')

      await ensureAdvisoryLockTable(this.d1)
      const now = Date.now()
      const leaseUntil = now + 30_000
      const lockRes = await this.d1
        .prepare(
          `INSERT INTO _om_d1_advisory_locks (lock_key, holder_id, expires_at)
           VALUES (?, ?, ?)
           ON CONFLICT(lock_key) DO UPDATE
             SET holder_id = excluded.holder_id,
                 expires_at = excluded.expires_at
           WHERE _om_d1_advisory_locks.expires_at < ?
              OR _om_d1_advisory_locks.holder_id = excluded.holder_id`,
        )
        .bind(lockKey, this.holderId, leaseUntil, now)
        .run()

      const acquired = (lockRes.meta?.changes ?? 0) > 0
      if (acquired) {
        this.heldLockKeys.add(lockKey)
      }
      return {
        rows: [{ locked: acquired } as unknown as TRow],
      }
    }

    const sql = normalizeRuntimeSqlForD1(rawSql)
    const params = compiledQuery.parameters.map(normalizeD1BindParam)
    const baseStmt = this.d1.prepare(sql)
    const stmt = params.length > 0 ? baseStmt.bind(...params) : baseStmt

    if (isReaderSql(sql)) {
      const res = await stmt.all<TRow>()
      return {
        rows: res.results ?? [],
      }
    }

    const res = await stmt.run<TRow>()
    return {
      rows: res.results ?? [],
      numAffectedRows: BigInt(res.meta?.changes ?? 0),
      insertId: BigInt(res.meta?.last_row_id ?? 0),
    }
  }

  async *streamQuery<TRow>(compiledQuery: CompiledQuery): AsyncIterableIterator<QueryResult<TRow>> {
    const result = await this.executeQuery<TRow>(compiledQuery)
    if (result.rows.length > 0) {
      yield result
    }
  }
}

export class CloudflareD1KyselyDriver implements Driver {
  constructor(private readonly d1: D1DatabaseBindingLike) {}

  async init(): Promise<void> {}

  async acquireConnection(): Promise<DatabaseConnection> {
    return new CloudflareD1KyselyConnection(this.d1)
  }

  async beginTransaction(): Promise<void> {
    // Cloudflare D1 disallows raw BEGIN statements over Worker bindings.
  }

  async commitTransaction(connection: DatabaseConnection): Promise<void> {
    if (connection instanceof CloudflareD1KyselyConnection) {
      await connection.releaseAllHeldLocks()
    }
  }

  async rollbackTransaction(connection: DatabaseConnection): Promise<void> {
    if (connection instanceof CloudflareD1KyselyConnection) {
      await connection.releaseAllHeldLocks()
    }
  }

  async savepoint(): Promise<void> {}

  async releaseSavepoint(): Promise<void> {}

  async rollbackToSavepoint(): Promise<void> {}

  async releaseConnection(connection: DatabaseConnection): Promise<void> {
    if (connection instanceof CloudflareD1KyselyConnection && connection.heldLockKeys.size > 0) {
      await connection.releaseAllHeldLocks()
    }
  }

  async destroy(): Promise<void> {}
}

class CloudflareD1SqliteAdapter extends SqliteAdapter {
  override get supportsMultipleConnections(): boolean {
    return true
  }
}

export class CloudflareD1KyselyDialect implements Dialect {
  constructor(private readonly d1: D1DatabaseBindingLike) {}

  createDriver(): Driver {
    return new CloudflareD1KyselyDriver(this.d1)
  }

  createQueryCompiler(): SqliteQueryCompiler {
    return new SqliteQueryCompiler()
  }

  createAdapter(): SqliteAdapter {
    return new CloudflareD1SqliteAdapter()
  }

  createIntrospector(db: Kysely<unknown>): SqliteIntrospector {
    return new SqliteIntrospector(db)
  }
}

export class CloudflareD1Connection extends BaseSqliteConnection {
  override async connect(options?: { skipOnConnect?: boolean }): Promise<void> {
    await this.initClient()
    this.connected = true
    if (options?.skipOnConnect !== true) {
      await this.onConnect()
    }
    await this.attachDatabases()
  }
}

export class CloudflareD1Driver extends AbstractSqlDriver<CloudflareD1Connection, SqlitePlatform> {
  constructor(config: ConstructorParameters<typeof AbstractSqlDriver>[0]) {
    super(config, new SqlitePlatform(), CloudflareD1Connection, ['kysely'])
  }
}

export interface CreateCloudflareD1MikroOrmOptions {
  readonly d1: D1DatabaseBindingLike
  readonly entities: any[]
  readonly subscribers?: EventSubscriber[]
  readonly dbName?: string
  readonly compiledFunctions?: Record<string, unknown>
}

export async function createCloudflareD1MikroOrm(
  options: CreateCloudflareD1MikroOrmOptions,
): Promise<MikroORM<CloudflareD1Driver>> {
  return MikroORM.init<CloudflareD1Driver>({
    driver: CloudflareD1Driver,
    dbName: options.dbName ?? 'open-mercato-d1',
    driverOptions: new CloudflareD1KyselyDialect(options.d1) as unknown as Record<string, unknown>,
    entities: options.entities,
    subscribers: options.subscribers ?? [],
    debug: false,
    metadataProvider: ReflectMetadataProvider,
    metadataCache: {
      enabled: false,
      adapter: MemoryCacheAdapter,
    },
    compiledFunctions: options.compiledFunctions as never,
  })
}
