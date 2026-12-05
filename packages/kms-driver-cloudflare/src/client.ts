import {
  getCloudflareContextOrNull,
  resolveSecretValue,
  type CloudflareKvNamespace,
} from '@open-mercato/cloudflare-runtime'

export const DEFAULT_CLOUDFLARE_KMS_KEY_PREFIX = 'om:kms:dek'
export const DEFAULT_CLOUDFLARE_KMS_CACHE_TTL_MS = 60_000
export const DEFAULT_CLOUDFLARE_KMS_MAX_CACHED_TENANTS = 2_048

const DEK_BYTE_LENGTH = 32
const AES_GCM_IV_BYTE_LENGTH = 12
const ENVELOPE_FORMAT_VERSION = 1

export type CloudflareKmsErrorCode =
  | 'invalid_master_key'
  | 'missing_store'
  | 'invalid_envelope'
  | 'unwrap_failed'
  | 'aborted'
  | 'closed'

export class CloudflareKmsError extends Error {
  readonly code: CloudflareKmsErrorCode

  constructor(code: CloudflareKmsErrorCode, message: string, cause?: unknown) {
    const normalized = message.startsWith('[internal]') ? message : `[internal] ${message}`
    super(normalized, cause !== undefined ? { cause } : undefined)
    this.name = 'CloudflareKmsError'
    this.code = code
  }
}

export type CloudflareKmsLogger = {
  debug(message: string, details?: Record<string, unknown>): void
  info(message: string, details?: Record<string, unknown>): void
  warn(message: string, details?: Record<string, unknown>): void
  error(message: string, details?: Record<string, unknown>): void
}

export type CloudflareTenantDek = {
  tenantId: string
  key: string
  fetchedAt: number
}

type StoredDekEnvelope = {
  readonly version: number
  readonly ivBase64: string
  readonly ciphertextBase64: string
  readonly createdAt: string
}

export type CloudflareKmsClientOptions = {
  readonly masterKeyBase64?: string
  readonly keyPrefix?: string
  readonly cacheTtlMs?: number
  readonly maxCachedTenants?: number
  readonly kvNamespace?: CloudflareKvNamespace
  readonly logger?: CloudflareKmsLogger
}

function decodeBase64Strict(input: string): Uint8Array | null {
  const trimmed = input.trim()
  if (!trimmed || !/^[A-Za-z0-9+/]+={0,2}$/.test(trimmed) || trimmed.length % 4 !== 0) {
    return null
  }
  const bytes = Buffer.from(trimmed, 'base64')
  return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
}

function encodeBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64')
}

function buildTenantAad(tenantId: string): Uint8Array {
  return new TextEncoder().encode(`open-mercato:dek:v1:${tenantId}`)
}

function toArrayBufferCopy(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  return copy.buffer
}

export function isValidMasterKeyBase64(raw: string): boolean {
  const decoded = decodeBase64Strict(raw)
  return decoded !== null && decoded.byteLength === DEK_BYTE_LENGTH
}

export class CloudflareKmsClient {
  readonly readKeyListingIsComplete = true
  private readonly keyPrefix: string
  private readonly cacheTtlMs: number
  private readonly maxCachedTenants: number
  private readonly explicitMasterKeyBase64?: string
  private readonly explicitKv?: CloudflareKvNamespace
  private readonly cache = new Map<string, { dek: CloudflareTenantDek; expiresAt: number }>()
  private cachedCryptoKekPromise: Promise<CryptoKey> | null = null
  private cachedCryptoKekSource: string | null = null
  private healthy = true
  private closed = false

  constructor(options: CloudflareKmsClientOptions) {
    this.explicitMasterKeyBase64 = options.masterKeyBase64
    this.keyPrefix = (options.keyPrefix?.trim() || DEFAULT_CLOUDFLARE_KMS_KEY_PREFIX).replace(/:+$/, '')
    this.cacheTtlMs = Math.max(1_000, options.cacheTtlMs ?? DEFAULT_CLOUDFLARE_KMS_CACHE_TTL_MS)
    this.maxCachedTenants = Math.max(16, options.maxCachedTenants ?? DEFAULT_CLOUDFLARE_KMS_MAX_CACHED_TENANTS)
    this.explicitKv = options.kvNamespace
  }

  isHealthy(): boolean {
    return this.healthy && !this.closed
  }

  describeMode(): `driver:${string}` {
    return 'driver:open-mercato/cloudflare-kms'
  }

