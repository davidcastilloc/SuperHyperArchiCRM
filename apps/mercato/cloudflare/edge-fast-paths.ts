import type {
  CloudflareD1Database,
  CloudflareD1PreparedStatement,
  CloudflareExecutionContext,
  CloudflareKvNamespace,
  OpenMercatoCloudflareEnv,
} from '@open-mercato/cloudflare-runtime'

export type EdgeFastPathEnv = OpenMercatoCloudflareEnv & {
  JWT_SECRET?: string
  TENANT_DATA_ENCRYPTION?: string
  APP_URL?: string
}

export type EdgeFastPathResult = {
  response: Response
  slice: 'mercato-edge' | 'edge-cache' | 'edge-sse'
}

export interface VerifiedJwtClaims {
  readonly sub: string
  readonly sid: string | null
  readonly tenantId: string | null
  readonly orgId: string | null
  readonly email: string | null
  readonly roles: string[]
  readonly isSuperAdminClaim: boolean
  readonly aud: string | null
  readonly iss: string | null
  readonly exp: number | null
  readonly iat: number | null
}

interface OrganizationRow {
  id: string
  tenant_id: string
  name: string
  is_active: number | boolean
  parent_id: string | null
  depth: number
  ancestor_ids: string | string[] | null
  descendant_ids: string | string[] | null
}

interface TenantRow {
  id: string
  name: string
  is_active: number | boolean
}

interface ResolvedEdgePrincipal {
  sub: string
  sid: string | null
  email: string | null
  userName: string | null
  homeTenantId: string | null
  homeOrgId: string | null
  effectiveTenantId: string | null
  effectiveOrgId: string | null
  rawSelectedOrgCookie: string | null
  rawSelectedTenantCookie: string | null
  roles: string[]
  roleIds: string[]
  isSuperAdmin: boolean
  features: string[]
  allowedOrgIds: string[] | null
  filterOrgIds: string[] | null
  selectionRejected: boolean
  tenants: Array<{ id: string; name: string; isActive: boolean }>
  organizations: OrganizationRow[]
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ALL_ORGS_SENTINEL = '__all__'
const EPOCH_COOKIE_NAME = 'om_edge_epoch'
const TENANT_COOKIE_NAME = 'om_selected_tenant'
const ORG_COOKIE_NAME = 'om_selected_org'
const PRINCIPAL_CACHE_TTL_MS = 60_000
const AI_METADATA_CACHE_TTL_MS = 600_000
const METADATA_CACHE_TTL_MS = 600_000
const AUTH_HTML_SHELL_CACHE_TTL_MS = 180_000
const PUBLIC_HTML_CACHE_TTL_SEC = 300
const KV_EPOCH_SYNC_INTERVAL_MS = 5_000
const SSE_HEARTBEAT_MS = 25_000
const SSE_MAX_AGE_MS = 55_000

const PUBLIC_SHELL_PATHS = new Set(['/start', '/login', '/privacy', '/reset', '/terms'])
const AUTH_HTML_SHELL_PATHS = new Set([
  '/backend',
  '/backend/customers/deals',
  '/backend/customers/deals/pipeline',
])

function resolveLocaleCacheSegment(request: Request, cookies: Map<string, string>): string {
  const explicit =
    cookies.get('NEXT_LOCALE') ?? cookies.get('om_locale') ?? cookies.get('locale')
  if (explicit && explicit.trim().length > 0) return explicit.trim().toLowerCase()
  const accept = (request.headers.get('accept-language') ?? '').trim().toLowerCase()
  const primary = accept.split(',')[0]?.split(';')[0]?.split('-')[0]?.trim()
  return primary && primary.length >= 2 ? primary.slice(0, 5) : 'default'
}

const STATIC_DASHBOARD_WIDGET_CATALOG = [
  {
    id: 'customers.dashboard.todos',
    key: 'customers:customer-todos:widget',
    moduleId: 'customers',
    title: 'Customer Todos',
    description: 'Review the latest tasks linked to customers and jump directly to their records.',
    features: ['dashboards.view', 'customers.widgets.todos'],
    defaultSize: 'md',
    defaultEnabled: true,
    defaultSettings: { pageSize: 5 },
    icon: 'check-square',
    supportsRefresh: true,
  },
  {
    id: 'customers.dashboard.newCustomers',
    key: 'customers:new-customers:widget',
    moduleId: 'customers',
    title: 'New Customers',
    description: 'Track the most recently added customers to follow up quickly.',
    features: ['dashboards.view', 'customers.widgets.new-customers'],
    defaultSize: 'sm',
    defaultEnabled: true,
    defaultSettings: { pageSize: 5, kind: 'all' },
    icon: 'user-plus',
    supportsRefresh: true,
  },
  {
    id: 'customers.dashboard.newDeals',
    key: 'customers:new-deals:widget',
    moduleId: 'customers',
    title: 'New Deals',
    description: 'Track the most recently created customer deals to follow up quickly.',
    features: ['dashboards.view', 'customers.widgets.new-deals'],
    defaultSize: 'sm',
    defaultEnabled: true,
    defaultSettings: { pageSize: 5 },
    icon: 'handshake',
    supportsRefresh: true,
  },
  {
    id: 'customers.dashboard.nextInteractions',
    key: 'customers:next-interactions:widget',
    moduleId: 'customers',
    title: 'Next Customer Interactions',
    description: 'See the customers with the next interactions scheduled to stay proactive.',
    features: ['dashboards.view', 'customers.widgets.next-interactions'],
    defaultSize: 'md',
    defaultEnabled: true,
    defaultSettings: { pageSize: 5, includePast: false },
    icon: 'calendar',
    supportsRefresh: true,
  },
  {
    id: 'dashboards.analytics.newCustomersKpi',
    key: 'dashboards:new-customers-kpi:widget',
    moduleId: 'dashboards',
    title: 'Customer Growth',
    description: 'New customer count with period comparison',
    features: ['analytics.view', 'customers.people.view'],
    defaultSize: 'sm',
    defaultEnabled: false,
    defaultSettings: { dateRange: 'this_month', showComparison: true },
    icon: 'user-plus',
    supportsRefresh: true,
  },
  {
    id: 'dashboards.analytics.pipelineSummary',
    key: 'dashboards:pipeline-summary:widget',
    moduleId: 'dashboards',
    title: 'Pipeline Summary',
    description: 'Deal value by pipeline stage',
    features: ['analytics.view', 'customers.deals.view'],
    defaultSize: 'md',
    defaultEnabled: false,
    defaultSettings: { dateRange: 'this_month', statusScope: 'open' },
    icon: 'git-branch',
    supportsRefresh: true,
  },
] as const

// Memoized Web Crypto HMAC keys per base JWT_SECRET
const hmacKeyCache = new Map<
  string,
  Promise<{ derivedKey: CryptoKey; rawKey: CryptoKey }>
>()

// Per-tenant mutation epoch state
const tenantEpochState = new Map<string, { epoch: number; lastKvCheckMs: number }>()
let globalFallbackEpoch = 1

// Short-lived in-memory caches (bounded to prevent memory leaks)
interface CachedEntry<T> {
  value: T
  expiresAtMs: number
  tenantKey: string
  epoch: number
}

const principalMemoCache = new Map<string, CachedEntry<ResolvedEdgePrincipal | null>>()
const inflightPrincipalMap = new Map<string, Promise<ResolvedEdgePrincipal | null>>()

interface CachedHttpPayload {
  status: number
  contentType: string
  bodyText: string
  cacheControl: string
  expiresAtMs: number
  tenantKey: string
  epoch: number
}

const edgeResponseMemoryCache = new Map<string, CachedHttpPayload>()
const publicHtmlMemoryCache = new Map<string, { bodyText: string; contentType: string; expiresAtMs: number }>()

function pruneMapIfNeeded<K, V>(map: Map<K, V>, maxEntries = 400): void {
  if (map.size <= maxEntries) return
  let removed = 0
  const target = Math.floor(maxEntries / 4)
  for (const key of map.keys()) {
    map.delete(key)
    removed += 1
    if (removed >= target) break
  }
}

export function resetEdgeFastPathCachesForTests(): void {
  hmacKeyCache.clear()
  tenantEpochState.clear()
  principalMemoCache.clear()
  inflightPrincipalMap.clear()
  edgeResponseMemoryCache.clear()
  publicHtmlMemoryCache.clear()
  globalFallbackEpoch = 1
}

function isValidUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value.trim())
}

function normalizeId(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

function decodeBase64UrlBytes(segment: string): Uint8Array | null {
  try {
    const normalized = segment.replace(/-/g, '+').replace(/_/g, '/')
    const padLen = (4 - (normalized.length % 4)) % 4
    const padded = normalized + '='.repeat(padLen)
    if (typeof atob === 'function') {
      const bin = atob(padded)
      const out = new Uint8Array(bin.length)
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
      return out
    }
    return new Uint8Array(Buffer.from(padded, 'base64'))
  } catch {
    return null
  }
}

function bytesToHex(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i++) {
    out += (bytes[i] ?? 0).toString(16).padStart(2, '0')
  }
  return out
}

async function getHmacKeys(secret: string): Promise<{ derivedKey: CryptoKey; rawKey: CryptoKey }> {
  const existing = hmacKeyCache.get(secret)
  if (existing) return existing
  const promise = (async () => {
    const enc = new TextEncoder()
    const rawKey = await crypto.subtle.importKey(
      'raw',
      enc.encode(secret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign', 'verify'],
    )
    const derivedBytes = new Uint8Array(
      await crypto.subtle.sign('HMAC', rawKey, enc.encode('open-mercato:jwt:v1:staff')),
    )
    const derivedHex = bytesToHex(derivedBytes)
    const derivedKey = await crypto.subtle.importKey(
      'raw',
      enc.encode(derivedHex),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['verify'],
    )
    return { derivedKey, rawKey }
  })()
  hmacKeyCache.set(secret, promise)
  return promise
}

function readCookieMap(cookieHeader: string | null): Map<string, string> {
  const out = new Map<string, string>()
  if (!cookieHeader) return out
  const parts = cookieHeader.split(';')
  for (const part of parts) {
    const eqIdx = part.indexOf('=')
    if (eqIdx <= 0) continue
    const k = part.slice(0, eqIdx).trim()
    const rawVal = part.slice(eqIdx + 1).trim()
    if (!k) continue
    try {
      out.set(k, decodeURIComponent(rawVal))
    } catch {
      out.set(k, rawVal)
    }
  }
  return out
}

export function hasApiKeyHeader(request: Request): boolean {
  if ((request.headers.get('x-api-key') ?? '').trim().length > 0) return true
  const auth = (request.headers.get('authorization') ?? '').trim()
  return /^apikey\s+\S+/i.test(auth)
}

function extractBearerOrCookieJwt(request: Request, cookies: Map<string, string>): string | null {
  const authHeader = (request.headers.get('authorization') ?? '').trim()
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    const token = authHeader.slice(7).trim()
    if (token.length > 0) return token
  }
  const cookieToken = cookies.get('auth_token')
  return cookieToken && cookieToken.trim().length > 0 ? cookieToken.trim() : null
}

export async function verifyEdgeStaffJwt(
  token: string,
  jwtSecret: string | undefined,
): Promise<VerifiedJwtClaims | null> {
  if (!jwtSecret || jwtSecret.trim().length === 0) return null
  const parts = token.split('.')
  if (parts.length !== 3) return null
  const [headerB64, payloadB64, sigB64] = parts as [string, string, string]

  const sigBytes = decodeBase64UrlBytes(sigB64)
  const payloadBytes = decodeBase64UrlBytes(payloadB64)
  const headerBytes = decodeBase64UrlBytes(headerB64)
  if (!sigBytes || !payloadBytes || !headerBytes) return null

  try {
    const headerObj = JSON.parse(new TextDecoder().decode(headerBytes)) as Record<string, unknown>
    if (headerObj.alg !== 'HS256') return null
  } catch {
    return null
  }

  const signingInput = new TextEncoder().encode(`${headerB64}.${payloadB64}`)
  const { derivedKey, rawKey } = await getHmacKeys(jwtSecret)

  const sigBuf = sigBytes.buffer.slice(
    sigBytes.byteOffset,
    sigBytes.byteOffset + sigBytes.byteLength,
  ) as ArrayBuffer
  const dataBuf = signingInput.buffer.slice(
    signingInput.byteOffset,
    signingInput.byteOffset + signingInput.byteLength,
  ) as ArrayBuffer

  const verifiedDerived = await crypto.subtle.verify('HMAC', derivedKey, sigBuf, dataBuf)
  const verifiedRaw = verifiedDerived
    ? false
    : await crypto.subtle.verify('HMAC', rawKey, sigBuf, dataBuf)

  if (!verifiedDerived && !verifiedRaw) return null

  let payload: Record<string, unknown>
  try {
    payload = JSON.parse(new TextDecoder().decode(payloadBytes)) as Record<string, unknown>
  } catch {
    return null
  }

  if (payload.type === 'customer') return null
  if (payload.mfa_pending === true && payload.mfa_verified !== true) return null

  const sub = normalizeId(payload.sub)
  if (!sub || !isValidUuid(sub)) return null

  const nowSec = Math.floor(Date.now() / 1000)
  const exp = typeof payload.exp === 'number' && Number.isFinite(payload.exp) ? payload.exp : null
  if (exp !== null && nowSec > exp) return null

  if (verifiedDerived) {
    if (payload.aud !== undefined && payload.aud !== 'staff') return null
    if (payload.iss !== undefined && payload.iss !== 'open-mercato') return null
  }

  const roles = Array.isArray(payload.roles)
    ? payload.roles.filter((r): r is string => typeof r === 'string' && r.trim().length > 0)
    : []
  const isSuperAdminClaim =
    payload.isSuperAdmin === true ||
    roles.some((r) => r.trim().toLowerCase() === 'superadmin')

  return {
    sub,
    sid: isValidUuid(payload.sid) ? payload.sid.trim() : null,
    tenantId: isValidUuid(payload.tenantId) ? payload.tenantId.trim() : null,
    orgId: isValidUuid(payload.orgId) ? payload.orgId.trim() : null,
    email: typeof payload.email === 'string' && payload.email.trim().length > 0 ? payload.email.trim() : null,
    roles,
    isSuperAdminClaim,
    aud: typeof payload.aud === 'string' ? payload.aud : null,
    iss: typeof payload.iss === 'string' ? payload.iss : null,
    exp,
    iat: typeof payload.iat === 'number' && Number.isFinite(payload.iat) ? payload.iat : null,
  }
}

