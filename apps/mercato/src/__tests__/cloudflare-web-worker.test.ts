import fs from 'node:fs'
import path from 'node:path'
import type { CloudflareExecutionContext } from '@open-mercato/cloudflare-runtime'
import {
  cloudflareMercatoProviders,
  withMercatoWebRequestContext,
} from '../../cloudflare/providers'
import { openNextCloudflareConfig } from '../../open-next.config'

function parseJsonc(raw: string): Record<string, unknown> {
  const stripped = raw
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
  return JSON.parse(stripped) as Record<string, unknown>
}

describe('mercato-web Cloudflare Worker configuration & providers', () => {
  it('declares nodejs_compat, observability traces, smart placement, and core CRM bindings in wrangler.jsonc', () => {
    const wranglerPath = path.resolve(__dirname, '../../wrangler.jsonc')
    const parsed = parseJsonc(fs.readFileSync(wranglerPath, 'utf8'))

    expect(parsed.name).toBe('mercato-web')
    expect(parsed.compatibility_flags).toContain('nodejs_compat')
    expect(parsed.observability).toMatchObject({
      enabled: true,
      traces: { enabled: true },
    })
    expect(parsed.placement).toEqual({ mode: 'smart' })
    expect(parsed.hyperdrive).toBeUndefined()
    expect(parsed.d1_databases).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          binding: 'CRM_DB',
          database_name: 'open-mercato-d1',
        }),
      ]),
    )
    expect(openNextCloudflareConfig.incrementalCache.strategy).toBe('r2')
  })

  it('registers Cloudflare KMS, KV Cache, and Queues providers and resolves custom domains in request context', async () => {
    expect(cloudflareMercatoProviders.cacheProviders[0]?.id).toBe('open-mercato/cloudflare-kv')
    expect(cloudflareMercatoProviders.kmsDrivers[0]?.id).toBe('open-mercato/cloudflare-kms')
    expect(cloudflareMercatoProviders.queueProviders).toHaveLength(1)

    const waitUntilQueue: Promise<unknown>[] = []
    const ctx: CloudflareExecutionContext = {
      waitUntil: (promise) => {
        waitUntilQueue.push(promise)
      },
      passThroughOnException: () => undefined,
    }

    const response = await withMercatoWebRequestContext(
      new Request('https://crm.acme.com/api/customers'),
      {
        CRM_EDGE_DIRECTORY: {
          prepare: () => ({
            bind: () => ({
              first: async () => ({
                hostname: 'crm.acme.com',
                tenant_id: 'tenant-acme',
                organization_id: 'org-acme',
                status: 'active',
              }),
              run: async () => ({
                results: [],
                success: true,
                meta: { duration: 1, changes: 0, last_row_id: 0, rows_read: 0, rows_written: 0 },
              }),
              all: async () => ({
                results: [],
                success: true,
                meta: { duration: 1, changes: 0, last_row_id: 0, rows_read: 0, rows_written: 0 },
              }),
              raw: async () => [],
            }),
          }),
          batch: async () => [],
          exec: async () => ({ count: 0, duration: 0 }),
        },
      },
      ctx,
      async (resolvedMeta) => {
        return Response.json(resolvedMeta)
      },
    )

    const json = (await response.json()) as { tenantId: string; organizationId: string; hostname: string }
    expect(json).toEqual({
      hostname: 'crm.acme.com',
      tenantId: 'tenant-acme',
      organizationId: 'org-acme',
    })
  })
})