  private assertOpen(): void {
    if (this.closed) {
      throw new CloudflareKmsError('closed', '[internal] Cloudflare KMS driver instance has been closed')
    }
  }

  private resolveKvStore(): CloudflareKvNamespace {
    if (this.explicitKv) return this.explicitKv
    const context = getCloudflareContextOrNull()
    if (context?.env.CACHE_KV) return context.env.CACHE_KV
    this.healthy = false
    throw new CloudflareKmsError(
      'missing_store',
      '[internal] Cloudflare KMS requires the CACHE_KV binding or an explicit kvNamespace',
    )
  }

  private async resolveMasterCryptoKey(): Promise<CryptoKey> {
    let rawMasterKey = this.explicitMasterKeyBase64?.trim() ?? null
    if (!rawMasterKey) {
      const context = getCloudflareContextOrNull()
      rawMasterKey = await resolveSecretValue(context?.env.TENANT_MASTER_KEK)
    }
    if (!rawMasterKey) {
      this.healthy = false
      throw new CloudflareKmsError(
        'invalid_master_key',
        '[internal] Cloudflare KMS master KEK is missing',
      )
    }

    if (this.cachedCryptoKekPromise && this.cachedCryptoKekSource === rawMasterKey) {
      return this.cachedCryptoKekPromise
    }

    const keyBytes = decodeBase64Strict(rawMasterKey)
    if (!keyBytes || keyBytes.byteLength !== DEK_BYTE_LENGTH) {
      this.healthy = false
      throw new CloudflareKmsError(
        'invalid_master_key',
        '[internal] Cloudflare KMS master KEK must decode to 32 bytes',
      )
    }

    this.cachedCryptoKekSource = rawMasterKey
    this.cachedCryptoKekPromise = globalThis.crypto.subtle.importKey(
      'raw',
      toArrayBufferCopy(keyBytes),
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt'],
    )
    return this.cachedCryptoKekPromise
  }

  private storageKeyForTenant(tenantId: string): string {
    const normalizedTenant = tenantId.trim()
    if (!normalizedTenant) {
      throw new CloudflareKmsError('invalid_envelope', '[internal] Tenant ID must not be empty')
    }
    return `${this.keyPrefix}:${normalizedTenant}`
  }

  private setCachedDek(dek: CloudflareTenantDek): void {
    if (this.cache.has(dek.tenantId)) {
      this.cache.delete(dek.tenantId)
    } else if (this.cache.size >= this.maxCachedTenants) {
      const oldestKey = this.cache.keys().next().value
      if (typeof oldestKey === 'string') {
        this.cache.delete(oldestKey)
      }
    }
    this.cache.set(dek.tenantId, {
      dek,
      expiresAt: Date.now() + this.cacheTtlMs,
    })
  }

  getCachedTenantDek(tenantId: string): CloudflareTenantDek | null {
    const entry = this.cache.get(tenantId)
    if (!entry) return null
    if (Date.now() > entry.expiresAt) {
      this.cache.delete(tenantId)
      return null
    }
    return entry.dek
  }

  invalidateDek(tenantId: string): void {
    this.cache.delete(tenantId)
  }

