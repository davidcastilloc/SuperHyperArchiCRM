import { AsyncLocalStorage } from 'node:async_hooks'
import { ambientContextD1Proxy, resolveAmbientCloudflareD1 } from '../mikro'

const CF_RUNTIME_ALS_SYMBOL = Symbol.for('@open-mercato/cloudflare-runtime.als.v1')

describe('ambientContextD1Proxy per-request tenantD1 isolation (Review Focus #5)', () => {
  const prevAls = (globalThis as Record<symbol, unknown>)[CF_RUNTIME_ALS_SYMBOL]
  afterEach(() => {
    const globals = globalThis as Record<symbol, unknown>
    if (prevAls === undefined) delete globals[CF_RUNTIME_ALS_SYMBOL]
    else globals[CF_RUNTIME_ALS_SYMBOL] = prevAls
  })

  it('routes concurrent AsyncLocalStorage requests to their own tenantD1 without cross-tenant bleed', async () => {
    const als = new AsyncLocalStorage<{ env: Record<string, unknown>; tenantD1?: unknown }>()
    ;(globalThis as Record<symbol, unknown>)[CF_RUNTIME_ALS_SYMBOL] = als
    const alphaQueries: string[] = []
    const sharedQueries: string[] = []
    const mkDb = (log: string[]) => ({
      prepare: (q: string) => {
        log.push(q)
        return {} as never
      },
      batch: async () => [],
      exec: async () => ({ count: 0, duration: 0 }),
    })
    const alphaDb = mkDb(alphaQueries)
    const sharedDb = mkDb(sharedQueries)

    await Promise.all([
      als.run({ env: { CRM_DB: sharedDb }, tenantD1: alphaDb }, async () => {
        await new Promise((r) => setTimeout(r, 10))
        expect(resolveAmbientCloudflareD1()).toBe(alphaDb)
        ambientContextD1Proxy.prepare('SELECT * FROM customer_deals -- alpha')
      }),
      als.run({ env: { CRM_DB: sharedDb } }, async () => {
        await new Promise((r) => setTimeout(r, 5))
        expect(resolveAmbientCloudflareD1()).toBe(sharedDb)
        ambientContextD1Proxy.prepare('SELECT * FROM customer_deals -- shared')
      }),
    ])
    expect(alphaQueries).toEqual(['SELECT * FROM customer_deals -- alpha'])
    expect(sharedQueries).toEqual(['SELECT * FROM customer_deals -- shared'])
  })
})
