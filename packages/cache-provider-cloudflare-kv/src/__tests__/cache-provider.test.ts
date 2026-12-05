import type {
  CloudflareKvListOptions,
  CloudflareKvNamespace,
  CloudflareKvPutOptions,
} from '@open-mercato/cloudflare-runtime'
import { matchCacheKeyPattern } from '@open-mercato/cache-provider-kit/patterns'
import {
  CLOUDFLARE_KV_CACHE_PROVIDER_ID,
  InMemoryTagEpochCoordinator,
  provider,
} from '../index'

function createMockKvNamespace() {
  const entries = new Map<string, { value: string; options?: CloudflareKvPutOptions }>()
  const kv = {
    async get(key: string) {
      return entries.get(key)?.value ?? null
    },
    async put(key: string, value: string, options?: CloudflareKvPutOptions) {
      if (options?.expirationTtl !== undefined && options.expirationTtl < 60) {
        throw new Error('[internal] Cloudflare KV rejects expirationTtl below 60 seconds')
      }
      entries.set(key, { value, options })
    },
    async delete(key: string) {
      entries.delete(key)
    },
    async list(options?: CloudflareKvListOptions) {
      const prefix = options?.prefix ?? ''
      const keys = [...entries.keys()]
        .filter((name) => name.startsWith(prefix))
        .sort((left, right) => left.localeCompare(right))
        .map((name) => ({ name }))
      return { keys, list_complete: true as const, cacheStatus: null }
    },
  } as unknown as CloudflareKvNamespace
  return { kv, entries }
}

describe('@open-mercato/cache-provider-cloudflare-kv', () => {
  it('registers under open-mercato/cloudflare-kv with shared placement', () => {
    expect(provider.id).toBe(CLOUDFLARE_KV_CACHE_PROVIDER_ID)
    const parsed = provider.settings.safeParse({ bindingName: 'CACHE_KV' })
    expect(parsed.success).toBe(true)
    if (parsed.success) {
      expect(provider.capability(parsed.data)).toEqual({ placement: 'shared' })
    }
  })

  it('enforces Cloudflare KV >=60s expirationTtl floor while honoring sub-60s logical TTLs and O(1) tag epoch invalidation', async () => {
    const { kv, entries } = createMockKvNamespace()
    const tagCoordinator = new InMemoryTagEpochCoordinator()

    const strategy = await provider.create(
      {
        bindingName: 'CACHE_KV',
        kvNamespace: kv,
        tagCoordinator,
      },
      {
        namespace: 'crm-prod',
        defaultTtl: 30_000,
        codec: {},
        helpers: {
          encode: (json) => json,
          decode: (raw) => (typeof raw === 'string' ? raw : raw.toString('utf8')),
          matchPattern: matchCacheKeyPattern,
        },
        logger: {
          warn: () => undefined,
          error: () => undefined,
        },
      },
    )

    await strategy.healthcheck?.()

    // Sub-60s TTL (50ms) must NOT throw KV <60s error, yet must expire logically after 60ms
    await strategy.set('short-lived', { ok: true }, { ttl: 40 })
    expect(await strategy.get('short-lived')).toEqual({ ok: true })
    await new Promise((resolve) => setTimeout(resolve, 65))
    expect(await strategy.get('short-lived')).toBeNull()

    // Tag epoch invalidation in O(1) without scanning/deleting every tagged key upfront
    await strategy.set('customer:1', { name: 'Ana' }, { ttl: 120_000, tags: ['customers', 'tenant:t1'] })
    await strategy.set('customer:2', { name: 'Luis' }, { ttl: 120_000, tags: ['customers', 'tenant:t1'] })
    await strategy.set('deal:9', { amount: 5000 }, { ttl: 120_000, tags: ['deals', 'tenant:t1'] })

    expect(await strategy.get('customer:1')).toEqual({ name: 'Ana' })
    expect(entries.size).toBeGreaterThanOrEqual(3)

    const invalidatedTags = await strategy.deleteByTags(['customers'])
    expect(invalidatedTags).toBe(1)

    // Both customer entries become instant cache misses via bumped 'customers' epoch, while deal:9 survives
    expect(await strategy.get('customer:1')).toBeNull()
    expect(await strategy.get('customer:2')).toBeNull()
    expect(await strategy.get('deal:9')).toEqual({ amount: 5000 })
  })
})
