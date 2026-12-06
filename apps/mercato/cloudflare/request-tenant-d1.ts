import {
  CloudflareRuntimeError,
  EdgeDirectoryRepository,
  isCloudflareRuntimeError,
  resolveTenantD1Database,
  type CloudflareD1Database,
  type OpenMercatoCloudflareEnv,
} from '@open-mercato/cloudflare-runtime'
import {
  extractBearerOrCookieJwt,
  isValidUuid,
  readCookieMap,
  verifyEdgeStaffJwt,
} from './edge-fast-paths'

function extractRawApiKeySecret(request: Request): string | null {
  const headerKey = (request.headers.get('x-api-key') ?? '').trim()
  if (headerKey.length > 0) return headerKey
  const auth = (request.headers.get('authorization') ?? '').trim()
  const match = /^apikey\s+(\S+)$/i.exec(auth)
  return match?.[1]?.trim() ?? null
}

export function toTenantUnavailableResponse(err: unknown): Response | null {
  if (isCloudflareRuntimeError(err) && err.code === 'tenant_db_unavailable') {
    return Response.json(
      { error: 'Tenant database unavailable', code: 'tenant_db_unavailable' },
      { status: 503, headers: { 'cache-control': 'private, no-store' } },
    )
  }
  return null
}

export async function resolveRequestTenantD1(
  request: Request,
  env: OpenMercatoCloudflareEnv & { JWT_SECRET?: string },
): Promise<CloudflareD1Database | undefined> {
  if (!env.CRM_DB && !env.CRM_EDGE_DIRECTORY) {
    return undefined
  }

  const rawApiKey = extractRawApiKeySecret(request)
  if (rawApiKey) {
    if (!env.CRM_EDGE_DIRECTORY) {
      return env.CRM_DB
    }
    const prefix = rawApiKey.slice(0, 12)
    if (prefix.length < 4) {
      throw new CloudflareRuntimeError('tenant_db_unavailable', 'Invalid API key prefix')
    }
    const meta = await new EdgeDirectoryRepository(env.CRM_EDGE_DIRECTORY).lookupApiKeyPrefix(prefix)
    if (!meta || meta.isRevoked) {
      throw new CloudflareRuntimeError(
        'tenant_db_unavailable',
        'API key prefix is unknown or revoked in CRM_EDGE_DIRECTORY',
      )
    }
    const route = await resolveTenantD1Database(meta.tenantId, env)
    return route.db
  }

  const cookies = readCookieMap(request.headers.get('cookie'))
  const rawToken = extractBearerOrCookieJwt(request, cookies)
  const claims = rawToken ? await verifyEdgeStaffJwt(rawToken, env.JWT_SECRET) : null
  const selectedTenantCookie = cookies.get('om_selected_tenant')
  const candidateTenantId =
    claims?.isSuperAdminClaim && selectedTenantCookie && isValidUuid(selectedTenantCookie)
      ? selectedTenantCookie
      : claims?.tenantId ?? null
  if (!candidateTenantId && !env.CRM_DB) {
    return undefined
  }
  const route = await resolveTenantD1Database(candidateTenantId, env)
  return route.db
}
