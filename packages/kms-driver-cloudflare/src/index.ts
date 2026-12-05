import {
  CloudflareKmsClient,
  DEFAULT_CLOUDFLARE_KMS_CACHE_TTL_MS,
  DEFAULT_CLOUDFLARE_KMS_KEY_PREFIX,
  isValidMasterKeyBase64,
  type CloudflareKmsLogger,
  type CloudflareTenantDek,
} from './client'

export {
  CloudflareKmsClient,
  CloudflareKmsError,
  DEFAULT_CLOUDFLARE_KMS_CACHE_TTL_MS,
  DEFAULT_CLOUDFLARE_KMS_KEY_PREFIX,
  DEFAULT_CLOUDFLARE_KMS_MAX_CACHED_TENANTS,
  isValidMasterKeyBase64,
  type CloudflareKmsClientOptions,
  type CloudflareKmsErrorCode,
  type CloudflareKmsLogger,
  type CloudflareTenantDek,
} from './client'

export const CLOUDFLARE_KMS_DRIVER_ID = 'open-mercato/cloudflare-kms'

export type CloudflareKmsDriverSettings = {
  masterKeyBase64?: string
  keyPrefix: string
  cacheTtlMs: number
}

type SettingsIssue = { path: string[]; code: string }
type SettingsParseResult =
  | { success: true; data: CloudflareKmsDriverSettings }
  | { success: false; error: { issues: SettingsIssue[] } }

const KNOWN_SETTING_KEYS = new Set(['masterKeyBase64', 'keyPrefix', 'cacheTtlMs'])

function readPositiveInteger(
  input: Record<string, unknown>,
  key: string,
  fallback: number,
  issues: SettingsIssue[],
): number {
  const raw = input[key]
  if (raw === undefined || raw === null || raw === '') return fallback
  const parsed =
    typeof raw === 'number'
      ? raw
      : typeof raw === 'string' && /^\d+$/.test(raw.trim())
        ? Number.parseInt(raw.trim(), 10)
        : Number.NaN
  if (!Number.isFinite(parsed) || parsed <= 0) {
    issues.push({ path: [key], code: 'invalid_duration' })
    return fallback
  }
  return Math.floor(parsed)
}

export const cloudflareKmsDriverSettingsSchema = {
  safeParse(input: unknown): SettingsParseResult {
    if (typeof input !== 'object' || input === null || Array.isArray(input)) {
      return { success: false, error: { issues: [{ path: [], code: 'invalid_type' }] } }
    }
    const record = input as Record<string, unknown>
    const issues: SettingsIssue[] = []

    for (const key of Object.keys(record)) {
      if (!KNOWN_SETTING_KEYS.has(key)) {
        issues.push({ path: [key], code: 'unrecognized_key' })
      }
    }

    let masterKeyBase64: string | undefined
    if (record.masterKeyBase64 !== undefined && record.masterKeyBase64 !== null && record.masterKeyBase64 !== '') {
      if (typeof record.masterKeyBase64 !== 'string') {
        issues.push({ path: ['masterKeyBase64'], code: 'invalid_type' })
      } else if (!isValidMasterKeyBase64(record.masterKeyBase64)) {
        issues.push({ path: ['masterKeyBase64'], code: 'invalid_key_length' })
      } else {
        masterKeyBase64 = record.masterKeyBase64.trim()
      }
    }

    let keyPrefix = DEFAULT_CLOUDFLARE_KMS_KEY_PREFIX
    if (record.keyPrefix !== undefined && record.keyPrefix !== null && record.keyPrefix !== '') {
      if (typeof record.keyPrefix !== 'string') {
        issues.push({ path: ['keyPrefix'], code: 'invalid_type' })
      } else {
        keyPrefix = record.keyPrefix.trim() || DEFAULT_CLOUDFLARE_KMS_KEY_PREFIX
      }
    }

    const cacheTtlMs = readPositiveInteger(
      record,
      'cacheTtlMs',
      DEFAULT_CLOUDFLARE_KMS_CACHE_TTL_MS,
      issues,
    )

    if (issues.length > 0) {
      return { success: false, error: { issues } }
    }

    return {
      success: true,
      data: {
        ...(masterKeyBase64 ? { masterKeyBase64 } : {}),
        keyPrefix,
        cacheTtlMs,
      },
    }
  },
}

type DriverHost = {
  signal: AbortSignal
  deadlineMs: number
  logger: CloudflareKmsLogger
  debug: boolean
}

type DriverService = {
  readonly readKeyListingIsComplete: boolean
  isHealthy(): boolean
  getTenantDek(tenantId: string): Promise<CloudflareTenantDek | null>
  createTenantDek(tenantId: string): Promise<CloudflareTenantDek | null>
  getCachedTenantDek(tenantId: string): CloudflareTenantDek | null
  getTenantReadDeks(tenantId: string): Promise<CloudflareTenantDek[]>
  resolveTenantWriteDek(
    tenantId: string,
    options?: { createIfMissing?: boolean },
  ): Promise<CloudflareTenantDek | null>
  invalidateDek(tenantId: string): void
}

export const kmsDriver = Object.freeze({
  contractVersion: 1 as const,
  id: CLOUDFLARE_KMS_DRIVER_ID,
  edition: 'oss' as const,
  settingsSchema: cloudflareKmsDriverSettingsSchema,
  create(settings: CloudflareKmsDriverSettings, host: DriverHost) {
    const client = new CloudflareKmsClient({
      ...settings,
      logger: host.logger,
    })
    const service: DriverService = client
    return {
      service,
      probe: ({ signal }: { signal: AbortSignal }) => client.probe(signal),
      close: () => client.close(),
    }
  },
})
