import type {
  CloudflareAiBinding,
  CloudflareVectorizeIndex,
  CloudflareVectorizeQueryOptions,
  CloudflareVectorizeVector,
} from '@open-mercato/cloudflare-runtime'
import {
  WorkersAiEmbeddingService,
  buildVectorizeRecordId,
  createVectorizeDriver,
} from '../index'

function createInMemoryVectorizeIndex() {
  const vectors = new Map<string, CloudflareVectorizeVector>()
  let lastQueryFilter: Record<string, unknown> | undefined

  const index: CloudflareVectorizeIndex = {
    async upsert(batch) {
      for (const item of batch) {
        if (Buffer.byteLength(item.id, 'utf8') > 64) {
          throw new Error('[internal] Cloudflare Vectorize vector ID exceeds 64 bytes')
        }
        vectors.set(item.id, item)
      }
      return { mutationId: 'mut-upsert' }
    },
    async getByIds(ids) {
      return ids.flatMap((id) => {
        const found = vectors.get(id)
        return found ? [found] : []
      })
    },
    async deleteByIds(ids) {
      for (const id of ids) vectors.delete(id)
      return { mutationId: 'mut-del' }
    },
    async query(_vector, options?: CloudflareVectorizeQueryOptions) {
      lastQueryFilter = options?.filter
      const matches = [...vectors.values()].map((stored, idx) => ({
        id: stored.id,
        score: 0.95 - idx * 0.05,
        metadata: stored.metadata,
      }))
      return { matches, count: matches.length }
    },
  }

  return { index, vectors, getLastQueryFilter: () => lastQueryFilter }
}

describe('Cloudflare Vectorize driver & Workers AI BGE-M3 embedding service', () => {
  it('generates <=64-byte deterministic IDs and enforces strict multi-tenant Vectorize filtering', async () => {
    const id = buildVectorizeRecordId(
      'tenant-12345678-1234-1234-1234-1234567890ab',
      'customers:customer_person_profile_extended_entity',
      'record-98765432-1234-1234-1234-1234567890ab',
    )
    expect(Buffer.byteLength(id, 'utf8')).toBeLessThanOrEqual(64)

    const { index, getLastQueryFilter } = createInMemoryVectorizeIndex()
    const driver = createVectorizeDriver({ vectorizeIndex: index })

    await driver.upsert({
      driverId: 'vectorize',
      tenantId: 'tenant-alpha',
      organizationId: 'org-1',
      entityId: 'customers:customer_person_profile',
      recordId: 'cust-101',
      checksum: 'chk-101',
      embedding: [0.1, 0.2, 0.3],
      resultTitle: 'Maria Gomez',
      resultSubtitle: 'maria@alpha.co',
      url: '/backend/customers/cust-101',
    })

    await driver.upsert({
      driverId: 'vectorize',
      tenantId: 'tenant-beta',
      organizationId: 'org-9',
      entityId: 'customers:customer_person_profile',
      recordId: 'cust-999',
      checksum: 'chk-999',
      embedding: [0.1, 0.2, 0.3],
      resultTitle: 'Leak Candidate Beta',
    })

    await expect(
      driver.getChecksum('customers:customer_person_profile', 'cust-101', 'tenant-alpha'),
    ).resolves.toBe('chk-101')

    // Query without tenantId MUST fail loudly
    await expect(
      driver.query({ vector: [0.1, 0.2, 0.3], filter: { tenantId: '' } }),
    ).rejects.toThrow()

    // Query for tenant-alpha MUST send metadata filter AND never return tenant-beta records
    const alphaHits = await driver.query({
      vector: [0.1, 0.2, 0.3],
      limit: 10,
      filter: { tenantId: 'tenant-alpha', organizationId: 'org-1' },
    })

    expect(getLastQueryFilter()).toMatchObject({
      tenantId: { $eq: 'tenant-alpha' },
      organizationId: { $eq: 'org-1' },
    })
    expect(alphaHits).toHaveLength(1)
    expect(alphaHits[0]?.recordId).toBe('cust-101')
    expect(alphaHits[0]?.resultTitle).toBe('Maria Gomez')

    await driver.delete('customers:customer_person_profile', 'cust-101', 'tenant-alpha')
    await expect(
      driver.getChecksum('customers:customer_person_profile', 'cust-101', 'tenant-alpha'),
    ).resolves.toBeNull()
  })

  it('produces 1024-d multilingual embeddings via Workers AI @cf/baai/bge-m3 with AI Gateway metadata', async () => {
    let capturedModel = ''
    let capturedGatewayMeta: Record<string, unknown> | undefined

    const aiBinding: CloudflareAiBinding = {
      async run<TOutput>(model: string, _inputs: Record<string, unknown>, options?: { gateway?: { metadata?: Record<string, unknown> } }) {
        capturedModel = model
        capturedGatewayMeta = options?.gateway?.metadata
        return { data: [[0.25, 0.5, 0.75]] } as unknown as TOutput
      },
    }

    const service = new WorkersAiEmbeddingService({
      aiBinding,
      gatewayId: 'crm-ai-gw',
      tenantId: 'tenant-alpha',
    })

    expect(service.available).toBe(true)
    const vector = await service.createEmbedding('Cliente interesado en renovacion anual')
    expect(capturedModel).toBe('@cf/baai/bge-m3')
    expect(capturedGatewayMeta).toEqual({ tenantId: 'tenant-alpha', purpose: 'embedding' })
    expect(vector).toEqual([0.25, 0.5, 0.75])
  })
})