  private async readAndUnwrapDek(tenantId: string): Promise<CloudflareTenantDek | null> {
    this.assertOpen()
    const cached = this.getCachedTenantDek(tenantId)
    if (cached) return cached

    const kv = this.resolveKvStore()
    const kek = await this.resolveMasterCryptoKey()
    const rawEnvelope = await kv.get(this.storageKeyForTenant(tenantId), 'text')
    if (!rawEnvelope) {
      this.healthy = true
      return null
    }

    let parsed: StoredDekEnvelope
    try {
      parsed = JSON.parse(rawEnvelope) as StoredDekEnvelope
    } catch (cause) {
      throw new CloudflareKmsError('invalid_envelope', '[internal] Stored tenant DEK envelope is not valid JSON', cause)
    }

    if (
      parsed.version !== ENVELOPE_FORMAT_VERSION
      || typeof parsed.ivBase64 !== 'string'
      || typeof parsed.ciphertextBase64 !== 'string'
    ) {
      throw new CloudflareKmsError('invalid_envelope', '[internal] Stored tenant DEK envelope has unsupported structure')
    }

    const ivBytes = decodeBase64Strict(parsed.ivBase64)
    const ciphertextBytes = decodeBase64Strict(parsed.ciphertextBase64)
    if (!ivBytes || ivBytes.byteLength !== AES_GCM_IV_BYTE_LENGTH || !ciphertextBytes) {
      throw new CloudflareKmsError('invalid_envelope', '[internal] Stored tenant DEK envelope binary fields are malformed')
    }

    try {
      const plaintextBuffer = await globalThis.crypto.subtle.decrypt(
        {
          name: 'AES-GCM',
          iv: toArrayBufferCopy(ivBytes),
          additionalData: toArrayBufferCopy(buildTenantAad(tenantId)),
        },
        kek,
        toArrayBufferCopy(ciphertextBytes),
      )
      const dekBytes = new Uint8Array(plaintextBuffer)
      if (dekBytes.byteLength !== DEK_BYTE_LENGTH) {
        throw new CloudflareKmsError('unwrap_failed', '[internal] Unwrapped tenant DEK length mismatch')
      }
      const resolvedDek: CloudflareTenantDek = {
        tenantId,
        key: encodeBase64(dekBytes),
        fetchedAt: Date.now(),
      }
      this.healthy = true
      this.setCachedDek(resolvedDek)
      return resolvedDek
    } catch (cause) {
      if (cause instanceof CloudflareKmsError) throw cause
      throw new CloudflareKmsError(
        'unwrap_failed',
        '[internal] Failed to authenticate and unwrap tenant DEK envelope',
        cause,
      )
    }
  }

  private async generateAndWrapDek(tenantId: string): Promise<CloudflareTenantDek> {
    this.assertOpen()
    const existing = await this.readAndUnwrapDek(tenantId)
    if (existing) return existing

    const kv = this.resolveKvStore()
    const kek = await this.resolveMasterCryptoKey()
    const dekBytes = new Uint8Array(DEK_BYTE_LENGTH)
    globalThis.crypto.getRandomValues(dekBytes)

    const ivBytes = new Uint8Array(AES_GCM_IV_BYTE_LENGTH)
    globalThis.crypto.getRandomValues(ivBytes)

    const ciphertextBuffer = await globalThis.crypto.subtle.encrypt(
      {
        name: 'AES-GCM',
        iv: toArrayBufferCopy(ivBytes),
        additionalData: toArrayBufferCopy(buildTenantAad(tenantId)),
      },
      kek,
      toArrayBufferCopy(dekBytes),
    )

    const envelope: StoredDekEnvelope = {
      version: ENVELOPE_FORMAT_VERSION,
      ivBase64: encodeBase64(ivBytes),
      ciphertextBase64: encodeBase64(new Uint8Array(ciphertextBuffer)),
      createdAt: new Date().toISOString(),
    }

    await kv.put(this.storageKeyForTenant(tenantId), JSON.stringify(envelope))

    const createdDek: CloudflareTenantDek = {
      tenantId,
      key: encodeBase64(dekBytes),
      fetchedAt: Date.now(),
    }
    this.healthy = true
    this.setCachedDek(createdDek)
    return createdDek
  }

  async getTenantDek(tenantId: string): Promise<CloudflareTenantDek | null> {
    return this.readAndUnwrapDek(tenantId)
  }

  async createTenantDek(tenantId: string): Promise<CloudflareTenantDek | null> {
    return this.generateAndWrapDek(tenantId)
  }

  async getTenantReadDeks(tenantId: string): Promise<CloudflareTenantDek[]> {
    const current = await this.readAndUnwrapDek(tenantId)
    return current ? [current] : []
  }

  async resolveTenantWriteDek(
    tenantId: string,
    options?: { createIfMissing?: boolean },
  ): Promise<CloudflareTenantDek | null> {
    const existing = await this.readAndUnwrapDek(tenantId)
    if (existing) return existing
    if (options?.createIfMissing) {
      return this.generateAndWrapDek(tenantId)
    }
    return null
  }

  async probe(signal: AbortSignal): Promise<void> {
    this.assertOpen()
    if (signal.aborted) {
      throw new CloudflareKmsError('aborted', '[internal] Cloudflare KMS probe aborted')
    }
    const kv = this.resolveKvStore()
    await this.resolveMasterCryptoKey()
    await kv.list({ prefix: `${this.keyPrefix}:`, limit: 1 })
    this.healthy = true
  }

  close(): void {
    this.closed = true
    this.healthy = false
    this.cache.clear()
  }
}
