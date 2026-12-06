import 'reflect-metadata'
import { DatabaseSync } from 'node:sqlite'
import { Entity, PrimaryKey, Property } from '@mikro-orm/decorators/legacy'
import type { EntityManager } from '@mikro-orm/postgresql'
import { AdvisoryLockUnavailableError, withAdvisoryXactLock } from '../advisoryLock'
import {
  createCloudflareD1MikroOrm,
  sanitizeDdlForCloudflareD1,
  type D1DatabaseBindingLike,
  type D1PreparedStatementLike,
} from '../d1'
import { getOrm, resetWorkerMetadataCacheForTests, runWithD1WorkerOrm } from '../mikro'

@Entity({ tableName: 'd1_test_deals' })
class D1TestDealEntity {
  @PrimaryKey({ type: 'uuid', defaultRaw: 'gen_random_uuid()' })
  id!: string

  @Property({ fieldName: 'tenant_id', type: 'text' })
  tenantId!: string

  @Property({ type: 'text' })
  title!: string

  @Property({ type: 'json', defaultRaw: "'{}'::jsonb" })
  metadata: Record<string, unknown> = {}

  @Property({ fieldName: 'is_won', type: 'boolean', default: false })
  isWon = false

  @Property({ fieldName: 'created_at', type: Date, defaultRaw: 'now()' })
  createdAt: Date = new Date()
}

/**
 * Strict Cloudflare D1 binding simulator backed by `node:sqlite` that enforces
 * D1's real runtime guards (rejecting raw BEGIN/COMMIT/ROLLBACK/SAVEPOINT and
 * forbidden PRAGMA foreign_keys statements).
 */
function createStrictD1Simulator(): { d1: D1DatabaseBindingLike; close: () => void } {
  const sqlite = new DatabaseSync(':memory:')

    function assertAllowedD1Sql(sql: string, boundCount = 0): void {
      const trimmed = sql.trim()
      if (/^(begin|commit|rollback|savepoint|release\s+savepoint)\b/i.test(trimmed)) {
        throw new Error(`D1_ERROR: Forbidden raw transaction statement in D1: ${trimmed}`)
      }
      if (/^pragma\s+foreign_keys\b/i.test(trimmed)) {
        throw new Error(`SQLITE_AUTH: Forbidden PRAGMA foreign_keys in remote D1: ${trimmed}`)
      }
      if (boundCount > 100) {
        throw new Error(`D1_ERROR: too many SQL variables (${boundCount} > 100)`)
      }
    }

    function createStatement(sql: string, boundValues: unknown[] = []): D1PreparedStatementLike {
      assertAllowedD1Sql(sql, boundValues.length)
    return {
      bind(...values: unknown[]) {
        return createStatement(sql, values)
      },
      async first<TRow = Record<string, unknown>>(columnName?: string): Promise<TRow | null> {
        const stmt = sqlite.prepare(sql)
        const row = stmt.get(...(boundValues as never[])) as Record<string, unknown> | undefined
        if (!row) return null
        if (columnName) return (row[columnName] as TRow) ?? null
        return row as TRow
      },
      async all<TRow = Record<string, unknown>>() {
        const stmt = sqlite.prepare(sql)
        const results = stmt.all(...(boundValues as never[])) as TRow[]
        return {
          results,
          success: true,
          meta: { duration: 0.1, changes: 0, last_row_id: 0, rows_read: results.length, rows_written: 0 },
        }
      },
      async run<TRow = Record<string, unknown>>() {
        const stmt = sqlite.prepare(sql)
        const info = stmt.run(...(boundValues as never[]))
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
        const stmt = sqlite.prepare(sql)
        const rows = stmt.all(...(boundValues as never[])) as Record<string, unknown>[]
        return rows.map((r) => Object.values(r)) as TRow[]
      },
    }
  }

  const d1: D1DatabaseBindingLike = {
    prepare(query: string) {
      return createStatement(query)
    },
    async batch(statements) {
      const out = []
      for (const st of statements) {
        out.push(await st.run())
      }
      return out
    },
    async exec(query: string) {
      const statements = query
        .split(';')
        .map((s) => s.trim())
        .filter((s) => s.length > 0)
      for (const st of statements) {
        assertAllowedD1Sql(st)
        sqlite.exec(`${st};`)
      }
      return { count: statements.length, duration: 0.2 }
    },
  }

  return { d1, close: () => sqlite.close() }
}

