import {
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

export async function resolveRequestTenantD1(
  request: Request,
  env: OpenMercatoCloudflareEnv & { JWT_SECRET?: string },
): Promise<CloudflareD1Database | undefined> {
  if (!env.CRM_DB && !env.CRM_EDGE_DIRECTORY) {
    return undefined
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
