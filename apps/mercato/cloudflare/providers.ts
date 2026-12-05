import type { CacheProviderRegistration } from '@open-mercato/cache/provider'
import { CLOUDFLARE_KV_CACHE_PROVIDER_ID } from '@open-mercato/cache-provider-cloudflare-kv'
import {
  EdgeDirectoryRepository,
  normalizeEdgeHostname,
  runWithCloudflareContext,
  withHyperdriveOrm,
  type CloudflareExecutionContext,
  type OpenMercatoCloudflareEnv,
} from '@open-mercato/cloudflare-runtime'
import kmsPackageMetadata from '@open-mercato/kms-driver-cloudflare/package.json' with { type: 'json' }
import queuePackageMetadata from '@open-mercato/queue-provider-cloudflare/package.json' with { type: 'json' }
import { defineQueueProviderRegistration } from '@open-mercato/queue/driver'
import { runWithWorkerRequestOrm } from '@open-mercato/shared/lib/db/mikro'
import { defineKmsDriverRegistration } from '@open-mercato/shared/lib/encryption/kms-driver'

export const cloudflareCacheProviders: CacheProviderRegistration[] = [
  {
    id: CLOUDFLARE_KV_CACHE_PROVIDER_ID,
    load: () =>
      import('@open-mercato/cache-provider-cloudflare-kv').then(
        ({ provider }) => provider as Awaited<ReturnType<CacheProviderRegistration['load']>>,
      ),
    settings: () => ({
      bindingName: process.env.OM_CF_CACHE_KV_BINDING ?? 'CACHE_KV',
      tagDoBindingName: process.env.OM_CF_CACHE_TAG_DO_BINDING ?? 'TENANT_CACHE_TAGS',
    }),
  },
]

export const cloudflareKmsDrivers = [
  defineKmsDriverRegistration({
    packageMetadata: kmsPackageMetadata,
    load: () => import('@open-mercato/kms-driver-cloudflare').then(({ kmsDriver }) => kmsDriver),
    settings: () => ({
      keyPrefix: process.env.OM_CF_KMS_KEY_PREFIX ?? 'om:kms:dek',
      cacheTtlMs: process.env.OM_CF_KMS_CACHE_TTL_MS,
    }),
  }),
]

export const cloudflareQueueProviders = [
  defineQueueProviderRegistration({
    packageMetadata: queuePackageMetadata,
    load: () =>
      import('@open-mercato/queue-provider-cloudflare').then(({ queueDriver }) => queueDriver),
  }),
]

export const cloudflareMercatoProviders = Object.freeze({
  cacheProviders: cloudflareCacheProviders,
  kmsDrivers: cloudflareKmsDrivers,
  queueProviders: cloudflareQueueProviders,
})

export interface ResolvedWebRequestTenantMeta {
  readonly hostname: string
  readonly tenantId: string | null
  readonly organizationId: string | null
}

export async function withMercatoWebRequestContext<TResponse>(
  request: Request,
  env: OpenMercatoCloudflareEnv,
  ctx: CloudflareExecutionContext,
  handler: (meta: ResolvedWebRequestTenantMeta) => Promise<TResponse>,
): Promise<TResponse> {
  const url = new URL(request.url)
  const hostname = normalizeEdgeHostname(request.headers.get('host') ?? url.hostname)
  let tenantId: string | null = null
  let organizationId: string | null = null

  if (env.CRM_EDGE_DIRECTORY && hostname) {
    const directory = new EdgeDirectoryRepository(env.CRM_EDGE_DIRECTORY)
    const resolvedRoute = await directory.resolveTenantByHostname(hostname)
    if (resolvedRoute) {
      tenantId = resolvedRoute.tenantId
      organizationId = resolvedRoute.organizationId
    }
  }

  const metadata: ResolvedWebRequestTenantMeta = {
    hostname,
    tenantId,
    organizationId,
  }

  return runWithCloudflareContext(
    {
      env,
      ctx,
      metadata: {
        hostname,
        tenantId,
        organizationId,
        requestId: request.headers.get('cf-ray') ?? undefined,
      },
    },
    async () => {
      if (env.HYPERDRIVE) {
        return withHyperdriveOrm(runWithWorkerRequestOrm, () => handler(metadata))
      }
      return handler(metadata)
    },
  )
}