function parseJsonStringArray(raw: unknown): string[] | null {
  if (raw == null) return null
  if (Array.isArray(raw)) {
    return raw.filter((v): v is string => typeof v === 'string')
  }
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed) return []
  if (trimmed === '[*]') return ['*']
  try {
    const parsed = JSON.parse(trimmed)
    if (Array.isArray(parsed)) {
      return parsed.filter((v): v is string => typeof v === 'string')
    }
  } catch {
    // Fallback for unquoted array seeds like [a,b]
    if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
      const inner = trimmed.slice(1, -1).trim()
      if (!inner) return []
      return inner.split(',').map((s) => s.trim().replace(/^["']|["']$/g, '')).filter(Boolean)
    }
  }
  return null
}

function parseJsonUnknown<T = unknown>(raw: unknown, fallback: T): T {
  if (raw == null) return fallback
  if (typeof raw === 'object') return raw as T
  if (typeof raw !== 'string') return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

function looksEncrypted(value: unknown): boolean {
  if (typeof value !== 'string' || value.length < 24) return false
  return (
    value.startsWith('enc:v1:') ||
    value.startsWith('om:enc:') ||
    value.startsWith('v1:gcm:') ||
    /^[A-Za-z0-9+/=_-]{16,}:[A-Za-z0-9+/=_-]{16,}:[A-Za-z0-9+/=_-]{16,}:v\d+$/.test(value)
  )
}

export function matchSingleFeature(grantedFeatures: readonly string[], required: string): boolean {
  if (!required) return true
  for (const grant of grantedFeatures) {
    if (grant === '*' || grant === required) return true
    if (grant.endsWith('.*')) {
      const prefix = grant.slice(0, -1) // keeps trailing dot: "customers."
      if (required.startsWith(prefix) || required === grant.slice(0, -2)) {
        return true
      }
    }
  }
  return false
}

export function hasAllFeatures(
  grantedFeatures: readonly string[],
  requiredFeatures: readonly string[],
  isSuperAdmin: boolean,
): boolean {
  if (isSuperAdmin) return true
  for (const req of requiredFeatures) {
    if (!matchSingleFeature(grantedFeatures, req)) return false
  }
  return true
}

function toIsoTimestamp(value: unknown): string {
  if (value instanceof Date) return value.toISOString()
  if (typeof value === 'number' && Number.isFinite(value)) {
    // Handle seconds vs milliseconds
    const ms = value < 10_000_000_000 ? value * 1000 : value
    return new Date(ms).toISOString()
  }
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (/^\d+$/.test(trimmed)) {
      const num = Number(trimmed)
      const ms = num < 10_000_000_000 ? num * 1000 : num
      return new Date(ms).toISOString()
    }
    const parsed = Date.parse(trimmed)
    if (!Number.isNaN(parsed)) return new Date(parsed).toISOString()
    return trimmed
  }
  return new Date().toISOString()
}

function toOptionalIsoTimestamp(value: unknown): string | null {
  if (value == null || value === '') return null
  return toIsoTimestamp(value)
}

function toEpochMs(value: unknown): number | null {
  if (value == null || value === '') return null
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value < 10_000_000_000 ? value * 1000 : value
  }
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (/^\d+$/.test(trimmed)) {
      const num = Number(trimmed)
      return num < 10_000_000_000 ? num * 1000 : num
    }
    const parsed = Date.parse(trimmed)
    return Number.isNaN(parsed) ? null : parsed
  }
  return null
}

async function resolveTenantEpoch(
  tenantId: string | null,
  cookies: Map<string, string>,
  kv: CloudflareKvNamespace | undefined,
): Promise<number> {
  const key = tenantId && isValidUuid(tenantId) ? tenantId.toLowerCase() : '__global__'
  const cookieRaw = cookies.get(EPOCH_COOKIE_NAME)
  const cookieEpoch = cookieRaw && /^\d+$/.test(cookieRaw) ? Number(cookieRaw) : 0

  const now = Date.now()
  let entry = tenantEpochState.get(key)
  if (!entry) {
    entry = { epoch: Math.max(globalFallbackEpoch, cookieEpoch, 1), lastKvCheckMs: 0 }
    tenantEpochState.set(key, entry)
  }

  if (cookieEpoch > entry.epoch) {
    entry.epoch = cookieEpoch
  }
  if (globalFallbackEpoch > entry.epoch) {
    entry.epoch = globalFallbackEpoch
  }

  if (kv && now - entry.lastKvCheckMs > KV_EPOCH_SYNC_INTERVAL_MS) {
    entry.lastKvCheckMs = now
    try {
      const kvVal = await kv.get(`_om:epoch:v1:${key}`)
      if (kvVal && /^\d+$/.test(kvVal)) {
        const parsedKv = Number(kvVal)
        if (parsedKv > entry.epoch) {
          entry.epoch = parsedKv
        }
      }
    } catch {
      // Ignore KV read errors
    }
  }

  return entry.epoch
}

export function isReadOnlyPostPathname(pathname: string): boolean {
  return (
    pathname === '/api/auth/feature-check' ||
    pathname === '/api/auth/login' ||
    pathname === '/api/auth/logout' ||
    pathname === '/api/auth/session/refresh' ||
    pathname === '/api/ops/collect' ||
    pathname === '/api/ops/feedback' ||
    pathname === '/api/ops/issues/resolve'
  )
}

export function isMutatingHttpRequest(request: Request, pathname: string): boolean {
  const method = request.method.toUpperCase()
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return false
  if (method === 'POST' && isReadOnlyPostPathname(pathname)) return false
  return method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE'
}

export async function bumpTenantMutationEpoch(params: {
  request: Request
  env: EdgeFastPathEnv
  ctx: CloudflareExecutionContext
  response: Response
}): Promise<Response> {
  const url = new URL(params.request.url)
  if (!isMutatingHttpRequest(params.request, url.pathname)) {
    return params.response
  }

  const cookies = readCookieMap(params.request.headers.get('cookie'))
  const jwtToken = extractBearerOrCookieJwt(params.request, cookies)
  const claims = jwtToken ? await verifyEdgeStaffJwt(jwtToken, params.env.JWT_SECRET) : null

  const nextEpoch = Date.now()
  globalFallbackEpoch = Math.max(globalFallbackEpoch + 1, nextEpoch)

  const candidateTenants = new Set<string>(['__global__'])
  if (claims?.tenantId) candidateTenants.add(claims.tenantId.toLowerCase())
  const cookieTenant = cookies.get(TENANT_COOKIE_NAME)
  if (cookieTenant && isValidUuid(cookieTenant)) {
    candidateTenants.add(cookieTenant.trim().toLowerCase())
  }

  for (const tKey of candidateTenants) {
    tenantEpochState.set(tKey, { epoch: globalFallbackEpoch, lastKvCheckMs: nextEpoch })
    if (params.env.CACHE_KV) {
      const kv = params.env.CACHE_KV
      params.ctx.waitUntil(
        kv.put(`_om:epoch:v1:${tKey}`, String(globalFallbackEpoch), { expirationTtl: 3600 }).catch(() => {}),
      )
    }
  }

  // Evict in-memory caches immediately for affected tenants
  for (const [k, v] of principalMemoCache.entries()) {
    if (candidateTenants.has(v.tenantKey) || candidateTenants.has('__global__')) {
      principalMemoCache.delete(k)
    }
  }
  for (const [k, v] of edgeResponseMemoryCache.entries()) {
    if (candidateTenants.has(v.tenantKey) || candidateTenants.has('__global__')) {
      edgeResponseMemoryCache.delete(k)
    }
  }

  // Do not touch Set-Cookie on /api/auth/* routes so login/logout/refresh cookies remain pristine
  if (url.pathname.startsWith('/api/auth/')) {
    return params.response
  }

  const headers = new Headers(params.response.headers)
  headers.append(
    'Set-Cookie',
    `${EPOCH_COOKIE_NAME}=${globalFallbackEpoch}; Path=/; Max-Age=300; SameSite=Lax`,
  )
  headers.set('X-OM-Tenant-Epoch', String(globalFallbackEpoch))
  return new Response(params.response.body, {
    status: params.response.status,
    statusText: params.response.statusText,
    headers,
  })
}

interface HierarchyNode {
  id: string
  name: string
  parentId: string | null
  depth: number
  ancestorIds: string[]
  descendantIds: string[]
  childIds: string[]
}

function buildHierarchyFromOrgRows(rows: OrganizationRow[]): {
  ordered: HierarchyNode[]
  map: Map<string, HierarchyNode>
} {
  const byId = new Map<string, OrganizationRow>()
  for (const r of rows) byId.set(r.id, r)

  const childrenMap = new Map<string | null, OrganizationRow[]>()
  for (const r of rows) {
    const p = r.parent_id && byId.has(r.parent_id) ? r.parent_id : null
    const list = childrenMap.get(p) ?? []
    list.push(r)
    childrenMap.set(p, list)
  }
  for (const list of childrenMap.values()) {
    list.sort((a, b) => a.name.localeCompare(b.name))
  }

  const ordered: HierarchyNode[] = []
  const map = new Map<string, HierarchyNode>()
  const visited = new Set<string>()

  const visit = (row: OrganizationRow, ancestors: string[]): string[] => {
    if (visited.has(row.id)) return []
    visited.add(row.id)
    const node: HierarchyNode = {
      id: row.id,
      name: row.name,
      parentId: ancestors.length > 0 ? (ancestors[ancestors.length - 1] ?? null) : null,
      depth: ancestors.length,
      ancestorIds: [...ancestors],
      descendantIds: [],
      childIds: [],
    }
    ordered.push(node)
    map.set(row.id, node)

    const kids = childrenMap.get(row.id) ?? []
    const allDesc: string[] = []
    for (const kid of kids) {
      node.childIds.push(kid.id)
      allDesc.push(kid.id)
      const sub = visit(kid, [...ancestors, row.id])
      for (const s of sub) allDesc.push(s)
    }
    node.descendantIds = Array.from(new Set(allDesc))
    return node.descendantIds
  }

  for (const root of childrenMap.get(null) ?? []) {
    visit(root, [])
  }
  for (const r of rows) {
    if (!visited.has(r.id)) visit(r, [])
  }

  return { ordered, map }
}

