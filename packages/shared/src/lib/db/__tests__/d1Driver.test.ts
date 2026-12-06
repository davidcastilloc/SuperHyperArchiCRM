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

  function assertAllowedD1Sql(sql: string): void {
    const trimmed = sql.trim()
    if (/^(begin|commit|rollback|savepoint|release\s+savepoint)\b/i.test(trimmed)) {
      throw new Error(`D1_ERROR: Forbidden raw transaction statement in D1: ${trimmed}`)
    }
    if (/^pragma\s+foreign_keys\b/i.test(trimmed)) {
      throw new Error(`SQLITE_AUTH: Forbidden PRAGMA foreign_keys in remote D1: ${trimmed}`)
    }
  }

  function createStatement(sql: string, boundValues: unknown[] = []): D1PreparedStatementLike {
    assertAllowedD1Sql(sql)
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
})