describe('Cloudflare D1 MikroORM v7 Driver & Request Scope', () => {
  beforeEach(() => {
    resetWorkerMetadataCacheForTests()
  })

  it('sanitizes PostgreSQL defaultRaw expressions in generated DDL and executes full MikroORM CRUD + JSON roundtrip on D1', async () => {
    const { d1, close } = createStrictD1Simulator()
    try {
      const orm = await createCloudflareD1MikroOrm({
        d1,
        entities: [D1TestDealEntity],
      })
      const rawDdl = await orm.schema.getCreateSchemaSQL()
      const d1Ddl = sanitizeDdlForCloudflareD1(rawDdl)
      expect(d1Ddl).not.toContain('gen_random_uuid()')
      expect(d1Ddl).not.toContain('::jsonb')
      await d1.exec(d1Ddl)

      const em = orm.em.fork()
      const created = em.create(D1TestDealEntity, {
        id: '11111111-2222-4333-8444-555555555555',
        tenantId: 'tenant-d1-1',
        title: 'Enterprise D1 Deal',
        metadata: { seats: 250, tier: 'enterprise' },
        isWon: true,
        createdAt: new Date('2026-12-06T00:00:00.000Z'),
      })
      em.persist(created)
      await em.flush()

      const loaded = await orm.em.fork().findOneOrFail(D1TestDealEntity, {
        tenantId: 'tenant-d1-1',
        isWon: true,
      })
      expect(loaded.id).toBe('11111111-2222-4333-8444-555555555555')
      expect(loaded.title).toBe('Enterprise D1 Deal')
      expect(loaded.metadata).toEqual({ seats: 250, tier: 'enterprise' })

      await orm.close(true)
    } finally {
      close()
    }
  })

  it('binds getOrm() to Cloudflare D1 per request via runWithD1WorkerOrm', async () => {
    const { d1, close } = createStrictD1Simulator()
    try {
      const setupOrm = await createCloudflareD1MikroOrm({ d1, entities: [D1TestDealEntity] })
      await d1.exec(sanitizeDdlForCloudflareD1(await setupOrm.schema.getCreateSchemaSQL()))
      await setupOrm.close(true)

      const waitUntilPromises: Promise<unknown>[] = []
      const dealTitle = await runWithD1WorkerOrm(
        {
          d1,
          entities: [D1TestDealEntity],
          waitUntil: (p) => waitUntilPromises.push(p),
        },
        async () => {
          const orm = await getOrm()
          const em = orm.em.fork()
          const deal = em.create(D1TestDealEntity, {
            id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
            tenantId: 'tenant-edge',
            title: 'Scoped D1 Request Deal',
            metadata: { channel: 'edge' },
            isWon: false,
            createdAt: new Date(),
          })
          em.persist(deal)
          await em.flush()
          const found = await orm.em.fork().findOneOrFail(D1TestDealEntity, { id: deal.id })
          return found.title
        },
      )

      expect(dealTitle).toBe('Scoped D1 Request Deal')
      await Promise.all(waitUntilPromises)
    } finally {
      close()
    }
  })

  it('supports unmodified withAdvisoryXactLock over Cloudflare D1 atomic lease table', async () => {
    const { d1, close } = createStrictD1Simulator()
    try {
      const orm = await createCloudflareD1MikroOrm({
        d1,
        entities: [D1TestDealEntity],
      })
      await d1.exec(sanitizeDdlForCloudflareD1(await orm.schema.getCreateSchemaSQL()))

      let releaseInnerGate!: () => void
      const innerGate = new Promise<void>((resolve) => {
        releaseInnerGate = resolve
      })
      let lockEntered!: () => void
      const enteredPromise = new Promise<void>((resolve) => {
        lockEntered = resolve
      })

      const firstHolder = withAdvisoryXactLock(
        orm.em as unknown as EntityManager,
        'webhooks:endpoint_99',
        async () => {
          lockEntered()
          await innerGate
          return 'first-ok'
        },
      )

      await Promise.race([enteredPromise, firstHolder])

      // Contending caller with 30ms deadline should time out with AdvisoryLockUnavailableError('deadline')
      await expect(
        withAdvisoryXactLock(
          orm.em as unknown as EntityManager,
          'webhooks:endpoint_99',
          async () => 'second-should-not-run',
          { waitDeadlineMs: 30 },
        ),
      ).rejects.toThrow(AdvisoryLockUnavailableError)

      releaseInnerGate()
      await expect(firstHolder).resolves.toBe('first-ok')

      // After firstHolder commits, lease is released immediately and next caller succeeds
      const afterRelease = await withAdvisoryXactLock(
        orm.em as unknown as EntityManager,
        'webhooks:endpoint_99',
        async () => 'acquired-after-release',
        { waitDeadlineMs: 200 },
      )
      expect(afterRelease).toBe('acquired-after-release')

      await orm.close(true)
    } finally {
      close()
    }
  })

  it('normalizes PostgreSQL runtime SQL idioms (information_schema.tables, @>, ANY, AT TIME ZONE, date_trunc, INTERVAL) on D1', async () => {
    const { d1, close } = createStrictD1Simulator()
    try {
      const orm = await createCloudflareD1MikroOrm({
        d1,
        entities: [D1TestDealEntity],
      })
      await d1.exec(sanitizeDdlForCloudflareD1(await orm.schema.getCreateSchemaSQL()))

      const em = orm.em.fork()
      em.persist(
        em.create(D1TestDealEntity, {
          id: '22222222-3333-4444-8555-666666666666',
          tenantId: '6b6685a4-772b-49a0-a1f6-baa4231c8ab3',
          title: 'Cloudflare Edge Deal',
          metadata: ['in_app', 'email'] as unknown as Record<string, unknown>,
          isWon: true,
          createdAt: new Date('2026-11-01T12:00:00.000Z'),
        }),
      )
      await em.flush()

      const conn = orm.em.getConnection()

      // 1. information_schema.tables probe (used by DefaultDataEngine & BasicQueryEngine)
      const tableCheck = await conn.execute<Array<{ table_name: string }>>(
        'select "table_name" from "information_schema"."tables" where "table_schema" = ? and "table_name" = ?',
        ['public', 'd1_test_deals'],
      )
      expect(tableCheck).toEqual([{ table_name: 'd1_test_deals' }])

      // 2. JSONB @> containment (used by MikroORM $contains and notifications visibility)
      const jsonContains = await conn.execute<Array<{ id: string }>>(
        'select `n0`.`id` from `d1_test_deals` as `n0` where (`n0`.`metadata` is null or `n0`.`metadata` @> ?::jsonb)',
        ['["in_app"]'],
      )
      expect(jsonContains).toEqual([{ id: '22222222-3333-4444-8555-666666666666' }])

      // 3. = ANY(?::uuid[]) array match (used by BaseCurrencyService)
      const anyMatch = await conn.execute<Array<{ id: string }>>(
        'SELECT id FROM d1_test_deals WHERE tenant_id = ANY(?::uuid[])',
        ['{6b6685a4-772b-49a0-a1f6-baa4231c8ab3,00000000-0000-4000-8000-000000000000}'],
      )
      expect(anyMatch).toEqual([{ id: '22222222-3333-4444-8555-666666666666' }])

      // 4. to_char(date_trunc('month', col AT TIME ZONE 'UTC'), 'YYYY-MM') (used by dealsSummaryQueries)
      const monthly = await conn.execute<Array<{ period: string; total: number }>>(
        `SELECT to_char(date_trunc('month', created_at AT TIME ZONE 'UTC'), 'YYYY-MM') AS period, COUNT(*) AS total
         FROM d1_test_deals GROUP BY 1`,
      )
      expect(monthly).toEqual([{ period: '2026-11', total: 1 }])

      // 5. ?::timestamptz - INTERVAL '24 hours' * CASE ... END (used by fetchScopedStuckDealIds)
      const stuck = await conn.execute<Array<{ id: string }>>(
        `SELECT id FROM d1_test_deals
         WHERE created_at < ?::timestamptz - INTERVAL '24 hours' * CASE WHEN 1 > 0 THEN 14 ELSE 30 END`,
        ['2026-12-06T00:00:00.000Z'],
      )
      expect(stuck).toEqual([{ id: '22222222-3333-4444-8555-666666666666' }])

      // 6. HybridQueryEngine metadata probes: current_schema(), information_schema.columns, pg_namespace + to_regclass, IS NOT DISTINCT FROM
      const schemaProbe = await conn.execute<Array<{ one: number }>>(
        `select 1 as "one" from "information_schema"."tables" where table_schema = current_schema() and "table_name" = ?`,
        ['d1_test_deals'],
      )
      expect(schemaProbe).toEqual([{ one: 1 }])

      const colsProbe = await conn.execute<Array<{ column_name: string; data_type: string }>>(
        `select "column_name", "data_type" from "information_schema"."columns"
         where "table_name" = ?
         and table_schema = (select nspname from pg_namespace where oid = (
           select relnamespace from pg_class where oid = to_regclass(?)
         ))`,
        ['d1_test_deals', 'd1_test_deals'],
      )
      expect(colsProbe.map((c) => c.column_name)).toEqual(
        expect.arrayContaining(['id', 'tenant_id', 'title', 'metadata', 'is_won', 'created_at']),
      )

      const notDistinct = await conn.execute<Array<{ id: string }>>(
        `select id from d1_test_deals where tenant_id is not distinct from ?`,
        ['6b6685a4-772b-49a0-a1f6-baa4231c8ab3'],
      )
      expect(notDistinct).toEqual([{ id: '22222222-3333-4444-8555-666666666666' }])

      // 7. Exceeding Cloudflare D1's 100 bound parameters cap (e.g. 386 entity_type IN (?, ?, ...) in query_index/status)
      const manyIds = Array.from({ length: 150 }, (_, idx) => `entity-${idx}`)
      manyIds.push('22222222-3333-4444-8555-666666666666')
      const kysely = (orm.em as unknown as { getKysely: () => any }).getKysely()
      const largeInRows = await kysely
        .selectFrom('d1_test_deals')
        .select(['id', 'title'])
        .where('id', 'in', manyIds)
        .execute()
      expect(largeInRows).toEqual([
        { id: '22222222-3333-4444-8555-666666666666', title: 'Cloudflare Edge Deal' },
      ])

      await orm.close(true)
    } finally {
      close()
    }
  })

  it('normalizes CRM, Workflows, Reconcile, and AI Usage PostgreSQL idioms (::date + interval, timestamp with time zone, COLLATE "C", #>>, unnest, &&, <@, to_regclass, array_agg, jsonb_array_elements) on D1', async () => {
    const { d1, close } = createStrictD1Simulator()
    try {
      const orm = await createCloudflareD1MikroOrm({
        d1,
        entities: [D1TestDealEntity],
      })
      await d1.exec(sanitizeDdlForCloudflareD1(await orm.schema.getCreateSchemaSQL()))
      await d1.exec(`
        CREATE TABLE user_tasks (
          id TEXT PRIMARY KEY,
          tenant_id TEXT NOT NULL,
          organization_id TEXT NOT NULL,
          assigned_to_roles TEXT NULL,
          entity_types TEXT NULL,
          participants TEXT NULL,
          due_date TEXT NULL
        );
      `)

      const conn = orm.em.getConnection()
      await conn.execute(
        `INSERT INTO d1_test_deals (id, tenant_id, title, metadata, is_won, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [
          '33333333-4444-4555-8666-777777777777',
          'tenant-audit',
          'Andino Enterprise Renewal',
          JSON.stringify({ labels: { parentInstanceId: 'parent-wf-1' }, attention: { reason: 'timeout' } }),
          1,
          '2026-12-06T15:30:00.000Z',
        ],
      )
      await conn.execute(
        `INSERT INTO user_tasks (id, tenant_id, organization_id, assigned_to_roles, entity_types, participants, due_date)
         VALUES (?, ?, ?, ?, ?, ?, ?), (?, ?, ?, ?, ?, ?, ?)`,
        [
          'task-1',
          'tenant-audit',
          'org-1',
          'superadmin,sales_manager',
          'customers:customer_deal,customers:customer_company_profile',
          JSON.stringify([{ userId: 'user-abc' }]),
          null,
          'task-2',
          'tenant-audit',
          'org-1',
          null,
          null,
          '[]',
          '2026-12-10T00:00:00.000Z',
        ],
      )

      // 1. ai_assistant/usage/sessions: ?::date and (?::date + interval '1 day')
      const sessionCount = await conn.execute<Array<{ total: number }>>(
        `SELECT count(*)::bigint AS total
         FROM d1_test_deals
         WHERE tenant_id = ?
           AND created_at >= ?::date
           AND created_at < (?::date + interval '1 day')`,
        ['tenant-audit', '2026-12-06', '2026-12-06'],
      )
      expect(Number(sessionCount[0]?.total)).toBe(1)

      // 2. customers/interactions: timestamp with time zone '...' literal + jsonb_array_elements + jsonb_typeof
      const sortedInteractions = await conn.execute<Array<{ id: string; __sort_value: string }>>(
        `SELECT id, coalesce(created_at, timestamp with time zone '9999-12-31T23:59:59.999Z') AS __sort_value
         FROM d1_test_deals
         WHERE tenant_id = ?
         ORDER BY coalesce(created_at, timestamp with time zone '9999-12-31T23:59:59.999Z') ASC`,
        ['tenant-audit'],
      )
      expect(sortedInteractions).toEqual([
        { id: '33333333-4444-4555-8666-777777777777', __sort_value: '2026-12-06T15:30:00.000Z' },
      ])

      const participantRows = await conn.execute<Array<{ id: string }>>(
        `SELECT id FROM user_tasks
         WHERE exists (
           SELECT 1
           FROM jsonb_array_elements(case when jsonb_typeof(participants) = 'array' then participants else '[]'::jsonb end) as attendee
           WHERE lower(attendee ->> 'userId') = ?
         )`,
        ['user-abc'],
      )
      expect(participantRows).toEqual([{ id: 'task-1' }])

      // 3. workflows/definitions & work-inbox: COLLATE "C" and NULLS LAST
      const collated = await conn.execute<Array<{ id: string }>>(
        `SELECT id FROM user_tasks WHERE tenant_id = ? ORDER BY due_date ASC NULLS LAST, id COLLATE "C" ASC`,
        ['tenant-audit'],
      )
      expect(collated.map((r) => r.id)).toEqual(['task-2', 'task-1'])

      // 4. workflows/instances: #>> JSON path extraction (nested & root '{}')
      const childInstances = await conn.execute<Array<{ id: string }>>(
        `SELECT id FROM d1_test_deals
         WHERE tenant_id = ?
           AND (metadata #>> '{labels,parentInstanceId}') is not null
           AND ((metadata -> 'attention' -> 'reason') #>> '{}') = ?`,
        ['tenant-audit', 'timeout'],
      )
      expect(childInstances).toEqual([{ id: '33333333-4444-4555-8666-777777777777' }])

      // 5. workflows/work-inbox: SELECT DISTINCT unnest(entity_types) AS entity_type FROM user_tasks
      const unnested = await conn.execute<Array<{ entity_type: string }>>(
        `SELECT DISTINCT unnest(entity_types) AS entity_type FROM user_tasks WHERE tenant_id = ? AND organization_id IN (?)`,
        ['tenant-audit', 'org-1'],
      )
      expect(unnested.map((r) => r.entity_type).sort()).toEqual([
        'customers:customer_company_profile',
        'customers:customer_deal',
      ])

      // 6. workflows/work-inbox: && ($overlap) and <@ ($contained) on text[] columns
      const overlapRows = await conn.execute<Array<{ id: string }>>(
        'SELECT `u0`.`id` FROM `user_tasks` AS `u0` WHERE `u0`.`tenant_id` = ? AND `u0`.`assigned_to_roles` && ?',
        ['tenant-audit', 'superadmin'],
      )
      expect(overlapRows).toEqual([{ id: 'task-1' }])

      const containedRows = await conn.execute<Array<{ id: string }>>(
        'SELECT `u0`.`id` FROM `user_tasks` AS `u0` WHERE `u0`.`tenant_id` = ? AND (`u0`.`entity_types` IS NULL OR `u0`.`entity_types` <@ ?)',
        ['tenant-audit', 'customers:customer_deal,customers:customer_company_profile,customers:customer_person_profile'],
      )
      expect(containedRows.map((r) => r.id).sort()).toEqual(['task-1', 'task-2'])

      // 7. customer_groups/reconcile: standalone to_regclass(?) + (array_agg(...))[1:5]
      const presentCheck = await conn.execute<Array<{ present: number }>>(
        'select to_regclass(?) is not null as present',
        ['nonexistent_optional_table'],
      )
      expect(Boolean(presentCheck[0]?.present)).toBe(false)

      const existingCheck = await conn.execute<Array<{ present: number }>>(
        'select to_regclass(?) is not null as present',
        ['d1_test_deals'],
      )
      expect(Boolean(existingCheck[0]?.present)).toBe(true)

      const aggSample = await conn.execute<Array<{ sample_ids: string }>>(
        `select (array_agg(t.id::text order by t.id))[1:5] as sample_ids from user_tasks t where t.tenant_id = ?`,
        ['tenant-audit'],
      )
      expect(JSON.parse(aggSample[0]?.sample_ids ?? '[]')).toEqual(['task-1', 'task-2'])

      // 8. entity_indexes.doc JSONB auto-hydration for Kysely search presenter enrichment
      await d1.exec(`CREATE TABLE entity_indexes (entity_type TEXT, entity_id TEXT, doc TEXT);`)
      await conn.execute(
        `INSERT INTO entity_indexes (entity_type, entity_id, doc) VALUES (?, ?, ?)`,
        ['customers:customer_company_profile', 'comp-1', JSON.stringify({ display_name: 'Grupo Financiero Andino' })],
      )
      const kysely = (orm.em as unknown as { getKysely: () => any }).getKysely()
      const indexRows = await kysely
        .selectFrom('entity_indexes')
        .select(['entity_type', 'entity_id', 'doc'])
        .execute()
      expect(indexRows).toEqual([
        {
          entity_type: 'customers:customer_company_profile',
          entity_id: 'comp-1',
          doc: { display_name: 'Grupo Financiero Andino' },
        },
      ])

      await orm.close(true)
    } finally {
      close()
    }
  })
})