async function resolveEdgePrincipal(params: {
  request: Request
  env: EdgeFastPathEnv
  cookies: Map<string, string>
  tenantOverride?: string | null
  orgOverride?: string | null
}): Promise<{ principal: ResolvedEdgePrincipal | null; epoch: number } | 'unsupported'> {
  if (params.env.TENANT_DATA_ENCRYPTION === 'true') return 'unsupported'
  if (hasApiKeyHeader(params.request)) return 'unsupported'
  const d1 = params.env.CRM_DB
  if (!d1 || !params.env.JWT_SECRET) return 'unsupported'

  const rawToken = extractBearerOrCookieJwt(params.request, params.cookies)
  if (!rawToken) {
    return { principal: null, epoch: globalFallbackEpoch }
  }

  const claims = await verifyEdgeStaffJwt(rawToken, params.env.JWT_SECRET)
  if (!claims) {
    return { principal: null, epoch: globalFallbackEpoch }
  }

  const rawSelectedOrgCookie = params.cookies.has(ORG_COOKIE_NAME)
    ? (params.cookies.get(ORG_COOKIE_NAME) ?? '')
    : null
  const rawSelectedTenantCookie = params.cookies.has(TENANT_COOKIE_NAME)
    ? (params.cookies.get(TENANT_COOKIE_NAME) ?? '')
    : null

  const epochHintTenant =
    normalizeId(params.tenantOverride) ??
    (rawSelectedTenantCookie && isValidUuid(rawSelectedTenantCookie) ? rawSelectedTenantCookie : null) ??
    claims.tenantId

  // Fast local epoch read if synced within KV_EPOCH_SYNC_INTERVAL_MS; otherwise sync concurrently with D1 batch
  const tenantStateKey =
    epochHintTenant && isValidUuid(epochHintTenant) ? epochHintTenant.toLowerCase() : '__global__'
  const existingEpochEntry = tenantEpochState.get(tenantStateKey)
  const needsKvEpochSync =
    Boolean(params.env.CACHE_KV) &&
    (!existingEpochEntry || Date.now() - existingEpochEntry.lastKvCheckMs > KV_EPOCH_SYNC_INTERVAL_MS)

  const epoch = needsKvEpochSync
    ? await resolveTenantEpoch(epochHintTenant, params.cookies, undefined)
    : await resolveTenantEpoch(epochHintTenant, params.cookies, params.env.CACHE_KV)

  const memoKey = [
    claims.sub,
    claims.sid ?? 'nosid',
    rawSelectedTenantCookie ?? 'notenantcookie',
    rawSelectedOrgCookie ?? 'noorgcookie',
    params.tenantOverride ?? 'notenantparam',
    params.orgOverride ?? 'noorgparam',
    String(epoch),
  ].join('|')

  const now = Date.now()
  const cached = principalMemoCache.get(memoKey)
  if (!needsKvEpochSync && cached && cached.expiresAtMs > now && cached.epoch === epoch) {
    return { principal: cached.value, epoch }
  }

  const inflight = inflightPrincipalMap.get(memoKey)
  if (inflight) {
    const resolved = await inflight
    return { principal: resolved, epoch }
  }

  const loadPromise = (async (): Promise<ResolvedEdgePrincipal | null> => {
    const requestedTenantCandidate =
      normalizeId(params.tenantOverride) ??
      (rawSelectedTenantCookie && rawSelectedTenantCookie.trim().length > 0
        ? rawSelectedTenantCookie.trim()
        : null)
    const prelimTenant =
      (claims.isSuperAdminClaim && requestedTenantCandidate ? requestedTenantCandidate : null) ??
      claims.tenantId ??
      requestedTenantCandidate ??
      ''

    // Single parallel round-trip: KV epoch check + all 5-6 D1 auth/ACL/org statements in ONE D1.batch
    const stmts: CloudflareD1PreparedStatement[] = [
      d1
        .prepare(
          `SELECT id, tenant_id, organization_id, email, name, is_confirmed
           FROM users WHERE id = ? AND deleted_at IS NULL LIMIT 1`,
        )
        .bind(claims.sub),
      d1.prepare(`SELECT id, name, is_active FROM tenants WHERE deleted_at IS NULL ORDER BY name ASC`),
      d1
        .prepare(
          `SELECT r.id AS role_id, r.name AS role_name, ra.tenant_id AS acl_tenant_id,
                  ra.is_super_admin, ra.features_json, ra.organizations_json
           FROM user_roles ur
           INNER JOIN roles r ON r.id = ur.role_id AND r.deleted_at IS NULL
           LEFT JOIN role_acls ra ON ra.role_id = r.id AND ra.deleted_at IS NULL
           WHERE ur.user_id = ? AND ur.deleted_at IS NULL`,
        )
        .bind(claims.sub),
      d1
        .prepare(
          `SELECT tenant_id, is_super_admin, features_json, organizations_json
           FROM user_acls WHERE user_id = ? AND deleted_at IS NULL`,
        )
        .bind(claims.sub),
      d1
        .prepare(
          `SELECT id, tenant_id, name, is_active, parent_id, depth, ancestor_ids, descendant_ids
           FROM organizations WHERE tenant_id = ? AND deleted_at IS NULL ORDER BY name ASC`,
        )
        .bind(prelimTenant),
    ]
    if (claims.sid) {
      stmts.push(
        d1
          .prepare(
            `SELECT id, user_id, expires_at, sso_provenance
             FROM sessions WHERE id = ? AND user_id = ? AND deleted_at IS NULL LIMIT 1`,
          )
          .bind(claims.sid, claims.sub),
      )
    }

    const [batchAll] = await Promise.all([
      d1.batch<Record<string, unknown>>(stmts),
      needsKvEpochSync
        ? resolveTenantEpoch(epochHintTenant, params.cookies, params.env.CACHE_KV)
        : Promise.resolve(epoch),
    ])

    const userRow = batchAll[0]?.results?.[0]
    if (!userRow) return null
    if (userRow.is_confirmed === 0 || userRow.is_confirmed === false) return null
    if (looksEncrypted(userRow.email) || looksEncrypted(userRow.name)) {
      throw new Error('ENCRYPTED_USER_FIELDS')
    }

    if (claims.sid) {
      const sessRow = batchAll[5]?.results?.[0]
      if (!sessRow) return null
      if (sessRow.sso_provenance != null) {
        throw new Error('SSO_SESSION_REQUIRES_UPSTREAM')
      }
      const expMs = toEpochMs(sessRow.expires_at)
      if (expMs !== null && expMs < Date.now()) return null
    }

    const homeTenantId = normalizeId(userRow.tenant_id)
    const homeOrgId = normalizeId(userRow.organization_id)
    if (claims.tenantId && homeTenantId && claims.tenantId !== homeTenantId && !claims.isSuperAdminClaim) {
      return null
    }

    const tenantRows = (batchAll[1]?.results ?? []) as unknown as TenantRow[]
    const activeTenantIds = new Set(
      tenantRows
        .filter((t) => t.is_active !== 0 && t.is_active !== false)
        .map((t) => String(t.id)),
    )
    if (homeTenantId && tenantRows.length > 0 && !activeTenantIds.has(homeTenantId)) {
      return null
    }

    const aclLookupTenant = homeTenantId ?? claims.tenantId ?? requestedTenantCandidate
    if (!aclLookupTenant) return null

    const roleJoinRows = batchAll[2]?.results ?? []
    const userAclRows = batchAll[3]?.results ?? []
    let orgRows = (batchAll[4]?.results ?? []) as unknown as OrganizationRow[]

    const roleIds = Array.from(
      new Set(
        roleJoinRows
          .map((r) => normalizeId(r.role_id))
          .filter((v): v is string => Boolean(v)),
      ),
    )
    const roleNames = Array.from(
      new Set(
        roleJoinRows
          .map((r) => normalizeId(r.role_name))
          .filter((v): v is string => Boolean(v)),
      ),
    )

    // Determine canonical global SuperAdmin status on home tenant
    let isSuperAdmin = false
    for (const ua of userAclRows) {
      if (ua.tenant_id === homeTenantId && (ua.is_super_admin === 1 || ua.is_super_admin === true)) {
        const orgs = parseJsonStringArray(ua.organizations_json)
        if (!orgs || orgs.length === 0 || orgs.includes(ALL_ORGS_SENTINEL)) {
          isSuperAdmin = true
        }
      }
    }
    if (!isSuperAdmin) {
      for (const rj of roleJoinRows) {
        if (rj.acl_tenant_id === homeTenantId && (rj.is_super_admin === 1 || rj.is_super_admin === true)) {
          const orgs = parseJsonStringArray(rj.organizations_json)
          if (!orgs || orgs.length === 0 || orgs.includes(ALL_ORGS_SENTINEL)) {
            isSuperAdmin = true
          }
        }
      }
    }

    const tenantsFormatted = isSuperAdmin
      ? tenantRows.map((t) => ({
          id: String(t.id),
          name: typeof t.name === 'string' && t.name.length > 0 ? t.name : String(t.id),
          isActive: t.is_active !== 0 && t.is_active !== false,
        }))
      : []

    let effectiveTenantId: string | null = homeTenantId
    if (isSuperAdmin) {
      const candidate = requestedTenantCandidate ?? homeTenantId ?? (tenantsFormatted[0]?.id ?? null)
      if (
        candidate &&
        tenantsFormatted.length > 0 &&
        !tenantsFormatted.some((t) => t.id === candidate) &&
        !params.tenantOverride
      ) {
        effectiveTenantId = tenantsFormatted[0]?.id ?? candidate
      } else {
        effectiveTenantId = candidate
      }
    }

    if (effectiveTenantId && effectiveTenantId !== prelimTenant) {
      const altOrgs = await d1
        .prepare(
          `SELECT id, tenant_id, name, is_active, parent_id, depth, ancestor_ids, descendant_ids
           FROM organizations WHERE tenant_id = ? AND deleted_at IS NULL ORDER BY name ASC`,
        )
        .bind(effectiveTenantId)
        .all<OrganizationRow>()
      orgRows = altOrgs.results
    }

    // Resolve effective features and allowed organizations for effectiveTenantId
    const featureSet = new Set<string>()
    let unrestrictedOrgs = isSuperAdmin
    const allowedSeedOrgIds = new Set<string>()

    const matchingUserAcl = userAclRows.find((ua) => ua.tenant_id === effectiveTenantId)
    if (matchingUserAcl) {
      const uaOrgs = parseJsonStringArray(matchingUserAcl.organizations_json)
      const uaFeats = parseJsonStringArray(matchingUserAcl.features_json) ?? []
      if (!uaOrgs || uaOrgs.includes(ALL_ORGS_SENTINEL)) {
        unrestrictedOrgs = true
      } else {
        for (const oid of uaOrgs) allowedSeedOrgIds.add(oid)
      }
      for (const f of uaFeats) featureSet.add(f)
      if (matchingUserAcl.is_super_admin === 1 || matchingUserAcl.is_super_admin === true) {
        featureSet.add('*')
      }
    } else {
      for (const rj of roleJoinRows) {
        if (rj.acl_tenant_id !== effectiveTenantId) continue
        const rOrgs = parseJsonStringArray(rj.organizations_json)
        const rFeats = parseJsonStringArray(rj.features_json) ?? []
        if (!rOrgs || rOrgs.length === 0 || rOrgs.includes(ALL_ORGS_SENTINEL)) {
          unrestrictedOrgs = true
        } else {
          for (const oid of rOrgs) allowedSeedOrgIds.add(oid)
        }
        for (const f of rFeats) featureSet.add(f)
        if (rj.is_super_admin === 1 || rj.is_super_admin === true) {
          featureSet.add('*')
        }
      }
    }

    if (isSuperAdmin) {
      featureSet.add('*')
      unrestrictedOrgs = true
    }

    const hierarchy = buildHierarchyFromOrgRows(orgRows)
    let allowedOrgIds: string[] | null = null
    if (!unrestrictedOrgs) {
      const expanded = new Set<string>()
      const seeds = allowedSeedOrgIds.size > 0
        ? Array.from(allowedSeedOrgIds)
        : homeOrgId && effectiveTenantId === homeTenantId
          ? [homeOrgId]
          : []
      for (const sid of seeds) {
        const node = hierarchy.map.get(sid)
        if (!node) continue
        expanded.add(node.id)
        for (const desc of node.descendantIds) expanded.add(desc)
      }
      allowedOrgIds = Array.from(expanded)
    }

    // Resolve selected organization & filterOrgIds matching resolveOrganizationScope
    const rawSelection =
      params.orgOverride !== undefined && params.orgOverride !== null
        ? params.orgOverride
        : rawSelectedOrgCookie

    let selectionRejected = false
    let selectedOrgId: string | null = null
    const requestedAll =
      rawSelection !== null &&
      (rawSelection.trim() === '' || rawSelection.trim() === ALL_ORGS_SENTINEL)

    if (rawSelection !== null && !requestedAll) {
      const candidateOrg = rawSelection.trim()
      if (!isValidUuid(candidateOrg)) {
        selectionRejected = true
      } else if (!hierarchy.map.has(candidateOrg)) {
        selectionRejected = true
      } else if (allowedOrgIds !== null && !allowedOrgIds.includes(candidateOrg)) {
        selectionRejected = true
      } else {
        selectedOrgId = candidateOrg
      }
    } else if (rawSelection === null) {
      const defaultOrg = homeTenantId === effectiveTenantId ? homeOrgId : null
      if (defaultOrg && hierarchy.map.has(defaultOrg)) {
        if (allowedOrgIds === null || allowedOrgIds.includes(defaultOrg)) {
          selectedOrgId = defaultOrg
        }
      }
      if (!selectedOrgId && allowedOrgIds && allowedOrgIds.length > 0) {
        selectedOrgId = allowedOrgIds[0] ?? null
      }
    }

    let filterOrgIds: string[] | null = null
    if (selectedOrgId) {
      const node = hierarchy.map.get(selectedOrgId)
      filterOrgIds = node ? [node.id, ...node.descendantIds] : [selectedOrgId]
      if (allowedOrgIds !== null) {
        const allowSet = new Set(allowedOrgIds)
        filterOrgIds = filterOrgIds.filter((id) => allowSet.has(id))
      }
    } else if (allowedOrgIds !== null) {
      filterOrgIds = [...allowedOrgIds]
    } else {
      filterOrgIds = null
    }

    // Session-scoped effectiveOrgId (mirrors applySuperAdminScope on auth.orgId)
    let effectiveOrgId: string | null = homeTenantId === effectiveTenantId ? homeOrgId : null
    if (isSuperAdmin && rawSelectedOrgCookie !== null) {
      const trimmed = rawSelectedOrgCookie.trim()
      effectiveOrgId =
        !trimmed || trimmed === ALL_ORGS_SENTINEL ? null : isValidUuid(trimmed) ? trimmed : null
    }

    const combinedRoles = Array.from(
      new Set([
        ...roleNames,
        ...claims.roles,
        ...(isSuperAdmin ? ['superadmin'] : []),
      ]),
    )

    return {
      sub: claims.sub,
      sid: claims.sid,
      email: typeof userRow.email === 'string' ? userRow.email : claims.email,
      userName: typeof userRow.name === 'string' && userRow.name.trim().length > 0 ? userRow.name.trim() : null,
      homeTenantId,
      homeOrgId,
      effectiveTenantId,
      effectiveOrgId,
      rawSelectedOrgCookie,
      rawSelectedTenantCookie,
      roles: combinedRoles,
      roleIds,
      isSuperAdmin,
      features: Array.from(featureSet),
      allowedOrgIds,
      filterOrgIds,
      selectionRejected,
      tenants: tenantsFormatted,
      organizations: orgRows,
    }
  })()

  inflightPrincipalMap.set(memoKey, loadPromise)
  try {
    const resolved = await loadPromise
    pruneMapIfNeeded(principalMemoCache, 300)
    principalMemoCache.set(memoKey, {
      value: resolved,
      expiresAtMs: Date.now() + PRINCIPAL_CACHE_TTL_MS,
      tenantKey: (resolved?.effectiveTenantId ?? epochHintTenant ?? '__global__').toLowerCase(),
      epoch,
    })
    return { principal: resolved, epoch }
  } catch {
    return 'unsupported'
  } finally {
    inflightPrincipalMap.delete(memoKey)
  }
}

function fastJsonResponse(
  body: unknown,
  status = 200,
  extraHeaders?: Record<string, string>,
  fastPathKind: 'd1-edge' | 'edge-cache' = 'd1-edge',
): Response {
  const headers = new Headers({
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'private, no-store',
    'x-om-fast-path': fastPathKind,
    ...(extraHeaders ?? {}),
  })
  return new Response(JSON.stringify(body), { status, headers })
}

function buildOrgWhereClause(
  column: string,
  orgIds: string[] | null,
): { sql: string; params: unknown[] } {
  if (orgIds === null) return { sql: '', params: [] }
  const unique = Array.from(new Set(orgIds.filter(Boolean)))
  if (unique.length === 0) return { sql: ` AND 1 = 0`, params: [] }
  if (unique.length === 1) return { sql: ` AND ${column} = ?`, params: [unique[0]] }
  return {
    sql: ` AND ${column} IN (${unique.map(() => '?').join(', ')})`,
    params: unique,
  }
}

function sanitizeSafeNotificationHref(href: unknown): string | null {
  if (typeof href !== 'string') return null
  const trimmed = href.trim()
  if (!trimmed) return null
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return trimmed
  return null
}

async function handleOrganizationSwitcherFastPath(
  url: URL,
  principal: ResolvedEdgePrincipal | null,
): Promise<Response> {
  if (!principal) {
    return fastJsonResponse(
      { items: [], selectedId: null, canManage: false, tenantId: null, tenants: [], isSuperAdmin: false },
      401,
    )
  }

  const tenantId = principal.effectiveTenantId
  if (!tenantId) {
    return fastJsonResponse({
      items: [],
      selectedId: null,
      canManage: false,
      tenantId: null,
      tenants: principal.tenants,
      isSuperAdmin: principal.isSuperAdmin,
    })
  }

  const hierarchy = buildHierarchyFromOrgRows(principal.organizations)
  const accessible = principal.allowedOrgIds
  const includeSet = new Set<string>()
  const selectableIds = new Set<string>()

  if (accessible === null) {
    for (const node of hierarchy.ordered) {
      includeSet.add(node.id)
      selectableIds.add(node.id)
    }
  } else {
    for (const id of accessible) {
      const node = hierarchy.map.get(id)
      if (!node) continue
      includeSet.add(id)
      selectableIds.add(id)
      for (const desc of node.descendantIds) {
        includeSet.add(desc)
        selectableIds.add(desc)
      }
      for (const anc of node.ancestorIds) includeSet.add(anc)
    }
  }

  type MenuNode = {
    id: string
    name: string
    depth: number
    selectable: boolean
    children: MenuNode[]
  }

  const menuNodes = new Map<string, MenuNode>()
  for (const node of hierarchy.ordered) {
    if (!includeSet.has(node.id)) continue
    menuNodes.set(node.id, {
      id: node.id,
      name: node.name,
      depth: node.depth,
      selectable: accessible === null ? true : selectableIds.has(node.id),
      children: [],
    })
  }

  const roots: MenuNode[] = []
  for (const node of hierarchy.ordered) {
    if (!includeSet.has(node.id)) continue
    const menuNode = menuNodes.get(node.id)!
    if (node.parentId && menuNodes.has(node.parentId)) {
      const parent = menuNodes.get(node.parentId)!
      if (!parent.children.some((c) => c.id === menuNode.id)) {
        parent.children.push(menuNode)
      }
    } else if (!roots.some((r) => r.id === menuNode.id)) {
      roots.push(menuNode)
    }
  }

  const rawSelected = principal.rawSelectedOrgCookie
  const requestedAll =
    rawSelected !== null && (rawSelected.trim() === '' || rawSelected.trim() === ALL_ORGS_SENTINEL)
  let hasSelectionCookie = rawSelected !== null

  let selectedId: string | null = requestedAll
    ? null
    : rawSelected && isValidUuid(rawSelected.trim())
      ? rawSelected.trim()
      : null

  if (selectedId && !selectableIds.has(selectedId)) {
    selectedId = null
    if (!requestedAll) hasSelectionCookie = false
  }
  if (!selectedId && !hasSelectionCookie && principal.homeOrgId) {
    if (accessible === null || selectableIds.has(principal.homeOrgId)) {
      selectedId = principal.homeOrgId
    }
  }

  const canManage = hasAllFeatures(
    principal.features,
    ['directory.organizations.manage'],
    principal.isSuperAdmin,
  )
  const showMenu = roots.length > 0 || canManage || principal.isSuperAdmin

  const payload = showMenu
    ? {
        items: roots,
        selectedId,
        canManage,
        canViewAllOrganizations: accessible === null,
        tenantId,
        tenants: principal.tenants,
        isSuperAdmin: principal.isSuperAdmin,
      }
    : {
        items: [],
        selectedId: null,
        canManage: false,
      }

  void url
  return fastJsonResponse(payload)
}

