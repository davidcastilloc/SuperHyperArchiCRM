import type { OpenMercatoCloudflareEnv } from '@open-mercato/cloudflare-runtime'
import {
  extractBearerOrCookieJwt,
  isMutatingHttpRequest,
  readCookieMap,
  verifyEdgeStaffJwt,
} from './edge-fast-paths'

const ASCII_CONTROL_CHARS_RE = /[\x00-\x1f\x7f]/
const START_PATH_RE = /^\/start(?:\/|$)/
const BACKEND_PATH_RE = /^\/backend(?:\/|$)/
const BACKEND_PROFILE_PATH_RE = /^\/backend\/profile(?:\/|$)/
const FORCE_ROTATE_GLOBAL_KEY = '_om:sec:force_rotate:global'
const FORCE_ROTATE_USER_PREFIX = '_om:sec:force_rotate:'
const AUTH_ROTATION_EXEMPT_PREFIXES = [
  '/api/auth/login',
  '/api/auth/logout',
  '/api/auth/profile',
  '/api/auth/session/refresh',
  '/api/auth/reset',
  '/api/auth/password',
]

function isRotationExemptApiPath(pathname: string): boolean {
  if (pathname.startsWith('/api/ops/')) return true
  return AUTH_ROTATION_EXEMPT_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  )
}

export function sanitizeStartRedirectTarget(
  raw: string | null | undefined,
  origin: string,
): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (trimmed.length === 0 || ASCII_CONTROL_CHARS_RE.test(raw) || ASCII_CONTROL_CHARS_RE.test(trimmed)) {
    return null
  }

  let decoded: string
  try {
    decoded = decodeURIComponent(trimmed)
  } catch {
    return null
  }
  if (ASCII_CONTROL_CHARS_RE.test(decoded)) {
    return null
  }

  for (const candidate of [trimmed, decoded]) {
    if (!candidate.startsWith('/') || candidate.startsWith('//') || candidate.startsWith('/\\')) {
      return null
    }
  }

  try {
    const base = new URL(origin)
    const resolved = new URL(trimmed, base)
    if (resolved.origin !== base.origin) return null
    if (!resolved.pathname.startsWith('/') || resolved.pathname.startsWith('//')) return null
  } catch {
    return null
  }

  return trimmed
}

export async function enforceStartAndRotationGates(params: {
  request: Request
  env: OpenMercatoCloudflareEnv & { JWT_SECRET?: string }
  url: URL
}): Promise<Response | null> {
  const { request, env, url } = params
  const method = request.method.toUpperCase()

  if ((method === 'GET' || method === 'HEAD') && START_PATH_RE.test(url.pathname)) {
    if (env.OM_ENABLE_START_PAGE !== 'true') {
      const loginUrl = new URL('/login', url.origin)
      const safeRedirect = sanitizeStartRedirectTarget(url.searchParams.get('redirect'), url.origin)
      if (safeRedirect) {
        loginUrl.searchParams.set('redirect', safeRedirect)
      }
      return new Response(null, {
        status: 302,
        headers: {
          location: loginUrl.toString(),
          'cache-control': 'private, no-store',
        },
      })
    }
  }

  if (env.OM_FORCE_CREDENTIAL_ROTATION !== 'true' || !env.CACHE_KV) {
    return null
  }

  const isBackendPage =
    BACKEND_PATH_RE.test(url.pathname) && !BACKEND_PROFILE_PATH_RE.test(url.pathname)
  const isProtectedMutatingApi =
    url.pathname.startsWith('/api/') &&
    !isRotationExemptApiPath(url.pathname) &&
    isMutatingHttpRequest(request, url.pathname)

  if (!isBackendPage && !isProtectedMutatingApi) {
    return null
  }

  const cookies = readCookieMap(request.headers.get('cookie'))
  const token = extractBearerOrCookieJwt(request, cookies)
  if (!token) return null

  const claims = await verifyEdgeStaffJwt(token, env.JWT_SECRET)
  if (!claims?.sub) return null

  const [userFlag, globalFlag] = await Promise.all([
    env.CACHE_KV.get(`${FORCE_ROTATE_USER_PREFIX}${claims.sub}`).catch(() => null),
    env.CACHE_KV.get(FORCE_ROTATE_GLOBAL_KEY).catch(() => null),
  ])
  if (userFlag !== '1' && globalFlag !== '1') {
    return null
  }

  if (isProtectedMutatingApi) {
    return Response.json(
      {
        error: 'Initial credential rotation required before mutating resources',
        code: 'credential_rotation_required',
      },
      {
        status: 403,
        headers: { 'cache-control': 'private, no-store' },
      },
    )
  }

  const loginUrl = new URL('/login', url.origin)
  loginUrl.searchParams.set('reason', 'password_rotation_required')
  return new Response(null, {
    status: 302,
    headers: {
      location: loginUrl.toString(),
      'cache-control': 'private, no-store',
    },
  })
}

export function buildPasswordRotationSql(params: {
  email: string
  passwordHash: string
  nowIso?: string
}): { readonly sql: string; readonly params: readonly [string, string, string] } {
  const email = params.email.trim()
  const passwordHash = params.passwordHash.trim()
  if (!email) {
    throw new Error('Password rotation SQL requires a non-empty target email')
  }
  if (passwordHash.length < 20) {
    throw new Error('Password rotation SQL requires a valid PHC/bcrypt password hash')
  }
  const nowIso = params.nowIso ?? new Date().toISOString()
  return {
    sql: 'UPDATE users SET password_hash = ?, updated_at = ? WHERE lower(email) = lower(?) AND deleted_at IS NULL',
    params: [passwordHash, nowIso, email] as const,
  }
}
