import {
  EdgeDirectoryRepository,
  normalizeEdgeHostname,
  type CloudflareD1Database,
  type CloudflareD1PreparedStatement,
  type CloudflareD1Result,
} from '../index'

class InMemoryD1Mock implements CloudflareD1Database {
  readonly domains = new Map<
    string,
    { hostname: string; tenant_id: string; organization_id: string | null; status: string; updated_at: string }
  >()
  readonly apiKeys = new Map<
    string,
    { key_prefix: string; tenant_id: string; organization_id: string | null; rate_limit_rpm: number; is_revoked: number }
  >()
  readonly webhooks = new Map<
    string,
    { delivery_key: string; provider: string; tenant_id: string | null; received_at: number; expires_at: number }
  >()

  prepare(query: string): CloudflareD1PreparedStatement {
    let boundArgs: unknown[] = []
    const statement: CloudflareD1PreparedStatement = {
      bind(...values: unknown[]) {
        boundArgs = values
        return statement
      },
      first: async <TRow = Record<string, unknown>>(): Promise<TRow | null> => {
        if (query.includes('FROM edge_custom_domains')) {
          const hostname = String(boundArgs[0] ?? '')
          const row = this.domains.get(hostname)
          if (!row || row.status !== 'active') return null
          return row as unknown as TRow
        }
        if (query.includes('FROM edge_api_key_prefixes')) {
          const keyPrefix = String(boundArgs[0] ?? '')
          const row = this.apiKeys.get(keyPrefix)
          return (row ?? null) as unknown as TRow | null
        }
        return null
      },
      run: async <TRow = Record<string, unknown>>(): Promise<CloudflareD1Result<TRow>> => {
        let changes = 0
        if (query.includes('INSERT INTO edge_custom_domains')) {
          const [hostname, tenantId, organizationId, status, updatedAt] = boundArgs
          this.domains.set(String(hostname), {
            hostname: String(hostname),
            tenant_id: String(tenantId),
            organization_id: organizationId === null || organizationId === undefined ? null : String(organizationId),
            status: String(status),
            updated_at: String(updatedAt),
          })
          changes = 1
        } else if (query.includes('INSERT OR IGNORE INTO edge_webhook_idempotency')) {
          const [deliveryKey, provider, tenantId, receivedAt, expiresAt] = boundArgs
          const key = String(deliveryKey)
          const existing = this.webhooks.get(key)
          if (!existing || existing.expires_at <= Number(receivedAt)) {
            this.webhooks.set(key, {
              delivery_key: key,
              provider: String(provider),
              tenant_id: tenantId === null || tenantId === undefined ? null : String(tenantId),
              received_at: Number(receivedAt),
              expires_at: Number(expiresAt),
            })
            changes = 1
          }
        } else if (query.includes('DELETE FROM edge_webhook_idempotency')) {
          const cutoff = Number(boundArgs[0] ?? 0)
          for (const [key, entry] of this.webhooks.entries()) {
            if (entry.expires_at <= cutoff) {
              this.webhooks.delete(key)
              changes += 1
            }
          }
        }
        return {
          results: [],
          success: true,
          meta: { duration: 1, changes, last_row_id: 0, rows_read: 0, rows_written: changes },
        }
      },
      all: async <TRow = Record<string, unknown>>(): Promise<CloudflareD1Result<TRow>> => ({
        results: [],
        success: true,
        meta: { duration: 1, changes: 0, last_row_id: 0, rows_read: 0, rows_written: 0 },
      }),
      raw: async <TRow = unknown[]>(): Promise<TRow[]> => [],
    }
    return statement
  }

  async batch<TRow = unknown>(
    statements: CloudflareD1PreparedStatement[],
  ): Promise<CloudflareD1Result<TRow>[]> {
    const results: CloudflareD1Result<TRow>[] = []
    for (const statement of statements) {
      results.push(await statement.run<TRow>())
    }
    return results
  }

  async exec(): Promise<{ count: number; duration: number }> {
    return { count: 1, duration: 1 }
  }
}

describe('EdgeDirectoryRepository (Cloudflare D1 Edge Directory)', () => {
  it('normalizes hostnames consistently for edge lookups', () => {
    expect(normalizeEdgeHostname('  Portal.Example.COM.:8443 ')).toBe('portal.example.com')
    expect(normalizeEdgeHostname('')).toBe('')
  })

  it('resolves active custom domains and ignores suspended domains', async () => {
    const d1 = new InMemoryD1Mock()
    const repo = new EdgeDirectoryRepository(d1)

    await repo.upsertCustomDomain({
      hostname: 'Shop.ClientA.com',
      tenantId: 'tenant-a',
      organizationId: 'org-a',
      status: 'active',
    })
    await repo.upsertCustomDomain({
      hostname: 'disabled.clienta.com',
      tenantId: 'tenant-a',
      status: 'disabled',
    })

    await expect(repo.resolveTenantByHostname('SHOP.CLIENTA.COM:443')).resolves.toEqual({
      hostname: 'shop.clienta.com',
      tenantId: 'tenant-a',
      organizationId: 'org-a',
    })
    await expect(repo.resolveTenantByHostname('disabled.clienta.com')).resolves.toBeNull()
    await expect(repo.resolveTenantByHostname('unknown.example.com')).resolves.toBeNull()
  })

  it('enforces atomic webhook delivery idempotency and prunes expired deliveries', async () => {
    const d1 = new InMemoryD1Mock()
    const repo = new EdgeDirectoryRepository(d1)

    const firstClaim = await repo.claimWebhookDelivery({
      provider: 'shopify',
      deliveryId: 'wh-1001',
      tenantId: 'tenant-a',
      ttlSeconds: 300,
      nowMs: 1_000_000,
    })
    expect(firstClaim).toEqual({
      accepted: true,
      deliveryKey: 'shopify:wh-1001',
    })

    const duplicateClaim = await repo.claimWebhookDelivery({
      provider: 'shopify',
      deliveryId: 'wh-1001',
      tenantId: 'tenant-a',
      ttlSeconds: 300,
      nowMs: 1_005_000,
    })
    expect(duplicateClaim).toEqual({
      accepted: false,
      deliveryKey: 'shopify:wh-1001',
    })

    const pruned = await repo.pruneExpiredWebhooks(1_400_000)
    expect(pruned).toBe(1)
  })
})