async function handleNotificationsUnreadCountFastPath(
  d1: CloudflareD1Database,
  principal: ResolvedEdgePrincipal | null,
): Promise<Response> {
  if (!principal) return fastJsonResponse({ error: 'Unauthorized' }, 401)
  if (!principal.effectiveTenantId) {
    return fastJsonResponse({ error: 'Tenant scope required', code: 'TENANT_SCOPE_REQUIRED' }, 403)
  }

  let orgSql = ''
  const bindArgs: unknown[] = [principal.sub, principal.effectiveTenantId]
  if (principal.filterOrgIds !== null) {
    const unique = Array.from(new Set(principal.filterOrgIds.filter(Boolean)))
    if (unique.length === 0) {
      orgSql = ' AND organization_id IS NULL'
    } else {
      orgSql = ` AND (organization_id IN (${unique.map(() => '?').join(', ')}) OR organization_id IS NULL)`
      bindArgs.push(...unique)
    }
  }

  const row = await d1
    .prepare(
      `SELECT COUNT(*) AS cnt
       FROM notifications
       WHERE recipient_user_id = ?
         AND tenant_id = ?
         AND status = 'unread'
         AND (channels IS NULL OR channels LIKE '%"in_app"%')${orgSql}`,
    )
    .bind(...bindArgs)
    .first<{ cnt: number | string }>()

  return fastJsonResponse({ unreadCount: Number(row?.cnt ?? 0) })
}

async function handleNotificationsListFastPath(
  url: URL,
  d1: CloudflareD1Database,
  principal: ResolvedEdgePrincipal | null,
): Promise<Response | null> {
  if (!principal) return fastJsonResponse({ error: 'Unauthorized' }, 401)
  if (!principal.effectiveTenantId) return null

  for (const key of url.searchParams.keys()) {
    if (!['page', 'pageSize', 'status', 'type', 'severity', 'since'].includes(key)) {
      return null
    }
  }

  const rawPage = url.searchParams.get('page')
  const rawPageSize = url.searchParams.get('pageSize')
  const page = rawPage ? Number(rawPage) : 1
  const pageSize = rawPageSize ? Number(rawPageSize) : 20
  if (!Number.isInteger(page) || page < 1 || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) {
    return null
  }

  const whereParts: string[] = [
    'recipient_user_id = ?',
    'tenant_id = ?',
    `(channels IS NULL OR channels LIKE '%"in_app"%')`,
  ]
  const params: unknown[] = [principal.sub, principal.effectiveTenantId]

  if (principal.filterOrgIds !== null) {
    const unique = Array.from(new Set(principal.filterOrgIds.filter(Boolean)))
    if (unique.length === 0) {
      whereParts.push('organization_id IS NULL')
    } else {
      whereParts.push(`(organization_id IN (${unique.map(() => '?').join(', ')}) OR organization_id IS NULL)`)
      params.push(...unique)
    }
  }

  const statusParam = url.searchParams.get('status')
  if (statusParam) {
    if (!['unread', 'read', 'actioned', 'dismissed'].includes(statusParam)) return null
    whereParts.push('status = ?')
    params.push(statusParam)
  } else {
    whereParts.push(`status != 'dismissed'`)
  }

  const typeParam = url.searchParams.get('type')
  if (typeParam) {
    whereParts.push('type = ?')
    params.push(typeParam)
  }

  const severityParam = url.searchParams.get('severity')
  if (severityParam) {
    if (!['info', 'warning', 'success', 'error'].includes(severityParam)) return null
    whereParts.push('severity = ?')
    params.push(severityParam)
  }

  const sinceParam = url.searchParams.get('since')
  if (sinceParam) {
    const parsedSince = Date.parse(sinceParam)
    if (Number.isNaN(parsedSince)) return null
    whereParts.push('created_at >= ?')
    params.push(new Date(parsedSince).toISOString())
  }

  const whereClause = whereParts.join(' AND ')
  const offset = (page - 1) * pageSize

  const [rowsRes, countRes] = await d1.batch<Record<string, unknown>>([
    d1
      .prepare(
        `SELECT id, type, title, body, title_key, body_key, title_variables, body_variables,
                icon, severity, status, action_data, action_taken, source_module,
                source_entity_type, source_entity_id, link_href, data, channels,
                created_at, read_at
         FROM notifications
         WHERE ${whereClause}
         ORDER BY created_at DESC, id DESC
         LIMIT ? OFFSET ?`,
      )
      .bind(...params, pageSize, offset),
    d1.prepare(`SELECT COUNT(*) AS cnt FROM notifications WHERE ${whereClause}`).bind(...params),
  ])

  const total = Number(countRes?.results?.[0]?.cnt ?? 0)
  const rawRows = rowsRes?.results ?? []
  const items = rawRows.map((r) => {
    const actionData = parseJsonUnknown<{
      actions?: Array<{
        id: string
        label?: string
        labelKey?: string
        variant?: string
        icon?: string
        href?: string
      }>
      primaryActionId?: string
    } | null>(r.action_data, null)
    const sourceEntityId = typeof r.source_entity_id === 'string' ? r.source_entity_id : null
    const actions = Array.isArray(actionData?.actions)
      ? actionData.actions.map((a) => {
          const resolvedHref =
            typeof a.href === 'string' && sourceEntityId
              ? a.href.replace('{sourceEntityId}', sourceEntityId)
              : a.href
          return {
            id: a.id,
            label: a.label,
            labelKey: a.labelKey,
            variant: a.variant,
            icon: a.icon,
            href: sanitizeSafeNotificationHref(resolvedHref) ?? undefined,
          }
        })
      : []

    return {
      id: String(r.id),
      type: String(r.type),
      title: r.title ?? null,
      body: r.body ?? null,
      titleKey: r.title_key ?? null,
      bodyKey: r.body_key ?? null,
      titleVariables: parseJsonUnknown<Record<string, string> | null>(r.title_variables, null),
      bodyVariables: parseJsonUnknown<Record<string, string> | null>(r.body_variables, null),
      icon: r.icon ?? null,
      severity: String(r.severity ?? 'info'),
      status: String(r.status ?? 'unread'),
      actions,
      primaryActionId: actionData?.primaryActionId,
      sourceModule: r.source_module ?? null,
      sourceEntityType: r.source_entity_type ?? null,
      sourceEntityId,
      linkHref: sanitizeSafeNotificationHref(r.link_href),
      data: parseJsonUnknown<Record<string, unknown> | null>(r.data, null),
      channels: parseJsonStringArray(r.channels),
      createdAt: toIsoTimestamp(r.created_at),
      readAt: toOptionalIsoTimestamp(r.read_at),
      actionTaken: r.action_taken ?? null,
    }
  })

  return fastJsonResponse({
    items,
    total,
    page,
    pageSize,
    totalPages: Math.ceil(total / pageSize),
  })
}

async function handleMessagesUnreadCountFastPath(
  d1: CloudflareD1Database,
  principal: ResolvedEdgePrincipal | null,
): Promise<Response> {
  if (!principal) return fastJsonResponse({ error: 'Unauthorized' }, 401)
  if (!principal.effectiveTenantId) return fastJsonResponse({ unreadCount: 0 })

  const orgId = principal.effectiveOrgId
  const sql = orgId
    ? `SELECT COUNT(*) AS cnt
       FROM message_recipients r
       INNER JOIN messages m ON m.id = r.message_id
       WHERE r.recipient_user_id = ?
         AND r.status = 'unread'
         AND r.deleted_at IS NULL
         AND r.archived_at IS NULL
         AND m.tenant_id = ?
         AND m.deleted_at IS NULL
         AND m.organization_id = ?`
    : `SELECT COUNT(*) AS cnt
       FROM message_recipients r
       INNER JOIN messages m ON m.id = r.message_id
       WHERE r.recipient_user_id = ?
         AND r.status = 'unread'
         AND r.deleted_at IS NULL
         AND r.archived_at IS NULL
         AND m.tenant_id = ?
         AND m.deleted_at IS NULL
         AND m.organization_id IS NULL`

  const binds = orgId
    ? [principal.sub, principal.effectiveTenantId, orgId]
    : [principal.sub, principal.effectiveTenantId]

  const row = await d1.prepare(sql).bind(...binds).first<{ cnt: number | string }>()
  return fastJsonResponse({ unreadCount: Number(row?.cnt ?? 0) })
}

async function handleMessagesListFastPath(
  url: URL,
  d1: CloudflareD1Database,
  principal: ResolvedEdgePrincipal | null,
): Promise<Response | null> {
  if (!principal) return fastJsonResponse({ error: 'Unauthorized' }, 401)
  if (!principal.effectiveTenantId) return null

  const supportedParams = new Set(['folder', 'page', 'pageSize', 'status', 'type', 'visibility'])
  for (const key of url.searchParams.keys()) {
    if (!supportedParams.has(key)) return null
  }

  const folder = url.searchParams.get('folder') ?? 'inbox'
  if (!['inbox', 'archived', 'sent', 'drafts'].includes(folder)) {
    return null
  }

  const page = url.searchParams.has('page') ? Number(url.searchParams.get('page')) : 1
  const pageSize = url.searchParams.has('pageSize') ? Number(url.searchParams.get('pageSize')) : 20
  if (!Number.isInteger(page) || page < 1 || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) {
    return null
  }

  const whereParts: string[] = ['m.tenant_id = ?', 'm.deleted_at IS NULL']
  const binds: unknown[] = [principal.sub, principal.effectiveTenantId]

  if (principal.effectiveOrgId) {
    whereParts.push('m.organization_id = ?')
    binds.push(principal.effectiveOrgId)
  } else {
    whereParts.push('m.organization_id IS NULL')
  }

  if (folder === 'inbox') {
    whereParts.push('r.message_id IS NOT NULL', 'r.deleted_at IS NULL', 'r.archived_at IS NULL', 'm.is_draft = 0')
  } else if (folder === 'archived') {
    whereParts.push('r.message_id IS NOT NULL', 'r.deleted_at IS NULL', 'r.archived_at IS NOT NULL')
  } else if (folder === 'sent') {
    whereParts.push('m.sender_user_id = ?', 'm.is_draft = 0')
    binds.push(principal.sub)
  } else if (folder === 'drafts') {
    whereParts.push('m.sender_user_id = ?', 'm.is_draft = 1')
    binds.push(principal.sub)
  }

  const statusFilter = url.searchParams.get('status')
  if (statusFilter) {
    whereParts.push('r.status = ?')
    binds.push(statusFilter)
  }
  const typeFilter = url.searchParams.get('type')
  if (typeFilter) {
    whereParts.push('m.type = ?')
    binds.push(typeFilter)
  }
  const visibilityFilter = url.searchParams.get('visibility')
  if (visibilityFilter) {
    whereParts.push('m.visibility = ?')
    binds.push(visibilityFilter)
  }

  const baseFrom = `FROM messages m LEFT JOIN message_recipients r ON m.id = r.message_id AND r.recipient_user_id = ? LEFT JOIN users u ON u.id = m.sender_user_id AND u.deleted_at IS NULL WHERE ${whereParts.join(' AND ')}`
  const offset = (page - 1) * pageSize

  const [countRes, rowsRes] = await d1.batch<Record<string, unknown>>([
    d1.prepare(`SELECT COUNT(*) AS cnt ${baseFrom}`).bind(...binds),
    d1
      .prepare(
        `SELECT m.id, m.type, m.visibility, m.source_entity_type, m.source_entity_id,
                m.external_email, m.external_name, m.subject, m.body, m.sender_user_id,
                m.priority, m.is_draft, m.action_data, m.action_taken, m.sent_at, m.thread_id,
                r.status AS recipient_status, r.read_at,
                u.name AS sender_name, u.email AS sender_email
         ${baseFrom}
         ORDER BY CASE WHEN m.sent_at IS NULL THEN 1 ELSE 0 END ASC, m.sent_at DESC, m.id DESC
         LIMIT ? OFFSET ?`,
      )
      .bind(...binds, pageSize, offset),
  ])

  const total = Number(countRes?.results?.[0]?.cnt ?? 0)
  const rows = rowsRes?.results ?? []
  if (rows.length === 0) {
    return fastJsonResponse({
      items: [],
      page,
      pageSize,
      total,
      totalPages: Math.ceil(total / pageSize),
    })
  }

  for (const r of rows) {
    if (looksEncrypted(r.subject) || looksEncrypted(r.body) || looksEncrypted(r.sender_email)) {
      return null
    }
  }

  const msgIds = rows.map((r) => String(r.id))
  const placeholders = msgIds.map(() => '?').join(', ')
  const [objRes, attRes, recRes] = await d1.batch<Record<string, unknown>>([
    d1
      .prepare(
        `SELECT message_id, COUNT(*) AS cnt,
                MAX(CASE WHEN action_required = 1 AND action_type IS NOT NULL THEN 1 ELSE 0 END) AS has_obj_action
         FROM message_objects WHERE message_id IN (${placeholders}) GROUP BY message_id`,
      )
      .bind(...msgIds),
    d1
      .prepare(
        `SELECT record_id, COUNT(*) AS cnt FROM attachments
         WHERE entity_id = 'messages:message' AND record_id IN (${placeholders}) GROUP BY record_id`,
      )
      .bind(...msgIds),
    d1
      .prepare(
        `SELECT message_id, COUNT(*) AS cnt FROM message_recipients
         WHERE message_id IN (${placeholders}) AND deleted_at IS NULL GROUP BY message_id`,
      )
      .bind(...msgIds),
  ])

  const objCountMap = new Map<string, { cnt: number; hasAction: boolean }>()
  for (const r of objRes?.results ?? []) {
    objCountMap.set(String(r.message_id), {
      cnt: Number(r.cnt ?? 0),
      hasAction: Number(r.has_obj_action ?? 0) > 0,
    })
  }
  const attCountMap = new Map<string, number>()
  for (const r of attRes?.results ?? []) {
    attCountMap.set(String(r.record_id), Number(r.cnt ?? 0))
  }
  const recCountMap = new Map<string, number>()
  for (const r of recRes?.results ?? []) {
    recCountMap.set(String(r.message_id), Number(r.cnt ?? 0))
  }

  const items = rows.map((r) => {
    const id = String(r.id)
    const body = typeof r.body === 'string' ? r.body : ''
    const bodyPreview = body.slice(0, 150) + (body.length > 150 ? '...' : '')
    const isDraft = r.is_draft === 1 || r.is_draft === true
    const objMeta = objCountMap.get(id) ?? { cnt: 0, hasAction: false }
    const attCnt = attCountMap.get(id) ?? 0
    const recCnt = recCountMap.get(id) ?? 0
    const actionData = parseJsonUnknown<{ actions?: unknown[] } | null>(r.action_data, null)
    const senderName =
      typeof r.sender_name === 'string' && r.sender_name.trim().length > 0 ? r.sender_name.trim() : null

    return {
      senderName,
      senderEmail: typeof r.sender_email === 'string' ? r.sender_email : null,
      id,
      type: String(r.type ?? 'default'),
      visibility: r.visibility ?? null,
      sourceEntityType: r.source_entity_type ?? null,
      sourceEntityId: r.source_entity_id ?? null,
      externalEmail: r.external_email ?? null,
      externalName: r.external_name ?? null,
      subject: String(r.subject ?? ''),
      bodyPreview,
      senderUserId: String(r.sender_user_id),
      priority: String(r.priority ?? 'normal'),
      status: r.recipient_status ?? (isDraft ? 'draft' : 'sent'),
      isDraft,
      hasObjects: objMeta.cnt > 0,
      objectCount: objMeta.cnt,
      hasAttachments: attCnt > 0,
      attachmentCount: attCnt,
      recipientCount: recCnt,
      hasActions: Boolean(actionData?.actions?.length) || objMeta.hasAction,
      actionTaken: r.action_taken ?? null,
      sentAt: toOptionalIsoTimestamp(r.sent_at),
      readAt: r.read_at == null ? null : toIsoTimestamp(r.read_at),
      threadId: r.thread_id ?? null,
    }
  })

  return fastJsonResponse({
    items,
    page,
    pageSize,
    total,
    totalPages: Math.ceil(total / pageSize),
  })
}

