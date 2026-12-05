import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  getCloudflareContextOrThrow,
  type CloudflareR2Bucket,
} from '@open-mercato/cloudflare-runtime'
import type {
  PrepareFilePayload,
  ReadFileResult,
  StorageDriver,
  StoredFile,
  StoreFilePayload,
} from '@open-mercato/core/modules/attachments/lib/drivers'

export type R2DriverConfig = {
  readonly bucket: string
  readonly bindingName?: string
  readonly r2Bucket?: CloudflareR2Bucket
  readonly pathPrefix?: string
  readonly organizationId?: string | null
  readonly tenantId?: string | null
}

export type R2PresignedUploadParams = {
  readonly accountId: string
  readonly bucket: string
  readonly accessKeyId: string
  readonly secretAccessKey: string
  readonly key: string
  readonly contentType?: string
  readonly expiresInSeconds?: number
}

function sanitizeFileName(fileName: string): string {
  if (!fileName) return 'file'
  return fileName.replace(/[^a-zA-Z0-9._-]/g, '_')
}

function resolveOrgSegment(orgId: string | null | undefined): string {
  if (typeof orgId === 'string' && orgId.trim().length > 0) return `org_${orgId.trim()}`
  return 'org_shared'
}

function resolveTenantSegment(tenantId: string | null | undefined): string {
  if (typeof tenantId === 'string' && tenantId.trim().length > 0) return `tenant_${tenantId.trim()}`
  return 'tenant_shared'
}

function assertNoPathTraversal(storagePath: string): string[] {
  const normalized = storagePath.replace(/^\/+/, '')
  if (!normalized || normalized.includes('\0') || normalized.includes('\\')) {
    throw new Error('[internal] R2 storage key contains forbidden path characters')
  }
  const segments = normalized.split('/')
  if (segments.some((segment) => !segment || segment === '.' || segment === '..')) {
    throw new Error('[internal] R2 storage key contains forbidden path traversal segments')
  }
  return segments
}

export async function createR2PresignedUploadUrl(params: R2PresignedUploadParams): Promise<string> {
  assertNoPathTraversal(params.key)
  if (!/^[a-fA-F0-9]{32}$/.test(params.accountId.trim())) {
    throw new Error('[internal] Invalid Cloudflare Account ID for R2 presigned URL')
  }
  const [{ PutObjectCommand, S3Client }, { getSignedUrl }] = await Promise.all([
    import('@aws-sdk/client-s3'),
    import('@aws-sdk/s3-request-presigner'),
  ])
  const endpoint = `https://${params.accountId.trim().toLowerCase()}.r2.cloudflarestorage.com`
  const client = new S3Client({
    region: 'auto',
    endpoint,
    credentials: {
      accessKeyId: params.accessKeyId,
      secretAccessKey: params.secretAccessKey,
    },
  })
  const command = new PutObjectCommand({
    Bucket: params.bucket,
    Key: params.key,
    ...(params.contentType ? { ContentType: params.contentType } : {}),
  })
  const expiresIn = Math.min(3_600, Math.max(60, params.expiresInSeconds ?? 900))
  return getSignedUrl(client, command, { expiresIn })
}

export class R2StorageDriver implements StorageDriver {
  readonly key = 'r2'
  private readonly bucket: string
  private readonly bindingName: string
  private readonly explicitBucket?: CloudflareR2Bucket
  private readonly pathPrefix: string
  private readonly organizationId: string | null
  private readonly tenantId: string | null

  constructor(config: Record<string, unknown>) {
    const typed = config as R2DriverConfig
    this.bucket = typed.bucket
    this.bindingName = typed.bindingName ?? 'ATTACHMENTS_BUCKET'
    this.explicitBucket = typed.r2Bucket
    this.pathPrefix = typed.pathPrefix ?? ''
    this.organizationId = typed.organizationId ?? null
    this.tenantId = typed.tenantId ?? null
  }

  private resolveBucket(): CloudflareR2Bucket {
    if (this.explicitBucket) return this.explicitBucket
    const { env } = getCloudflareContextOrThrow()
    const resolved = env[this.bindingName] as CloudflareR2Bucket | undefined
    if (!resolved || typeof resolved.get !== 'function') {
      throw new Error(`[internal] Cloudflare R2 bucket binding "${this.bindingName}" is not configured`)
    }
    return resolved
  }

