import { createHash } from 'node:crypto'
import {
  getCloudflareContextOrNull,
  type CloudflareVectorizeIndex,
  type CloudflareVectorizeMetadataValue,
} from '@open-mercato/cloudflare-runtime'
import type { EntityId } from '@open-mercato/shared/modules/entities'
import type {
  VectorDriver,
  VectorDriverDocument,
  VectorDriverQuery,
  VectorDriverQueryResult,
} from '../../types'

export interface VectorizeDriverOptions {
  readonly bindingName?: string
  readonly vectorizeIndex?: CloudflareVectorizeIndex
  readonly dimension?: number
}

/**
 * Cloudflare Vectorize imposes a strict 64-byte UTF-8 limit on vector IDs.
 * Hashing `{tenantId}:{entityId}:{recordId}` with SHA-256 hex yields a deterministic,
 * collision-resistant 64-byte ASCII identifier across all entity types.
 */
export function buildVectorizeRecordId(
  tenantId: string,
  entityId: string,
  recordId: string,
): string {
  return createHash('sha256')
    .update(`${tenantId.trim()}|${entityId.trim()}|${recordId.trim()}`)
    .digest('hex')
}

export function createVectorizeDriver(options?: VectorizeDriverOptions): VectorDriver {
  const bindingName = options?.bindingName ?? 'VECTORIZE_CRM'
  const configuredDimension = options?.dimension ?? 1_024

  function resolveIndex(): CloudflareVectorizeIndex | null {
    if (options?.vectorizeIndex) return options.vectorizeIndex
    const cfContext = getCloudflareContextOrNull()
    const candidate = cfContext?.env[bindingName] as CloudflareVectorizeIndex | undefined
    return candidate && typeof candidate.query === 'function' ? candidate : null
  }

  function requireIndex(): CloudflareVectorizeIndex {
    const resolved = resolveIndex()
    if (!resolved) {
      throw new Error(
        `[internal] [vector.vectorize] Cloudflare Vectorize binding "${bindingName}" is not configured`,
      )
    }
    return resolved
  }

  return {
    id: 'vectorize',
    supportsIndexDocFilter: false,

    async isHealthy(): Promise<boolean> {
      return resolveIndex() !== null
    },

    async getStatus() {
      const available = resolveIndex() !== null
      return available
        ? { available: true }
        : { available: false, reason: `Missing Vectorize binding ${bindingName}` }
    },

    async ensureReady(): Promise<void> {
      requireIndex()
    },

    async getTableDimension(): Promise<number | null> {
      return configuredDimension
    },

    async upsert(doc: VectorDriverDocument): Promise<void> {
      const tenantId = doc.tenantId.trim()
      if (!tenantId) {
        throw new Error('[internal] [vector.vectorize] Cannot upsert vector document without tenantId')
      }
      const index = requireIndex()
      const vectorId = buildVectorizeRecordId(tenantId, doc.entityId, doc.recordId)

      const metadata: Record<string, CloudflareVectorizeMetadataValue> = {
        tenantId,
        entityId: doc.entityId,
        recordId: doc.recordId,
        checksum: doc.checksum,
        resultTitle: doc.resultTitle,
      }
      if (doc.organizationId) metadata.organizationId = doc.organizationId
      if (doc.url) metadata.url = doc.url
      if (doc.resultSubtitle) metadata.resultSubtitle = doc.resultSubtitle
      if (doc.resultIcon) metadata.resultIcon = doc.resultIcon
      if (doc.primaryLinkHref) metadata.primaryLinkHref = doc.primaryLinkHref
      if (doc.primaryLinkLabel) metadata.primaryLinkLabel = doc.primaryLinkLabel

      await index.upsert([
        {
          id: vectorId,
          values: doc.embedding,
          metadata,
        },
      ])
    },

    async delete(entityId: EntityId, recordId: string, tenantId: string): Promise<void> {
      const trimmedTenant = tenantId.trim()
      if (!trimmedTenant) {
        throw new Error('[internal] [vector.vectorize] Cannot delete vector document without tenantId')
      }
      const index = requireIndex()
      const vectorId = buildVectorizeRecordId(trimmedTenant, entityId, recordId)
      await index.deleteByIds([vectorId])
    },

    async getChecksum(entityId: EntityId, recordId: string, tenantId: string): Promise<string | null> {
      const trimmedTenant = tenantId.trim()
      if (!trimmedTenant) return null
      const index = requireIndex()
      const vectorId = buildVectorizeRecordId(trimmedTenant, entityId, recordId)
      const records = await index.getByIds([vectorId])
      const metadata = records[0]?.metadata
      if (!metadata || metadata.tenantId !== trimmedTenant) return null
      return typeof metadata.checksum === 'string' ? metadata.checksum : null
    },

    async query(input: VectorDriverQuery): Promise<VectorDriverQueryResult[]> {
      const tenantId = input.filter?.tenantId?.trim() ?? ''
      if (!tenantId) {
        throw new Error(
          '[internal] [vector.vectorize] Strict multi-tenant isolation requires a non-empty filter.tenantId',
        )
      }

      const index = requireIndex()
      const topK = Math.min(100, Math.max(1, input.limit ?? 20))
      const filter: Record<string, unknown> = {
        tenantId: { $eq: tenantId },
      }

      if (typeof input.filter?.organizationId === 'string' && input.filter.organizationId.trim()) {
        filter.organizationId = { $eq: input.filter.organizationId.trim() }
      } else if (Array.isArray(input.filter?.organizationIds) && input.filter.organizationIds.length > 0) {
        filter.organizationId = { $in: input.filter.organizationIds }
      }

      if (Array.isArray(input.filter?.entityIds) && input.filter.entityIds.length > 0) {
        filter.entityId = { $in: input.filter.entityIds }
      }

      const response = await index.query(input.vector, {
        topK,
        returnMetadata: 'all',
        filter,
      })

      const allowedOrgs =
        typeof input.filter?.organizationId === 'string' && input.filter.organizationId.trim()
          ? new Set([input.filter.organizationId.trim()])
          : Array.isArray(input.filter?.organizationIds) && input.filter.organizationIds.length > 0
            ? new Set(input.filter.organizationIds)
            : null

      const allowedEntities =
        Array.isArray(input.filter?.entityIds) && input.filter.entityIds.length > 0
          ? new Set<string>(input.filter.entityIds)
          : null

      const hits: VectorDriverQueryResult[] = []
      for (const match of response.matches) {
        const meta = match.metadata
        if (!meta || meta.tenantId !== tenantId) continue
        const orgValue = typeof meta.organizationId === 'string' ? meta.organizationId : null
        if (allowedOrgs && (!orgValue || !allowedOrgs.has(orgValue))) continue
        const entityId = typeof meta.entityId === 'string' ? (meta.entityId as EntityId) : null
        const recordId = typeof meta.recordId === 'string' ? meta.recordId : null
        if (!entityId || !recordId) continue
        if (allowedEntities && !allowedEntities.has(entityId)) continue

        hits.push({
          entityId,
          recordId,
          organizationId: orgValue,
          score: match.score,
          checksum: typeof meta.checksum === 'string' ? meta.checksum : '',
          url: typeof meta.url === 'string' ? meta.url : null,
          resultTitle: typeof meta.resultTitle === 'string' ? meta.resultTitle : recordId,
          resultSubtitle: typeof meta.resultSubtitle === 'string' ? meta.resultSubtitle : null,
          resultIcon: typeof meta.resultIcon === 'string' ? meta.resultIcon : null,
          primaryLinkHref: typeof meta.primaryLinkHref === 'string' ? meta.primaryLinkHref : null,
          primaryLinkLabel: typeof meta.primaryLinkLabel === 'string' ? meta.primaryLinkLabel : null,
        })
      }

      return hits
    },
  }
}