async function handleProgressActiveFastPath(
  d1: CloudflareD1Database,
  principal: ResolvedEdgePrincipal | null,
): Promise<Response | null> {
  if (!principal || !principal.effectiveTenantId) {
    return fastJsonResponse({ active: [], recentlyCompleted: [] }, 401)
  }

  if (!hasAllFeatures(principal.features, ['progress.view'], principal.isSuperAdmin)) {
    return fastJsonResponse({ active: [], recentlyCompleted: [] }, 200, {
      'cache-control': 'private, no-store',
    })
  }

  const orgClause = buildOrgWhereClause('organization_id', principal.filterOrgIds)
  const cutoffIso = new Date(Date.now() - 30_000).toISOString()

  const [activeRes, recentRes] = await d1.batch<Record<string, unknown>>([
    d1
      .prepare(
        `SELECT id, job_type, name, description, status, progress_percent, processed_count,
                total_count, eta_seconds, cancellable, meta, started_at, heartbeat_at,
                finished_at, error_message, created_at, organization_id, started_by_user_id
         FROM progress_jobs
         WHERE tenant_id = ?
           AND status IN ('pending', 'running')
           AND parent_job_id IS NULL${orgClause.sql}
         ORDER BY created_at DESC
         LIMIT 50`,
      )
      .bind(principal.effectiveTenantId, ...orgClause.params),
    d1
      .prepare(
        `SELECT id, job_type, name, description, status, progress_percent, processed_count,
                total_count, eta_seconds, cancellable, meta, started_at, finished_at, error_message
         FROM progress_jobs
         WHERE tenant_id = ?
           AND status IN ('completed', 'failed')
           AND finished_at >= ?
           AND parent_job_id IS NULL${orgClause.sql}
         ORDER BY finished_at DESC
         LIMIT 10`,
      )
      .bind(principal.effectiveTenantId, cutoffIso, ...orgClause.params),
  ])

  const activeRows = activeRes?.results ?? []
  const nowMs = Date.now()
  for (const job of activeRows) {
    // If any active job needs stale sweeping or non-trivial cancel RBAC, delegate to upstream
    if (job.cancellable === 1 || job.cancellable === true) return null
    if (job.status === 'running') {
      const hbMs = toEpochMs(job.heartbeat_at) ?? toEpochMs(job.started_at)
      if (hbMs !== null && nowMs - hbMs > 60_000) return null
    } else if (job.status === 'pending') {
      const createdMs = toEpochMs(job.created_at)
      if (createdMs !== null && nowMs - createdMs > 900_000) return null
    }
  }

  const formatJob = (r: Record<string, unknown>) => ({
    id: String(r.id),
    jobType: String(r.job_type),
    name: String(r.name),
    description: r.description ?? null,
    status: String(r.status),
    progressPercent: Number(r.progress_percent ?? 0),
    processedCount: Number(r.processed_count ?? 0),
    totalCount: r.total_count == null ? null : Number(r.total_count),
    etaSeconds: r.eta_seconds == null ? null : Number(r.eta_seconds),
    cancellable: r.cancellable === 1 || r.cancellable === true,
    meta: parseJsonUnknown<Record<string, unknown> | null>(r.meta, null),
    startedAt: toOptionalIsoTimestamp(r.started_at),
    finishedAt: toOptionalIsoTimestamp(r.finished_at),
    errorMessage: r.error_message ?? null,
  })

  return fastJsonResponse(
    {
      active: activeRows.map((r) => ({ ...formatJob(r), canCancel: false })),
      recentlyCompleted: (recentRes?.results ?? []).map(formatJob),
    },
    200,
    { 'cache-control': 'private, no-store' },
  )
}

function validateCommonWidgetQuery(
  url: URL,
  allowedKeys: string[],
): { ok: true; limit: number; tenantId: string | null; organizationId: string | null } | { ok: false } {
  for (const key of url.searchParams.keys()) {
    if (!allowedKeys.includes(key)) return { ok: false }
  }
  const rawLimit = url.searchParams.get('limit')
  const limit = rawLimit !== null ? Number(rawLimit) : 5
  if (!Number.isFinite(limit) || limit < 1 || limit > 20) return { ok: false }

  const tenantId = url.searchParams.get('tenantId')
  if (tenantId !== null && !isValidUuid(tenantId)) return { ok: false }

  const organizationId = url.searchParams.get('organizationId')
  if (organizationId !== null && !isValidUuid(organizationId)) return { ok: false }

  return {
    ok: true,
    limit: Math.floor(limit),
    tenantId,
    organizationId,
  }
}

function enforceWidgetPrincipalScope(
  principal: ResolvedEdgePrincipal | null,
  requiredFeatures: string[],
  requestedTenantId: string | null,
  requestedOrgId: string | null,
): { ok: true; tenantId: string; orgIds: string[] | null } | { ok: false; response: Response } {
  if (!principal) {
    return { ok: false, response: fastJsonResponse({ error: 'Unauthorized' }, 401) }
  }
  if (!hasAllFeatures(principal.features, requiredFeatures, principal.isSuperAdmin)) {
    return { ok: false, response: fastJsonResponse({ error: 'Forbidden' }, 403) }
  }
  if (requestedTenantId && !principal.isSuperAdmin && requestedTenantId !== principal.effectiveTenantId) {
    return { ok: false, response: fastJsonResponse({ error: 'Requested scope is not accessible' }, 403) }
  }
  const tenantId = principal.effectiveTenantId
  if (!tenantId) {
    return { ok: false, response: fastJsonResponse({ error: 'Tenant context is required' }, 400) }
  }
  if (requestedTenantId && requestedTenantId !== tenantId) {
    return { ok: false, response: fastJsonResponse({ error: 'Requested scope is not accessible' }, 403) }
  }
  if (requestedOrgId && principal.selectionRejected) {
    return { ok: false, response: fastJsonResponse({ error: 'Requested scope is not accessible' }, 403) }
  }
  if (principal.filterOrgIds !== null && principal.filterOrgIds.length === 0) {
    return { ok: false, response: fastJsonResponse({ error: 'Organization context is required' }, 400) }
  }
  return { ok: true, tenantId, orgIds: principal.filterOrgIds }
}

async function handleNewCustomersWidgetFastPath(
  url: URL,
  d1: CloudflareD1Database,
  principal: ResolvedEdgePrincipal | null,
): Promise<Response | null> {
  const q = validateCommonWidgetQuery(url, ['limit', 'tenantId', 'organizationId', 'kind'])
  if (!q.ok) return fastJsonResponse({ error: 'Invalid query parameters' }, 400)
  const kind = url.searchParams.get('kind')
  if (kind !== null && kind !== 'person' && kind !== 'company') {
    return fastJsonResponse({ error: 'Invalid query parameters' }, 400)
  }

  const guard = enforceWidgetPrincipalScope(
    principal,
    ['dashboards.view', 'customers.widgets.new-customers'],
    q.tenantId,
    q.organizationId,
  )
  if (!guard.ok) return guard.response

  const orgClause = buildOrgWhereClause('organization_id', guard.orgIds)
  const kindSql = kind ? ' AND kind = ?' : ''
  const binds: unknown[] = [guard.tenantId, ...orgClause.params, ...(kind ? [kind] : []), q.limit]

  const res = await d1
    .prepare(
      `SELECT id, display_name, kind, organization_id, created_at, owner_user_id
       FROM customer_entities
       WHERE tenant_id = ? AND deleted_at IS NULL${orgClause.sql}${kindSql}
       ORDER BY created_at DESC
       LIMIT ?`,
    )
    .bind(...binds)
    .all<Record<string, unknown>>()

  for (const r of res.results) {
    if (looksEncrypted(r.display_name)) return null
  }

  const items = res.results.map((r) => ({
    id: String(r.id),
    displayName: r.display_name ?? null,
    kind: r.kind ?? null,
    organizationId: r.organization_id ?? null,
    createdAt: toIsoTimestamp(r.created_at),
    ownerUserId: r.owner_user_id ?? null,
  }))

  return fastJsonResponse({ items })
}

async function handleNewDealsWidgetFastPath(
  url: URL,
  d1: CloudflareD1Database,
  principal: ResolvedEdgePrincipal | null,
): Promise<Response | null> {
  const q = validateCommonWidgetQuery(url, ['limit', 'tenantId', 'organizationId'])
  if (!q.ok) return fastJsonResponse({ error: 'Invalid query parameters' }, 400)

  const guard = enforceWidgetPrincipalScope(
    principal,
    ['dashboards.view', 'customers.widgets.new-deals'],
    q.tenantId,
    q.organizationId,
  )
  if (!guard.ok) return guard.response

  const orgClause = buildOrgWhereClause('organization_id', guard.orgIds)
  const res = await d1
    .prepare(
      `SELECT id, title, status, organization_id, created_at, owner_user_id, value_amount, value_currency
       FROM customer_deals
       WHERE tenant_id = ? AND deleted_at IS NULL${orgClause.sql}
       ORDER BY created_at DESC
       LIMIT ?`,
    )
    .bind(guard.tenantId, ...orgClause.params, q.limit)
    .all<Record<string, unknown>>()

  for (const r of res.results) {
    if (looksEncrypted(r.title)) return null
  }

  const items = res.results.map((r) => ({
    id: String(r.id),
    title: r.title ?? null,
    status: r.status ?? null,
    organizationId: r.organization_id ?? null,
    createdAt: toIsoTimestamp(r.created_at),
    ownerUserId: r.owner_user_id ?? null,
    valueAmount: r.value_amount == null ? null : String(r.value_amount),
    valueCurrency: r.value_currency ?? null,
  }))

  return fastJsonResponse({ items })
}

async function handleNextInteractionsWidgetFastPath(
  url: URL,
  d1: CloudflareD1Database,
  principal: ResolvedEdgePrincipal | null,
): Promise<Response | null> {
  const q = validateCommonWidgetQuery(url, ['limit', 'tenantId', 'organizationId', 'includePast'])
  if (!q.ok) return fastJsonResponse({ error: 'Invalid query parameters' }, 400)
  const rawIncludePast = url.searchParams.get('includePast')
  if (rawIncludePast !== null && rawIncludePast !== 'true' && rawIncludePast !== 'false') {
    return fastJsonResponse({ error: 'Invalid query parameters' }, 400)
  }
  const includePast = rawIncludePast === 'true'

  const guard = enforceWidgetPrincipalScope(
    principal,
    ['dashboards.view', 'customers.widgets.next-interactions'],
    q.tenantId,
    q.organizationId,
  )
  if (!guard.ok) return guard.response

  const nowIso = new Date().toISOString()
  const orgClause = buildOrgWhereClause('organization_id', guard.orgIds)
  const dateFilterSql = includePast
    ? ' AND next_interaction_at IS NOT NULL'
    : ' AND next_interaction_at IS NOT NULL AND datetime(next_interaction_at) >= datetime(?)'
  const binds: unknown[] = [
    guard.tenantId,
    ...orgClause.params,
    ...(includePast ? [] : [nowIso]),
    q.limit,
  ]

  const res = await d1
    .prepare(
      `SELECT id, display_name, kind, organization_id, next_interaction_at,
              next_interaction_name, next_interaction_icon, next_interaction_color, owner_user_id
       FROM customer_entities
       WHERE tenant_id = ? AND deleted_at IS NULL${orgClause.sql}${dateFilterSql}
       ORDER BY next_interaction_at ASC
       LIMIT ?`,
    )
    .bind(...binds)
    .all<Record<string, unknown>>()

  for (const r of res.results) {
    if (looksEncrypted(r.display_name) || looksEncrypted(r.next_interaction_name)) return null
  }

  const items = res.results.map((r) => ({
    id: String(r.id),
    displayName: r.display_name ?? null,
    kind: r.kind ?? null,
    organizationId: r.organization_id ?? null,
    nextInteractionAt: toOptionalIsoTimestamp(r.next_interaction_at),
    nextInteractionName: r.next_interaction_name ?? null,
    nextInteractionIcon: r.next_interaction_icon ?? null,
    nextInteractionColor: r.next_interaction_color ?? null,
    ownerUserId: r.owner_user_id ?? null,
  }))

  return fastJsonResponse({ items, now: nowIso })
}

