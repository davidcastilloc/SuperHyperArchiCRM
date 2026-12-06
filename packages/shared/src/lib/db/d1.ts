import { randomUUID } from 'node:crypto'
import {
  type Configuration,
  type EntityMetadata,
  EntitySchema,
  MemoryCacheAdapter,
  MikroORM,
  ReferenceKind,
  Utils,
  type EventSubscriber,
} from '@mikro-orm/core'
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
    .replace(/\bcollate\s+(?:"C"|'C'|C\b)/gi, 'collate BINARY')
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
 * Normalizes PostgreSQL runtime SQL idioms (`ILIKE`, `::type` casts, `$1` params,
 * `information_schema.tables`, `@>` JSON containment, `= ANY(...)`, `AT TIME ZONE`,
 * `date_trunc`, `to_char`, and `INTERVAL '24 hours' * CASE ... END`) into Cloudflare D1 / SQLite syntax.
 */
export function normalizeRuntimeSqlForD1(sql: string): string {
  const uuidExpr =
    "(lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-' || substr('89ab',abs(random()) % 4 + 1, 1) || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6))))"
  const infoSchemaTablesSubquery =
    "(select 'public' as \"table_schema\", name as \"table_name\", 'BASE TABLE' as \"table_type\" from sqlite_master where type in ('table', 'view'))"
  const infoSchemaColumnsSubquery =
    "(select 'public' as \"table_schema\", m.name as \"table_name\", p.name as \"column_name\", lower(p.type) as \"data_type\" from sqlite_master as m join pragma_table_info(m.name) as p where m.type in ('table', 'view'))"
  const toJsonArrayExpr = (colRef: string): string =>
    `(CASE WHEN ${colRef} IS NULL OR ${colRef} = '' OR ${colRef} = '{}' OR ${colRef} = '[]' THEN '[]' WHEN json_valid(${colRef}) AND json_type(${colRef}) = 'array' THEN ${colRef} ELSE '["' || replace(replace(replace(replace(${colRef}, '{', ''), '}', ''), '"', ''), ',', '","') || '"]' END)`

  return sql
    .replace(/\bILIKE\b/gi, 'LIKE')
    .replace(
      /::(?:jsonb|json|text|uuid|varchar|char|timestamptz|timestamp|date|time|integer|int8|int4|int2|int|bigint|smallint|numeric|decimal|double\s+precision|float8|float4|float|real|boolean|bool|regclass|bytea)\b(?:\s*\(\s*\d+(?:\s*,\s*\d+)?\s*\))?(?:\[\])?/gi,
      '',
    )
    .replace(
      /\b(?:timestamp\s+(?:with|without)\s+time\s+zone|timestamptz)\s+('(?:[^']|'')*')/gi,
      '$1',
    )
    .replace(/\bcollate\s+(?:"C"|'C'|C\b)/gi, 'COLLATE BINARY')
    .replace(/\b(?:gen_random_uuid|uuid_generate_v4)\s*\(\s*\)/gi, uuidExpr)
    .replace(/\bleast\s*\(/gi, 'min(')
    .replace(/\bgreatest\s*\(/gi, 'max(')
    .replace(/\bjsonb_typeof\s*\(/gi, 'json_type(')
    .replace(
      /\bfrom\s+jsonb?_array_elements(?:_text)?\s*\(((?:[^()]|\([^()]*\))+)\)\s+as\s+([`"']?\w+[`"']?)(?:\s*\(\s*[`"']?\w+[`"']?\s*\))?/gi,
      'from (select value as $2 from json_each($1))',
    )
    .replace(
      /\bSELECT\s+DISTINCT\s+unnest\s*\(\s*([`"']?\w+[`"']?)\s*\)\s+AS\s+([`"']?\w+[`"']?)\s+FROM\s+([`"']?\w+[`"']?)/gi,
      (_m, col: string, alias: string, tbl: string) =>
        `SELECT DISTINCT _unnest.value AS ${alias} FROM ${tbl}, json_each(${toJsonArrayExpr(`${tbl}.${col}`)}) AS _unnest`,
    )
    .replace(
      /\(\s*array_agg\s*\(\s*([^()]+?)(?:\s+order\s+by\s+[^()]+)?\s*\)\s*\)\s*\[\s*\d+\s*:\s*\d+\s*\]/gi,
      'json_group_array($1)',
    )
    .replace(
      /\barray_remove\s*\(\s*array_agg\s*\(\s*DISTINCT\s+([^()]+)\)\s*,\s*NULL\s*\)/gi,
      'json_group_array(DISTINCT $1)',
    )
    .replace(/\bcurrent_schema\s*\(\s*\)/gi, "'public'")
    .replace(/\bnow\s*\(\s*\)/gi, 'CURRENT_TIMESTAMP')
    .replace(/\bis\s+not\s+distinct\s+from\b/gi, 'IS')
    .replace(/\bis\s+distinct\s+from\b/gi, 'IS NOT')
    .replace(
      /\(\s*select\s+nspname\s+from\s+pg_namespace\s+where\s+oid\s*=\s*\(\s*select\s+relnamespace\s+from\s+pg_class\s+where\s+oid\s*=\s*to_regclass\s*\(\s*(\?|\$\d+|'(?:[^']|'')*')\s*\)\s*\)\s*\)/gi,
      "(CASE WHEN $1 IS NOT NULL THEN 'public' ELSE 'public' END)",
    )
    .replace(
      /\bto_regclass\s*\(\s*(\?|\$\d+|'(?:[^']|'')*')\s*\)/gi,
      "(select name from sqlite_master where type in ('table', 'view') and name = replace(replace($1, 'public.', ''), '\"', '') limit 1)",
    )
    .replace(
      /(?:"information_schema"\."tables"|`information_schema`\.`tables`|information_schema\.tables)(\s+(?:where|order|group|limit)\b|\s*$)/gi,
      `${infoSchemaTablesSubquery} as "tables"$1`,
    )
    .replace(
      /(?:"information_schema"\."tables"|`information_schema`\.`tables`|information_schema\.tables)/gi,
      infoSchemaTablesSubquery,
    )
    .replace(
      /(?:"information_schema"\."columns"|`information_schema`\.`columns`|information_schema\.columns)(\s+(?:where|order|group|limit)\b|\s*$)/gi,
      `${infoSchemaColumnsSubquery} as "columns"$1`,
    )
    .replace(
      /(?:"information_schema"\."columns"|`information_schema`\.`columns`|information_schema\.columns)/gi,
      infoSchemaColumnsSubquery,
    )
    .replace(/\s+AT\s+TIME\s+ZONE\s+'[^']+'/gi, '')
    .replace(
      /\bto_char\s*\(\s*date_trunc\s*\(\s*'month'\s*,\s*([^)]+)\)\s*,\s*'YYYY-MM'\s*\)/gi,
      "(CASE WHEN typeof($1) = 'integer' THEN strftime('%Y-%m', $1 / 1000, 'unixepoch') ELSE strftime('%Y-%m', $1) END)",
    )
    .replace(
      /\bdate_trunc\s*\(\s*'month'\s*,\s*([^)]+)\)/gi,
      "(CASE WHEN typeof($1) = 'integer' THEN strftime('%Y-%m-01T00:00:00.000Z', $1 / 1000, 'unixepoch') ELSE strftime('%Y-%m-01T00:00:00.000Z', $1) END)",
    )
    .replace(
      /\bdate_trunc\s*\(\s*'day'\s*,\s*([^)]+)\)/gi,
      "(CASE WHEN typeof($1) = 'integer' THEN strftime('%Y-%m-%dT00:00:00.000Z', $1 / 1000, 'unixepoch') ELSE strftime('%Y-%m-%dT00:00:00.000Z', $1) END)",
    )
    .replace(/\bdate_trunc\s*\(\s*'milliseconds'\s*,\s*([^)]+)\)/gi, '$1')
    .replace(
      /\(\s*(\?|\$\d+|'(?:[^']|'')*'|(?:["`]\w+["`]\.)?["`]?\w+["`]?)\s*([+-])\s*interval\s+'(\d+)\s+(day|days|hour|hours|minute|minutes|second|seconds|month|months|year|years)'\s*\)/gi,
      "strftime('%Y-%m-%dT%H:%M:%fZ', $1, '$2$3 $4')",
    )
    .replace(
      /(COALESCE\s*\([^)]+\)|(?:["`]\w+["`]\.)?["`]?\w+["`]?)\s*<\s*(\?|\$\d+|'(?:[^']|'')*')\s*-\s*INTERVAL\s+'24 hours'\s*\*\s*(CASE\b[\s\S]*?\bEND)/gi,
      "(CASE WHEN typeof($1) = 'integer' THEN ($1) / 1000.0 ELSE unixepoch($1) END) < (unixepoch($2) - 86400.0 * ($3))",
    )
    .replace(
      /((?:["`]\w+["`]\.)?["`]?\w+["`]?)\s*=\s*ANY\s*\(\s*(\?|\$\d+|'(?:[^']|'')*')\s*\)/gi,
      "(',' || replace(replace(replace(replace(replace($2, '{', ''), '}', ''), '[', ''), ']', ''), '\"', '') || ',') LIKE ('%,' || $1 || ',%')",
    )
    .replace(
      /(\((?:[^()]|\([^()]*\))+\)|(?:["`]\w+["`]\.)?["`]?\w+["`]?)\s*#>>\s*'\{([^}]*)\}'/g,
      (_m, lhs: string, rawPath: string) => {
        const parts = rawPath
          .split(',')
          .map((p) => p.trim())
          .filter((p) => p.length > 0)
        const jsonPath = parts.length === 0 ? '$' : `$.${parts.join('.')}`
        return `json_extract(${lhs}, '${jsonPath}')`
      },
    )
    .replace(
      /(\([^()]+\)|(?:["`]\w+["`]\.)?["`]?\w+["`]?)\s*&&\s*(\?|\$\d+|'(?:[^']|'')*')/g,
      (_m, lhs: string, rhs: string) =>
        `EXISTS (SELECT 1 FROM (SELECT ${lhs} AS _lhs, ${rhs} AS _rhs) AS _ov, json_each(${toJsonArrayExpr('_ov._lhs')}) AS _ol, json_each(${toJsonArrayExpr('_ov._rhs')}) AS _or WHERE _ol.value = _or.value)`,
    )
    .replace(
      /(\([^()]+\)|(?:["`]\w+["`]\.)?["`]?\w+["`]?)\s*<@\s*(\?|\$\d+|'(?:[^']|'')*')/g,
      (_m, lhs: string, rhs: string) =>
        `EXISTS (SELECT 1 FROM (SELECT ${lhs} AS _lhs, ${rhs} AS _rhs) AS _ct WHERE _ct._lhs IS NOT NULL AND NOT EXISTS (SELECT 1 FROM json_each(${toJsonArrayExpr('_ct._lhs')}) AS _cl WHERE NOT EXISTS (SELECT 1 FROM json_each(${toJsonArrayExpr('_ct._rhs')}) AS _cr WHERE _cr.value = _cl.value)))`,
    )
    .replace(
      /(\([^()]+\)|(?:["`]\w+["`]\.)?["`]?\w+["`]?)\s*@>\s*(\?|\$\d+|'(?:[^']|'')*')/gi,
      '(json_valid($1) AND EXISTS (SELECT 1 FROM json_each($1) AS _h, json_each($2) AS _n WHERE _h.value = _n.value))',
    )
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
  /pg_(?:try_)?advisory_xact_lock\s*\(\s*hashtextextended\s*\(\s*(?:\?|'((?:[^']|'')*)')\s*,\s*0\s*\)\s*\)/i

const D1_SAFE_BOUND_PARAM_BUDGET = 80

export function hydrateD1ReaderRows<TRow>(rawSql: string, rows: TRow[]): TRow[] {
  if (rows.length === 0 || !/\bentity_indexes\b/i.test(rawSql)) return rows
  return rows.map((row) => {
    if (row && typeof row === 'object' && 'doc' in (row as Record<string, unknown>)) {
      const docVal = (row as Record<string, unknown>).doc
      if (typeof docVal === 'string') {
        try {
          return { ...(row as Record<string, unknown>), doc: JSON.parse(docVal) } as unknown as TRow
        } catch {
          return row
        }
      }
    }
    return row
  })
}

export function inlineExcessD1Parameters(
  sql: string,
  params: readonly unknown[],
): { readonly sql: string; readonly params: unknown[] } {
  if (params.length <= D1_SAFE_BOUND_PARAM_BUDGET || /\?\d/.test(sql)) {
    return { sql, params: [...params] }
  }

  let paramIdx = 0
  const keptParams: unknown[] = []
  let out = ''
  let i = 0
  while (i < sql.length) {
    const ch = sql[i]!
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch
      out += ch
      i += 1
      while (i < sql.length) {
        const cur = sql[i]!
        out += cur
        i += 1
        if (cur === quote) {
          if (i < sql.length && sql[i] === quote) {
            out += sql[i]!
            i += 1
          } else {
            break
          }
        }
      }
      continue
    }

    if (ch === '?' && paramIdx < params.length) {
      const value = params[paramIdx++]
      const canInline =
        keptParams.length >= D1_SAFE_BOUND_PARAM_BUDGET &&
        !(value instanceof Uint8Array) &&
        !ArrayBuffer.isView(value)

      if (!canInline) {
        keptParams.push(value)
        out += '?'
      } else if (value === null || value === undefined) {
        out += 'NULL'
      } else if (typeof value === 'number' && Number.isFinite(value)) {
        out += String(value)
      } else if (typeof value === 'boolean') {
        out += value ? '1' : '0'
      } else {
        const str = String(value).replace(/\0/g, '').replace(/'/g, "''")
        out += `'${str}'`
      }
      i += 1
      continue
    }

    out += ch
    i += 1
  }

  while (paramIdx < params.length) {
    keptParams.push(params[paramIdx++])
  }

  return { sql: out, params: keptParams }
}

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

    const normalizedSql = normalizeRuntimeSqlForD1(rawSql)
    const normalizedParams = compiledQuery.parameters.map(normalizeD1BindParam)
    const { sql, params } = inlineExcessD1Parameters(normalizedSql, normalizedParams)
    const baseStmt = this.d1.prepare(sql)
    const stmt = params.length > 0 ? baseStmt.bind(...params) : baseStmt

    if (isReaderSql(sql)) {
      const res = await stmt.all<TRow>()
      return {
        rows: hydrateD1ReaderRows(rawSql, res.results ?? []),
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

export class CloudflareD1Driver extends AbstractSqlDriver<CloudflareD1Connection> {
  constructor(config: Configuration) {
    super(config, new SqlitePlatform(), CloudflareD1Connection, ['kysely'])
  }
}

const GLOBAL_D1_COMPILED_FUNCTIONS_SYMBOL = Symbol.for(
  '@open-mercato/shared.d1CompiledFunctions.v1',
)
const GLOBAL_D1_ENTITY_METADATA_SYMBOL = Symbol.for(
  '@open-mercato/shared.d1EntityMetadata.v1',
)

export interface StaticEntityMetadataEntry {
  readonly className: string
  readonly tableName?: string
  readonly primaryKeys?: string[]
  readonly embeddable?: boolean
  readonly abstract?: boolean
  readonly properties: Record<string, Record<string, unknown>>
  readonly indexes?: Array<Record<string, unknown>>
  readonly uniques?: Array<Record<string, unknown>>
}

export type StaticEntityMetadataManifest = Record<string, StaticEntityMetadataEntry>

const DRIVER_OPTIONS_STATIC_METADATA = new WeakMap<object, StaticEntityMetadataManifest>()

const SCALAR_RUNTIME_CONSTRUCTORS: Record<string, unknown> = {
  string: String,
  String,
  number: Number,
  Number,
  boolean: Boolean,
  Boolean,
  array: Array,
  Array,
  object: Object,
  Object,
  Date,
  date: Date,
}

function toJsonSafePrimitiveArray(items: unknown): unknown[] | undefined {
  if (!Array.isArray(items)) return undefined
  return items.filter(
    (item) =>
      item === null ||
      typeof item === 'string' ||
      typeof item === 'number' ||
      typeof item === 'boolean',
  )
}

function serializeStaticProperty(prop: Record<string, any>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  if (typeof prop.name === 'string') out.name = prop.name
  if (prop.kind !== undefined) out.kind = prop.kind
  if (typeof prop.type === 'string') out.type = prop.type
  if (typeof prop.runtimeType === 'string') out.runtimeType = prop.runtimeType
  if (Array.isArray(prop.fieldNames)) out.fieldNames = [...prop.fieldNames]
  if (Array.isArray(prop.columnTypes)) out.columnTypes = [...prop.columnTypes]
  for (const flag of [
    'primary',
    'serializedPrimaryKey',
    'nullable',
    'optional',
    'unsigned',
    'enum',
    'array',
    'object',
    'hidden',
    'lazy',
    'persist',
    'trackChanges',
    'version',
    'concurrencyCheck',
    'autoincrement',
  ] as const) {
    if (prop[flag] !== undefined) out[flag] = prop[flag]
  }
  if (Array.isArray(prop.embedded)) out.embedded = [...prop.embedded]
  const safeItems = toJsonSafePrimitiveArray(prop.items)
  if (safeItems) out.items = safeItems
  if (
    prop.default === null ||
    typeof prop.default === 'string' ||
    typeof prop.default === 'number' ||
    typeof prop.default === 'boolean'
  ) {
    out.default = prop.default
  }
  if (typeof prop.defaultRaw === 'string') out.defaultRaw = prop.defaultRaw
  if (typeof prop.target === 'function' && prop.target.name) {
    out.targetName = prop.target.name
  }
  return out
}

function sanitizeIndexEntries(
  entries: ReadonlyArray<Record<string, unknown>> | undefined,
): Array<Record<string, unknown>> | undefined {
  if (!entries || entries.length === 0) return undefined
  return entries.map((entry) => {
    const clean: Record<string, unknown> = {}
    if (typeof entry.name === 'string') clean.name = entry.name
    if (Array.isArray(entry.properties)) clean.properties = [...entry.properties]
    if (typeof entry.type === 'string') clean.type = entry.type
    if (typeof entry.expression === 'string') clean.expression = entry.expression
    return clean
  })
}

export function extractStaticEntityMetadataManifest(
  orm: MikroORM<any>,
): StaticEntityMetadataManifest {
  const manifest: StaticEntityMetadataManifest = {}
  const allMeta = Array.from(orm.getMetadata().getAll().values()).sort((a, b) =>
    a.className.localeCompare(b.className),
  )
  for (const meta of allMeta) {
    if (!meta.className) continue
    const properties: Record<string, Record<string, unknown>> = {}
    for (const [propName, prop] of Object.entries(meta.properties ?? {})) {
      properties[propName] = serializeStaticProperty(prop as Record<string, any>)
    }
    const indexes = sanitizeIndexEntries(meta.indexes as Array<Record<string, unknown>> | undefined)
    const uniques = sanitizeIndexEntries(meta.uniques as Array<Record<string, unknown>> | undefined)
    manifest[meta.className] = {
      className: meta.className,
      ...(meta.tableName ? { tableName: meta.tableName } : {}),
      ...(meta.primaryKeys?.length ? { primaryKeys: [...meta.primaryKeys] } : {}),
      ...(meta.embeddable !== undefined ? { embeddable: Boolean(meta.embeddable) } : {}),
      ...(meta.abstract !== undefined ? { abstract: Boolean(meta.abstract) } : {}),
      properties,
      ...(indexes ? { indexes } : {}),
      ...(uniques ? { uniques } : {}),
    }
  }
  return manifest
}

export function registerGlobalD1EntityMetadata(
  manifest: StaticEntityMetadataManifest | undefined,
): void {
  const globals = globalThis as Record<symbol, unknown>
  if (manifest === undefined) {
    delete globals[GLOBAL_D1_ENTITY_METADATA_SYMBOL]
    return
  }
  globals[GLOBAL_D1_ENTITY_METADATA_SYMBOL] = manifest
}

export function getGlobalD1EntityMetadata(): StaticEntityMetadataManifest | undefined {
  const globals = globalThis as Record<symbol, unknown>
  return globals[GLOBAL_D1_ENTITY_METADATA_SYMBOL] as StaticEntityMetadataManifest | undefined
}

export class StaticD1MetadataProvider extends ReflectMetadataProvider {
  private resolveManifest(): StaticEntityMetadataManifest | undefined {
    const driverOptions = this.config.get('driverOptions') as object | undefined
    if (driverOptions && DRIVER_OPTIONS_STATIC_METADATA.has(driverOptions)) {
      return DRIVER_OPTIONS_STATIC_METADATA.get(driverOptions)
    }
    return getGlobalD1EntityMetadata()
  }

  override loadEntityMetadata(meta: EntityMetadata): void {
    const manifest = this.resolveManifest()
    const entry = manifest?.[meta.className]
    if (!entry) {
      super.loadEntityMetadata(meta)
      return
    }

    if (entry.tableName && !meta.tableName) {
      meta.tableName = entry.tableName
    }
    if (entry.primaryKeys?.length && (!meta.primaryKeys || meta.primaryKeys.length === 0)) {
      meta.primaryKeys = [...entry.primaryKeys]
    }

    for (const prop of meta.props) {
      if (typeof prop.entity === 'string') {
        throw new Error(
          `Relation target needs to be an entity class or EntitySchema instance, '${prop.entity}' given instead for ${meta.className}.${prop.name}.`,
        )
      }
      if (prop.entity) {
        const tmp = prop.entity()
        prop.type = Array.isArray(tmp)
          ? tmp
              .map((t) => Utils.className(t))
              .sort()
              .join(' | ')
          : Utils.className(tmp)
        prop.target = (EntitySchema.is(tmp) ? tmp.meta.class : tmp) as never
        continue
      }

      const cachedProp = entry.properties?.[prop.name]
      if (!cachedProp) {
        this.initPropertyType(meta, prop)
        continue
      }

      if (!prop.type && typeof cachedProp.type === 'string') {
        prop.type = cachedProp.type
      }
      if (!prop.runtimeType && typeof cachedProp.runtimeType === 'string') {
        prop.runtimeType = cachedProp.runtimeType
      }
      if (!prop.fieldNames && Array.isArray(cachedProp.fieldNames)) {
        prop.fieldNames = [...cachedProp.fieldNames] as string[]
      }
      if (!prop.columnTypes && Array.isArray(cachedProp.columnTypes)) {
        prop.columnTypes = [...cachedProp.columnTypes] as string[]
      }
      if (prop.nullable === undefined && typeof cachedProp.nullable === 'boolean') {
        prop.nullable = cachedProp.nullable
      }
      if (prop.primary === undefined && typeof cachedProp.primary === 'boolean') {
        prop.primary = cachedProp.primary
      }
      if (prop.enum === undefined && typeof cachedProp.enum === 'boolean') {
        prop.enum = cachedProp.enum
      }
      if (!prop.items && Array.isArray(cachedProp.items)) {
        prop.items = [...cachedProp.items] as never
      }
      if (!prop.target) {
        const targetKey =
          (typeof cachedProp.targetName === 'string' && cachedProp.targetName) ||
          (typeof prop.runtimeType === 'string' && prop.runtimeType) ||
          prop.type
        if (targetKey && targetKey in SCALAR_RUNTIME_CONSTRUCTORS) {
          prop.target = SCALAR_RUNTIME_CONSTRUCTORS[targetKey] as never
        }
      }
      if (
        !prop.type &&
        !(prop.enum && (prop.items?.length ?? 0) > 0) &&
        prop.kind !== ReferenceKind.SCALAR
      ) {
        this.initPropertyType(meta, prop)
      }
    }
  }
}

export function registerGlobalD1CompiledFunctions(compiled: Record<string, unknown>): void {
  const globals = globalThis as Record<symbol, unknown>
  globals[GLOBAL_D1_COMPILED_FUNCTIONS_SYMBOL] = compiled
}

export function getGlobalD1CompiledFunctions(): Record<string, unknown> | undefined {
  const globals = globalThis as Record<symbol, unknown>
  return globals[GLOBAL_D1_COMPILED_FUNCTIONS_SYMBOL] as Record<string, unknown> | undefined
}

class CompiledFunctionsBox {}

function wrapCompiledFunctionsForWorkerd(
  compiled?: Record<string, unknown>,
): Record<string, unknown> | undefined {
  if (!compiled) return undefined
  return new Proxy(new CompiledFunctionsBox() as Record<string, unknown>, {
    get(target, prop, receiver) {
      if (prop in target) return Reflect.get(target, prop, receiver)
      if (typeof prop === 'string') {
        if (prop in compiled) return compiled[prop]
        const normalized = prop.replace(/_\d+(?=-|$)/, '')
        if (normalized in compiled) return compiled[normalized]
      }
      return undefined
    },
  })
}

export interface CreateCloudflareD1MikroOrmOptions {
  readonly d1: D1DatabaseBindingLike
  readonly entities: any[]
  readonly subscribers?: EventSubscriber[]
  readonly dbName?: string
  readonly compiledFunctions?: Record<string, unknown>
  readonly staticMetadata?: StaticEntityMetadataManifest
}

export async function createCloudflareD1MikroOrm(
  options: CreateCloudflareD1MikroOrmOptions,
): Promise<MikroORM<CloudflareD1Driver>> {
  const activeCompiled = options.compiledFunctions ?? getGlobalD1CompiledFunctions()
  const activeStaticMetadata = options.staticMetadata ?? getGlobalD1EntityMetadata()
  const driverOptions = new CloudflareD1KyselyDialect(options.d1)
  if (activeStaticMetadata) {
    DRIVER_OPTIONS_STATIC_METADATA.set(driverOptions, activeStaticMetadata)
  }
  return MikroORM.init<CloudflareD1Driver>({
    driver: CloudflareD1Driver,
    dbName: options.dbName ?? 'open-mercato-d1',
    driverOptions: driverOptions as unknown as Record<string, unknown>,
    entities: options.entities,
    subscribers: options.subscribers ?? [],
    debug: false,
    metadataProvider: activeStaticMetadata ? StaticD1MetadataProvider : ReflectMetadataProvider,
    metadataCache: {
      enabled: false,
      adapter: MemoryCacheAdapter,
    },
    compiledFunctions: wrapCompiledFunctionsForWorkerd(activeCompiled) as never,
  })
}
