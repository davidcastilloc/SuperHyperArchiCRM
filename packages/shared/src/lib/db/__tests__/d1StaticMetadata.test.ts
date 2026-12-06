import 'reflect-metadata'
import { DatabaseSync } from 'node:sqlite'
import { Entity, PrimaryKey, Property } from '@mikro-orm/decorators/legacy'
import {
  createCloudflareD1MikroOrm,
  extractStaticEntityMetadataManifest,
  registerGlobalD1EntityMetadata,
  sanitizeDdlForCloudflareD1,
  type D1DatabaseBindingLike,
  type D1PreparedStatementLike,
} from '../d1'

@Entity({ tableName: 'static_meta_deals' })
class StaticMetaDeal {
  @PrimaryKey({ type: 'uuid' })
  id!: string

  @Property({ fieldName: 'tenant_id', type: 'text' })
  tenantId!: string

  @Property({ type: 'text' })
  title!: string
}

function createSqliteD1Binding(sqlite: DatabaseSync): D1DatabaseBindingLike {
  const createStmt = (sql: string, binds: unknown[] = []): D1PreparedStatementLike => ({
    bind(...values: unknown[]) {
      return createStmt(sql, values)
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
    prepare: (query: string) => createStmt(query),
    async batch<TRow = unknown>(statements: D1PreparedStatementLike[]) {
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

describe('StaticD1MetadataProvider build-time metadata hydration', () => {
  afterEach(() => registerGlobalD1EntityMetadata(undefined))

  it('hydrates EntityMetadata with zero Reflect.getMetadata calls and persists/queries D1 rows', async () => {
    const sqlite = new DatabaseSync(':memory:')
    const d1 = createSqliteD1Binding(sqlite)
    const seedOrm = await createCloudflareD1MikroOrm({ d1, entities: [StaticMetaDeal] })
    const manifest = extractStaticEntityMetadataManifest(seedOrm)
    sqlite.exec(sanitizeDdlForCloudflareD1(await seedOrm.schema.getCreateSchemaSQL()))
    await seedOrm.close(true)

    const reflectSpy = jest.spyOn(Reflect, 'getMetadata')
    try {
      const fastOrm = await createCloudflareD1MikroOrm({
        d1,
        entities: [StaticMetaDeal],
        staticMetadata: manifest,
      })
      expect(reflectSpy).not.toHaveBeenCalled()
      const em = fastOrm.em.fork()
      em.persist(
        em.create(StaticMetaDeal, {
          id: '00000000-0000-4000-8000-000000000001',
          tenantId: 't1',
          title: 'Fast Write',
        }),
      )
      await em.flush()
      const loaded = await fastOrm.em
        .fork()
        .findOne(StaticMetaDeal, { id: '00000000-0000-4000-8000-000000000001' })
      expect(loaded?.title).toBe('Fast Write')
      await fastOrm.close(true)
    } finally {
      reflectSpy.mockRestore()
      sqlite.close()
    }
  })
})
