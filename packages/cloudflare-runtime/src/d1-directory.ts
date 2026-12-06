import type { CloudflareD1Database } from './bindings'

export type EdgeCustomDomainStatus = 'active' | 'pending' | 'disabled'

export interface EdgeTenantRoute {
  readonly hostname: string
  readonly tenantId: string
  readonly organizationId: string | null
}

export interface UpsertEdgeCustomDomainInput {
  readonly hostname: string
  readonly tenantId: string
  readonly organizationId?: string | null
  readonly status?: EdgeCustomDomainStatus
  readonly updatedAt?: string
}

export interface EdgeApiKeyMetadata {
  readonly keyPrefix: string
  readonly tenantId: string
  readonly organizationId: string | null
  readonly rateLimitRpm: number
  readonly isRevoked: boolean
}

export interface ClaimWebhookDeliveryInput {
  readonly provider: string
  readonly deliveryId: string
  readonly tenantId?: string | null
  readonly ttlSeconds?: number
  readonly nowMs?: number
}

export interface ClaimWebhookDeliveryResult {
  readonly accepted: boolean
  readonly deliveryKey: string
}

type CustomDomainRow = {
  hostname: string
  tenant_id: string
  organization_id: string | null
  status: string
}

type ApiKeyPrefixRow = {
  key_prefix: string
  tenant_id: string
  organization_id: string | null
  rate_limit_rpm: number
  is_revoked: number
}

const DEFAULT_WEBHOOK_TTL_SECONDS = 86_400

export function normalizeEdgeHostname(rawHostname: string): string {
  const trimmed = rawHostname.trim().toLowerCase()
  if (trimmed.length === 0) return ''
  const withoutPort = trimmed.replace(/:\d+$/, '')
  return withoutPort.replace(/\.+$/, '')
}

export class EdgeDirectoryRepository {
  constructor(private readonly database: CloudflareD1Database) {}

  async resolveTenantByHostname(rawHostname: string): Promise<EdgeTenantRoute | null> {
    const hostname = normalizeEdgeHostname(rawHostname)
    if (!hostname) return null

    const row = await this.database
      .prepare(
        'SELECT hostname, tenant_id, organization_id, status FROM edge_custom_domains WHERE hostname = ? AND status = ?',
      )
      .bind(hostname, 'active')
      .first<CustomDomainRow>()

    if (!row) return null
    return {
      hostname: row.hostname,
      tenantId: row.tenant_id,
      organizationId: row.organization_id ?? null,
    }
  }

  async upsertCustomDomain(input: UpsertEdgeCustomDomainInput): Promise<void> {
    const hostname = normalizeEdgeHostname(input.hostname)
    if (!hostname) {
      throw new Error('[internal] Cannot upsert an empty edge custom domain hostname')
    }
    const status: EdgeCustomDomainStatus = input.status ?? 'active'
    const updatedAt = input.updatedAt ?? new Date().toISOString()

    await this.database
      .prepare(
        `INSERT INTO edge_custom_domains (hostname, tenant_id, organization_id, status, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(hostname) DO UPDATE SET
           tenant_id = excluded.tenant_id,
           organization_id = excluded.organization_id,
           status = excluded.status,
           updated_at = excluded.updated_at`,
      )
      .bind(hostname, input.tenantId, input.organizationId ?? null, status, updatedAt)
      .run()
  }

  async lookupApiKeyPrefix(keyPrefix: string): Promise<EdgeApiKeyMetadata | null> {
    const normalized = keyPrefix.trim()
    if (!normalized) return null

    const row = await this.database
      .prepare(
        'SELECT key_prefix, tenant_id, organization_id, rate_limit_rpm, is_revoked FROM edge_api_key_prefixes WHERE key_prefix = ?',
      )
      .bind(normalized)
      .first<ApiKeyPrefixRow>()

    if (!row) return null
    return {
      keyPrefix: row.key_prefix,
      tenantId: row.tenant_id,
      organizationId: row.organization_id ?? null,
      rateLimitRpm: Number(row.rate_limit_rpm),
      isRevoked: Boolean(row.is_revoked),
    }
  }

  async claimWebhookDelivery(input: ClaimWebhookDeliveryInput): Promise<ClaimWebhookDeliveryResult> {
    const provider = input.provider.trim().toLowerCase()
    const deliveryId = input.deliveryId.trim()
    if (!provider || !deliveryId) {
      throw new Error('[internal] Webhook idempotency claim requires non-empty provider and deliveryId')
    }

    const deliveryKey = `${provider}:${deliveryId}`
    const nowMs = input.nowMs ?? Date.now()
    const ttlSeconds = Math.max(1, input.ttlSeconds ?? DEFAULT_WEBHOOK_TTL_SECONDS)
    const expiresAt = nowMs + ttlSeconds * 1_000

    await this.database
      .prepare('DELETE FROM edge_webhook_idempotency WHERE delivery_key = ? AND expires_at <= ?')
      .bind(deliveryKey, nowMs)
      .run()

    const result = await this.database
      .prepare(
        `INSERT OR IGNORE INTO edge_webhook_idempotency (delivery_key, provider, tenant_id, received_at, expires_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .bind(deliveryKey, provider, input.tenantId ?? null, nowMs, expiresAt)
      .run()

    return {
      accepted: (result.meta?.changes ?? 0) > 0,
      deliveryKey,
    }
  }

  async releaseWebhookDelivery(deliveryKey: string): Promise<void> {
    if (!deliveryKey.trim()) return
    await this.database
      .prepare('DELETE FROM edge_webhook_idempotency WHERE delivery_key = ?')
      .bind(deliveryKey.trim())
      .run()
  }

  async pruneExpiredWebhooks(nowMs: number = Date.now()): Promise<number> {
    const result = await this.database
      .prepare('DELETE FROM edge_webhook_idempotency WHERE expires_at <= ?')
      .bind(nowMs)
      .run()
    return result.meta?.changes ?? 0
  }
}
