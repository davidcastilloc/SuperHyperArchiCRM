import type {
  CloudflareR2Bucket,
  CloudflareR2ListOptions,
  CloudflareR2Object,
  CloudflareR2ObjectBody,
  CloudflareR2PutOptions,
} from '@open-mercato/cloudflare-runtime'
import { R2StorageDriver, createR2PresignedUploadUrl, integration } from '../index'

function createInMemoryR2Bucket(): CloudflareR2Bucket {
  const objects = new Map<string, { bytes: Uint8Array; contentType?: string; uploaded: Date }>()

  const toMeta = (key: string, item: { bytes: Uint8Array; contentType?: string; uploaded: Date }): CloudflareR2Object => ({
    key,
    version: 'v1',
    size: item.bytes.byteLength,
    etag: 'etag-1',
    httpEtag: '"etag-1"',
    uploaded: item.uploaded,
    httpMetadata: item.contentType ? { contentType: item.contentType } : undefined,
  })

  return {
    async head(key: string) {
      const found = objects.get(key)
      return found ? toMeta(key, found) : null
    },
    async get(key: string): Promise<CloudflareR2ObjectBody | null> {
      const found = objects.get(key)
      if (!found) return null
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(found.bytes)
          controller.close()
        },
      })
      return {
        ...toMeta(key, found),
        body: stream,
        bodyUsed: false,
        async arrayBuffer() {
          const copy = new Uint8Array(found.bytes.byteLength)
          copy.set(found.bytes)
          return copy.buffer
        },
        async text() {
          return Buffer.from(found.bytes).toString('utf8')
        },
      }
    },
    async put(key: string, value: unknown, options?: CloudflareR2PutOptions) {
      let bytes: Uint8Array
      if (value instanceof Uint8Array) {
        bytes = new Uint8Array(value)
      } else if (typeof value === 'string') {
        bytes = new Uint8Array(Buffer.from(value, 'utf8'))
      } else if (value instanceof ArrayBuffer) {
        bytes = new Uint8Array(value)
      } else {
        bytes = new Uint8Array(0)
      }
      const record = {
        bytes,
        contentType: options?.httpMetadata?.contentType,
        uploaded: new Date(),
      }
      objects.set(key, record)
      return toMeta(key, record)
    },
    async delete(keys: string | string[]) {
      const list = Array.isArray(keys) ? keys : [keys]
      for (const key of list) objects.delete(key)
    },
    async list(options?: CloudflareR2ListOptions) {
      const prefix = options?.prefix ?? ''
      const matching = [...objects.entries()]
        .filter(([key]) => key.startsWith(prefix))
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, item]) => toMeta(key, item))
      return { objects: matching, truncated: false as const, delimitedPrefixes: [] }
    },
  }
}

describe('@open-mercato/storage-r2', () => {
  it('exposes the storage_r2 marketplace integration metadata', () => {
    expect(integration.id).toBe('storage_r2')
    expect(integration.category).toBe('storage')
  })

  it('stores, streams, reads, deletes, and strictly isolates tenant/partition R2 keys', async () => {
    const bucket = createInMemoryR2Bucket()
    const driver = new R2StorageDriver({
      bucket: 'crm-attachments',
      r2Bucket: bucket,
      organizationId: 'org-alpha',
      tenantId: 'tenant-alpha',
    })

    const payloadBuffer = Buffer.from('PDF-INVOICE-2026', 'utf8')
    const stored = await driver.store({
      partitionCode: 'documents',
      orgId: 'org-alpha',
      tenantId: 'tenant-alpha',
      fileName: 'quote #42.pdf',
      buffer: payloadBuffer,
    })

    expect(stored.storagePath).toMatch(/^documents\/org_org-alpha\/tenant_tenant-alpha\/\d+_[a-f0-9]+_quote__42\.pdf$/)

    const readBack = await driver.read('documents', stored.storagePath)
    expect(readBack.buffer.toString('utf8')).toBe('PDF-INVOICE-2026')

    const streamed = await driver.readStream('documents', stored.storagePath)
    expect(streamed).not.toBeNull()

    // Reject cross-tenant or path-traversal reads
    await expect(
      driver.read('documents', 'documents/org_org-beta/tenant_tenant-beta/secret.pdf'),
    ).rejects.toThrow()
    await expect(
      driver.read('documents', 'documents/org_org-alpha/tenant_tenant-alpha/../../tenant_beta/secret.pdf'),
    ).rejects.toThrow()
    await expect(driver.read('avatars', stored.storagePath)).rejects.toThrow()

    await driver.deleteStrict('documents', stored.storagePath)
    await expect(driver.read('documents', stored.storagePath)).rejects.toThrow()
  })

  it('generates S3-compatible presigned upload URLs targeting Cloudflare R2', async () => {
    const signedUrl = await createR2PresignedUploadUrl({
      accountId: '1234567890abcdef1234567890abcdef',
      bucket: 'crm-attachments',
      accessKeyId: 'r2-test-key',
      secretAccessKey: 'r2-test-secret',
      key: 'documents/org_org-alpha/tenant_tenant-alpha/upload.pdf',
      contentType: 'application/pdf',
      expiresInSeconds: 600,
    })

    expect(signedUrl).toContain('1234567890abcdef1234567890abcdef.r2.cloudflarestorage.com')
    expect(signedUrl).toContain('X-Amz-Expires=600')
  })
})
