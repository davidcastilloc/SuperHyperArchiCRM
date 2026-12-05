import type { AppMikroORM } from '../mikro'
import {
  getOrm,
  isWorkerRequestOrmActive,
  registerOrmEntities,
  resetWorkerMetadataCacheForTests,
  runWithWorkerRequestOrm,
} from '../mikro'

function createFakeOrm(tag: string, onClose: (force?: boolean) => Promise<void>): AppMikroORM {
  const fakeMetadata = {
    getAll: () => new Map(),
    tag,
  }
  return {
    getMetadata: () => fakeMetadata,
    close: onClose,
  } as unknown as AppMikroORM
}

describe('runWithWorkerRequestOrm (Cloudflare Hyperdrive request isolation)', () => {
  beforeEach(() => {
    registerOrmEntities([])
    resetWorkerMetadataCacheForTests()
  })

  it('reports inactive outside a Worker request scope', () => {
    expect(isWorkerRequestOrmActive()).toBe(false)
  })

  it('reuses the same ORM within one request, isolates concurrent requests, caches metadata across requests, and schedules close via waitUntil', async () => {
    const closedTags: string[] = []
    const initCalls: Array<{ clientUrl: string; maxConnections: number; hasCachedMetadata: boolean }> = []
    const waitUntilPromises: Promise<unknown>[] = []

    const firstResult = await runWithWorkerRequestOrm(
      {
        connectionString: 'postgresql://hyperdrive-1:secret@127.0.0.1:5432/crm',
        maxConnections: 3,
        waitUntil: (promise) => {
          waitUntilPromises.push(promise)
        },
        initOrmOverride: async (params) => {
          initCalls.push(params)
          return createFakeOrm('req-1', async () => {
            closedTags.push('req-1')
          })
        },
      },
      async () => {
        expect(isWorkerRequestOrmActive()).toBe(true)
        const firstHandle = await getOrm()
        const secondHandle = await getOrm()
        expect(firstHandle).toBe(secondHandle)
        return (firstHandle.getMetadata() as unknown as { tag: string }).tag
      },
    )

    expect(firstResult).toBe('req-1')
    expect(waitUntilPromises).toHaveLength(1)
    await Promise.all(waitUntilPromises)
    expect(closedTags).toEqual(['req-1'])
    expect(initCalls[0]).toEqual({
      clientUrl: 'postgresql://hyperdrive-1:secret@127.0.0.1:5432/crm',
      maxConnections: 3,
      hasCachedMetadata: false,
    })

    // Concurrent requests must never share their request-scoped ORM socket
    const [alphaTag, betaTag] = await Promise.all([
      runWithWorkerRequestOrm(
        {
          connectionString: 'postgresql://hyperdrive-alpha@127.0.0.1:5432/crm',
          initOrmOverride: async (params) => {
            initCalls.push(params)
            await new Promise((resolve) => setTimeout(resolve, 15))
            return createFakeOrm('req-alpha', async () => {
              closedTags.push('req-alpha')
            })
          },
        },
        async () => {
          const orm = await getOrm()
          return (orm.getMetadata() as unknown as { tag: string }).tag
        },
      ),
      runWithWorkerRequestOrm(
        {
          connectionString: 'postgresql://hyperdrive-beta@127.0.0.1:5432/crm',
          initOrmOverride: async (params) => {
            initCalls.push(params)
            await new Promise((resolve) => setTimeout(resolve, 5))
            return createFakeOrm('req-beta', async () => {
              closedTags.push('req-beta')
            })
          },
        },
        async () => {
          const orm = await getOrm()
          return (orm.getMetadata() as unknown as { tag: string }).tag
        },
      ),
    ])

    expect(alphaTag).toBe('req-alpha')
    expect(betaTag).toBe('req-beta')
    // Warm isolate metadata cache should be true after the first request initialized
    expect(initCalls[1]?.hasCachedMetadata).toBe(true)
    expect(initCalls[2]?.hasCachedMetadata).toBe(true)
    expect(closedTags).toContain('req-alpha')
    expect(closedTags).toContain('req-beta')
  })
})
