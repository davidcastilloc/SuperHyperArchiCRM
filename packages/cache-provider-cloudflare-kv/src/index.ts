import type { CacheGetOptions, CacheSetOptions, CacheStrategy, CacheValue } from '@open-mercato/cache-provider-kit'
import {
  defineCacheProvider,
  type CacheProviderDefinition,
  type CacheProviderHostContext,
  type CacheProviderSettingsIssue,
} from '@open-mercato/cache/provider'
import {
  getCloudflareContextOrNull,
  type CloudflareKvNamespace,
} from '@open-mercato/cloudflare-runtime'
import {
  DurableObjectTagEpochCoordinator,
  InMemoryTagEpochCoordinator,
  type TagEpochCoordinator,
} from './tag-coordinator'

export {
  DurableObjectTagEpochCoordinator,
  InMemoryTagEpochCoordinator,
  handleTenantCacheTagDoRequest,
  type SqliteStorageLike,
  type TagEpochCoordinator,
} from './tag-coordinator'

export const CLOUDFLARE_KV_CACHE_PROVIDER_ID = 'open-mercato/cloudflare-kv'

const KV_MIN_EXPIRATION_TTL_SECONDS = 60

export type CloudflareKvCacheSettings = {
  readonly bindingName: string
  readonly tagDoBindingName: string
  readonly kvNamespace?: CloudflareKvNamespace
  readonly tagCoordinator?: TagEpochCoordinator
}

type StoredKvEnvelope = {
  readonly payload: string
  readonly tags: readonly string[]
  readonly tagEpochs: Readonly<Record<string, number>>
  readonly expiresAt: number | null
  readonly createdAt: number
}

const KNOWN_KEYS = new Set(['bindingName', 'tagDoBindingName', 'kvNamespace', 'tagCoordinator'])

export const settings = {
  safeParse(input: unknown) {
    if (typeof input !== 'object' || input === null || Array.isArray(input)) {
      return {
        success: false as const,
        error: { issues: [{ path: [], message: 'Settings must be an object', code: 'invalid_type' }] },
      }
    }
    const record = input as Record<string, unknown>
    const issues: CacheProviderSettingsIssue[] = []

    for (const key of Object.keys(record)) {
      if (!KNOWN_KEYS.has(key)) {
        issues.push({ path: [key], message: 'Unknown setting key', code: 'unrecognized_key' })
      }
    }

    const bindingName =
      typeof record.bindingName === 'string' && record.bindingName.trim().length > 0
        ? record.bindingName.trim()
        : 'CACHE_KV'
    const tagDoBindingName =
      typeof record.tagDoBindingName === 'string' && record.tagDoBindingName.trim().length > 0
        ? record.tagDoBindingName.trim()
        : 'TENANT_CACHE_TAGS'

    if (issues.length > 0) {
      return { success: false as const, error: { issues } }
    }

    return {
      success: true as const,
      data: {
        bindingName,
        tagDoBindingName,
        ...(record.kvNamespace ? { kvNamespace: record.kvNamespace as CloudflareKvNamespace } : {}),
        ...(record.tagCoordinator ? { tagCoordinator: record.tagCoordinator as TagEpochCoordinator } : {}),
      },
    }
  },
}

function physicalKey(namespace: string, logicalKey: string): string {
  return `${namespace}:${logicalKey}`
}

function stripNamespacePrefix(namespace: string, rawKey: string): string {
  const prefix = `${namespace}:`
  return rawKey.startsWith(prefix) ? rawKey.slice(prefix.length) : rawKey
}