  private assertScopedKey(partitionCode: string, storagePath: string): void {
    const trimmedKey =
      this.pathPrefix && storagePath.startsWith(this.pathPrefix)
        ? storagePath.slice(this.pathPrefix.length)
        : storagePath
    const segments = assertNoPathTraversal(trimmedKey)

    if (partitionCode && segments[0] !== partitionCode) {
      throw new Error('[internal] R2 key is not scoped to the requested partition')
    }

    if (this.organizationId && this.tenantId) {
      const expectedOrg = resolveOrgSegment(this.organizationId)
      const expectedTenant = resolveTenantSegment(this.tenantId)
      if (segments[1] !== expectedOrg || segments[2] !== expectedTenant) {
        throw new Error('[internal] R2 key violates organization/tenant isolation boundary')
      }
    }
  }

  prepareStoragePath(payload: PrepareFilePayload): string {
    const orgSegment = resolveOrgSegment(payload.orgId ?? this.organizationId)
    const tenantSegment = resolveTenantSegment(payload.tenantId ?? this.tenantId)
    const safeName = sanitizeFileName(payload.fileName || 'file')
    const uniqueSuffix = randomUUID().replace(/-/g, '').slice(0, 12)
    const storedName = `${Date.now()}_${uniqueSuffix}_${safeName}`
    return `${this.pathPrefix}${payload.partitionCode}/${orgSegment}/${tenantSegment}/${storedName}`
  }

  async store(payload: StoreFilePayload): Promise<StoredFile> {
    const key = payload.storagePath ?? this.prepareStoragePath(payload)
    this.assertScopedKey(payload.partitionCode, key)
    const bucket = this.resolveBucket()
    const bytes = new Uint8Array(
      payload.buffer.buffer,
      payload.buffer.byteOffset,
      payload.buffer.byteLength,
    )
    await bucket.put(key, bytes, {
      onlyIf: { etagDoesNotMatch: '*' },
    })
    return { storagePath: key }
  }

  async readStream(
    partitionCode: string,
    storagePath: string,
  ): Promise<{ stream: ReadableStream<Uint8Array>; contentType?: string } | null> {
    this.assertScopedKey(partitionCode, storagePath)
    const bucket = this.resolveBucket()
    const objectBody = await bucket.get(storagePath)
    if (!objectBody) return null
    return {
      stream: objectBody.body,
      contentType: objectBody.httpMetadata?.contentType,
    }
  }

  async read(partitionCode: string, storagePath: string): Promise<ReadFileResult> {
    this.assertScopedKey(partitionCode, storagePath)
    const bucket = this.resolveBucket()
    const objectBody = await bucket.get(storagePath)
    if (!objectBody) {
      throw new Error(`[internal] R2 object not found for key: ${storagePath}`)
    }
    const arrayBuffer = await objectBody.arrayBuffer()
    return {
      buffer: Buffer.from(arrayBuffer),
      contentType: objectBody.httpMetadata?.contentType,
    }
  }

  async delete(partitionCode: string, storagePath: string): Promise<void> {
    this.assertScopedKey(partitionCode, storagePath)
    try {
      await this.deleteStrict(partitionCode, storagePath)
    } catch {
      return undefined
    }
  }

  async deleteStrict(partitionCode: string, storagePath: string): Promise<void> {
    this.assertScopedKey(partitionCode, storagePath)
    const bucket = this.resolveBucket()
    await bucket.delete(storagePath)
  }

  async toLocalPath(
    partitionCode: string,
    storagePath: string,
  ): Promise<{ filePath: string; cleanup: () => Promise<void> }> {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'r2-tmp-'))
    const cleanup = async () => {
      await fs.rm(tmpDir, { recursive: true, force: true })
    }
    try {
      const fileName = path.basename(storagePath) || 'download'
      const filePath = path.join(tmpDir, fileName)
      const { buffer } = await this.read(partitionCode, storagePath)
      await fs.writeFile(filePath, buffer, { flag: 'wx', mode: 0o600 })
      return { filePath, cleanup }
    } catch (error) {
      await Promise.allSettled([cleanup()])
      throw error
    }
  }

  getBucket(): string {
    return this.bucket
  }
}
