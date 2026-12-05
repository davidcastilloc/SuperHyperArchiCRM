import type { CloudflareDurableObjectNamespace } from '@open-mercato/cloudflare-runtime'

export interface TagEpochCoordinator {
  getTagEpochs(namespace: string, tags: readonly string[]): Promise<Record<string, number>>
  bumpTagEpochs(namespace: string, tags: readonly string[]): Promise<number>
}

export class InMemoryTagEpochCoordinator implements TagEpochCoordinator {
  private readonly store = new Map<string, Map<string, number>>()

  async getTagEpochs(namespace: string, tags: readonly string[]): Promise<Record<string, number>> {
    const nsMap = this.store.get(namespace)
    const result: Record<string, number> = {}
    for (const tag of tags) {
      result[tag] = nsMap?.get(tag) ?? 0
    }
    return result
  }

  async bumpTagEpochs(namespace: string, tags: readonly string[]): Promise<number> {
    const uniqueTags = [...new Set(tags.filter((tag) => tag.length > 0))]
    if (uniqueTags.length === 0) return 0
    let nsMap = this.store.get(namespace)
    if (!nsMap) {
      nsMap = new Map<string, number>()
      this.store.set(namespace, nsMap)
    }
    for (const tag of uniqueTags) {
      nsMap.set(tag, (nsMap.get(tag) ?? 0) + 1)
    }
    return uniqueTags.length
  }
}

export class DurableObjectTagEpochCoordinator implements TagEpochCoordinator {
  constructor(private readonly namespaceBinding: CloudflareDurableObjectNamespace) {}

  private stubFor(namespace: string) {
    if (typeof this.namespaceBinding.getByName === 'function') {
      return this.namespaceBinding.getByName(namespace)
    }
    return this.namespaceBinding.get(this.namespaceBinding.idFromName(namespace))
  }

  async getTagEpochs(namespace: string, tags: readonly string[]): Promise<Record<string, number>> {
    if (tags.length === 0) return {}
    const stub = this.stubFor(namespace)
    const response = await stub.fetch('https://cache-tags.internal/epochs/read', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ tags }),
    })
    if (!response.ok) {
      throw new Error(`[internal] TenantCacheTagDO read failed with status ${response.status}`)
    }
    const payload = (await response.json()) as { epochs: Record<string, number> }
    return payload.epochs ?? {}
  }

  async bumpTagEpochs(namespace: string, tags: readonly string[]): Promise<number> {
    const uniqueTags = [...new Set(tags.filter((tag) => tag.length > 0))]
    if (uniqueTags.length === 0) return 0
    const stub = this.stubFor(namespace)
    const response = await stub.fetch('https://cache-tags.internal/epochs/bump', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ tags: uniqueTags }),
    })
    if (!response.ok) {
      throw new Error(`[internal] TenantCacheTagDO bump failed with status ${response.status}`)
    }
    const payload = (await response.json()) as { bumped: number }
    return payload.bumped ?? uniqueTags.length
  }
}

export interface SqliteStorageLike {
  exec<TRow = Record<string, unknown>>(query: string, ...bindings: unknown[]): Iterable<TRow>
}

export async function handleTenantCacheTagDoRequest(
  request: Request,
  sql: SqliteStorageLike,
): Promise<Response> {
  sql.exec(`
    CREATE TABLE IF NOT EXISTS cache_tag_epochs (
      tag TEXT PRIMARY KEY,
      epoch INTEGER NOT NULL DEFAULT 0
    )
  `)

  const url = new URL(request.url)
  if (request.method !== 'POST') {
    return Response.json({ error: 'Method Not Allowed' }, { status: 405 })
  }

  const body = (await request.json()) as { tags?: unknown }
  const rawTags = Array.isArray(body.tags)
    ? body.tags.filter((item): item is string => typeof item === 'string' && item.length > 0)
    : []

  if (url.pathname === '/epochs/read') {
    const epochs: Record<string, number> = {}
    for (const tag of rawTags) {
      const rows = [...sql.exec<{ epoch: number }>('SELECT epoch FROM cache_tag_epochs WHERE tag = ?', tag)]
      epochs[tag] = rows[0]?.epoch ?? 0
    }
    return Response.json({ epochs })
  }

  if (url.pathname === '/epochs/bump') {
    const uniqueTags = [...new Set(rawTags)]
    for (const tag of uniqueTags) {
      sql.exec(
        `INSERT INTO cache_tag_epochs (tag, epoch) VALUES (?, 1)
         ON CONFLICT(tag) DO UPDATE SET epoch = cache_tag_epochs.epoch + 1`,
        tag,
      )
    }
    return Response.json({ bumped: uniqueTags.length })
  }

  return Response.json({ error: 'Not Found' }, { status: 404 })
}