function createCloudflareKvStrategy(
  config: CloudflareKvCacheSettings,
  context: CacheProviderHostContext,
): CacheStrategy {
  const fallbackCoordinator = new InMemoryTagEpochCoordinator()

  const resolveKv = (): CloudflareKvNamespace => {
    if (config.kvNamespace) return config.kvNamespace
    const cfContext = getCloudflareContextOrNull()
    const candidate = cfContext?.env[config.bindingName] as CloudflareKvNamespace | undefined
    if (!candidate) {
      throw new Error(`[internal] Cloudflare KV binding "${config.bindingName}" is unavailable`)
    }
    return candidate
  }

  const resolveCoordinator = (): TagEpochCoordinator => {
    if (config.tagCoordinator) return config.tagCoordinator
    const cfContext = getCloudflareContextOrNull()
    const doBinding = cfContext?.env[config.tagDoBindingName]
    if (doBinding && typeof (doBinding as { idFromName?: unknown }).idFromName === 'function') {
      return new DurableObjectTagEpochCoordinator(
        doBinding as ConstructorParameters<typeof DurableObjectTagEpochCoordinator>[0],
      )
    }
    return fallbackCoordinator
  }

  const readValidatedEnvelope = async (
    key: string,
    options?: CacheGetOptions,
  ): Promise<StoredKvEnvelope | null> => {
    const kv = resolveKv()
    const fullKey = physicalKey(context.namespace, key)
    const raw = await kv.get(fullKey, 'text')
    if (!raw) return null

    let envelope: StoredKvEnvelope
    try {
      const decoded = context.helpers.decode(raw)
      envelope = JSON.parse(decoded) as StoredKvEnvelope
    } catch {
      await kv.delete(fullKey).catch(() => undefined)
      return null
    }

    if (!options?.returnExpired && envelope.expiresAt !== null && Date.now() >= envelope.expiresAt) {
      await kv.delete(fullKey).catch(() => undefined)
      return null
    }

    if (envelope.tags.length > 0) {
      const coordinator = resolveCoordinator()
      const currentEpochs = await coordinator.getTagEpochs(context.namespace, envelope.tags)
      const isStale = envelope.tags.some(
        (tag) => (envelope.tagEpochs[tag] ?? 0) !== (currentEpochs[tag] ?? 0),
      )
      if (isStale) {
        await kv.delete(fullKey).catch(() => undefined)
        return null
      }
    }

    return envelope
  }

  return {
    async get(key: string, options?: CacheGetOptions): Promise<CacheValue | null> {
      const envelope = await readValidatedEnvelope(key, options)
      if (!envelope) return null
      try {
        return JSON.parse(envelope.payload) as CacheValue
      } catch {
        return null
      }
    },

    async set(key: string, value: CacheValue, options?: CacheSetOptions): Promise<void> {
      const kv = resolveKv()
      const tags = options?.tags ? [...new Set(options.tags.filter((tag) => tag.length > 0))] : []
      const coordinator = resolveCoordinator()
      const tagEpochs = tags.length > 0 ? await coordinator.getTagEpochs(context.namespace, tags) : {}

      const effectiveTtlMs = options?.ttl ?? context.defaultTtl
      const now = Date.now()
      const expiresAt =
        effectiveTtlMs !== undefined && effectiveTtlMs > 0 ? now + effectiveTtlMs : null

      const envelope: StoredKvEnvelope = {
        payload: JSON.stringify(value),
        tags,
        tagEpochs,
        expiresAt,
        createdAt: now,
      }

      const encoded = context.helpers.encode(JSON.stringify(envelope))
      const serialized = typeof encoded === 'string' ? encoded : encoded.toString('utf8')

      const kvTtlSeconds =
        effectiveTtlMs !== undefined && effectiveTtlMs > 0
          ? Math.max(KV_MIN_EXPIRATION_TTL_SECONDS, Math.ceil(effectiveTtlMs / 1_000))
          : undefined

      await kv.put(
        physicalKey(context.namespace, key),
        serialized,
        kvTtlSeconds ? { expirationTtl: kvTtlSeconds } : undefined,
      )
    },

    async has(key: string): Promise<boolean> {
      const envelope = await readValidatedEnvelope(key)
      return envelope !== null
    },

    async delete(key: string): Promise<boolean> {
      const kv = resolveKv()
      const fullKey = physicalKey(context.namespace, key)
      const existing = await kv.get(fullKey, 'text')
      if (!existing) return false
      await kv.delete(fullKey)
      return true
    },

    async deleteByTags(tags: string[]): Promise<number> {
      const coordinator = resolveCoordinator()
      return coordinator.bumpTagEpochs(context.namespace, tags)
    },

    async clear(): Promise<number> {
      const kv = resolveKv()
      let deleted = 0
      let cursor: string | undefined
      do {
        const listed = await kv.list({ prefix: `${context.namespace}:`, cursor: cursor ?? null })
        for (const item of listed.keys) {
          await kv.delete(item.name)
          deleted += 1
        }
        cursor = listed.list_complete ? undefined : listed.cursor
      } while (cursor)
      return deleted
    },

    async keys(pattern?: string): Promise<string[]> {
      const kv = resolveKv()
      const matched: string[] = []
      let cursor: string | undefined
      do {
        const listed = await kv.list({ prefix: `${context.namespace}:`, cursor: cursor ?? null })
        for (const item of listed.keys) {
          const logical = stripNamespacePrefix(context.namespace, item.name)
          if (!pattern || context.helpers.matchPattern(logical, pattern)) {
            matched.push(logical)
          }
        }
        cursor = listed.list_complete ? undefined : listed.cursor
      } while (cursor)
      return matched
    },

    async stats() {
      const allKeys = await this.keys()
      return {
        size: allKeys.length,
        expired: 0,
      }
    },

    async healthcheck(): Promise<void> {
      const kv = resolveKv()
      await kv.list({ prefix: `${context.namespace}:`, limit: 1 })
    },
  }
}

export const provider: CacheProviderDefinition<CloudflareKvCacheSettings> = defineCacheProvider({
  id: CLOUDFLARE_KV_CACHE_PROVIDER_ID,
  settings,
  capability: () => ({ placement: 'shared' }),
  create: createCloudflareKvStrategy,
  redact: (config) => ({
    bindingName: config.bindingName,
    tagDoBindingName: config.tagDoBindingName,
  }),
})

export default provider