async function handleCustomerTodosWidgetFastPath(
  url: URL,
  d1: CloudflareD1Database,
  principal: ResolvedEdgePrincipal | null,
): Promise<Response | null> {
  const q = validateCommonWidgetQuery(url, ['limit', 'tenantId', 'organizationId'])
  if (!q.ok) return fastJsonResponse({ error: 'Invalid query parameters' }, 400)

  const guard = enforceWidgetPrincipalScope(
    principal,
    ['dashboards.view', 'customers.widgets.todos'],
    q.tenantId,
    q.organizationId,
  )
  if (!guard.ok) return guard.response

  const orgClauseCi = buildOrgWhereClause('ci.organization_id', guard.orgIds)
  const orgClauseLinks = buildOrgWhereClause('organization_id', guard.orgIds)

  const [linksRes, tasksRes] = await d1.batch<Record<string, unknown>>([
    d1
      .prepare(
        `SELECT COUNT(*) AS cnt FROM customer_todo_links
         WHERE tenant_id = ? AND todo_source != 'customers:interaction'${orgClauseLinks.sql}`,
      )
      .bind(guard.tenantId, ...orgClauseLinks.params),
    d1
      .prepare(
        `SELECT ci.id, ci.title, ci.created_at, ci.organization_id,
                ce.id AS entity_id, ce.display_name AS entity_display_name, ce.kind AS entity_kind
         FROM customer_interactions ci
         LEFT JOIN customer_entities ce ON ce.id = ci.entity_id AND ce.deleted_at IS NULL
         WHERE ci.tenant_id = ?
           AND ci.interaction_type = 'task'
           AND ci.deleted_at IS NULL${orgClauseCi.sql}
         ORDER BY ci.created_at DESC, ci.id DESC
         LIMIT ?`,
      )
      .bind(guard.tenantId, ...orgClauseCi.params, q.limit),
  ])

  // If external legacy todo sources exist, delegate hydration to upstream QueryEngine
  if (Number(linksRes?.results?.[0]?.cnt ?? 0) > 0) {
    return null
  }

  const rows = tasksRes?.results ?? []
  for (const r of rows) {
    if (looksEncrypted(r.title) || looksEncrypted(r.entity_display_name)) return null
  }

  const items = rows.map((r) => ({
    id: String(r.id),
    todoId: String(r.id),
    todoSource: 'customers:interaction',
    todoTitle: r.title ?? null,
    createdAt: toIsoTimestamp(r.created_at),
    organizationId: r.organization_id ?? null,
    entity: r.entity_id
      ? {
          id: String(r.entity_id),
          displayName: r.entity_display_name ?? null,
          kind: r.entity_kind ?? null,
          ownerUserId: null,
        }
      : {
          id: null,
          displayName: null,
          kind: null,
          ownerUserId: null,
        },
  }))

  return fastJsonResponse({ items })
}

async function handleDashboardLayoutFastPath(
  d1: CloudflareD1Database,
  principal: ResolvedEdgePrincipal | null,
): Promise<Response | null> {
  if (!principal) return fastJsonResponse({ error: 'Unauthorized' }, 401)
  if (!hasAllFeatures(principal.features, ['dashboards.view'], principal.isSuperAdmin)) {
    return fastJsonResponse({ error: 'Forbidden' }, 403)
  }

  const userId = principal.sub
  const tenantId = principal.effectiveTenantId
  const organizationId = principal.effectiveOrgId

  const layoutSql = `SELECT id, layout_json FROM dashboard_layouts
    WHERE user_id = ?
      AND ${tenantId ? 'tenant_id = ?' : 'tenant_id IS NULL'}
      AND ${organizationId ? 'organization_id = ?' : 'organization_id IS NULL'}
      AND deleted_at IS NULL
    LIMIT 1`
  const layoutBinds: unknown[] = [
    userId,
    ...(tenantId ? [tenantId] : []),
    ...(organizationId ? [organizationId] : []),
  ]

  const userWidgetSql = `SELECT mode, widget_ids_json FROM dashboard_user_widgets
    WHERE user_id = ?
      AND ${tenantId ? 'tenant_id = ?' : 'tenant_id IS NULL'}
      AND ${organizationId ? 'organization_id = ?' : 'organization_id IS NULL'}
      AND deleted_at IS NULL
    LIMIT 1`

  const stmts: CloudflareD1PreparedStatement[] = [
    d1.prepare(layoutSql).bind(...layoutBinds),
    d1.prepare(userWidgetSql).bind(...layoutBinds),
  ]

  if (principal.roleIds.length > 0) {
    const ph = principal.roleIds.map(() => '?').join(', ')
    stmts.push(
      d1
        .prepare(
          `SELECT role_id, tenant_id, organization_id, widget_ids_json
           FROM dashboard_role_widgets
           WHERE role_id IN (${ph}) AND deleted_at IS NULL`,
        )
        .bind(...principal.roleIds),
    )
  }

  const batchRes = await d1.batch<Record<string, unknown>>(stmts)
  const layoutRow = batchRes[0]?.results?.[0]
  // If user has no saved layout yet, let upstream initialize and persist default layout once
  if (!layoutRow) {
    return null
  }

  const allCatalogIds = STATIC_DASHBOARD_WIDGET_CATALOG.map((w) => w.id)
  const userOverrideRow = batchRes[1]?.results?.[0]
  let baseSet: Set<string>

  if (userOverrideRow && userOverrideRow.mode === 'override') {
    const ids = parseJsonStringArray(userOverrideRow.widget_ids_json) ?? []
    baseSet = new Set(ids.filter((id) => (allCatalogIds as readonly string[]).includes(id)))
  } else {
    const roleWidgetRows = batchRes[2]?.results ?? []
    const byRole = new Map<string, { score: number; ids: string[] }>()
    for (const rw of roleWidgetRows) {
      const rTenant = normalizeId(rw.tenant_id)
      const rOrg = normalizeId(rw.organization_id)
      if (rTenant && tenantId && rTenant !== tenantId) continue
      if (rTenant && !tenantId) continue
      if (rOrg && organizationId && rOrg !== organizationId) continue
      if (rOrg && !organizationId) continue
      const score = (rTenant ? 1 : 0) + (rOrg ? 2 : 0)
      const roleKey = String(rw.role_id)
      const cur = byRole.get(roleKey)
      if (!cur || score > cur.score) {
        byRole.set(roleKey, {
          score,
          ids: parseJsonStringArray(rw.widget_ids_json) ?? [],
        })
      }
    }
    const allowedByRole = new Set<string>()
    for (const entry of byRole.values()) {
      for (const wid of entry.ids) {
        if ((allCatalogIds as readonly string[]).includes(wid)) allowedByRole.add(wid)
      }
    }
    baseSet = allowedByRole.size > 0 ? allowedByRole : new Set(allCatalogIds)
  }

  // Note: upstream layout/route.ts passes isSuperAdmin: false to resolveAllowedWidgetIds,
  // relying on effectiveFeatures (which includes '*' for superadmins)
  const allowedWidgets = STATIC_DASHBOARD_WIDGET_CATALOG.filter(
    (w) => baseSet.has(w.id) && hasAllFeatures(principal.features, w.features, false),
  )
  const allowedIds = allowedWidgets.map((w) => w.id)
  const allowedIdSet = new Set<string>(allowedIds)

  const rawItems = parseJsonUnknown<Array<Record<string, unknown>>>(layoutRow.layout_json, [])
  const seenIds = new Set<string>()
  const items = (Array.isArray(rawItems) ? rawItems : [])
    .filter((it) => it && typeof it === 'object')
    .map((it) => ({
      id: String(it.id ?? ''),
      widgetId: String(it.widgetId ?? ''),
      order: Number.isInteger(it.order) ? Number(it.order) : undefined,
      priority: Number.isInteger(it.priority) ? Number(it.priority) : undefined,
      size: typeof it.size === 'string' ? it.size : undefined,
      settings: it.settings,
    }))
    .filter((it) => {
      if (!it.id || !it.widgetId || seenIds.has(it.id) || !allowedIdSet.has(it.widgetId)) return false
      seenIds.add(it.id)
      return true
    })
    .sort((a, b) => (a.order ?? a.priority ?? 0) - (b.order ?? b.priority ?? 0))
    .map((it, idx) => ({ ...it, order: idx, priority: idx }))

  const canConfigure = hasAllFeatures(principal.features, ['dashboards.configure'], false)
  const userLabel =
    (principal.userName && principal.userName.length > 0 ? principal.userName : principal.email) ??
    userId

  return fastJsonResponse({
    layout: { items },
    allowedWidgetIds: allowedIds,
    canConfigure,
    context: {
      userId,
      tenantId,
      organizationId,
      userName: principal.userName,
      userEmail: principal.email,
      userLabel,
    },
    widgets: allowedWidgets.map((w) => ({
      id: w.id,
      title: w.title,
      description: w.description,
      defaultSize: w.defaultSize,
      defaultEnabled: w.defaultEnabled,
      defaultSettings: w.defaultSettings,
      features: [...w.features],
      moduleId: w.moduleId,
      icon: w.icon,
      loaderKey: w.key,
      supportsRefresh: w.supportsRefresh,
    })),
  })
}

async function handleFeatureCheckFastPath(
  request: Request,
  env: EdgeFastPathEnv,
  cookies: Map<string, string>,
): Promise<Response | null> {
  if (hasApiKeyHeader(request)) return null

  const cloned = request.clone()
  let body: Record<string, unknown>
  try {
    body = (await cloned.json()) as Record<string, unknown>
  } catch {
    return fastJsonResponse({ ok: false, error: 'Invalid request' }, 400)
  }

  if (!body || typeof body !== 'object' || !Array.isArray(body.features)) {
    return null
  }
  const features = body.features
  if (features.length > 200 || features.some((f) => typeof f !== 'string' || f.trim().length === 0)) {
    return null
  }

  const reqOrgId =
    typeof body.organizationId === 'string' && body.organizationId.trim().length > 0
      ? body.organizationId.trim()
      : null
  const reqTenantId =
    typeof body.tenantId === 'string' && body.tenantId.trim().length > 0
      ? body.tenantId.trim()
      : null

  if ((reqOrgId && !isValidUuid(reqOrgId)) || (reqTenantId && !isValidUuid(reqTenantId))) {
    return null
  }

  const resolved = await resolveEdgePrincipal({
    request,
    env,
    cookies,
    tenantOverride: reqTenantId,
    orgOverride: reqOrgId,
  })
  if (resolved === 'unsupported') return null
  const { principal } = resolved
  if (!principal) {
    return fastJsonResponse({ ok: false, error: 'Unauthorized' }, 401)
  }

  if (features.length === 0) {
    return fastJsonResponse({ ok: true, granted: [], userId: principal.sub })
  }

  // If caller asked for an explicit org scope and principal has org-restricted ACLs, ensure org is accessible
  if (reqOrgId && principal.selectionRejected) {
    return fastJsonResponse({ ok: false, granted: [], userId: principal.sub })
  }

  const granted = (features as string[]).filter((f) =>
    hasAllFeatures(principal.features, [f], principal.isSuperAdmin),
  )
  return fastJsonResponse({
    ok: granted.length === features.length,
    granted,
    userId: principal.sub,
  })
}

async function handleAiActionsFastPath(
  url: URL,
  d1: CloudflareD1Database,
  principal: ResolvedEdgePrincipal | null,
): Promise<Response | null> {
  if (!principal) {
    return fastJsonResponse({ error: 'Unauthorized', code: 'unauthenticated' }, 401)
  }
  if (!hasAllFeatures(principal.features, ['ai_assistant.view'], principal.isSuperAdmin)) {
    return fastJsonResponse(
      { error: 'Caller lacks required feature "ai_assistant.view".', code: 'forbidden' },
      403,
    )
  }

  for (const key of url.searchParams.keys()) {
    if (!['status', 'channel', 'toolName', 'mine', 'page', 'pageSize'].includes(key)) {
      return null
    }
  }

  const page = url.searchParams.has('page') ? Number(url.searchParams.get('page')) : 1
  const pageSize = url.searchParams.has('pageSize') ? Number(url.searchParams.get('pageSize')) : 25
  if (!Number.isInteger(page) || page < 1 || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) {
    return null
  }

  if (!principal.effectiveTenantId) {
    return fastJsonResponse({ items: [], total: 0, page, pageSize })
  }

  const canApproveAny = hasAllFeatures(
    principal.features,
    ['ai_assistant.pending_actions.approve'],
    principal.isSuperAdmin,
  )
  const mineOnly = url.searchParams.get('mine') === 'true' || !canApproveAny

  const whereParts: string[] = ['tenant_id = ?']
  const binds: unknown[] = [principal.effectiveTenantId]

  if (principal.effectiveOrgId) {
    whereParts.push('organization_id = ?')
    binds.push(principal.effectiveOrgId)
  } else {
    whereParts.push('organization_id IS NULL')
  }

  if (mineOnly) {
    whereParts.push('created_by_user_id = ?')
    binds.push(principal.sub)
  } else {
    whereParts.push(`(created_by_user_id = ? OR channel != 'agent')`)
    binds.push(principal.sub)
  }

  const status = url.searchParams.get('status')
  if (status) {
    whereParts.push('status = ?')
    binds.push(status)
  }
  const channel = url.searchParams.get('channel')
  if (channel) {
    whereParts.push('channel = ?')
    binds.push(channel)
  }
  const toolName = url.searchParams.get('toolName')
  if (toolName) {
    whereParts.push('tool_name = ?')
    binds.push(toolName)
  }

  const whereSql = whereParts.join(' AND ')
  const offset = (page - 1) * pageSize

  const [countRes, rowsRes] = await d1.batch<Record<string, unknown>>([
    d1.prepare(`SELECT COUNT(*) AS cnt FROM ai_pending_actions WHERE ${whereSql}`).bind(...binds),
    d1
      .prepare(
        `SELECT id, agent_id, tool_name, status, field_diff, records, failed_records,
                side_effects_summary, attachment_ids, target_entity_type, target_record_id,
                record_version, queue_mode, execution_result, created_at, expires_at,
                resolved_at, resolved_by_user_id, channel, created_by_user_id, api_key_id
         FROM ai_pending_actions
         WHERE ${whereSql}
         ORDER BY created_at DESC
         LIMIT ? OFFSET ?`,
      )
      .bind(...binds, pageSize, offset),
  ])

  const rows = rowsRes?.results ?? []
  for (const r of rows) {
    if (looksEncrypted(r.field_diff) || looksEncrypted(r.records)) return null
  }

  const items = rows.map((r) => {
    const fieldDiff = parseJsonUnknown<unknown[]>(r.field_diff, [])
    const records = parseJsonUnknown<unknown[] | null>(r.records, null)
    const failedRecords = parseJsonUnknown<unknown[] | null>(r.failed_records, null)
    const attachmentIds = parseJsonStringArray(r.attachment_ids) ?? []
    return {
      id: String(r.id),
      agentId: String(r.agent_id),
      toolName: String(r.tool_name),
      status: String(r.status),
      fieldDiff: Array.isArray(fieldDiff) ? fieldDiff : [],
      records: Array.isArray(records) && records.length > 0 ? records : null,
      failedRecords: Array.isArray(failedRecords) && failedRecords.length > 0 ? failedRecords : null,
      sideEffectsSummary: r.side_effects_summary ?? null,
      attachmentIds,
      targetEntityType: r.target_entity_type ?? null,
      targetRecordId: r.target_record_id ?? null,
      recordVersion: r.record_version ?? null,
      queueMode: String(r.queue_mode ?? 'inline'),
      executionResult: parseJsonUnknown<Record<string, unknown> | null>(r.execution_result, null),
      createdAt: toIsoTimestamp(r.created_at),
      expiresAt: toIsoTimestamp(r.expires_at),
      resolvedAt: toOptionalIsoTimestamp(r.resolved_at),
      resolvedByUserId: r.resolved_by_user_id ?? null,
      channel: String(r.channel ?? 'agent'),
      requester: {
        userId: r.created_by_user_id == null ? null : String(r.created_by_user_id),
        apiKeyId: r.api_key_id == null ? null : String(r.api_key_id),
      },
    }
  })

  return fastJsonResponse({
    items,
    total: Number(countRes?.results?.[0]?.cnt ?? 0),
    page,
    pageSize,
  })
}

