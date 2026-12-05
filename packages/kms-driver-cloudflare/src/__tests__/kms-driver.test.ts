import crypto from 'node:crypto'
import type { CloudflareKvNamespace } from '@open-mercato/cloudflare-runtime'
import {
  CLOUDFLARE_KMS_DRIVER_ID,
  CloudflareKmsClient,
  CloudflareKmsError,
  cloudflareKmsDriverSettingsSchema,
  kmsDriver,
} from '../index'

function createInMemoryKv(): { kv: CloudflareKvNamespace; store: Map<string, string> } {
  const store = new Map<string, string>()
  const kv = {
    async get(key: string) {
      return store.get(key) ?? null
    },
    async put(key: string, value: string | ArrayBuffer | ArrayBufferView) {
      if (typeof value === 'string') {
        store.set(key, value)
        return
      }
      store.set(key, Buffer.from(value as ArrayBuffer).toString('utf8'))
    },
    async delete(key: string) {
      store.delete(key)
    },
    async list() {
      return { keys: [], list_complete: true as const, cacheStatus: null }
    },
  } as unknown as CloudflareKvNamespace
  return { kv, store }
}

const noopLogger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
}

describe('@open-mercato/kms-driver-cloudflare', () => {
  const validMasterKek = crypto.randomBytes(32).toString('base64')

  it('validates settings strictly without echoing secret values in error issues', () => {
    expect(kmsDriver.id).toBe(CLOUDFLARE_KMS_DRIVER_ID)
    expect(kmsDriver.contractVersion).toBe(1)

    const invalidResult = cloudflareKmsDriverSettingsSchema.safeParse({
      masterKeyBase64: 'too-short',
      extraUnknownField: 'nope',
    })
    expect(invalidResult.success).toBe(false)
    if (!invalidResult.success) {
      expect(JSON.stringify(invalidResult.error.issues)).not.toContain('too-short')
      expect(invalidResult.error.issues).toEqual(
        expect.arrayContaining([
          { path: ['extraUnknownField'], code: 'unrecognized_key' },
          { path: ['masterKeyBase64'], code: 'invalid_key_length' },
        ]),
      )
    }

    const validResult = cloudflareKmsDriverSettingsSchema.safeParse({
      masterKeyBase64: validMasterKek,
      keyPrefix: 'crm:dek',
      cacheTtlMs: '60000',
    })
    expect(validResult.success).toBe(true)
  })

  it('provisions, wraps, caches, and unwraps 32-byte tenant DEKs via AES-256-GCM envelope encryption', async () => {
    const { kv, store } = createInMemoryKv()
    const client = new CloudflareKmsClient({
      masterKeyBase64: validMasterKek,
      keyPrefix: 'crm:dek',
      cacheTtlMs: 60_000,
      kvNamespace: kv,
      logger: noopLogger,
    })

    await expect(client.probe(new AbortController().signal)).resolves.toBeUndefined()
    await expect(client.resolveTenantWriteDek('tenant-alpha', { createIfMissing: false })).resolves.toBeNull()

    const created = await client.resolveTenantWriteDek('tenant-alpha', { createIfMissing: true })
    expect(created).not.toBeNull()
    expect(Buffer.from(created!.key, 'base64')).toHaveLength(32)
    expect(client.getCachedTenantDek('tenant-alpha')?.key).toBe(created!.key)

    // Raw KV value must be an encrypted envelope, never plaintext DEK
    const rawStored = store.get('crm:dek:tenant-alpha')
    expect(rawStored).toBeDefined()
    expect(rawStored).not.toContain(created!.key)

    // Evict memory cache and verify cold unwrap from KV produces the exact same DEK
    client.invalidateDek('tenant-alpha')
    expect(client.getCachedTenantDek('tenant-alpha')).toBeNull()

    const reloaded = await client.getTenantReadDeks('tenant-alpha')
    expect(reloaded).toHaveLength(1)
    expect(reloaded[0]?.key).toBe(created!.key)
  })

  it('prevents cross-tenant envelope swapping via tenant-bound AES-GCM AAD', async () => {
    const { kv, store } = createInMemoryKv()
    const client = new CloudflareKmsClient({
      masterKeyBase64: validMasterKek,
      keyPrefix: 'crm:dek',
      kvNamespace: kv,
      logger: noopLogger,
    })

    await client.resolveTenantWriteDek('tenant-alpha', { createIfMissing: true })
    const alphaEnvelope = store.get('crm:dek:tenant-alpha')!
    store.set('crm:dek:tenant-beta', alphaEnvelope)

    await expect(client.getTenantReadDeks('tenant-beta')).rejects.toThrow(CloudflareKmsError)
  })
})