async function handleAiConversationsFastPath(
  url: URL,
  d1: CloudflareD1Database,
  principal: ResolvedEdgePrincipal | null,
): Promise<Response | null> {
  if (!principal) {
    return fastJsonResponse({ error: 'Unauthorized', code: 'unauthenticated' }, 401)
  }
  if (!hasAllFeatures(principal.features, ['ai_assistant.view'], principal.isSuperAdmin)) {
    return fastJsonResponse(
      { error: 'Caller lacks required feature "ai_assistant.view".', code: 'forbidden' },
      403,
    )
  }

  if (url.searchParams.has('cursor')) return null
  for (const key of url.searchParams.keys()) {
    if (!['agent', 'status', 'limit'].includes(key)) return null
  }

  const limit = url.searchParams.has('limit') ? Number(url.searchParams.get('limit')) : 50
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) return null

  if (!principal.effectiveTenantId) {
    return fastJsonResponse({ items: [], nextCursor: null, nextPageToken: null })
  }

  const canManage = hasAllFeatures(
    principal.features,
    ['ai_assistant.conversations.manage'],
    principal.isSuperAdmin,
  )

  const whereParts: string[] = ['c.tenant_id = ?', 'c.deleted_at IS NULL']
  const binds: unknown[] = [principal.effectiveTenantId]

  if (principal.effectiveOrgId) {
    whereParts.push('c.organization_id = ?')
    binds.push(principal.effectiveOrgId)
  } else {
    whereParts.push('c.organization_id IS NULL')
  }

  if (!canManage) {
    whereParts.push(
      `(c.owner_user_id = ? OR EXISTS (
         SELECT 1 FROM ai_chat_conversation_participants p
         WHERE p.conversation_id = c.conversation_id
           AND p.tenant_id = c.tenant_id
           AND p.user_id = ?
           AND p.deleted_at IS NULL
       ))`,
    )
    binds.push(principal.sub, principal.sub)
  }

  const agent = url.searchParams.get('agent')
  if (agent) {
    whereParts.push('c.agent_id = ?')
    binds.push(agent)
  }
  const status = url.searchParams.get('status')
  if (status) {
    if (status !== 'open' && status !== 'closed') return null
    whereParts.push('c.status = ?')
    binds.push(status)
  }

  const rowsRes = await d1
    .prepare(
      `SELECT c.id, c.conversation_id, c.agent_id, c.owner_user_id, c.title,
              c.status, c.visibility, c.page_context, c.last_message_at,
              c.imported_from_local_at, c.created_at, c.updated_at,
              (SELECT COUNT(*) FROM ai_chat_conversation_participants p2
               WHERE p2.conversation_id = c.conversation_id
                 AND p2.tenant_id = c.tenant_id
                 AND p2.deleted_at IS NULL) AS participant_count
       FROM ai_chat_conversations c
       WHERE ${whereParts.join(' AND ')}
       ORDER BY CASE WHEN c.last_message_at IS NULL THEN 0 ELSE 1 END ASC,
                c.last_message_at DESC,
                c.created_at DESC,
                c.id DESC
       LIMIT ?`,
    )
    .bind(...binds, limit + 1)
    .all<Record<string, unknown>>()

  // If pagination token is needed, let upstream encode opaque nextPageToken
  if (rowsRes.results.length > limit) {
    return null
  }

  for (const r of rowsRes.results) {
    if (looksEncrypted(r.title)) return null
  }

  const items = rowsRes.results.map((r) => ({
    conversationId: String(r.conversation_id),
    agentId: String(r.agent_id),
    title: r.title ?? null,
    status: String(r.status ?? 'open'),
    visibility: String(r.visibility ?? 'private'),
    pageContext: parseJsonUnknown<Record<string, unknown> | null>(r.page_context, null),
    createdAt: toIsoTimestamp(r.created_at),
    updatedAt: toIsoTimestamp(r.updated_at),
    lastMessageAt: toOptionalIsoTimestamp(r.last_message_at),
    importedFromLocalAt: toOptionalIsoTimestamp(r.imported_from_local_at),
    participantCount: Number(r.participant_count ?? 0),
    isOwner: String(r.owner_user_id) === principal.sub,
  }))

  return fastJsonResponse({
    items,
    nextCursor: null,
    nextPageToken: null,
  })
}

async function handleEventsStreamSseFastPath(
  request: Request,
  env: EdgeFastPathEnv,
  cookies: Map<string, string>,
): Promise<Response | null> {
  if (hasApiKeyHeader(request)) {
    return new Response('Unauthorized', { status: 401 })
  }

  const resolved = await resolveEdgePrincipal({ request, env, cookies })
  if (resolved === 'unsupported') return null
  const { principal } = resolved
  if (!principal || !principal.effectiveTenantId || principal.selectionRejected) {
    return new Response('Unauthorized', { status: 401 })
  }

  const encoder = new TextEncoder()
  let heartbeatTimer: ReturnType<typeof setInterval> | null = null
  let maxAgeTimer: ReturnType<typeof setTimeout> | null = null
  let closed = false
  let controllerRef: ReadableStreamDefaultController<Uint8Array> | null = null

  const cleanup = () => {
    if (closed) return
    closed = true
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer)
      heartbeatTimer = null
    }
    if (maxAgeTimer) {
      clearTimeout(maxAgeTimer)
      maxAgeTimer = null
    }
    request.signal.removeEventListener('abort', onAbort)
    try {
      controllerRef?.close()
    } catch {
      // Already closed
    }
    controllerRef = null
  }

  const onAbort = () => cleanup()

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controllerRef = controller
      controller.enqueue(encoder.encode(': connected\n\n'))
      heartbeatTimer = setInterval(() => {
        if (closed) return
        try {
          controller.enqueue(encoder.encode(':heartbeat\ndata: :heartbeat\n\n'))
        } catch {
          cleanup()
        }
      }, SSE_HEARTBEAT_MS)
      maxAgeTimer = setTimeout(() => {
        cleanup()
      }, SSE_MAX_AGE_MS)
    },
    cancel() {
      cleanup()
    },
  })

  request.signal.addEventListener('abort', onAbort, { once: true })
  if (request.signal.aborted) cleanup()

  return new Response(stream, {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
      'X-OM-Fast-Path': 'edge-sse',
    },
  })
}

export function isEdgeCacheableMetadataGet(pathname: string): 'ai' | 'meta' | null {
  if (
    pathname === '/api/ai_assistant/tools' ||
    pathname === '/api/ai_assistant/ai/agents' ||
    pathname === '/api/ai_assistant/ai/actions' ||
    pathname === '/api/ai_assistant/ai/conversations' ||
    /^\/api\/ai_assistant\/ai\/agents\/[^/]+\/models$/.test(pathname)
  ) {
    return 'ai'
  }
  if (
    pathname === '/api/auth/admin/nav' ||
    pathname === '/api/entities/definitions' ||
    pathname === '/api/customers/pipelines' ||
    pathname === '/api/customers/pipeline-stages' ||
    pathname === '/api/customers/deals' ||
    pathname === '/api/customers/deals/summary' ||
    pathname === '/api/customers/companies' ||
    pathname === '/api/customers/people' ||
    pathname.startsWith('/api/customers/dictionaries/') ||
    pathname.startsWith('/api/perspectives/')
  ) {
    return 'meta'
  }
  return null
}

function getDefaultEdgeCache(): Cache | null {
  const cachesObj = (globalThis as unknown as { caches?: { default?: Cache } }).caches
  return cachesObj?.default ?? null
}

export async function tryServeEdgeFastPath(params: {
  request: Request
  env: EdgeFastPathEnv
  ctx: CloudflareExecutionContext
}): Promise<EdgeFastPathResult | null> {
  const { request, env, ctx } = params
  void ctx
  const method = request.method.toUpperCase()
  const url = new URL(request.url)
  const { pathname } = url

  if (method !== 'GET' && !(method === 'POST' && pathname === '/api/auth/feature-check')) {
    return null
  }

  const cookies = readCookieMap(request.headers.get('cookie'))

  // 1. Unauthenticated Public HTML Shells (/start, /login, /privacy, /reset, /terms)
  if (method === 'GET' && PUBLIC_SHELL_PATHS.has(pathname)) {
    const hasAuth =
      Boolean(extractBearerOrCookieJwt(request, cookies)) || hasApiKeyHeader(request)
    const isRsc =
      request.headers.has('rsc') ||
      request.headers.has('next-router-state-tree') ||
      url.searchParams.has('_rsc')
    if (!hasAuth && !isRsc) {
      const memKey = `${url.origin}${pathname}${url.search}`
      const memHit = publicHtmlMemoryCache.get(memKey)
      if (memHit && memHit.expiresAtMs > Date.now()) {
        return {
          slice: 'edge-cache',
          response: new Response(memHit.bodyText, {
            status: 200,
            headers: {
              'content-type': memHit.contentType,
              'cache-control': `public, max-age=60, s-maxage=${PUBLIC_HTML_CACHE_TTL_SEC}`,
              'x-om-fast-path': 'edge-cache',
            },
          }),
        }
      }
      const cfCache = getDefaultEdgeCache()
      if (cfCache) {
        try {
          const cacheKeyReq = new Request(`${url.origin}/__om_edge_html_v1${pathname}${url.search}`, {
            method: 'GET',
          })
          const cachedRes = await cfCache.match(cacheKeyReq)
          if (cachedRes) {
            const headers = new Headers(cachedRes.headers)
            headers.set('x-om-fast-path', 'edge-cache')
            return {
              slice: 'edge-cache',
              response: new Response(cachedRes.body, { status: cachedRes.status, headers }),
            }
          }
        } catch {
          // Ignore Cache API errors
        }
      }
      if (env.CACHE_KV) {
        try {
          const kvHtml = await env.CACHE_KV.get(`_om:html:v1:${pathname}${url.search}`)
          if (kvHtml) {
            publicHtmlMemoryCache.set(memKey, {
              bodyText: kvHtml,
              contentType: 'text/html; charset=utf-8',
              expiresAtMs: Date.now() + PUBLIC_HTML_CACHE_TTL_SEC * 1000,
            })
            return {
              slice: 'edge-cache',
              response: new Response(kvHtml, {
                status: 200,
                headers: {
                  'content-type': 'text/html; charset=utf-8',
                  'cache-control': `public, max-age=60, s-maxage=${PUBLIC_HTML_CACHE_TTL_SEC}`,
                  'x-om-fast-path': 'edge-cache',
                },
              }),
            }
          }
        } catch {
          // Ignore KV read errors
        }
      }
    }
    return null
  }

  // 2. Lightweight Authenticated Edge SSE Stream
  if (method === 'GET' && pathname === '/api/events/stream') {
    try {
      const sseRes = await handleEventsStreamSseFastPath(request, env, cookies)
      return sseRes ? { response: sseRes, slice: 'edge-sse' } : null
    } catch {
      return null
    }
  }

  // 3. Authenticated POST /api/auth/feature-check
  if (method === 'POST' && pathname === '/api/auth/feature-check') {
    try {
      const fcRes = await handleFeatureCheckFastPath(request, env, cookies)
      return fcRes ? { response: fcRes, slice: 'mercato-edge' } : null
    } catch {
      return null
    }
  }

  // 4. Direct D1 Fast-Path GET Endpoints
  const isDirectD1Target =
    pathname === '/api/directory/organization-switcher' ||
    pathname === '/api/notifications/unread-count' ||
    pathname === '/api/notifications' ||
    pathname === '/api/messages/unread-count' ||
    pathname === '/api/messages' ||
    pathname === '/api/progress/active' ||
    pathname === '/api/dashboards/layout' ||
    pathname === '/api/customers/dashboard/widgets/new-customers' ||
    pathname === '/api/customers/dashboard/widgets/new-deals' ||
    pathname === '/api/customers/dashboard/widgets/next-interactions' ||
    pathname === '/api/customers/dashboard/widgets/customer-todos' ||
    pathname === '/api/ai_assistant/ai/actions' ||
    pathname === '/api/ai_assistant/ai/conversations'

  if (isDirectD1Target && env.CRM_DB) {
    try {
      const tenantOverride = url.searchParams.get('tenantId')
      const orgOverride = url.searchParams.get('organizationId')
      const resolved = await resolveEdgePrincipal({
        request,
        env,
        cookies,
        tenantOverride: tenantOverride && isValidUuid(tenantOverride) ? tenantOverride : null,
        orgOverride: orgOverride && isValidUuid(orgOverride) ? orgOverride : null,
      })
      if (resolved !== 'unsupported') {
        const { principal } = resolved
        const d1 = env.CRM_DB
        let res: Response | null = null

        switch (pathname) {
          case '/api/directory/organization-switcher':
            res = await handleOrganizationSwitcherFastPath(url, principal)
            break
          case '/api/notifications/unread-count':
            res = await handleNotificationsUnreadCountFastPath(d1, principal)
            break
          case '/api/notifications':
            res = await handleNotificationsListFastPath(url, d1, principal)
            break
          case '/api/messages/unread-count':
            res = await handleMessagesUnreadCountFastPath(d1, principal)
            break
          case '/api/messages':
            res = await handleMessagesListFastPath(url, d1, principal)
            break
          case '/api/progress/active':
            res = await handleProgressActiveFastPath(d1, principal)
            break
          case '/api/dashboards/layout':
            res = await handleDashboardLayoutFastPath(d1, principal)
            break
          case '/api/customers/dashboard/widgets/new-customers':
            res = await handleNewCustomersWidgetFastPath(url, d1, principal)
            break
          case '/api/customers/dashboard/widgets/new-deals':
            res = await handleNewDealsWidgetFastPath(url, d1, principal)
            break
          case '/api/customers/dashboard/widgets/next-interactions':
            res = await handleNextInteractionsWidgetFastPath(url, d1, principal)
            break
          case '/api/customers/dashboard/widgets/customer-todos':
            res = await handleCustomerTodosWidgetFastPath(url, d1, principal)
            break
          case '/api/ai_assistant/ai/actions':
            res = await handleAiActionsFastPath(url, d1, principal)
            break
          case '/api/ai_assistant/ai/conversations':
            res = await handleAiConversationsFastPath(url, d1, principal)
            break
        }

        if (res) {
          return { response: res, slice: 'mercato-edge' }
        }
      }
    } catch {
      // Seamless fallback to upstream Worker slice on any unexpected error
    }
  }

  // 5. Authenticated Backend HTML Shell Cache (/backend, /backend/customers/deals, /backend/customers/deals/pipeline)
  if (method === 'GET' && AUTH_HTML_SHELL_PATHS.has(pathname) && !hasApiKeyHeader(request)) {
    const isRsc =
      request.headers.has('rsc') ||
      request.headers.has('next-router-state-tree') ||
      request.headers.get('next-router-prefetch') === '1' ||
      url.searchParams.has('_rsc')
    if (!isRsc && env.CRM_DB) {
      const resolved = await resolveEdgePrincipal({ request, env, cookies })
      if (resolved !== 'unsupported' && resolved.principal && resolved.principal.effectiveTenantId) {
        const p = resolved.principal
        const locale = resolveLocaleCacheSegment(request, cookies)
        const collapsed = cookies.get('om_sidebar_collapsed') ?? '0'
        const epoch = resolved.epoch
        const shellKey = `${url.origin}/__om_auth_html_v1/${p.sub}/${p.effectiveTenantId}/${p.effectiveOrgId ?? 'all'}/${locale}/${collapsed}/${epoch}${pathname}${url.search}`
        const memHit = edgeResponseMemoryCache.get(shellKey)
        if (memHit && memHit.expiresAtMs > Date.now() && memHit.epoch === epoch) {
          return {
            slice: 'edge-cache',
            response: new Response(memHit.bodyText, {
              status: 200,
              headers: {
                'content-type': memHit.contentType,
                'cache-control': 'private, no-store',
                'x-om-fast-path': 'edge-cache',
              },
            }),
          }
        }
        const cfCache = getDefaultEdgeCache()
        if (cfCache) {
          try {
            const cfHit = await cfCache.match(new Request(shellKey, { method: 'GET' }))
            if (cfHit) {
              const headers = new Headers(cfHit.headers)
              headers.set('cache-control', 'private, no-store')
              headers.set('x-om-fast-path', 'edge-cache')
              return {
                slice: 'edge-cache',
                response: new Response(cfHit.body, { status: cfHit.status, headers }),
              }
            }
          } catch {
            // Ignore Cache API errors
          }
        }
        if (env.CACHE_KV) {
          try {
            const kvKey = `_om:auth_html:v1:${p.sub}:${p.effectiveTenantId}:${p.effectiveOrgId ?? 'all'}:${locale}:${collapsed}:${epoch}:${pathname}${url.search}`
            const kvHtml = await env.CACHE_KV.get(kvKey)
            if (kvHtml) {
              edgeResponseMemoryCache.set(shellKey, {
                status: 200,
                contentType: 'text/html; charset=utf-8',
                bodyText: kvHtml,
                cacheControl: 'private, no-store',
                expiresAtMs: Date.now() + AUTH_HTML_SHELL_CACHE_TTL_MS,
                tenantKey: p.effectiveTenantId.toLowerCase(),
                epoch,
              })
              return {
                slice: 'edge-cache',
                response: new Response(kvHtml, {
                  status: 200,
                  headers: {
                    'content-type': 'text/html; charset=utf-8',
                    'cache-control': 'private, no-store',
                    'x-om-fast-path': 'edge-cache',
                  },
                }),
              }
            }
          } catch {
            // Ignore KV read errors
          }
        }
      }
    }
  }

  // 6. Per-(userId, tenantId, orgId, epoch) Edge Cache for Read-Only AI & CRM Metadata Routes
  const cacheCategory = isEdgeCacheableMetadataGet(pathname)
  if (cacheCategory && !hasApiKeyHeader(request)) {
    const rawToken = extractBearerOrCookieJwt(request, cookies)
    const claims = rawToken ? await verifyEdgeStaffJwt(rawToken, env.JWT_SECRET) : null
    if (claims) {
      const selectedTenant = cookies.get(TENANT_COOKIE_NAME) ?? claims.tenantId ?? 'none'
      const selectedOrg = cookies.get(ORG_COOKIE_NAME) ?? claims.orgId ?? 'none'
      const locale = resolveLocaleCacheSegment(request, cookies)
      const epoch = await resolveTenantEpoch(
        isValidUuid(selectedTenant) ? selectedTenant : claims.tenantId,
        cookies,
        env.CACHE_KV,
      )
      const cacheKey = `${url.origin}/__om_meta_v1/${claims.sub}/${selectedTenant}/${selectedOrg}/${locale}/${epoch}${pathname}${url.search}`

      const memHit = edgeResponseMemoryCache.get(cacheKey)
      if (memHit && memHit.expiresAtMs > Date.now() && memHit.epoch === epoch) {
        return {
          slice: 'edge-cache',
          response: new Response(memHit.bodyText, {
            status: memHit.status,
            headers: {
              'content-type': memHit.contentType,
              'cache-control': memHit.cacheControl,
              'x-om-fast-path': 'edge-cache',
            },
          }),
        }
      }

      const cfCache = getDefaultEdgeCache()
      if (cfCache) {
        try {
          const hit = await cfCache.match(new Request(cacheKey, { method: 'GET' }))
          if (hit) {
            const headers = new Headers(hit.headers)
            headers.set('x-om-fast-path', 'edge-cache')
            return {
              slice: 'edge-cache',
              response: new Response(hit.body, { status: hit.status, headers }),
            }
          }
        } catch {
          // Ignore Cache API errors
        }
      }

      if (env.CACHE_KV) {
        try {
          const kvKey = `_om:meta:v1:${claims.sub}:${selectedTenant}:${selectedOrg}:${locale}:${epoch}:${pathname}${url.search}`
          const kvJson = await env.CACHE_KV.get(kvKey)
          if (kvJson) {
            const ttlMs = cacheCategory === 'ai' ? AI_METADATA_CACHE_TTL_MS : METADATA_CACHE_TTL_MS
            const tenantKey = (isValidUuid(selectedTenant) ? selectedTenant : claims.tenantId ?? '__global__').toLowerCase()
            edgeResponseMemoryCache.set(cacheKey, {
              status: 200,
              contentType: 'application/json; charset=utf-8',
              bodyText: kvJson,
              cacheControl: 'private, no-store',
              expiresAtMs: Date.now() + ttlMs,
              tenantKey,
              epoch,
            })
            return {
              slice: 'edge-cache',
              response: new Response(kvJson, {
                status: 200,
                headers: {
                  'content-type': 'application/json; charset=utf-8',
                  'cache-control': 'private, no-store',
                  'x-om-fast-path': 'edge-cache',
                },
              }),
            }
          }
        } catch {
          // Ignore KV read errors
        }
      }
    }
  }

  return null
}

export async function maybePopulateEdgeCachesAfterUpstream(params: {
  request: Request
  env: EdgeFastPathEnv
  ctx: CloudflareExecutionContext
  response: Response
}): Promise<Response> {
  const { request, env, ctx, response } = params
  if (request.method.toUpperCase() !== 'GET' || response.status !== 200) {
    return response
  }
  if (response.headers.has('set-cookie')) {
    return response
  }

  const url = new URL(request.url)
  const { pathname } = url
  const cookies = readCookieMap(request.headers.get('cookie'))

  // 1. Store clean 200 text/html public shell responses
  if (PUBLIC_SHELL_PATHS.has(pathname)) {
    const hasAuth =
      Boolean(extractBearerOrCookieJwt(request, cookies)) || hasApiKeyHeader(request)
    const isRsc =
      request.headers.has('rsc') ||
      request.headers.has('next-router-state-tree') ||
      url.searchParams.has('_rsc')
    const contentType = response.headers.get('content-type') ?? ''
    if (!hasAuth && !isRsc && contentType.includes('text/html')) {
      const cloned = response.clone()
      ctx.waitUntil(
        (async () => {
          try {
            const bodyText = await cloned.text()
            const memKey = `${url.origin}${pathname}${url.search}`
            pruneMapIfNeeded(publicHtmlMemoryCache, 50)
            publicHtmlMemoryCache.set(memKey, {
              bodyText,
              contentType,
              expiresAtMs: Date.now() + PUBLIC_HTML_CACHE_TTL_SEC * 1000,
            })
            const cfCache = getDefaultEdgeCache()
            if (cfCache) {
              const cacheKeyReq = new Request(
                `${url.origin}/__om_edge_html_v1${pathname}${url.search}`,
                { method: 'GET' },
              )
              await cfCache.put(
                cacheKeyReq,
                new Response(bodyText, {
                  status: 200,
                  headers: {
                    'content-type': contentType,
                    'cache-control': `public, max-age=${PUBLIC_HTML_CACHE_TTL_SEC}`,
                  },
                }),
              )
            }
            if (env.CACHE_KV) {
              await env.CACHE_KV.put(`_om:html:v1:${pathname}${url.search}`, bodyText, {
                expirationTtl: PUBLIC_HTML_CACHE_TTL_SEC,
              })
            }
          } catch {
            // Best-effort cache write
          }
        })(),
      )
    }
    return response
  }

  // 1b. Store clean 200 text/html authenticated backend shell responses
  if (AUTH_HTML_SHELL_PATHS.has(pathname) && !hasApiKeyHeader(request)) {
    const isRsc =
      request.headers.has('rsc') ||
      request.headers.has('next-router-state-tree') ||
      request.headers.get('next-router-prefetch') === '1' ||
      url.searchParams.has('_rsc')
    const contentType = response.headers.get('content-type') ?? ''
    if (!isRsc && contentType.includes('text/html') && env.CRM_DB) {
      const resolved = await resolveEdgePrincipal({ request, env, cookies })
      if (resolved !== 'unsupported' && resolved.principal && resolved.principal.effectiveTenantId) {
        const p = resolved.principal
        const locale = resolveLocaleCacheSegment(request, cookies)
        const collapsed = cookies.get('om_sidebar_collapsed') ?? '0'
        const epoch = resolved.epoch
        const shellKey = `${url.origin}/__om_auth_html_v1/${p.sub}/${p.effectiveTenantId}/${p.effectiveOrgId ?? 'all'}/${locale}/${collapsed}/${epoch}${pathname}${url.search}`
        const kvKey = `_om:auth_html:v1:${p.sub}:${p.effectiveTenantId}:${p.effectiveOrgId ?? 'all'}:${locale}:${collapsed}:${epoch}:${pathname}${url.search}`
        const cloned = response.clone()
        ctx.waitUntil(
          (async () => {
            try {
              const bodyText = await cloned.text()
              pruneMapIfNeeded(edgeResponseMemoryCache, 300)
              edgeResponseMemoryCache.set(shellKey, {
                status: 200,
                contentType,
                bodyText,
                cacheControl: 'private, no-store',
                expiresAtMs: Date.now() + AUTH_HTML_SHELL_CACHE_TTL_MS,
                tenantKey: p.effectiveTenantId!.toLowerCase(),
                epoch,
              })
              const cfCache = getDefaultEdgeCache()
              if (cfCache) {
                await cfCache.put(
                  new Request(shellKey, { method: 'GET' }),
                  new Response(bodyText, {
                    status: 200,
                    headers: {
                      'content-type': contentType,
                      'cache-control': `public, max-age=${Math.floor(AUTH_HTML_SHELL_CACHE_TTL_MS / 1000)}`,
                    },
                  }),
                )
              }
              if (env.CACHE_KV) {
                await env.CACHE_KV.put(kvKey, bodyText, {
                  expirationTtl: Math.floor(AUTH_HTML_SHELL_CACHE_TTL_MS / 1000),
                })
              }
            } catch {
              // Best-effort cache write
            }
          })(),
        )
      }
    }
    return response
  }

  // 2. Store authenticated read-only AI & CRM metadata responses keyed by epoch
  const cacheCategory = isEdgeCacheableMetadataGet(pathname)
  if (cacheCategory && !hasApiKeyHeader(request)) {
    const contentType = response.headers.get('content-type') ?? ''
    if (!contentType.includes('application/json')) return response
    const rawToken = extractBearerOrCookieJwt(request, cookies)
    const claims = rawToken ? await verifyEdgeStaffJwt(rawToken, env.JWT_SECRET) : null
    if (claims) {
      const selectedTenant = cookies.get(TENANT_COOKIE_NAME) ?? claims.tenantId ?? 'none'
      const selectedOrg = cookies.get(ORG_COOKIE_NAME) ?? claims.orgId ?? 'none'
      const locale = resolveLocaleCacheSegment(request, cookies)
      const tenantKey = (isValidUuid(selectedTenant) ? selectedTenant : claims.tenantId ?? '__global__').toLowerCase()
      const epoch = await resolveTenantEpoch(
        isValidUuid(selectedTenant) ? selectedTenant : claims.tenantId,
        cookies,
        env.CACHE_KV,
      )
      const ttlMs = cacheCategory === 'ai' ? AI_METADATA_CACHE_TTL_MS : METADATA_CACHE_TTL_MS
      const cacheKey = `${url.origin}/__om_meta_v1/${claims.sub}/${selectedTenant}/${selectedOrg}/${locale}/${epoch}${pathname}${url.search}`

      const cloned = response.clone()
      ctx.waitUntil(
        (async () => {
          try {
            const bodyText = await cloned.text()
            pruneMapIfNeeded(edgeResponseMemoryCache, 300)
            edgeResponseMemoryCache.set(cacheKey, {
              status: 200,
              contentType,
              bodyText,
              cacheControl: 'private, no-store',
              expiresAtMs: Date.now() + ttlMs,
              tenantKey,
              epoch,
            })
            const cfCache = getDefaultEdgeCache()
            if (cfCache) {
              await cfCache.put(
                new Request(cacheKey, { method: 'GET' }),
                new Response(bodyText, {
                  status: 200,
                  headers: {
                    'content-type': contentType,
                    'cache-control': `public, max-age=${Math.floor(ttlMs / 1000)}`,
                  },
                }),
              )
            }
            if (env.CACHE_KV) {
              const kvKey = `_om:meta:v1:${claims.sub}:${selectedTenant}:${selectedOrg}:${locale}:${epoch}:${pathname}${url.search}`
              await env.CACHE_KV.put(kvKey, bodyText, {
                expirationTtl: Math.max(60, Math.floor(ttlMs / 1000)),
              })
            }
          } catch {
            // Best-effort cache write
          }
        })(),
      )
    }
  }

  return response
}
