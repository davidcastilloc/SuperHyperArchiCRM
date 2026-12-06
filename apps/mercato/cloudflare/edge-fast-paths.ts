import {
  isCloudflareRuntimeError,
  resolveTenantD1Database,
  type CloudflareD1Database,
  type CloudflareD1PreparedStatement,
  type CloudflareExecutionContext,
  type CloudflareKvNamespace,
  type OpenMercatoCloudflareEnv,
} from '@open-mercato/cloudflare-runtime'

export type EdgeFastPathEnv = OpenMercatoCloudflareEnv & {
  JWT_SECRET?: string
  TENANT_DATA_ENCRYPTION?: string
  APP_URL?: string
  OM_ENABLE_START_PAGE?: string
  OM_FORCE_CREDENTIAL_ROTATION?: string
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

export interface ResolvedEdgePrincipal {
  sub: string
  sid: string | null
  email: string | null
  userName: string | null
  homeTenantId: string | null
  homeOrgId: string | null
  effectiveTenantId: string | null
  effectiveOrgId: string | null
  selectedOrgId: string | null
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

export type EdgeCacheDomain =
  | 'deals'
  | 'interactions'
  | 'entities'
  | 'dictionaries'
  | 'perspectives'
  | 'dashboards'
  | 'shell'
  | 'ai_meta'

const ALL_CACHE_DOMAINS: readonly EdgeCacheDomain[] = [
  'deals',
  'interactions',
  'entities',
  'dictionaries',
  'perspectives',
  'dashboards',
  'shell',
  'ai_meta',
]

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const UUID_PATH_SEGMENT_RE = /(?:^|\/)[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:\/|$)/i
const ALL_ORGS_SENTINEL = '__all__'
const EPOCH_COOKIE_NAME = 'om_edge_epoch'
const DOMAIN_EPOCHS_COOKIE_NAME = 'om_edge_epochs'
const TENANT_COOKIE_NAME = 'om_selected_tenant'
const ORG_COOKIE_NAME = 'om_selected_org'
const PRINCIPAL_CACHE_TTL_MS = 60_000
const AI_METADATA_CACHE_TTL_MS = 900_000
const METADATA_CACHE_TTL_MS = 900_000
const ENTITIES_CACHE_TTL_MS = 1_800_000
const AUTH_HTML_SHELL_CACHE_TTL_MS = 600_000
const PUBLIC_HTML_CACHE_TTL_SEC = 600
const KV_EPOCH_SYNC_INTERVAL_MS = 5_000
const SSE_HEARTBEAT_MS = 25_000
const SSE_MAX_AGE_MS = 55_000
const RSC_VARY_HEADER = 'RSC, Next-Router-State-Tree, Next-Router-Prefetch, Next-Router-Segment-Prefetch'

const PUBLIC_SHELL_PATHS = new Set(['/start', '/login', '/privacy', '/reset', '/terms'])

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
  { derivedKey: CryptoKey; rawKey: CryptoKey }
>()

// Per-(tenant, domain) mutation epoch state so mutations only invalidate their affected domain
const domainEpochState = new Map<string, { epoch: number; lastKvCheckMs: number }>()
const domainFallbackEpoch = new Map<EdgeCacheDomain, number>()
let monotonicEpochCounter = 1

// Short-lived in-memory caches (bounded to prevent memory leaks)
interface CachedEntry<T> {
  value: T
  expiresAtMs: number
  tenantKey: string
  epoch: number
}

const principalMemoCache = new Map<string, CachedEntry<ResolvedEdgePrincipal | null>>()

interface CachedHttpPayload {
  status: number
  contentType: string
  bodyText: string
  cacheControl: string
  expiresAtMs: number
  tenantKey: string
  domain: EdgeCacheDomain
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
  domainEpochState.clear()
  domainFallbackEpoch.clear()
  principalMemoCache.clear()
  edgeResponseMemoryCache.clear()
  publicHtmlMemoryCache.clear()
  monotonicEpochCounter = 1
}

export function isValidUuid(value: unknown): value is string {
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
  const resolved = { derivedKey, rawKey }
  hmacKeyCache.set(secret, resolved)
  return resolved
}

export function readCookieMap(cookieHeader: string | null): Map<string, string> {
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

export function extractBearerOrCookieJwt(request: Request, cookies: Map<string, string>): string | null {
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

function parseDomainEpochsCookie(raw: string | undefined): Map<EdgeCacheDomain, number> {
  const out = new Map<EdgeCacheDomain, number>()
  if (!raw) return out
  for (const seg of raw.split('.')) {
    const eq = seg.indexOf('~')
    if (eq <= 0) continue
    const dom = seg.slice(0, eq) as EdgeCacheDomain
    const val = seg.slice(eq + 1)
    if ((ALL_CACHE_DOMAINS as readonly string[]).includes(dom) && /^\d+$/.test(val)) {
      out.set(dom, Number(val))
    }
  }
  return out
}

function serializeDomainEpochsCookie(map: Map<EdgeCacheDomain, number>): string {
  const parts: string[] = []
  for (const dom of ALL_CACHE_DOMAINS) {
    const val = map.get(dom)
    if (val && val > 1) {
      parts.push(`${dom}~${val}`)
    }
  }
  return parts.join('.')
}

export function resolveMutatedDomainsForPathname(pathname: string): EdgeCacheDomain[] {
  if (
    pathname.startsWith('/api/customers/interactions') ||
    pathname.startsWith('/api/customers/todos') ||
    pathname.startsWith('/api/customers/activities') ||
    pathname.startsWith('/api/customers/comments') ||
    pathname.startsWith('/api/customers/notes')
  ) {
    return ['interactions']
  }
  if (
    pathname.startsWith('/api/customers/dictionaries') ||
    pathname.startsWith('/api/dictionaries')
  ) {
    return ['dictionaries']
  }
  if (pathname.startsWith('/api/perspectives')) {
    return ['perspectives']
  }
  if (pathname.startsWith('/api/entities')) {
    return ['entities']
  }
  if (
    pathname.startsWith('/api/customers/deals') ||
    pathname.startsWith('/api/customers/companies') ||
    pathname.startsWith('/api/customers/people') ||
    pathname.startsWith('/api/customers/pipelines') ||
    pathname.startsWith('/api/customers/pipeline-stages') ||
    pathname.startsWith('/api/customers/tags')
  ) {
    return ['deals']
  }
  if (
    pathname.startsWith('/api/ai_assistant/settings') ||
    pathname.startsWith('/api/ai_assistant/ai/agents') ||
    pathname.startsWith('/api/ai_assistant/mcp')
  ) {
    return ['ai_meta']
  }
  if (pathname.startsWith('/api/ai_assistant/')) {
    return ['deals', 'interactions']
  }
  if (pathname.startsWith('/api/dashboards/')) {
    return ['dashboards']
  }
  if (
    pathname.startsWith('/api/auth/') ||
    pathname.startsWith('/api/directory/')
  ) {
    return ['shell']
  }
  return ['deals', 'interactions']
}

export function resolveCacheDomainForReadPathname(pathname: string): EdgeCacheDomain {
  if (pathname.startsWith('/api/dashboards/')) {
    return 'dashboards'
  }
  if (pathname === '/api/entities/definitions' || pathname.startsWith('/api/entities/')) {
    return 'entities'
  }
  if (
    pathname.startsWith('/api/customers/dictionaries/') ||
    pathname.startsWith('/api/dictionaries/')
  ) {
    return 'dictionaries'
  }
  if (pathname.startsWith('/api/perspectives/')) {
    return 'perspectives'
  }
  if (
    pathname === '/api/auth/admin/nav' ||
    pathname.startsWith('/api/auth/sidebar/') ||
    pathname.startsWith('/api/auth/roles')
  ) {
    return 'shell'
  }
  if (
    pathname === '/api/ai_assistant/settings' ||
    pathname === '/api/ai_assistant/tools' ||
    pathname === '/api/ai_assistant/ai/agents' ||
    /^\/api\/ai_assistant\/ai\/agents\/[^/]+\/models$/.test(pathname)
  ) {
    return 'ai_meta'
  }
  if (pathname === '/backend' || pathname.startsWith('/backend/')) {
    return UUID_PATH_SEGMENT_RE.test(pathname) ? 'deals' : 'shell'
  }
  return 'deals'
}

async function resolveDomainEpoch(
  tenantId: string | null,
  domain: EdgeCacheDomain,
  cookies: Map<string, string>,
  kv: CloudflareKvNamespace | undefined,
): Promise<number> {
  const tenantKey = tenantId && isValidUuid(tenantId) ? tenantId.toLowerCase() : '__global__'
  const stateKey = `${tenantKey}::${domain}`

  const legacyCookieRaw = cookies.get(EPOCH_COOKIE_NAME)
  const legacyCookieEpoch =
    legacyCookieRaw && /^\d+$/.test(legacyCookieRaw) ? Number(legacyCookieRaw) : 0
  const domainCookies = parseDomainEpochsCookie(cookies.get(DOMAIN_EPOCHS_COOKIE_NAME))
  const domainCookieEpoch = domainCookies.get(domain) ?? 0
  const fallback = domainFallbackEpoch.get(domain) ?? 1

  const now = Date.now()
  let entry = domainEpochState.get(stateKey)
  if (!entry) {
    entry = {
      epoch: Math.max(fallback, domainCookieEpoch, legacyCookieEpoch, 1),
      lastKvCheckMs: 0,
    }
    domainEpochState.set(stateKey, entry)
  }

  if (domainCookieEpoch > entry.epoch) entry.epoch = domainCookieEpoch
  if (legacyCookieEpoch > entry.epoch) entry.epoch = legacyCookieEpoch
  if (fallback > entry.epoch) entry.epoch = fallback

  if (kv && now - entry.lastKvCheckMs > KV_EPOCH_SYNC_INTERVAL_MS) {
    entry.lastKvCheckMs = now
    try {
      const kvVal = await kv.get(`_om:epoch:v2:${tenantKey}:${domain}`)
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

  const now = Date.now()
  monotonicEpochCounter = Math.max(monotonicEpochCounter + 1, now)
  const nextEpoch = monotonicEpochCounter
  const mutatedDomains = resolveMutatedDomainsForPathname(url.pathname)
  const mutatedSet = new Set<EdgeCacheDomain>(mutatedDomains)

  const candidateTenants = new Set<string>(['__global__'])
  if (claims?.tenantId) candidateTenants.add(claims.tenantId.toLowerCase())
  const cookieTenant = cookies.get(TENANT_COOKIE_NAME)
  if (cookieTenant && isValidUuid(cookieTenant)) {
    candidateTenants.add(cookieTenant.trim().toLowerCase())
  }

  for (const dom of mutatedDomains) {
    domainFallbackEpoch.set(dom, nextEpoch)
    for (const tKey of candidateTenants) {
      domainEpochState.set(`${tKey}::${dom}`, { epoch: nextEpoch, lastKvCheckMs: now })
      if (params.env.CACHE_KV) {
        const kv = params.env.CACHE_KV
        params.ctx.waitUntil(
          kv
            .put(`_om:epoch:v2:${tKey}:${dom}`, String(nextEpoch), { expirationTtl: 3600 })
            .catch(() => {}),
        )
      }
    }
  }

  // Only evict principal memoization when auth/directory/role/dashboard shell state changes
  if (mutatedSet.has('shell')) {
    for (const [k, v] of principalMemoCache.entries()) {
      if (candidateTenants.has(v.tenantKey) || candidateTenants.has('__global__')) {
        principalMemoCache.delete(k)
      }
    }
  }

  // Evict ONLY in-memory cache entries matching the mutated domain(s)
  for (const [k, v] of edgeResponseMemoryCache.entries()) {
    if (
      mutatedSet.has(v.domain) &&
      (candidateTenants.has(v.tenantKey) || candidateTenants.has('__global__'))
    ) {
      edgeResponseMemoryCache.delete(k)
    }
  }

  // Do not touch Set-Cookie on /api/auth/* routes so login/logout/refresh cookies remain pristine
  if (url.pathname.startsWith('/api/auth/')) {
    return params.response
  }

  const mergedDomainCookie = parseDomainEpochsCookie(cookies.get(DOMAIN_EPOCHS_COOKIE_NAME))
  for (const dom of mutatedDomains) {
    mergedDomainCookie.set(dom, nextEpoch)
  }
  const serializedDomains = serializeDomainEpochsCookie(mergedDomainCookie)

  const headers = new Headers(params.response.headers)
  if (serializedDomains) {
    headers.append(
      'Set-Cookie',
      `${DOMAIN_EPOCHS_COOKIE_NAME}=${serializedDomains}; Path=/; Max-Age=600; SameSite=Lax`,
    )
  }
  headers.set('X-OM-Tenant-Epoch', String(nextEpoch))
  headers.set('X-OM-Mutated-Domains', mutatedDomains.join(','))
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

export async function resolveEdgePrincipal(params: {
  request: Request
  env: EdgeFastPathEnv
  cookies: Map<string, string>
  tenantOverride?: string | null
  orgOverride?: string | null
}): Promise<{ principal: ResolvedEdgePrincipal | null; epoch: number; tenantDb?: CloudflareD1Database } | 'unsupported'> {
  if (params.env.TENANT_DATA_ENCRYPTION === 'true') return 'unsupported'
  if (hasApiKeyHeader(params.request)) return 'unsupported'
  const defaultD1 = params.env.CRM_DB
  if (!defaultD1 || !params.env.JWT_SECRET) return 'unsupported'

  const rawToken = extractBearerOrCookieJwt(params.request, params.cookies)
  if (!rawToken) {
    return { principal: null, epoch: domainFallbackEpoch.get('shell') ?? 1, tenantDb: defaultD1 }
  }

  const claims = await verifyEdgeStaffJwt(rawToken, params.env.JWT_SECRET)
  if (!claims) {
    return { principal: null, epoch: domainFallbackEpoch.get('shell') ?? 1, tenantDb: defaultD1 }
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

  const d1 = params.env.CRM_EDGE_DIRECTORY
    ? (await resolveTenantD1Database(epochHintTenant, params.env)).db
    : defaultD1

  // Fast local epoch read if synced within KV_EPOCH_SYNC_INTERVAL_MS; otherwise sync concurrently with D1 batch
  const tenantStateKey =
    epochHintTenant && isValidUuid(epochHintTenant) ? epochHintTenant.toLowerCase() : '__global__'
  const existingEpochEntry = domainEpochState.get(`${tenantStateKey}::shell`)
  const needsKvEpochSync =
    Boolean(params.env.CACHE_KV) &&
    (!existingEpochEntry || Date.now() - existingEpochEntry.lastKvCheckMs > KV_EPOCH_SYNC_INTERVAL_MS)

  let epoch = needsKvEpochSync
    ? await resolveDomainEpoch(epochHintTenant, 'shell', params.cookies, undefined)
    : await resolveDomainEpoch(epochHintTenant, 'shell', params.cookies, params.env.CACHE_KV)

  const buildMemoKey = (targetEpoch: number): string =>
    [
      claims.sub,
      claims.sid ?? 'nosid',
      rawSelectedTenantCookie ?? 'notenantcookie',
      rawSelectedOrgCookie ?? 'noorgcookie',
      params.tenantOverride ?? 'notenantparam',
      params.orgOverride ?? 'noorgparam',
      String(targetEpoch),
    ].join('|')

  const now = Date.now()
  const cached = principalMemoCache.get(buildMemoKey(epoch))
  if (!needsKvEpochSync && cached && cached.expiresAtMs > now && cached.epoch === epoch) {
    const cachedTenantDb =
      params.env.CRM_EDGE_DIRECTORY && cached.value?.effectiveTenantId
        ? (await resolveTenantD1Database(cached.value.effectiveTenantId, params.env)).db
        : d1
    return { principal: cached.value, epoch, tenantDb: cachedTenantDb }
  }

  try {
    const resolved = await (async (): Promise<ResolvedEdgePrincipal | null> => {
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

    const [batchAll, syncedEpoch] = await Promise.all([
      d1.batch<Record<string, unknown>>(stmts),
      needsKvEpochSync
        ? resolveDomainEpoch(epochHintTenant, 'shell', params.cookies, params.env.CACHE_KV)
        : Promise.resolve(epoch),
    ])
    epoch = syncedEpoch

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
      selectedOrgId,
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

    pruneMapIfNeeded(principalMemoCache, 300)
    principalMemoCache.set(buildMemoKey(epoch), {
      value: resolved,
      expiresAtMs: Date.now() + PRINCIPAL_CACHE_TTL_MS,
      tenantKey: (resolved?.effectiveTenantId ?? epochHintTenant ?? '__global__').toLowerCase(),
      epoch,
    })
    const finalTenantDb =
      params.env.CRM_EDGE_DIRECTORY && resolved?.effectiveTenantId
        ? (await resolveTenantD1Database(resolved.effectiveTenantId, params.env)).db
        : d1
    return { principal: resolved, epoch, tenantDb: finalTenantDb }
  } catch (err) {
    if (isCloudflareRuntimeError(err) && err.code === 'tenant_db_unavailable') {
      throw err
    }
    return 'unsupported'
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

export function buildOrgWhereClause(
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
  dashboardsEpoch: number,
): Promise<Response | null> {
  if (!principal) return fastJsonResponse({ error: 'Unauthorized' }, 401)
  if (!hasAllFeatures(principal.features, ['dashboards.view'], principal.isSuperAdmin)) {
    return fastJsonResponse({ error: 'Forbidden' }, 403)
  }

  const userId = principal.sub
  const tenantId = principal.effectiveTenantId
  const organizationId = principal.effectiveOrgId
  const layoutMemoKey = `__d1_layout_v1:${userId}:${tenantId ?? 'none'}:${organizationId ?? 'none'}:${dashboardsEpoch}`
  const layoutMemHit = edgeResponseMemoryCache.get(layoutMemoKey)
  if (layoutMemHit && layoutMemHit.expiresAtMs > Date.now() && layoutMemHit.epoch === dashboardsEpoch) {
    return new Response(layoutMemHit.bodyText, {
      status: 200,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'private, no-store',
        'x-om-fast-path': 'd1-edge',
      },
    })
  }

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

  const payload = {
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
  }
  const bodyText = JSON.stringify(payload)
  pruneMapIfNeeded(edgeResponseMemoryCache, 400)
  edgeResponseMemoryCache.set(layoutMemoKey, {
    status: 200,
    contentType: 'application/json; charset=utf-8',
    bodyText,
    cacheControl: 'private, no-store',
    expiresAtMs: Date.now() + 60_000,
    tenantKey: (tenantId ?? '__global__').toLowerCase(),
    domain: 'dashboards',
    epoch: dashboardsEpoch,
  })
  return new Response(bodyText, {
    status: 200,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'private, no-store',
      'x-om-fast-path': 'd1-edge',
    },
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

export function isExplicitlyEmptyOrgScope(principal: ResolvedEdgePrincipal): boolean {
  return (
    (Array.isArray(principal.filterOrgIds) && principal.filterOrgIds.length === 0) ||
    (Array.isArray(principal.allowedOrgIds) && principal.allowedOrgIds.length === 0)
  )
}

export function resolveScopeFilterOrgIds(principal: ResolvedEdgePrincipal): string[] | null {
  if (principal.selectedOrgId) return [principal.selectedOrgId]
  return principal.filterOrgIds
}

function sanitizeSafeRedirectTarget(raw: string | null): string {
  if (!raw) return '/'
  const trimmed = raw.trim()
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.startsWith('/\\')) {
    return '/'
  }
  return trimmed
}

async function handleRootRouterFastPath(
  request: Request,
  url: URL,
  env: EdgeFastPathEnv,
  cookies: Map<string, string>,
): Promise<Response | null> {
  const procEnv = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env
  if (procEnv?.OM_AUTOLOGIN_EMAIL || procEnv?.OM_AUTOLOGIN_ENABLED === 'true') {
    return null
  }
  if (env.OM_ENABLE_START_PAGE === 'true') {
    const dismissed = cookies.get('start_page_dismissed') === '1'
    if (!dismissed) {
      return new Response(null, {
        status: 307,
        headers: {
          location: new URL('/start', url.origin).toString(),
          'cache-control': 'private, no-store',
          'x-om-fast-path': 'd1-edge',
        },
      })
    }
  }

  const rawToken = extractBearerOrCookieJwt(request, cookies)
  if (!rawToken) {
    return new Response(null, {
      status: 307,
      headers: {
        location: new URL('/login', url.origin).toString(),
        'cache-control': 'private, no-store',
        'x-om-fast-path': 'd1-edge',
      },
    })
  }

  const resolved = await resolveEdgePrincipal({ request, env, cookies })
  if (resolved === 'unsupported') return null
  const target = resolved.principal ? '/backend' : '/login'
  return new Response(null, {
    status: 307,
    headers: {
      location: new URL(target, url.origin).toString(),
      'cache-control': 'private, no-store',
      'x-om-fast-path': 'd1-edge',
    },
  })
}

async function handleSessionRefreshFastPath(
  request: Request,
  url: URL,
  env: EdgeFastPathEnv,
  cookies: Map<string, string>,
): Promise<Response | null> {
  const sessionCookie = cookies.get('session_token')
  if (!sessionCookie || sessionCookie.trim().length === 0) {
    return null
  }
  const rawToken = extractBearerOrCookieJwt(request, cookies)
  if (!rawToken) return null

  const claims = await verifyEdgeStaffJwt(rawToken, env.JWT_SECRET)
  if (!claims || !claims.sid) return null
  const nowSec = Math.floor(Date.now() / 1000)
  // Only short-circuit when auth_token still has > 5 minutes before expiry;
  // otherwise let upstream mint a fresh 8h JWT from session_token.
  if (claims.exp !== null && claims.exp - nowSec <= 300) {
    return null
  }

  const resolved = await resolveEdgePrincipal({ request, env, cookies })
  if (resolved === 'unsupported' || !resolved.principal) {
    return null
  }

  const redirectTo = sanitizeSafeRedirectTarget(url.searchParams.get('redirect'))
  return new Response(null, {
    status: 302,
    headers: {
      location: new URL(redirectTo, url.origin).toString(),
      'cache-control': 'private, no-store',
      'x-om-fast-path': 'd1-edge',
    },
  })
}

async function handleCustomersPipelinesFastPath(
  url: URL,
  d1: CloudflareD1Database,
  principal: ResolvedEdgePrincipal | null,
): Promise<Response | null> {
  if (!principal) return fastJsonResponse({ error: 'Unauthorized' }, 401)
  if (!hasAllFeatures(principal.features, ['customers.pipelines.view'], principal.isSuperAdmin)) {
    return fastJsonResponse({ error: 'Forbidden' }, 403)
  }
  if (isExplicitlyEmptyOrgScope(principal)) {
    return fastJsonResponse({ error: 'Forbidden' }, 403)
  }
  if (!principal.effectiveTenantId) {
    return fastJsonResponse({ error: 'Organization and tenant context required' }, 400)
  }

  for (const key of url.searchParams.keys()) {
    if (key !== 'isDefault') return null
  }

  const orgIds = resolveScopeFilterOrgIds(principal)
  const orgClause = buildOrgWhereClause('organization_id', orgIds)
  const isDefaultParam = url.searchParams.get('isDefault')
  let defaultSql = ''
  const defaultBinds: unknown[] = []
  if (isDefaultParam === 'true') {
    defaultSql = ' AND is_default = 1'
  } else if (isDefaultParam === 'false') {
    defaultSql = ' AND is_default = 0'
  } else if (isDefaultParam !== null) {
    return null
  }

  const rows = await d1
    .prepare(
      `SELECT id, name, is_default, stage_probabilities_enabled, organization_id, tenant_id, created_at, updated_at
       FROM customer_pipelines
       WHERE tenant_id = ?${orgClause.sql}${defaultSql}
       ORDER BY created_at ASC`,
    )
    .bind(principal.effectiveTenantId, ...orgClause.params, ...defaultBinds)
    .all<Record<string, unknown>>()

  for (const r of rows.results) {
    if (looksEncrypted(r.name)) return null
  }

  const items = rows.results.map((r) => ({
    id: String(r.id),
    name: String(r.name ?? ''),
    isDefault: r.is_default === 1 || r.is_default === true,
    stageProbabilitiesEnabled:
      r.stage_probabilities_enabled === 1 || r.stage_probabilities_enabled === true,
    organizationId: String(r.organization_id),
    tenantId: String(r.tenant_id),
    createdAt: toIsoTimestamp(r.created_at),
    updatedAt: toIsoTimestamp(r.updated_at),
  }))

  return fastJsonResponse({ items, total: items.length })
}

async function handleCustomersPipelineStagesFastPath(
  url: URL,
  d1: CloudflareD1Database,
  principal: ResolvedEdgePrincipal | null,
): Promise<Response | null> {
  if (!principal) return fastJsonResponse({ error: 'Unauthorized' }, 401)
  if (!hasAllFeatures(principal.features, ['customers.pipelines.view'], principal.isSuperAdmin)) {
    return fastJsonResponse({ error: 'Forbidden' }, 403)
  }
  if (isExplicitlyEmptyOrgScope(principal)) {
    return fastJsonResponse({ error: 'Forbidden' }, 403)
  }
  if (!principal.effectiveTenantId) {
    return fastJsonResponse({ error: 'Organization and tenant context required' }, 400)
  }

  for (const key of url.searchParams.keys()) {
    if (key !== 'pipelineId') return null
  }
  const pipelineId = url.searchParams.get('pipelineId')
  if (pipelineId !== null && !isValidUuid(pipelineId)) {
    return null
  }

  const orgIds = resolveScopeFilterOrgIds(principal)
  const orgClause = buildOrgWhereClause('organization_id', orgIds)
  const pipelineSql = pipelineId ? ' AND pipeline_id = ?' : ''
  const stageBinds: unknown[] = [
    principal.effectiveTenantId,
    ...orgClause.params,
    ...(pipelineId ? [pipelineId] : []),
  ]

  const [stagesRes, dictRes] = await d1.batch<Record<string, unknown>>([
    d1
      .prepare(
        `SELECT id, pipeline_id, name, position, default_probability, organization_id, tenant_id, created_at, updated_at
         FROM customer_pipeline_stages
         WHERE tenant_id = ?${orgClause.sql}${pipelineSql}
         ORDER BY position ASC`,
      )
      .bind(...stageBinds),
    d1
      .prepare(
        `SELECT normalized_value, color, icon
         FROM customer_dictionary_entries
         WHERE tenant_id = ? AND kind = 'pipeline_stage'${orgClause.sql}`,
      )
      .bind(principal.effectiveTenantId, ...orgClause.params),
  ])

  const stageRows = stagesRes?.results ?? []
  for (const s of stageRows) {
    if (looksEncrypted(s.name)) return null
  }

  const dictByNorm = new Map<string, { color: string | null; icon: string | null }>()
  for (const d of dictRes?.results ?? []) {
    const norm = typeof d.normalized_value === 'string' ? d.normalized_value.trim().toLowerCase() : ''
    if (norm) {
      dictByNorm.set(norm, {
        color: typeof d.color === 'string' ? d.color : null,
        icon: typeof d.icon === 'string' ? d.icon : null,
      })
    }
  }

  const items = stageRows.map((s) => {
    const label = String(s.name ?? '')
    const dict = dictByNorm.get(label.trim().toLowerCase())
    return {
      id: String(s.id),
      pipelineId: String(s.pipeline_id),
      label,
      order: Number(s.position ?? 0),
      defaultProbability: s.default_probability == null ? null : Number(s.default_probability),
      color: dict?.color ?? null,
      icon: dict?.icon ?? null,
      organizationId: String(s.organization_id),
      tenantId: String(s.tenant_id),
      createdAt: toIsoTimestamp(s.created_at),
      updatedAt: toIsoTimestamp(s.updated_at),
    }
  })

  return fastJsonResponse({ items, total: items.length })
}

async function handleDealsAggregateFastPath(
  url: URL,
  d1: CloudflareD1Database,
  principal: ResolvedEdgePrincipal | null,
): Promise<Response | null> {
  if (!principal) return fastJsonResponse({ error: 'Unauthorized' }, 401)
  if (!hasAllFeatures(principal.features, ['customers.deals.view'], principal.isSuperAdmin)) {
    return fastJsonResponse({ error: 'Forbidden' }, 403)
  }
  if (isExplicitlyEmptyOrgScope(principal)) {
    return fastJsonResponse({ error: 'Forbidden' }, 403)
  }
  if (!principal.effectiveTenantId) {
    return fastJsonResponse({ error: 'Organization and tenant context required' }, 400)
  }

  for (const k of url.searchParams.keys()) {
    if (k !== 'pipelineId') return null
  }
  const pipelineId = url.searchParams.get('pipelineId')
  if (pipelineId !== null && !isValidUuid(pipelineId)) {
    return fastJsonResponse({ error: 'Invalid query parameters' }, 400)
  }

  const primaryOrgId = principal.selectedOrgId ?? principal.effectiveOrgId
  if (!primaryOrgId) return null

  const orgIds = resolveScopeFilterOrgIds(principal)
  const orgClause = buildOrgWhereClause('organization_id', orgIds)
  const pipelineSql = pipelineId ? ' AND pipeline_id = ?' : ''
  const dealBinds: unknown[] = [
    principal.effectiveTenantId,
    ...orgClause.params,
    ...(pipelineId ? [pipelineId] : []),
  ]

  const [currRes, dealAggRes] = await d1.batch<Record<string, unknown>>([
    d1
      .prepare(
        `SELECT UPPER(TRIM(code)) AS code
         FROM currencies
         WHERE tenant_id = ? AND organization_id = ? AND is_base = 1 AND is_active = 1 AND deleted_at IS NULL
         LIMIT 2`,
      )
      .bind(principal.effectiveTenantId, primaryOrgId),
    d1
      .prepare(
        `SELECT
           pipeline_stage_id AS stage_id,
           UPPER(TRIM(COALESCE(value_currency, ''))) AS currency,
           COALESCE(SUM(value_amount), 0) AS total,
           COUNT(*) AS count,
           SUM(CASE WHEN status = 'open' THEN 1 ELSE 0 END) AS open_count
         FROM customer_deals
         WHERE tenant_id = ?${orgClause.sql} AND deleted_at IS NULL${pipelineSql}
         GROUP BY pipeline_stage_id, UPPER(TRIM(COALESCE(value_currency, '')))`,
      )
      .bind(...dealBinds),
  ])

  const currRows = currRes?.results ?? []
  if (currRows.length > 1) return null
  const rawBaseCode = currRows.length === 1 ? String(currRows[0]?.code ?? '').trim() : ''
  const baseCurrencyCode = rawBaseCode.length > 0 ? rawBaseCode : null

  const aggRows = dealAggRes?.results ?? []
  const stageMap = new Map<
    string,
    {
      stageId: string
      count: number
      openCount: number
      totalSum: number
      byCurrency: Array<{ currency: string; total: number; totalExact: string; count: number }>
    }
  >()

  for (const row of aggRows) {
    const currency = String(row.currency ?? '').trim()
    if (baseCurrencyCode && currency && currency !== baseCurrencyCode) {
      return null
    }
    const stageId = row.stage_id ? String(row.stage_id) : '__unassigned'
    const rowTotal = Number(row.total ?? 0)
    const rowCount = Number(row.count ?? 0)
    const rowOpenCount = Number(row.open_count ?? 0)
    if (!Number.isFinite(rowTotal) || !Number.isFinite(rowCount) || !Number.isFinite(rowOpenCount)) {
      return null
    }

    let bucket = stageMap.get(stageId)
    if (!bucket) {
      bucket = {
        stageId,
        count: 0,
        openCount: 0,
        totalSum: 0,
        byCurrency: [],
      }
      stageMap.set(stageId, bucket)
    }
    bucket.count += rowCount
    bucket.openCount += rowOpenCount
    bucket.totalSum += rowTotal
    if (currency.length > 0) {
      bucket.byCurrency.push({
        currency,
        total: rowTotal,
        totalExact: String(rowTotal),
        count: rowCount,
      })
    }
  }

  const perStage = Array.from(stageMap.values()).map((bucket) => {
    const sortedByCurrency = bucket.byCurrency.slice().sort((a, b) => b.total - a.total)
    const missingRateCurrencies = baseCurrencyCode ? [] : sortedByCurrency.map((c) => c.currency)
    return {
      stageId: bucket.stageId,
      count: bucket.count,
      openCount: bucket.openCount,
      totalInBaseCurrency: baseCurrencyCode ? Math.round(bucket.totalSum) : 0,
      totalInBaseCurrencyExact: baseCurrencyCode ? String(bucket.totalSum) : '0',
      byCurrency: sortedByCurrency,
      convertedAll: baseCurrencyCode !== null || sortedByCurrency.length === 0,
      missingRateCurrencies,
    }
  })

  return fastJsonResponse({ baseCurrencyCode, perStage })
}

function parsePositiveIntQueryParam(raw: string | null, fallback: number, min: number, max: number): number | null {
  if (raw === null) return fallback
  const trimmed = raw.trim()
  if (!/^\d+$/.test(trimmed)) return null
  const num = Number(trimmed)
  if (!Number.isSafeInteger(num) || num < 1) return null
  return Math.min(max, Math.max(min, num))
}

function toTimestampMs(value: unknown): number | null {
  if (!value) return null
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.getTime()
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return null
    const parsed = Date.parse(trimmed)
    return Number.isNaN(parsed) ? null : parsed
  }
  return null
}

async function handleDealsListFastPath(
  url: URL,
  d1: CloudflareD1Database,
  principal: ResolvedEdgePrincipal | null,
): Promise<Response | null> {
  if (!principal) return fastJsonResponse({ error: 'Unauthorized' }, 401)
  if (!hasAllFeatures(principal.features, ['customers.deals.view'], principal.isSuperAdmin)) {
    return fastJsonResponse({ error: 'Forbidden' }, 403)
  }
  if (isExplicitlyEmptyOrgScope(principal)) {
    return fastJsonResponse({ error: 'Forbidden' }, 403)
  }
  if (!principal.effectiveTenantId) {
    return fastJsonResponse({ error: 'Organization and tenant context required' }, 400)
  }

  const allowedKeys = new Set([
    'page',
    'pageSize',
    'id',
    'pipelineId',
    'pipelineStageId',
    'status',
    'ownerUserId',
    'sortField',
    'sortDir',
  ])
  for (const key of url.searchParams.keys()) {
    if (!allowedKeys.has(key)) return null
    const vals = url.searchParams.getAll(key)
    if (vals.length > 1 || (vals[0] ?? '').includes(',')) return null
  }

  const page = parsePositiveIntQueryParam(url.searchParams.get('page'), 1, 1, 10_000)
  const pageSize = parsePositiveIntQueryParam(url.searchParams.get('pageSize'), 50, 1, 100)
  if (page === null || pageSize === null) return null

  const sortFieldMap: Record<string, string> = {
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    title: 'title',
    value: 'value_amount',
    valueAmount: 'value_amount',
    probability: 'probability',
    expectedCloseAt: 'expected_close_at',
    status: 'status',
    pipelineStage: 'pipeline_stage',
    pipelineId: 'pipeline_id',
  }
  const rawSortField = url.searchParams.get('sortField')
  const sortCol = rawSortField ? sortFieldMap[rawSortField] ?? null : 'updated_at'
  if (!sortCol) return null

  const rawSortDir = url.searchParams.get('sortDir')
  const sortDirSql = rawSortDir === null ? 'DESC' : rawSortDir === 'asc' ? 'ASC' : rawSortDir === 'desc' ? 'DESC' : null
  if (!sortDirSql) return null

  const extraClauses: string[] = []
  const extraBinds: unknown[] = []

  const idParam = url.searchParams.get('id')
  if (idParam !== null) {
    if (!isValidUuid(idParam)) return null
    extraClauses.push('id = ?')
    extraBinds.push(idParam.trim())
  }
  const pipelineIdParam = url.searchParams.get('pipelineId')
  if (pipelineIdParam !== null) {
    if (!isValidUuid(pipelineIdParam)) return null
    extraClauses.push('pipeline_id = ?')
    extraBinds.push(pipelineIdParam.trim())
  }
  const stageIdParam = url.searchParams.get('pipelineStageId')
  if (stageIdParam !== null) {
    if (stageIdParam === '__unassigned') {
      extraClauses.push('pipeline_stage_id IS NULL')
    } else if (isValidUuid(stageIdParam)) {
      extraClauses.push('pipeline_stage_id = ?')
      extraBinds.push(stageIdParam.trim())
    } else {
      return null
    }
  }
  const ownerParam = url.searchParams.get('ownerUserId')
  if (ownerParam !== null) {
    if (!isValidUuid(ownerParam)) return null
    extraClauses.push('owner_user_id = ?')
    extraBinds.push(ownerParam.trim())
  }
  const statusParam = url.searchParams.get('status')
  if (statusParam !== null) {
    const trimmed = statusParam.trim()
    if (!trimmed) return null
    if (trimmed === 'open') {
      extraClauses.push("status IN ('open', 'in_progress')")
    } else if (trimmed === 'won' || trimmed === 'win') {
      extraClauses.push("status IN ('won', 'win')")
    } else {
      extraClauses.push('status = ?')
      extraBinds.push(trimmed)
    }
  }

  const extraWhereSql = extraClauses.length > 0 ? ` AND ${extraClauses.join(' AND ')}` : ''
  const orgIds = resolveScopeFilterOrgIds(principal)
  const orgClause = buildOrgWhereClause('organization_id', orgIds)
  const primaryOrgId = principal.selectedOrgId ?? principal.effectiveOrgId ?? ''
  const offset = (page - 1) * pageSize

  const [cfRes, countRes, listRes, settingsRes] = await d1.batch<Record<string, unknown>>([
    d1
      .prepare(
        `SELECT COUNT(*) AS cnt FROM custom_field_values
         WHERE entity_id = 'customers:customer_deal' AND tenant_id = ? AND deleted_at IS NULL`,
      )
      .bind(principal.effectiveTenantId),
    d1
      .prepare(
        `SELECT COUNT(*) AS cnt FROM customer_deals
         WHERE tenant_id = ?${orgClause.sql} AND deleted_at IS NULL${extraWhereSql}`,
      )
      .bind(principal.effectiveTenantId, ...orgClause.params, ...extraBinds),
    d1
      .prepare(
        `SELECT id, title, description, status, pipeline_stage, pipeline_id, pipeline_stage_id,
                value_amount, value_currency, probability, expected_close_at, owner_user_id,
                created_by_user_id, source, closure_outcome, loss_reason_id, loss_notes,
                organization_id, tenant_id, created_at, updated_at
         FROM customer_deals
         WHERE tenant_id = ?${orgClause.sql} AND deleted_at IS NULL${extraWhereSql}
         ORDER BY ${sortCol} ${sortDirSql}, id ASC
         LIMIT ? OFFSET ?`,
      )
      .bind(principal.effectiveTenantId, ...orgClause.params, ...extraBinds, pageSize, offset),
    d1
      .prepare(
        `SELECT stuck_threshold_days FROM customer_settings
         WHERE tenant_id = ? AND organization_id = ? LIMIT 1`,
      )
      .bind(principal.effectiveTenantId, primaryOrgId),
  ])

  const cfCount = Number(cfRes?.results?.[0]?.cnt ?? 0)
  if (cfCount > 0) return null

  const rows = listRes?.results ?? []
  for (const r of rows) {
    if (looksEncrypted(r.title) || looksEncrypted(r.description)) return null
  }

  const total = Number(countRes?.results?.[0]?.cnt ?? rows.length)
  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  const rawThreshold = Number(settingsRes?.results?.[0]?.stuck_threshold_days ?? 14)
  const threshold = Number.isFinite(rawThreshold) && rawThreshold > 0 ? rawThreshold : 14

  const peopleByDeal = new Map<string, Array<{ id: string; label: string }>>()
  const companiesByDeal = new Map<string, Array<{ id: string; label: string }>>()
  const openActivitiesByDeal = new Map<string, number>()
  const lastTransitionByDeal = new Map<string, number>()

  const dealIds = rows.map((r) => String(r.id)).filter(Boolean)
  if (dealIds.length > 0) {
    const ph = dealIds.map(() => '?').join(', ')
    const [dpRes, dcRes, intRes, trRes] = await d1.batch<Record<string, unknown>>([
      d1
        .prepare(
          `SELECT dp.deal_id, dp.person_entity_id AS entity_id, ce.display_name
           FROM customer_deal_people dp
           INNER JOIN customer_entities ce ON ce.id = dp.person_entity_id AND ce.deleted_at IS NULL
           WHERE dp.deal_id IN (${ph})`,
        )
        .bind(...dealIds),
      d1
        .prepare(
          `SELECT dc.deal_id, dc.company_entity_id AS entity_id, ce.display_name
           FROM customer_deal_companies dc
           INNER JOIN customer_entities ce ON ce.id = dc.company_entity_id AND ce.deleted_at IS NULL
           WHERE dc.deal_id IN (${ph})`,
        )
        .bind(...dealIds),
      d1
        .prepare(
          `SELECT deal_id, COUNT(*) AS cnt
           FROM customer_interactions
           WHERE deal_id IN (${ph}) AND tenant_id = ? AND deleted_at IS NULL
             AND status NOT IN ('done', 'canceled', 'completed')
           GROUP BY deal_id`,
        )
        .bind(...dealIds, principal.effectiveTenantId),
      d1
        .prepare(
          `SELECT deal_id, MAX(transitioned_at) AS last_transitioned_at
           FROM customer_deal_stage_transitions
           WHERE deal_id IN (${ph}) AND tenant_id = ? AND deleted_at IS NULL
           GROUP BY deal_id`,
        )
        .bind(...dealIds, principal.effectiveTenantId),
    ])

    for (const row of dpRes?.results ?? []) {
      const did = String(row.deal_id ?? '')
      const eid = String(row.entity_id ?? '')
      if (!did || !eid) continue
      const bucket = peopleByDeal.get(did) ?? []
      if (!bucket.some((e) => e.id === eid)) {
        bucket.push({ id: eid, label: String(row.display_name ?? '') })
        peopleByDeal.set(did, bucket)
      }
    }
    for (const row of dcRes?.results ?? []) {
      const did = String(row.deal_id ?? '')
      const eid = String(row.entity_id ?? '')
      if (!did || !eid) continue
      const bucket = companiesByDeal.get(did) ?? []
      if (!bucket.some((e) => e.id === eid)) {
        bucket.push({ id: eid, label: String(row.display_name ?? '') })
        companiesByDeal.set(did, bucket)
      }
    }
    for (const row of intRes?.results ?? []) {
      const did = String(row.deal_id ?? '')
      if (!did) continue
      const cnt = Number(row.cnt ?? 0)
      if (Number.isFinite(cnt)) openActivitiesByDeal.set(did, cnt)
    }
    for (const row of trRes?.results ?? []) {
      const did = String(row.deal_id ?? '')
      const ms = toTimestampMs(row.last_transitioned_at)
      if (did && ms !== null) lastTransitionByDeal.set(did, ms)
    }
  }

  const now = new Date()
  const nowMs = now.getTime()
  const startOfUtcTodayMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())

  const items = rows.map((r) => {
    const id = String(r.id)
    const people = peopleByDeal.get(id) ?? []
    const companies = companiesByDeal.get(id) ?? []
    const status = r.status != null ? String(r.status) : null
    const expectedCloseMs = toTimestampMs(r.expected_close_at)
    const transitionMs = lastTransitionByDeal.get(id) ?? toTimestampMs(r.created_at) ?? nowMs
    const daysInCurrentStage = Math.max(0, Math.floor((nowMs - transitionMs) / 86_400_000))
    const tenantId = r.tenant_id ? String(r.tenant_id) : null
    const organizationId = r.organization_id ? String(r.organization_id) : null
    return {
      id,
      title: String(r.title ?? ''),
      description: r.description != null ? String(r.description) : null,
      status,
      pipeline_stage: r.pipeline_stage != null ? String(r.pipeline_stage) : null,
      pipeline_id: r.pipeline_id != null ? String(r.pipeline_id) : null,
      pipeline_stage_id: r.pipeline_stage_id != null ? String(r.pipeline_stage_id) : null,
      value_amount: r.value_amount != null ? Number(r.value_amount) : null,
      value_currency: r.value_currency != null ? String(r.value_currency) : null,
      probability: r.probability != null ? Number(r.probability) : null,
      expected_close_at: r.expected_close_at ? toIsoTimestamp(r.expected_close_at) : null,
      owner_user_id: r.owner_user_id != null ? String(r.owner_user_id) : null,
      created_by_user_id: r.created_by_user_id != null ? String(r.created_by_user_id) : null,
      source: r.source != null ? String(r.source) : null,
      closure_outcome: r.closure_outcome != null ? String(r.closure_outcome) : null,
      loss_reason_id: r.loss_reason_id != null ? String(r.loss_reason_id) : null,
      loss_notes: r.loss_notes != null ? String(r.loss_notes) : null,
      organization_id: organizationId,
      tenant_id: tenantId,
      created_at: toIsoTimestamp(r.created_at),
      updated_at: toIsoTimestamp(r.updated_at),
      personIds: people.map((entry) => entry.id),
      people,
      companyIds: companies.map((entry) => entry.id),
      companies,
      tenantId,
      organizationId,
      _pipeline: {
        openActivitiesCount: openActivitiesByDeal.get(id) ?? 0,
        daysInCurrentStage,
        isStuck: daysInCurrentStage > threshold,
        isOverdue: status === 'open' && expectedCloseMs !== null && expectedCloseMs < startOfUtcTodayMs,
      },
      _integrations: {},
    }
  })

  return fastJsonResponse({
    items,
    total,
    page,
    pageSize,
    totalPages,
    _meta: { enrichedBy: ['customers.deal-pipeline-state', 'integrations.external-id-mapping'] },
  })
}

async function handleCompaniesListFastPath(
  url: URL,
  d1: CloudflareD1Database,
  principal: ResolvedEdgePrincipal | null,
): Promise<Response | null> {
  if (!principal) return fastJsonResponse({ error: 'Unauthorized' }, 401)
  if (!hasAllFeatures(principal.features, ['customers.companies.view'], principal.isSuperAdmin)) {
    return fastJsonResponse({ error: 'Forbidden' }, 403)
  }
  if (isExplicitlyEmptyOrgScope(principal)) {
    return fastJsonResponse({ error: 'Forbidden' }, 403)
  }
  if (!principal.effectiveTenantId) {
    return fastJsonResponse({ error: 'Organization and tenant context required' }, 400)
  }

  const allowedKeys = new Set([
    'page',
    'pageSize',
    'id',
    'status',
    'lifecycleStage',
    'source',
    'sortField',
    'sortDir',
  ])
  for (const key of url.searchParams.keys()) {
    if (!allowedKeys.has(key)) return null
    const vals = url.searchParams.getAll(key)
    if (vals.length > 1 || (vals[0] ?? '').includes(',')) return null
  }

  const page = parsePositiveIntQueryParam(url.searchParams.get('page'), 1, 1, 10_000)
  const pageSize = parsePositiveIntQueryParam(url.searchParams.get('pageSize'), 50, 1, 100)
  if (page === null || pageSize === null) return null

  const sortFieldMap: Record<string, string> = {
    name: 'ce.display_name',
    displayName: 'ce.display_name',
    display_name: 'ce.display_name',
    email: 'ce.primary_email',
    primaryEmail: 'ce.primary_email',
    status: 'ce.status',
    lifecycleStage: 'ce.lifecycle_stage',
    source: 'ce.source',
    nextInteractionAt: 'ce.next_interaction_at',
    createdAt: 'ce.created_at',
    updatedAt: 'ce.updated_at',
  }
  const rawSortField = url.searchParams.get('sortField')
  const sortCol = rawSortField ? sortFieldMap[rawSortField] ?? null : 'ce.created_at'
  if (!sortCol) return null

  const rawSortDir = url.searchParams.get('sortDir')
  const sortDirSql = rawSortDir === null ? 'ASC' : rawSortDir === 'asc' ? 'ASC' : rawSortDir === 'desc' ? 'DESC' : null
  if (!sortDirSql) return null

  const extraClauses: string[] = []
  const extraBinds: unknown[] = []

  const idParam = url.searchParams.get('id')
  if (idParam !== null) {
    if (!isValidUuid(idParam)) return null
    extraClauses.push('ce.id = ?')
    extraBinds.push(idParam.trim())
  }
  const statusParam = url.searchParams.get('status')
  if (statusParam !== null) {
    const trimmed = statusParam.trim()
    if (!trimmed) return null
    extraClauses.push('ce.status = ?')
    extraBinds.push(trimmed)
  }
  const stageParam = url.searchParams.get('lifecycleStage')
  if (stageParam !== null) {
    const trimmed = stageParam.trim()
    if (!trimmed) return null
    extraClauses.push('ce.lifecycle_stage = ?')
    extraBinds.push(trimmed)
  }
  const sourceParam = url.searchParams.get('source')
  if (sourceParam !== null) {
    const trimmed = sourceParam.trim()
    if (!trimmed) return null
    extraClauses.push('ce.source = ?')
    extraBinds.push(trimmed)
  }

  const extraWhereSql = extraClauses.length > 0 ? ` AND ${extraClauses.join(' AND ')}` : ''
  const orgIds = resolveScopeFilterOrgIds(principal)
  const orgClauseCe = buildOrgWhereClause('ce.organization_id', orgIds)
  const offset = (page - 1) * pageSize

  const [cfRes, countRes, listRes] = await d1.batch<Record<string, unknown>>([
    d1
      .prepare(
        `SELECT COUNT(*) AS cnt FROM custom_field_values
         WHERE entity_id IN ('customers:customer_entity', 'customers:customer_company_profile')
           AND tenant_id = ? AND deleted_at IS NULL`,
      )
      .bind(principal.effectiveTenantId),
    d1
      .prepare(
        `SELECT COUNT(*) AS cnt FROM customer_entities ce
         WHERE ce.tenant_id = ?${orgClauseCe.sql} AND ce.kind = 'company' AND ce.deleted_at IS NULL${extraWhereSql}`,
      )
      .bind(principal.effectiveTenantId, ...orgClauseCe.params, ...extraBinds),
    d1
      .prepare(
        `SELECT ce.id, ce.display_name, ce.description, ce.owner_user_id, ce.created_by_user_id,
                ce.primary_email, ce.primary_phone, ce.status, ce.is_active, ce.lifecycle_stage,
                ce.source, ce.next_interaction_at, ce.next_interaction_name, ce.next_interaction_ref_id,
                ce.next_interaction_icon, ce.next_interaction_color, ce.organization_id, ce.tenant_id,
                ce.created_at, ce.updated_at,
                cc.legal_name, cc.brand_name, cc.domain, cc.website_url, cc.industry,
                cc.size_bucket, cc.annual_revenue, cc.tax_id, cc.parent_company_id
         FROM customer_entities ce
         LEFT JOIN customer_companies cc ON cc.entity_id = ce.id
         WHERE ce.tenant_id = ?${orgClauseCe.sql} AND ce.kind = 'company' AND ce.deleted_at IS NULL${extraWhereSql}
         ORDER BY ${sortCol} ${sortDirSql}, ce.id ASC
         LIMIT ? OFFSET ?`,
      )
      .bind(principal.effectiveTenantId, ...orgClauseCe.params, ...extraBinds, pageSize, offset),
  ])

  const cfCount = Number(cfRes?.results?.[0]?.cnt ?? 0)
  if (cfCount > 0) return null

  const rows = listRes?.results ?? []
  for (const r of rows) {
    if (looksEncrypted(r.display_name) || looksEncrypted(r.primary_email)) return null
  }

  const total = Number(countRes?.results?.[0]?.cnt ?? rows.length)
  const totalPages = Math.max(1, Math.ceil(total / pageSize))

  const items = rows.map((r) => ({
    id: String(r.id),
    display_name: String(r.display_name ?? ''),
    description: r.description != null ? String(r.description) : null,
    owner_user_id: r.owner_user_id != null ? String(r.owner_user_id) : null,
    created_by_user_id: r.created_by_user_id != null ? String(r.created_by_user_id) : null,
    primary_email: r.primary_email != null ? String(r.primary_email) : null,
    primary_phone: r.primary_phone != null ? String(r.primary_phone) : null,
    status: r.status != null ? String(r.status) : null,
    is_active: r.is_active === 1 || r.is_active === true ? 1 : 0,
    lifecycle_stage: r.lifecycle_stage != null ? String(r.lifecycle_stage) : null,
    source: r.source != null ? String(r.source) : null,
    next_interaction_at: r.next_interaction_at ? toIsoTimestamp(r.next_interaction_at) : null,
    next_interaction_name: r.next_interaction_name != null ? String(r.next_interaction_name) : null,
    next_interaction_ref_id: r.next_interaction_ref_id != null ? String(r.next_interaction_ref_id) : null,
    next_interaction_icon: r.next_interaction_icon != null ? String(r.next_interaction_icon) : null,
    next_interaction_color: r.next_interaction_color != null ? String(r.next_interaction_color) : null,
    organization_id: String(r.organization_id),
    tenant_id: String(r.tenant_id),
    created_at: toIsoTimestamp(r.created_at),
    updated_at: toIsoTimestamp(r.updated_at),
    legal_name: r.legal_name != null ? String(r.legal_name) : null,
    brand_name: r.brand_name != null ? String(r.brand_name) : null,
    domain: r.domain != null ? String(r.domain) : null,
    website_url: r.website_url != null ? String(r.website_url) : null,
    industry: r.industry != null ? String(r.industry) : null,
    size_bucket: r.size_bucket != null ? String(r.size_bucket) : null,
    annual_revenue: r.annual_revenue != null ? String(r.annual_revenue) : null,
    tax_id: r.tax_id != null ? String(r.tax_id) : null,
    parent_company_id: r.parent_company_id != null ? String(r.parent_company_id) : null,
    _integrations: {},
  }))

  return fastJsonResponse({
    items,
    total,
    page,
    pageSize,
    totalPages,
    _meta: { enrichedBy: ['integrations.external-id-mapping'] },
  })
}

async function handleInteractionsListFastPath(
  url: URL,
  d1: CloudflareD1Database,
  principal: ResolvedEdgePrincipal | null,
): Promise<Response | null> {
  const allowedKeys = new Set([
    'entityId',
    'dealId',
    'limit',
    'status',
    'interactionType',
    'organizationId',
  ])
  for (const key of url.searchParams.keys()) {
    if (!allowedKeys.has(key) || url.searchParams.getAll(key).length > 1) {
      return null
    }
  }

  if (!principal || !principal.effectiveTenantId) {
    return fastJsonResponse({ error: 'Unauthorized' }, 401)
  }
  if (principal.selectionRejected) {
    return fastJsonResponse({ error: 'Organization not accessible' }, 403)
  }
  if (isExplicitlyEmptyOrgScope(principal)) {
    return fastJsonResponse({ items: [] })
  }
  if (!hasAllFeatures(principal.features, ['customers.interactions.view'], principal.isSuperAdmin)) {
    return fastJsonResponse(
      { error: 'Forbidden', requiredFeatures: ['customers.interactions.view'] },
      403,
    )
  }

  const limit = parsePositiveIntQueryParam(url.searchParams.get('limit'), 25, 1, 100)
  if (limit === null) return null

  const orgParam = url.searchParams.get('organizationId')
  if (orgParam !== null && !isValidUuid(orgParam)) return null

  const extraClauses: string[] = []
  const extraBinds: unknown[] = []

  const entityIdParam = url.searchParams.get('entityId')
  if (entityIdParam !== null) {
    if (!isValidUuid(entityIdParam)) return null
    extraClauses.push('ci.entity_id = ?')
    extraBinds.push(entityIdParam.trim())
  }

  const dealIdParam = url.searchParams.get('dealId')
  if (dealIdParam !== null) {
    if (!isValidUuid(dealIdParam)) return null
    extraClauses.push('ci.deal_id = ?')
    extraBinds.push(dealIdParam.trim())
  }

  const statusParam = url.searchParams.get('status')
  if (statusParam !== null) {
    const trimmed = statusParam.trim()
    if (!trimmed) return null
    extraClauses.push('ci.status = ?')
    extraBinds.push(trimmed)
  }

  const interactionTypeParam = url.searchParams.get('interactionType')
  if (interactionTypeParam !== null) {
    const trimmed = interactionTypeParam.trim()
    if (!trimmed) return null
    extraClauses.push('ci.interaction_type = ?')
    extraBinds.push(trimmed)
  }

  const extraWhereSql = extraClauses.length > 0 ? ` AND ${extraClauses.join(' AND ')}` : ''
  const orgIds = resolveScopeFilterOrgIds(principal)
  const orgClause = buildOrgWhereClause('ci.organization_id', orgIds)

  const [cfRes, listRes] = await d1.batch<Record<string, unknown>>([
    d1
      .prepare(
        `SELECT COUNT(*) AS cnt FROM custom_field_values
         WHERE entity_id = 'customers:customer_interaction'
           AND tenant_id = ? AND deleted_at IS NULL`,
      )
      .bind(principal.effectiveTenantId),
    d1
      .prepare(
        `SELECT ci.id, ci.entity_id, ci.deal_id, ci.interaction_type, ci.title, ci.body, ci.body_format,
                ci.status, ci.scheduled_at, ci.occurred_at, ci.priority, ci.author_user_id, ci.owner_user_id,
                ci.external_message_id, ci.appearance_icon, ci.appearance_color, ci.source,
                ci.duration_minutes, ci.timezone, ci.location, ci.all_day, ci.recurrence_rule,
                ci.recurrence_end, ci.participants, ci.reminder_minutes, ci.visibility, ci.channel_id,
                ci.linked_entities, ci.guest_permissions, ci.pinned, ci.organization_id, ci.tenant_id,
                ci.created_at, ci.updated_at,
                u.name AS author_name, u.email AS author_email, cd.title AS deal_title
         FROM customer_interactions ci
         LEFT JOIN users u ON u.id = ci.author_user_id AND u.deleted_at IS NULL
         LEFT JOIN customer_deals cd ON cd.id = ci.deal_id AND cd.deleted_at IS NULL
         WHERE ci.tenant_id = ?${orgClause.sql} AND ci.deleted_at IS NULL${extraWhereSql}
         ORDER BY COALESCE(ci.scheduled_at, ci.occurred_at, ci.created_at) DESC, ci.id DESC
         LIMIT ?`,
      )
      .bind(principal.effectiveTenantId, ...orgClause.params, ...extraBinds, limit + 1),
  ])

  const cfCount = Number(cfRes?.results?.[0]?.cnt ?? 0)
  if (cfCount > 0) return null

  const rows = listRes?.results ?? []
  if (rows.length > limit) return null

  for (const r of rows) {
    if (
      r.interaction_type === 'email' ||
      looksEncrypted(r.title) ||
      looksEncrypted(r.body) ||
      looksEncrypted(r.author_name) ||
      looksEncrypted(r.author_email) ||
      looksEncrypted(r.deal_title)
    ) {
      return null
    }
  }

  const items = rows.map((r) => {
    const durationNum =
      r.duration_minutes !== null && r.duration_minutes !== undefined && Number.isFinite(Number(r.duration_minutes))
        ? Number(r.duration_minutes)
        : null
    const priorityNum =
      r.priority !== null && r.priority !== undefined && Number.isFinite(Number(r.priority))
        ? Number(r.priority)
        : null
    const reminderNum =
      r.reminder_minutes !== null && r.reminder_minutes !== undefined && Number.isFinite(Number(r.reminder_minutes))
        ? Number(r.reminder_minutes)
        : null

    return {
      id: String(r.id),
      entityId: r.entity_id != null ? String(r.entity_id) : null,
      dealId: r.deal_id != null ? String(r.deal_id) : null,
      interactionType: String(r.interaction_type ?? ''),
      title: r.title != null ? String(r.title) : null,
      body: r.body != null ? String(r.body) : null,
      bodyFormat: r.body_format != null ? String(r.body_format) : null,
      status: String(r.status ?? ''),
      scheduledAt: toOptionalIsoTimestamp(r.scheduled_at),
      occurredAt: toOptionalIsoTimestamp(r.occurred_at),
      priority: priorityNum,
      authorUserId: r.author_user_id != null ? String(r.author_user_id) : null,
      ownerUserId: r.owner_user_id != null ? String(r.owner_user_id) : null,
      externalMessageId: r.external_message_id != null ? String(r.external_message_id) : null,
      appearanceIcon: r.appearance_icon != null ? String(r.appearance_icon) : null,
      appearanceColor: r.appearance_color != null ? String(r.appearance_color) : null,
      source: r.source != null ? String(r.source) : null,
      duration: durationNum,
      durationMinutes: durationNum,
      timezone: r.timezone != null ? String(r.timezone) : null,
      location: r.location != null ? String(r.location) : null,
      allDay: r.all_day == null ? null : r.all_day === 1 || r.all_day === true,
      recurrenceRule: r.recurrence_rule != null ? String(r.recurrence_rule) : null,
      recurrenceEnd: toOptionalIsoTimestamp(r.recurrence_end),
      participants: r.participants == null ? null : parseJsonUnknown(r.participants, null),
      reminderMinutes: reminderNum,
      visibility: r.visibility != null ? String(r.visibility) : null,
      channelId: r.channel_id != null ? String(r.channel_id) : null,
      linkedEntities: r.linked_entities == null ? null : parseJsonUnknown(r.linked_entities, null),
      guestPermissions: r.guest_permissions == null ? null : parseJsonUnknown(r.guest_permissions, null),
      pinned: r.pinned === 1 || r.pinned === true,
      organizationId: String(r.organization_id),
      tenantId: String(r.tenant_id),
      createdAt: toIsoTimestamp(r.created_at),
      updatedAt: toIsoTimestamp(r.updated_at),
      authorName: r.author_user_id && r.author_name != null ? String(r.author_name) : null,
      authorEmail: r.author_user_id && r.author_email != null ? String(r.author_email) : null,
      dealTitle: r.deal_id && r.deal_title != null ? String(r.deal_title) : null,
      customValues: null,
      _integrations: {},
    }
  })

  return fastJsonResponse({
    items,
    _meta: { enrichedBy: ['integrations.external-id-mapping'] },
  })
}

const DICTIONARY_KIND_MAP: Readonly<Record<string, string>> = {
  statuses: 'status',
  sources: 'source',
  'lifecycle-stages': 'lifecycle_stage',
  'address-types': 'address_type',
  'activity-types': 'activity_type',
  'deal-statuses': 'deal_status',
  'pipeline-stages': 'pipeline_stage',
  'job-titles': 'job_title',
  industries: 'industry',
  temperature: 'temperature',
  'renewal-quarters': 'renewal_quarter',
  'person-company-roles': 'person_company_role',
  'interaction-statuses': 'interaction_status',
}

const EXTRA_DICT_KIND_READ_FEATURES: Readonly<Record<string, readonly string[]>> = {
  activity_type: ['customers.activities.view', 'customers.interactions.view'],
  interaction_status: ['customers.interactions.view', 'customers.activities.view'],
  pipeline_stage: ['customers.pipelines.view'],
  person_company_role: ['customers.roles.view'],
}

function hasCustomerDictionaryReadAccess(
  principal: ResolvedEdgePrincipal,
  mappedKind?: string,
): { ok: true } | { ok: false; requiredFeatures: string[] } {
  const extra =
    mappedKind && Object.prototype.hasOwnProperty.call(EXTRA_DICT_KIND_READ_FEATURES, mappedKind)
      ? (EXTRA_DICT_KIND_READ_FEATURES[mappedKind] ?? [])
      : []
  const requiredFeatures = Array.from(
    new Set([
      'customers.people.view',
      'customers.companies.view',
      'customers.deals.view',
      'customers.settings.manage',
      ...extra,
    ]),
  )
  if (principal.isSuperAdmin) return { ok: true }
  for (const feat of requiredFeatures) {
    if (matchSingleFeature(principal.features, feat)) {
      return { ok: true }
    }
  }
  return { ok: false, requiredFeatures }
}

function resolveReadableOrganizationIdsForPrincipal(
  principal: ResolvedEdgePrincipal,
  organizationId: string | null,
): string[] {
  const hierarchy = buildHierarchyFromOrgRows(principal.organizations)
  const candidates = new Set<string>()
  const addId = (v: string | null | undefined) => {
    if (v && v.trim().length > 0) candidates.add(v.trim())
  }
  addId(organizationId)
  addId(principal.effectiveOrgId)
  if (Array.isArray(principal.filterOrgIds)) {
    for (const id of principal.filterOrgIds) addId(id)
  }
  if (Array.isArray(principal.allowedOrgIds)) {
    for (const id of principal.allowedOrgIds) addId(id)
  }

  const readable = new Set<string>()
  if (candidates.size === 0) {
    for (const node of hierarchy.ordered) {
      readable.add(node.id)
      for (const anc of node.ancestorIds) readable.add(anc)
    }
  } else {
    for (const id of candidates) {
      const node = hierarchy.map.get(id)
      if (node) {
        readable.add(node.id)
        for (const anc of node.ancestorIds) readable.add(anc)
      }
    }
    if (readable.size === 0) {
      for (const id of candidates) readable.add(id)
    }
  }
  return Array.from(readable)
}

function sortEdgeDictionaryItems<
  T extends { id: string; value: string; label: string; createdAt: string },
>(items: T[], sortMode: string): T[] {
  const cmpText = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base' })
  return items.slice().sort((left, right) => {
    let primary = 0
    switch (sortMode) {
      case 'label_desc':
        primary = cmpText(right.label || right.value, left.label || left.value)
        break
      case 'value_asc':
        primary = cmpText(left.value, right.value)
        break
      case 'value_desc':
        primary = cmpText(right.value, left.value)
        break
      case 'created_at_asc':
        primary = Date.parse(left.createdAt) - Date.parse(right.createdAt)
        break
      case 'created_at_desc':
        primary = Date.parse(right.createdAt) - Date.parse(left.createdAt)
        break
      case 'label_asc':
      default:
        primary = cmpText(left.label || left.value, right.label || right.value)
        break
    }
    return primary !== 0 ? primary : cmpText(left.id, right.id)
  })
}

async function handleCustomerCurrencyDictionaryFastPath(
  url: URL,
  d1: CloudflareD1Database,
  principal: ResolvedEdgePrincipal | null,
): Promise<Response | null> {
  if ([...url.searchParams.keys()].length > 0) return null
  if (!principal || !principal.effectiveTenantId) {
    return fastJsonResponse({ error: 'Unauthorized' }, 401)
  }
  if (isExplicitlyEmptyOrgScope(principal)) {
    return fastJsonResponse({ error: 'Forbidden' }, 403)
  }
  const access = hasCustomerDictionaryReadAccess(principal)
  if (!access.ok) {
    return fastJsonResponse({ error: 'Forbidden', requiredFeatures: access.requiredFeatures }, 403)
  }

  const organizationId = principal.selectedOrgId ?? principal.effectiveOrgId
  const readableOrgIds = resolveReadableOrganizationIdsForPrincipal(principal, organizationId)
  const orgClause =
    readableOrgIds.length > 0 ? buildOrgWhereClause('organization_id', readableOrgIds) : { sql: '', params: [] }

  const dictRes = await d1
    .prepare(
      `SELECT id, organization_id
       FROM dictionaries
       WHERE tenant_id = ?
         AND key IN ('currency', 'currencies')
         AND deleted_at IS NULL
         AND is_active = 1${orgClause.sql}
       ORDER BY organization_id ASC, created_at ASC`,
    )
    .bind(principal.effectiveTenantId, ...orgClause.params)
    .all<{ id: string; organization_id: string }>()

  const chosen =
    dictRes.results.find((d) => d.organization_id === organizationId) ?? dictRes.results[0] ?? null
  if (!chosen) {
    return fastJsonResponse({ error: 'Currency dictionary is not configured yet.' }, 404)
  }

  const entriesRes = await d1
    .prepare(
      `SELECT id, value, label
       FROM dictionary_entries
       WHERE dictionary_id = ? AND tenant_id = ? AND organization_id = ?
       ORDER BY label ASC`,
    )
    .bind(chosen.id, principal.effectiveTenantId, chosen.organization_id)
    .all<{ id: string; value: string; label: string }>()

  for (const e of entriesRes.results) {
    if (looksEncrypted(e.label) || looksEncrypted(e.value)) return null
  }

  return fastJsonResponse({
    id: String(chosen.id),
    entries: entriesRes.results.map((e) => ({
      id: String(e.id),
      value: String(e.value),
      label: e.label ?? null,
    })),
  })
}

async function handleCustomerDictionariesFastPath(
  request: Request,
  url: URL,
  rawKind: string,
  d1: CloudflareD1Database,
  cookies: Map<string, string>,
  principal: ResolvedEdgePrincipal | null,
): Promise<Response | null> {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(rawKind)) return null
  for (const key of url.searchParams.keys()) {
    if (key !== 'organizationId' && key !== 'labels' && key !== 'locale') return null
  }
  const labelsParam = url.searchParams.get('labels')
  if (labelsParam !== null && labelsParam !== 'localized' && labelsParam !== 'base') {
    return null
  }
  const orgParam = url.searchParams.get('organizationId')
  if (orgParam !== null && !isValidUuid(orgParam)) {
    return null
  }

  if (!principal || !principal.effectiveTenantId) {
    return fastJsonResponse({ error: 'Unauthorized' }, 401)
  }
  if (isExplicitlyEmptyOrgScope(principal)) {
    return fastJsonResponse({ error: 'Forbidden' }, 403)
  }
  if (orgParam && principal.selectionRejected) {
    return null
  }

  const mappedKind = Object.prototype.hasOwnProperty.call(DICTIONARY_KIND_MAP, rawKind)
    ? DICTIONARY_KIND_MAP[rawKind]!
    : rawKind

  const access = hasCustomerDictionaryReadAccess(principal, mappedKind)
  if (!access.ok) {
    return fastJsonResponse({ error: 'Forbidden', requiredFeatures: access.requiredFeatures }, 403)
  }

  const organizationId = principal.selectedOrgId ?? principal.effectiveOrgId
  if (!organizationId) {
    return null
  }

  const hierarchy = buildHierarchyFromOrgRows(principal.organizations)
  let scopedOrgIds: string[]
  if (mappedKind === 'activity_type') {
    const node = hierarchy.map.get(organizationId)
    if (!node) return null
    scopedOrgIds = Array.from(new Set([organizationId, ...node.ancestorIds.slice().reverse()]))
  } else {
    const readable = resolveReadableOrganizationIdsForPrincipal(principal, organizationId)
    scopedOrgIds = readable.length > 0 ? readable : [organizationId]
  }

  const orgPh = scopedOrgIds.map(() => '?').join(', ')
  const [settingsRes, entriesRes] = await d1.batch<Record<string, unknown>>([
    d1
      .prepare(
        `SELECT dictionary_sort_modes
         FROM customer_settings
         WHERE tenant_id = ? AND organization_id = ?
         LIMIT 1`,
      )
      .bind(principal.effectiveTenantId, organizationId),
    d1
      .prepare(
        `SELECT id, value, normalized_value, label, color, icon, activity_type_behavior, organization_id, created_at, updated_at
         FROM customer_dictionary_entries
         WHERE tenant_id = ? AND kind = ? AND organization_id IN (${orgPh})
         ORDER BY label ASC`,
      )
      .bind(principal.effectiveTenantId, mappedKind, ...scopedOrgIds),
  ])

  const modesObj = parseJsonUnknown<Record<string, unknown> | null>(
    settingsRes?.results?.[0]?.dictionary_sort_modes,
    null,
  )
  const rawMode = modesObj?.[rawKind]
  const validModes = new Set([
    'label_asc',
    'label_desc',
    'value_asc',
    'value_desc',
    'created_at_asc',
    'created_at_desc',
  ])
  const sortMode = typeof rawMode === 'string' && validModes.has(rawMode) ? rawMode : 'label_asc'

  const rows = entriesRes?.results ?? []
  if (rows.length === 0) {
    return fastJsonResponse({ sortMode, items: [] })
  }

  // Delegate person_company_role usageCount or non-English localized overlays to edge-cache / upstream
  if (mappedKind === 'person_company_role') return null
  if (labelsParam !== 'base') {
    const localeParam = url.searchParams.get('locale')?.trim().toLowerCase().split('-')[0] ?? null
    const localeSeg =
      (localeParam && localeParam.length >= 2 ? localeParam : null) ??
      resolveLocaleCacheSegment(request, cookies)
    if (localeSeg !== 'en' && localeSeg !== 'default') {
      return null
    }
  }

  for (const r of rows) {
    if (looksEncrypted(r.label) || looksEncrypted(r.value)) return null
  }

  const inheritedPriority = new Map(scopedOrgIds.map((id, idx) => [id, idx]))
  const cmpLabel = (a: Record<string, unknown>, b: Record<string, unknown>) =>
    String(a.label ?? '').localeCompare(String(b.label ?? ''), undefined, { sensitivity: 'base' })

  const localRows = rows.filter((r) => String(r.organization_id) === organizationId).sort(cmpLabel)
  const inheritedRows = rows
    .filter((r) => String(r.organization_id) !== organizationId)
    .sort((a, b) => {
      const pa = inheritedPriority.get(String(a.organization_id)) ?? Number.MAX_SAFE_INTEGER
      const pb = inheritedPriority.get(String(b.organization_id)) ?? Number.MAX_SAFE_INTEGER
      return pa !== pb ? pa - pb : cmpLabel(a, b)
    })

  const preferred = new Map<string, Record<string, unknown>>()
  for (const r of [...localRows, ...inheritedRows]) {
    const norm =
      (typeof r.normalized_value === 'string' && r.normalized_value.trim()) ||
      String(r.value ?? '').trim().toLowerCase()
    if (!norm || preferred.has(norm)) continue
    preferred.set(norm, r)
  }

  const items = sortEdgeDictionaryItems(
    Array.from(preferred.values()).map((r) => ({
      id: String(r.id),
      value: String(r.value ?? ''),
      label: String(r.label ?? ''),
      color: typeof r.color === 'string' ? r.color : null,
      icon: typeof r.icon === 'string' ? r.icon : null,
      ...(mappedKind === 'activity_type'
        ? { behavior: parseJsonUnknown(r.activity_type_behavior, null) }
        : {}),
      organizationId: String(r.organization_id),
      isInherited: String(r.organization_id) !== organizationId,
      createdAt: toIsoTimestamp(r.created_at),
      updatedAt: toIsoTimestamp(r.updated_at),
    })),
    sortMode,
  )

  return fastJsonResponse({ sortMode, items })
}

async function handlePerspectivesTableFastPath(
  rawTableId: string,
  d1: CloudflareD1Database,
  principal: ResolvedEdgePrincipal | null,
): Promise<Response | null> {
  let tableId = ''
  try {
    tableId = decodeURIComponent(rawTableId).trim()
  } catch {
    tableId = rawTableId.trim()
  }
  if (!tableId) return fastJsonResponse({ error: 'Invalid table id' }, 400)
  if (!principal) return fastJsonResponse({ error: 'Unauthorized' }, 401)
  if (!hasAllFeatures(principal.features, ['perspectives.use'], principal.isSuperAdmin)) {
    return fastJsonResponse({ error: 'Forbidden' }, 403)
  }

  const tenantId = principal.effectiveTenantId
  const orgId = principal.effectiveOrgId
  const canApplyToRoles = hasAllFeatures(
    principal.features,
    ['perspectives.role_defaults'],
    principal.isSuperAdmin,
  )

  const rolesStmt = tenantId
    ? d1
        .prepare(
          `SELECT id, name, tenant_id
           FROM roles
           WHERE deleted_at IS NULL AND (tenant_id = ? OR tenant_id IS NULL)
           ORDER BY name ASC`,
        )
        .bind(tenantId)
    : d1.prepare(
        `SELECT id, name, tenant_id
         FROM roles
         WHERE deleted_at IS NULL AND tenant_id IS NULL
         ORDER BY name ASC`,
      )

  const personalStmt = d1
    .prepare(
      `SELECT id, name, table_id, settings_json, is_default, created_at, updated_at
       FROM perspectives
       WHERE user_id = ?
         AND ${tenantId ? 'tenant_id = ?' : 'tenant_id IS NULL'}
         AND ${orgId ? 'organization_id = ?' : 'organization_id IS NULL'}
         AND table_id = ?
         AND deleted_at IS NULL
       ORDER BY updated_at DESC`,
    )
    .bind(
      principal.sub,
      ...(tenantId ? [tenantId] : []),
      ...(orgId ? [orgId] : []),
      tableId,
    )

  const rolePerspStmt = d1
    .prepare(
      `SELECT id, role_id, table_id, name, settings_json, is_default, tenant_id, organization_id, created_at, updated_at
       FROM role_perspectives
       WHERE table_id = ?
         AND deleted_at IS NULL
         AND (${tenantId ? 'tenant_id = ? OR tenant_id IS NULL' : 'tenant_id IS NULL'})
         AND (${orgId ? 'organization_id = ? OR organization_id IS NULL' : 'organization_id IS NULL'})
       ORDER BY updated_at DESC`,
    )
    .bind(tableId, ...(tenantId ? [tenantId] : []), ...(orgId ? [orgId] : []))

  const [rolesRes, personalRes, rolePerspRes] = await d1.batch<Record<string, unknown>>([
    rolesStmt,
    personalStmt,
    rolePerspStmt,
  ])

  const allRoles = (rolesRes?.results ?? []).map((r) => ({
    id: String(r.id),
    name: String(r.name ?? ''),
    tenantId: r.tenant_id == null ? null : String(r.tenant_id),
  }))

  const assignedRoleNameSet = new Set(principal.roles)
  const assignedRoles = tenantId
    ? allRoles.filter((r) => r.tenantId === tenantId && assignedRoleNameSet.has(r.name))
    : []
  const assignedRoleIds = new Set(assignedRoles.map((r) => r.id))
  const availableRoles = canApplyToRoles ? allRoles : assignedRoles
  const manageableRoleIds = new Set(availableRoles.map((r) => r.id))

  const roleNameById = new Map<string, string>()
  for (const r of [...availableRoles, ...assignedRoles]) {
    roleNameById.set(r.id, r.name)
  }

  const personalRows = personalRes?.results ?? []
  for (const p of personalRows) {
    if (looksEncrypted(p.name)) return null
  }
  const perspectives = personalRows.map((p) => ({
    id: String(p.id),
    name: String(p.name ?? ''),
    tableId: String(p.table_id ?? tableId),
    isDefault: p.is_default === 1 || p.is_default === true,
    settings: parseJsonUnknown<Record<string, unknown>>(p.settings_json, {}),
    createdAt: toIsoTimestamp(p.created_at),
    updatedAt: toOptionalIsoTimestamp(p.updated_at),
  }))
  const defaultPerspectiveId = perspectives.find((p) => p.isDefault)?.id ?? null

  const allRolePerspRows = rolePerspRes?.results ?? []
  for (const rp of allRolePerspRows) {
    if (looksEncrypted(rp.name)) return null
  }
  const formatRolePersp = (rp: Record<string, unknown>) => {
    const roleId = String(rp.role_id)
    return {
      id: String(rp.id),
      roleId,
      tableId: String(rp.table_id ?? tableId),
      name: String(rp.name ?? ''),
      isDefault: rp.is_default === 1 || rp.is_default === true,
      settings: parseJsonUnknown<Record<string, unknown>>(rp.settings_json, {}),
      tenantId: rp.tenant_id == null ? null : String(rp.tenant_id),
      organizationId: rp.organization_id == null ? null : String(rp.organization_id),
      createdAt: toIsoTimestamp(rp.created_at),
      updatedAt: toOptionalIsoTimestamp(rp.updated_at),
      roleName: roleNameById.get(roleId) ?? null,
    }
  }

  const rolePerspectives = allRolePerspRows
    .filter((rp) => assignedRoleIds.has(String(rp.role_id)))
    .map(formatRolePersp)
  const manageableRolePerspectives = allRolePerspRows
    .filter((rp) => manageableRoleIds.has(String(rp.role_id)))
    .map(formatRolePersp)

  const statsByRole = new Map<string, { count: number; hasDefault: boolean }>()
  for (const item of manageableRolePerspectives) {
    const cur = statsByRole.get(item.roleId) ?? { count: 0, hasDefault: false }
    cur.count += 1
    cur.hasDefault = cur.hasDefault || item.isDefault
    statsByRole.set(item.roleId, cur)
  }

  return fastJsonResponse({
    tableId,
    perspectives,
    defaultPerspectiveId,
    rolePerspectives,
    manageableRolePerspectives,
    roles: availableRoles.map((r) => {
      const st = statsByRole.get(r.id)
      return {
        id: r.id,
        name: r.name,
        hasPerspective: Boolean(st?.count),
        hasDefault: Boolean(st?.hasDefault),
      }
    }),
    canApplyToRoles,
  })
}

async function handleAuthUsersFastPath(
  request: Request,
  url: URL,
  d1: CloudflareD1Database,
  principal: ResolvedEdgePrincipal | null,
): Promise<Response | null> {
  if (!principal) return fastJsonResponse({ error: 'Unauthorized' }, 401)
  if (!hasAllFeatures(principal.features, ['auth.users.list'], principal.isSuperAdmin)) {
    return fastJsonResponse({ error: 'Forbidden' }, 403)
  }

  const supportedKeys = new Set([
    'id',
    'ids',
    'page',
    'pageSize',
    'organizationId',
    'scopeToActiveOrganization',
  ])
  for (const key of url.searchParams.keys()) {
    if (!supportedKeys.has(key)) return null
  }

  const singleIdRaw = url.searchParams.get('id')
  const singleId = singleIdRaw && singleIdRaw.trim().length > 0 ? singleIdRaw.trim() : null
  if (singleId !== null && !isValidUuid(singleId)) {
    return fastJsonResponse({ items: [], total: 0, totalPages: 1 })
  }

  const rawIdsList = url.searchParams.getAll('ids')
  const idsProvided = rawIdsList.some((s) => s.trim().length > 0)
  let idFilter: string[] | null = null
  if (idsProvided) {
    const parsedIds = Array.from(
      new Set(
        rawIdsList
          .join(',')
          .split(',')
          .map((t) => t.trim())
          .filter((t) => isValidUuid(t)),
      ),
    ).slice(0, 100)
    const intersected = singleId ? parsedIds.filter((v) => v === singleId) : parsedIds
    if (intersected.length === 0) {
      return fastJsonResponse({
        items: [],
        total: 0,
        totalPages: 1,
        isSuperAdmin: principal.isSuperAdmin,
      })
    }
    idFilter = intersected
  } else if (singleId) {
    idFilter = [singleId]
  }

  const rawPage = url.searchParams.get('page')
  const defaultPageSize = idsProvided && idFilter ? Math.min(idFilter.length, 100) : 50
  const rawPageSize = url.searchParams.get('pageSize')
  const page = rawPage ? Number(rawPage) : 1
  const pageSize = rawPageSize ? Number(rawPageSize) : defaultPageSize
  if (!Number.isInteger(page) || page < 1 || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) {
    return fastJsonResponse({ items: [], total: 0, totalPages: 1 })
  }

  const orgParam = url.searchParams.get('organizationId')
  if (orgParam !== null && orgParam.trim().length > 0 && !isValidUuid(orgParam.trim())) {
    return fastJsonResponse({ items: [], total: 0, totalPages: 1 })
  }
  const rawScopeActive = url.searchParams.get('scopeToActiveOrganization')
  const scopeToActiveOrg =
    rawScopeActive === 'true' || rawScopeActive === '1' || rawScopeActive === 'yes'

  const whereParts: string[] = ['u.deleted_at IS NULL']
  const binds: unknown[] = []
  let effectiveTenantForList: string | null = null

  if (!principal.isSuperAdmin) {
    if (!principal.homeTenantId) {
      return fastJsonResponse({ items: [], total: 0, totalPages: 1, isSuperAdmin: false })
    }
    effectiveTenantForList = principal.homeTenantId
    whereParts.push('u.tenant_id = ?')
    binds.push(effectiveTenantForList)
    // Non-superadmins never see superadmin user accounts
    whereParts.push(
      `u.id NOT IN (
         SELECT ua.user_id FROM user_acls ua
         WHERE ua.tenant_id = ? AND ua.is_super_admin = 1 AND ua.deleted_at IS NULL
         UNION
         SELECT ur2.user_id FROM user_roles ur2
         INNER JOIN role_acls ra2 ON ra2.role_id = ur2.role_id AND ra2.deleted_at IS NULL
         WHERE ur2.deleted_at IS NULL AND ra2.tenant_id = ? AND ra2.is_super_admin = 1
       )`,
    )
    binds.push(effectiveTenantForList, effectiveTenantForList)

    if (!idFilter && principal.filterOrgIds !== null) {
      if (principal.filterOrgIds.length === 0) {
        return fastJsonResponse({ items: [], total: 0, totalPages: 1, isSuperAdmin: false })
      }
      const ph = principal.filterOrgIds.map(() => '?').join(', ')
      whereParts.push(`u.organization_id IN (${ph})`)
      binds.push(...principal.filterOrgIds)
    }
  } else {
    const headerTenant = request.headers.get('x-om-selected-tenant')?.trim() ?? null
    const selectedTenantRaw = headerTenant || principal.rawSelectedTenantCookie
    if (selectedTenantRaw && selectedTenantRaw.trim().length > 0) {
      if (!principal.effectiveTenantId || !isValidUuid(selectedTenantRaw.trim())) {
        return fastJsonResponse({ items: [], total: 0, totalPages: 1, isSuperAdmin: true })
      }
      effectiveTenantForList = principal.effectiveTenantId
      whereParts.push('u.tenant_id = ?')
      binds.push(effectiveTenantForList)
      if (principal.filterOrgIds !== null) {
        if (principal.filterOrgIds.length === 0) {
          return fastJsonResponse({ items: [], total: 0, totalPages: 1, isSuperAdmin: true })
        }
        const ph = principal.filterOrgIds.map(() => '?').join(', ')
        whereParts.push(`u.organization_id IN (${ph})`)
        binds.push(...principal.filterOrgIds)
      }
    }
  }

  if (orgParam && orgParam.trim().length > 0) {
    whereParts.push('u.organization_id = ?')
    binds.push(orgParam.trim())
  }
  if (scopeToActiveOrg) {
    if (principal.effectiveOrgId) {
      whereParts.push('u.organization_id = ?')
      binds.push(principal.effectiveOrgId)
    } else {
      whereParts.push('u.organization_id IS NULL')
    }
  }
  if (idFilter && idFilter.length > 0) {
    const ph = idFilter.map(() => '?').join(', ')
    whereParts.push(`u.id IN (${ph})`)
    binds.push(...idFilter)
  }

  const whereSql = whereParts.join(' AND ')
  const offset = (page - 1) * pageSize

  const [cfRes, countRes, rowsRes, rolesRes] = await d1.batch<Record<string, unknown>>([
    d1.prepare(
      `SELECT COUNT(*) AS cnt FROM custom_field_values WHERE entity_id = 'auth:user' AND deleted_at IS NULL`,
    ),
    d1.prepare(`SELECT COUNT(*) AS cnt FROM users u WHERE ${whereSql}`).bind(...binds),
    d1
      .prepare(
        `SELECT u.id, u.email, u.name, u.organization_id, o.name AS org_name,
                u.tenant_id, t.name AS tenant_name, u.password_hash, u.is_confirmed, u.updated_at
         FROM users u
         LEFT JOIN organizations o ON o.id = u.organization_id AND o.deleted_at IS NULL
         LEFT JOIN tenants t ON t.id = u.tenant_id AND t.deleted_at IS NULL
         WHERE ${whereSql}
         LIMIT ? OFFSET ?`,
      )
      .bind(...binds, pageSize, offset),
    effectiveTenantForList
      ? d1
          .prepare(
            `SELECT ur.user_id, r.id AS role_id, r.name AS role_name
             FROM user_roles ur
             INNER JOIN roles r ON r.id = ur.role_id AND r.deleted_at IS NULL
             WHERE ur.deleted_at IS NULL
               AND ur.user_id IN (SELECT id FROM users WHERE tenant_id = ? AND deleted_at IS NULL)`,
          )
          .bind(effectiveTenantForList)
      : d1.prepare(
          `SELECT ur.user_id, r.id AS role_id, r.name AS role_name
           FROM user_roles ur
           INNER JOIN roles r ON r.id = ur.role_id AND r.deleted_at IS NULL
           WHERE ur.deleted_at IS NULL`,
        ),
  ])

  if (Number(cfRes?.results?.[0]?.cnt ?? 0) > 0) {
    return null
  }

  const rows = rowsRes?.results ?? []
  for (const r of rows) {
    if (looksEncrypted(r.email) || looksEncrypted(r.name)) return null
  }

  const roleNamesByUser = new Map<string, string[]>()
  const roleIdsByUser = new Map<string, string[]>()
  for (const l of rolesRes?.results ?? []) {
    const uid = String(l.user_id ?? '')
    const rid = String(l.role_id ?? '')
    const rname = String(l.role_name ?? '')
    if (!uid) continue
    if (rname) {
      const arr = roleNamesByUser.get(uid) ?? []
      arr.push(rname)
      roleNamesByUser.set(uid, arr)
    }
    if (rid) {
      const arr = roleIdsByUser.get(uid) ?? []
      arr.push(rid)
      roleIdsByUser.set(uid, arr)
    }
  }

  const total = Number(countRes?.results?.[0]?.cnt ?? 0)
  const items = rows.map((r) => {
    const uid = String(r.id)
    const orgId = r.organization_id ? String(r.organization_id) : null
    const tenId = r.tenant_id ? String(r.tenant_id) : null
    const orgName =
      orgId != null
        ? typeof r.org_name === 'string' && r.org_name.length > 0
          ? r.org_name
          : orgId
        : null
    const tenName =
      tenId != null
        ? typeof r.tenant_name === 'string' && r.tenant_name.length > 0
          ? r.tenant_name
          : tenId
        : null

    return {
      id: uid,
      email: String(r.email ?? ''),
      name: r.name ? String(r.name) : null,
      organizationId: orgId,
      organizationName: orgName,
      tenantId: tenId,
      tenantName: tenName,
      roles: roleNamesByUser.get(uid) ?? [],
      roleIds: roleIdsByUser.get(uid) ?? [],
      ...(singleId ? { hasPassword: Boolean(r.password_hash) } : {}),
      isConfirmed: r.is_confirmed !== 0 && r.is_confirmed !== false,
      updatedAt: r.updated_at == null ? null : toIsoTimestamp(r.updated_at),
    }
  })

  return fastJsonResponse({
    items,
    total,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
    isSuperAdmin: principal.isSuperAdmin,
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
    pathname === '/api/ai_assistant/settings' ||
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
    pathname === '/api/auth/sidebar/preferences' ||
    pathname === '/api/auth/sidebar/variants' ||
    pathname === '/api/auth/roles' ||
    pathname === '/api/entities/definitions' ||
    pathname === '/api/query_index/status' ||
    pathname === '/api/workflows/work-inbox' ||
    pathname === '/api/customers/pipelines' ||
    pathname === '/api/customers/pipeline-stages' ||
    pathname === '/api/customers/deals' ||
    pathname === '/api/customers/deals/summary' ||
    pathname === '/api/customers/deals/aggregate' ||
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

function toSyntheticCfCacheRequest(internalUrl: string): Request {
  const parsed = new URL(internalUrl)
  const searchSuffix = parsed.search ? `_${fnv1aHex(parsed.search)}` : ''
  const cleanPath = parsed.pathname.replace(/\/+$/, '')
  return new Request(`${parsed.origin}${cleanPath}/__cf${searchSuffix}.txt`, { method: 'GET' })
}

function fnv1aHex(input: string): string {
  let h1 = 0x811c9dc5
  let h2 = 0x811c9dc5
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i)
    h1 ^= c
    h1 = Math.imul(h1, 0x01000193)
    h2 ^= c ^ (i & 0xff)
    h2 = Math.imul(h2, 0x01000193)
  }
  return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0')
}

function computeRscVariantKey(request: Request, url: URL): string | null {
  const isRsc =
    request.headers.get('rsc') === '1' ||
    request.headers.has('next-router-state-tree') ||
    url.searchParams.has('_rsc')
  if (!isRsc) return null
  const prefetch = request.headers.get('next-router-prefetch') === '1' ? '1' : '0'
  const segPrefetch = request.headers.get('next-router-segment-prefetch') ?? ''
  const stateTree = request.headers.get('next-router-state-tree') ?? ''
  return `rsc_p${prefetch}_${fnv1aHex(`${segPrefetch}|${stateTree}`)}`
}

function normalizePublicShellSearch(pathname: string, url: URL): string {
  const sp = new URLSearchParams(url.searchParams)
  sp.delete('_rsc')
  if (pathname === '/login') {
    sp.delete('redirect')
  }
  sp.sort()
  const str = sp.toString()
  return str ? `?${str}` : ''
}

function normalizeBackendSearchWithoutRsc(url: URL): string {
  const sp = new URLSearchParams(url.searchParams)
  sp.delete('_rsc')
  const str = sp.toString()
  return str ? `?${str}` : ''
}

function isSafeRscPayloadToCache(response: Response, bodyText: string): boolean {
  if (response.status !== 200) return false
  if (response.headers.has('set-cookie')) return false
  if (response.headers.has('x-nextjs-redirect')) return false
  if (response.headers.has('location')) return false
  if (!bodyText || bodyText.length === 0) return false
  if (bodyText.includes('NEXT_REDIRECT')) return false
  if (bodyText.includes('/api/auth/session/refresh')) return false
  if (bodyText.includes('AuthResolutionUnavailable')) return false
  return true
}

function withVaryHeader(response: Response, varyValue: string): Response {
  const headers = new Headers(response.headers)
  if (!headers.has('Vary')) {
    headers.set('Vary', varyValue)
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  })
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

  if (
    method !== 'GET' &&
    !(method === 'HEAD' && pathname === '/') &&
    !(method === 'POST' && pathname === '/api/auth/feature-check')
  ) {
    return null
  }

  const cookies = readCookieMap(request.headers.get('cookie'))

  // 0. Root `/` Pure Router Redirect (< 2ms instead of 2.5s cold SSR)
  if ((method === 'GET' || method === 'HEAD') && pathname === '/' && !hasApiKeyHeader(request)) {
    const rscVariant = computeRscVariantKey(request, url)
    if (!rscVariant) {
      try {
        const rootRes = await handleRootRouterFastPath(request, url, env, cookies)
        if (rootRes) return { response: rootRes, slice: 'mercato-edge' }
      } catch {
        // Fallback to upstream SSR
      }
    }
  }

  // 1. Unauthenticated Public HTML & RSC Shells (/start, /login, /privacy, /reset, /terms)
  if (method === 'GET' && PUBLIC_SHELL_PATHS.has(pathname)) {
    const hasAuth =
      Boolean(extractBearerOrCookieJwt(request, cookies)) || hasApiKeyHeader(request)
    if (!hasAuth) {
      const locale = resolveLocaleCacheSegment(request, cookies)
      const publicVary = `${RSC_VARY_HEADER}, Accept-Language`
      const rscVariant = computeRscVariantKey(request, url)
      const normSearch = normalizePublicShellSearch(pathname, url)
      const modeTag = rscVariant ?? 'html'
      const defaultContentType = rscVariant
        ? 'text/x-component; charset=utf-8'
        : 'text/html; charset=utf-8'
      const memKey = `${url.origin}/__pub_v4/${locale}/${modeTag}${pathname}${normSearch}`

      const memHit = publicHtmlMemoryCache.get(memKey)
      if (memHit && memHit.expiresAtMs > Date.now()) {
        return {
          slice: 'edge-cache',
          response: new Response(memHit.bodyText, {
            status: 200,
            headers: {
              'content-type': memHit.contentType,
              'cache-control': rscVariant
                ? 'private, no-store'
                : `public, max-age=60, s-maxage=${PUBLIC_HTML_CACHE_TTL_SEC}`,
              vary: publicVary,
              'x-om-fast-path': 'edge-cache',
            },
          }),
        }
      }

      const cfCache = getDefaultEdgeCache()
      if (cfCache) {
        try {
          const cacheKeyReq = toSyntheticCfCacheRequest(
            `${url.origin}/__om_edge_pub_v4/${locale}/${modeTag}${pathname}${normSearch}`,
          )
          const cachedRes = await cfCache.match(cacheKeyReq)
          if (cachedRes) {
            const headers = new Headers(cachedRes.headers)
            headers.set('vary', publicVary)
            headers.set('x-om-fast-path', 'edge-cache')
            if (rscVariant) headers.set('cache-control', 'private, no-store')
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
          const kvBody = await env.CACHE_KV.get(
            `_om:pub:v4:${locale}:${modeTag}:${pathname}${normSearch}`,
          )
          if (kvBody) {
            publicHtmlMemoryCache.set(memKey, {
              bodyText: kvBody,
              contentType: defaultContentType,
              expiresAtMs: Date.now() + PUBLIC_HTML_CACHE_TTL_SEC * 1000,
            })
            return {
              slice: 'edge-cache',
              response: new Response(kvBody, {
                status: 200,
                headers: {
                  'content-type': defaultContentType,
                  'cache-control': rscVariant
                    ? 'private, no-store'
                    : `public, max-age=60, s-maxage=${PUBLIC_HTML_CACHE_TTL_SEC}`,
                  vary: publicVary,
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

  // 3b. Fast Session Refresh Short-Circuit when caller already holds a valid live staff JWT + session
  if (method === 'GET' && pathname === '/api/auth/session/refresh' && !hasApiKeyHeader(request)) {
    try {
      const refreshRes = await handleSessionRefreshFastPath(request, url, env, cookies)
      if (refreshRes) return { response: refreshRes, slice: 'mercato-edge' }
    } catch {
      // Fallback to upstream refresh route
    }
  }

  // 4. Direct D1 Fast-Path GET Endpoints (< 15ms–45ms, zero cold starts, 100% live D1 reads)
  const dictMatch = /^\/api\/customers\/dictionaries\/([a-z0-9]+(?:-[a-z0-9]+)*)$/.exec(pathname)
  const dictKindParam =
    dictMatch && dictMatch[1] !== 'kind-settings' && dictMatch[1] !== 'currency'
      ? dictMatch[1]
      : null
  const perspMatch = /^\/api\/perspectives\/([^/]+)$/.exec(pathname)
  const perspTableIdParam = perspMatch?.[1] ?? null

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
    pathname === '/api/customers/pipelines' ||
    pathname === '/api/customers/pipeline-stages' ||
    pathname === '/api/customers/deals' ||
    pathname === '/api/customers/deals/aggregate' ||
    pathname === '/api/customers/companies' ||
    pathname === '/api/customers/interactions' ||
    pathname === '/api/customers/dictionaries/currency' ||
    pathname === '/api/auth/users' ||
    pathname === '/api/ai_assistant/ai/actions' ||
    pathname === '/api/ai_assistant/ai/conversations' ||
    dictKindParam !== null ||
    perspTableIdParam !== null

  if (isDirectD1Target && env.CRM_DB) {
    try {
      const tenantOverride = url.searchParams.get('tenantId')
      // Note: /api/auth/users uses ?organizationId as a target list filter, not a caller scope override
      const orgOverride =
        pathname === '/api/auth/users' ? null : url.searchParams.get('organizationId')
      const resolved = await resolveEdgePrincipal({
        request,
        env,
        cookies,
        tenantOverride: tenantOverride && isValidUuid(tenantOverride) ? tenantOverride : null,
        orgOverride: orgOverride && isValidUuid(orgOverride) ? orgOverride : null,
      })
      if (resolved !== 'unsupported') {
        const { principal } = resolved
        const d1 = resolved.tenantDb ?? env.CRM_DB
        let res: Response | null = null

        if (dictKindParam !== null) {
          res = await handleCustomerDictionariesFastPath(
            request,
            url,
            dictKindParam,
            d1,
            cookies,
            principal,
          )
        } else if (perspTableIdParam !== null) {
          res = await handlePerspectivesTableFastPath(perspTableIdParam, d1, principal)
        } else {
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
              res = await handleDashboardLayoutFastPath(
                d1,
                principal,
                await resolveDomainEpoch(
                  principal?.effectiveTenantId ?? null,
                  'dashboards',
                  cookies,
                  env.CACHE_KV,
                ),
              )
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
            case '/api/customers/pipelines':
              res = await handleCustomersPipelinesFastPath(url, d1, principal)
              break
            case '/api/customers/pipeline-stages':
              res = await handleCustomersPipelineStagesFastPath(url, d1, principal)
              break
            case '/api/customers/deals':
              res = await handleDealsListFastPath(url, d1, principal)
              break
            case '/api/customers/deals/aggregate':
              res = await handleDealsAggregateFastPath(url, d1, principal)
              break
            case '/api/customers/companies':
              res = await handleCompaniesListFastPath(url, d1, principal)
              break
            case '/api/customers/interactions':
              res = await handleInteractionsListFastPath(url, d1, principal)
              break
            case '/api/customers/dictionaries/currency':
              res = await handleCustomerCurrencyDictionaryFastPath(url, d1, principal)
              break
            case '/api/auth/users':
              res = await handleAuthUsersFastPath(request, url, d1, principal)
              break
            case '/api/ai_assistant/ai/actions':
              res = await handleAiActionsFastPath(url, d1, principal)
              break
            case '/api/ai_assistant/ai/conversations':
              res = await handleAiConversationsFastPath(url, d1, principal)
              break
          }
        }

        if (res) {
          return { response: res, slice: 'mercato-edge' }
        }
      }
    } catch (err) {
      if (isCloudflareRuntimeError(err) && err.code === 'tenant_db_unavailable') {
        throw err
      }
      // Seamless fallback to upstream Worker slice on any unexpected error
    }
  }

  // 5. Authenticated Backend HTML & RSC Shell Cache (/backend and /backend/*)
  const isBackendPageRoute = pathname === '/backend' || pathname.startsWith('/backend/')
  if (method === 'GET' && isBackendPageRoute && !hasApiKeyHeader(request) && env.CRM_DB) {
    try {
      const resolved = await resolveEdgePrincipal({ request, env, cookies })
      if (
        resolved !== 'unsupported' &&
        resolved.principal &&
        resolved.principal.effectiveTenantId &&
        !resolved.principal.selectionRejected
      ) {
        const p = resolved.principal
        const locale = resolveLocaleCacheSegment(request, cookies)
        const collapsed = cookies.get('om_sidebar_collapsed') ?? '0'
        const domain = resolveCacheDomainForReadPathname(pathname)
        const domainEpoch =
          domain === 'shell'
            ? resolved.epoch
            : Math.max(
                resolved.epoch,
                await resolveDomainEpoch(p.effectiveTenantId, domain, cookies, env.CACHE_KV),
              )
        const rscVariant = computeRscVariantKey(request, url)
        const modeTag = rscVariant ?? 'html'
        const defaultContentType = rscVariant
          ? 'text/x-component; charset=utf-8'
          : 'text/html; charset=utf-8'
        const normSearch = normalizeBackendSearchWithoutRsc(url)
        const shellKey = `${url.origin}/__om_auth_shell_v2/${modeTag}/${p.sub}/${p.effectiveTenantId}/${p.effectiveOrgId ?? 'all'}/${locale}/${collapsed}/${domainEpoch}${pathname}${normSearch}`

        const memHit = edgeResponseMemoryCache.get(shellKey)
        if (memHit && memHit.expiresAtMs > Date.now() && memHit.epoch === domainEpoch) {
          return {
            slice: 'edge-cache',
            response: new Response(memHit.bodyText, {
              status: 200,
              headers: {
                'content-type': memHit.contentType,
                'cache-control': 'private, no-store',
                vary: `${RSC_VARY_HEADER}, Cookie`,
                'x-om-fast-path': 'edge-cache',
              },
            }),
          }
        }

        const cfCache = getDefaultEdgeCache()
        if (cfCache) {
          try {
            const cfHit = await cfCache.match(toSyntheticCfCacheRequest(shellKey))
            if (cfHit) {
              const headers = new Headers(cfHit.headers)
              headers.set('cache-control', 'private, no-store')
              headers.set('vary', `${RSC_VARY_HEADER}, Cookie`)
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
            const kvKey = `_om:auth_shell:v2:${modeTag}:${p.sub}:${p.effectiveTenantId}:${p.effectiveOrgId ?? 'all'}:${locale}:${collapsed}:${domainEpoch}:${pathname}${normSearch}`
            const kvBody = await env.CACHE_KV.get(kvKey)
            if (kvBody && (!rscVariant || !kvBody.includes('NEXT_REDIRECT'))) {
              edgeResponseMemoryCache.set(shellKey, {
                status: 200,
                contentType: defaultContentType,
                bodyText: kvBody,
                cacheControl: 'private, no-store',
                expiresAtMs: Date.now() + AUTH_HTML_SHELL_CACHE_TTL_MS,
                tenantKey: p.effectiveTenantId.toLowerCase(),
                domain,
                epoch: domainEpoch,
              })
              return {
                slice: 'edge-cache',
                response: new Response(kvBody, {
                  status: 200,
                  headers: {
                    'content-type': defaultContentType,
                    'cache-control': 'private, no-store',
                    vary: `${RSC_VARY_HEADER}, Cookie`,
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
    } catch (err) {
      if (isCloudflareRuntimeError(err) && err.code === 'tenant_db_unavailable') {
        throw err
      }
      // Fallback cleanly to MERCATO_SSR on transient shell cache errors
    }
  }

  // 6. Per-(userId, tenantId, orgId, domainEpoch) Edge Cache for Read-Only AI & CRM Metadata Routes
  const cacheCategory = isEdgeCacheableMetadataGet(pathname)
  if (cacheCategory && !hasApiKeyHeader(request)) {
    const rawToken = extractBearerOrCookieJwt(request, cookies)
    const claims = rawToken ? await verifyEdgeStaffJwt(rawToken, env.JWT_SECRET) : null
    if (claims) {
      const selectedTenant = cookies.get(TENANT_COOKIE_NAME) ?? claims.tenantId ?? 'none'
      const selectedOrg = cookies.get(ORG_COOKIE_NAME) ?? claims.orgId ?? 'none'
      const locale = resolveLocaleCacheSegment(request, cookies)
      const domain = resolveCacheDomainForReadPathname(pathname)
      const epoch = await resolveDomainEpoch(
        isValidUuid(selectedTenant) ? selectedTenant : claims.tenantId,
        domain,
        cookies,
        env.CACHE_KV,
      )
      const cacheKey = `${url.origin}/__om_meta_v2/${domain}/${claims.sub}/${selectedTenant}/${selectedOrg}/${locale}/${epoch}${pathname}${url.search}`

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
          const hit = await cfCache.match(toSyntheticCfCacheRequest(cacheKey))
          if (hit) {
            const headers = new Headers(hit.headers)
            headers.set('cache-control', 'private, no-store')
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
          const kvKey = `_om:meta:v2:${domain}:${claims.sub}:${selectedTenant}:${selectedOrg}:${locale}:${epoch}:${pathname}${url.search}`
          const kvJson = await env.CACHE_KV.get(kvKey)
          if (kvJson) {
            const ttlMs =
              domain === 'entities'
                ? ENTITIES_CACHE_TTL_MS
                : cacheCategory === 'ai'
                  ? AI_METADATA_CACHE_TTL_MS
                  : METADATA_CACHE_TTL_MS
            const tenantKey = (
              isValidUuid(selectedTenant) ? selectedTenant : claims.tenantId ?? '__global__'
            ).toLowerCase()
            edgeResponseMemoryCache.set(cacheKey, {
              status: 200,
              contentType: 'application/json; charset=utf-8',
              bodyText: kvJson,
              cacheControl: 'private, no-store',
              expiresAtMs: Date.now() + ttlMs,
              tenantKey,
              domain,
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

  // 1. Store clean 200 text/html & RSC public shell responses
  if (PUBLIC_SHELL_PATHS.has(pathname)) {
    const hasAuth =
      Boolean(extractBearerOrCookieJwt(request, cookies)) || hasApiKeyHeader(request)
    const contentType = response.headers.get('content-type') ?? ''
    const rscVariant = computeRscVariantKey(request, url)
    const isHtml = !rscVariant && contentType.includes('text/html')
    const isRsc = Boolean(rscVariant) && contentType.includes('text/x-component')

    if (!hasAuth && (isHtml || isRsc)) {
      const locale = resolveLocaleCacheSegment(request, cookies)
      const publicVary = `${RSC_VARY_HEADER}, Accept-Language`
      const modeTag = rscVariant ?? 'html'
      const normSearch = normalizePublicShellSearch(pathname, url)
      const memKey = `${url.origin}/__pub_v4/${locale}/${modeTag}${pathname}${normSearch}`
      const cloned = response.clone()
      ctx.waitUntil(
        (async () => {
          try {
            const bodyText = await cloned.text()
            if (isRsc && !isSafeRscPayloadToCache(response, bodyText)) return
            if (!bodyText) return
            pruneMapIfNeeded(publicHtmlMemoryCache, 160)
            publicHtmlMemoryCache.set(memKey, {
              bodyText,
              contentType,
              expiresAtMs: Date.now() + PUBLIC_HTML_CACHE_TTL_SEC * 1000,
            })
            const cfCache = getDefaultEdgeCache()
            if (cfCache) {
              const cacheKeyReq = toSyntheticCfCacheRequest(
                `${url.origin}/__om_edge_pub_v4/${locale}/${modeTag}${pathname}${normSearch}`,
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
              await env.CACHE_KV.put(
                `_om:pub:v4:${locale}:${modeTag}:${pathname}${normSearch}`,
                bodyText,
                { expirationTtl: PUBLIC_HTML_CACHE_TTL_SEC },
              )
            }
          } catch {
            // Best-effort cache write
          }
        })(),
      )
      return withVaryHeader(response, publicVary)
    }
    return response
  }

  // 1b. Store clean 200 text/html & RSC authenticated backend shell responses
  const isBackendPageRoute = pathname === '/backend' || pathname.startsWith('/backend/')
  if (isBackendPageRoute && !hasApiKeyHeader(request)) {
    const contentType = response.headers.get('content-type') ?? ''
    const rscVariant = computeRscVariantKey(request, url)
    const isHtml = !rscVariant && contentType.includes('text/html')
    const isRsc = Boolean(rscVariant) && contentType.includes('text/x-component')

    if ((isHtml || isRsc) && env.CRM_DB) {
      const resolved = await resolveEdgePrincipal({ request, env, cookies })
      if (
        resolved !== 'unsupported' &&
        resolved.principal &&
        resolved.principal.effectiveTenantId &&
        !resolved.principal.selectionRejected
      ) {
        const p = resolved.principal
        const locale = resolveLocaleCacheSegment(request, cookies)
        const collapsed = cookies.get('om_sidebar_collapsed') ?? '0'
        const domain = resolveCacheDomainForReadPathname(pathname)
        const domainEpoch =
          domain === 'shell'
            ? resolved.epoch
            : Math.max(
                resolved.epoch,
                await resolveDomainEpoch(p.effectiveTenantId, domain, cookies, env.CACHE_KV),
              )
        const modeTag = rscVariant ?? 'html'
        const normSearch = normalizeBackendSearchWithoutRsc(url)
        const shellKey = `${url.origin}/__om_auth_shell_v2/${modeTag}/${p.sub}/${p.effectiveTenantId}/${p.effectiveOrgId ?? 'all'}/${locale}/${collapsed}/${domainEpoch}${pathname}${normSearch}`
        const kvKey = `_om:auth_shell:v2:${modeTag}:${p.sub}:${p.effectiveTenantId}:${p.effectiveOrgId ?? 'all'}:${locale}:${collapsed}:${domainEpoch}:${pathname}${normSearch}`
        const cloned = response.clone()
        ctx.waitUntil(
          (async () => {
            try {
              const bodyText = await cloned.text()
              if (isRsc && !isSafeRscPayloadToCache(response, bodyText)) return
              if (!bodyText) return
              pruneMapIfNeeded(edgeResponseMemoryCache, 400)
              edgeResponseMemoryCache.set(shellKey, {
                status: 200,
                contentType,
                bodyText,
                cacheControl: 'private, no-store',
                expiresAtMs: Date.now() + AUTH_HTML_SHELL_CACHE_TTL_MS,
                tenantKey: p.effectiveTenantId!.toLowerCase(),
                domain,
                epoch: domainEpoch,
              })
              const cfCache = getDefaultEdgeCache()
              if (cfCache) {
                await cfCache.put(
                  toSyntheticCfCacheRequest(shellKey),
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
        return withVaryHeader(response, `${RSC_VARY_HEADER}, Cookie`)
      }
    }
    return response
  }

  // 2. Store authenticated read-only AI & CRM metadata responses keyed by domainEpoch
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
      const tenantKey = (
        isValidUuid(selectedTenant) ? selectedTenant : claims.tenantId ?? '__global__'
      ).toLowerCase()
      const domain = resolveCacheDomainForReadPathname(pathname)
      const epoch = await resolveDomainEpoch(
        isValidUuid(selectedTenant) ? selectedTenant : claims.tenantId,
        domain,
        cookies,
        env.CACHE_KV,
      )
      const ttlMs =
        domain === 'entities'
          ? ENTITIES_CACHE_TTL_MS
          : cacheCategory === 'ai'
            ? AI_METADATA_CACHE_TTL_MS
            : METADATA_CACHE_TTL_MS
      const cacheKey = `${url.origin}/__om_meta_v2/${domain}/${claims.sub}/${selectedTenant}/${selectedOrg}/${locale}/${epoch}${pathname}${url.search}`

      const cloned = response.clone()
      ctx.waitUntil(
        (async () => {
          try {
            const bodyText = await cloned.text()
            pruneMapIfNeeded(edgeResponseMemoryCache, 400)
            edgeResponseMemoryCache.set(cacheKey, {
              status: 200,
              contentType,
              bodyText,
              cacheControl: 'private, no-store',
              expiresAtMs: Date.now() + ttlMs,
              tenantKey,
              domain,
              epoch,
            })
            const cfCache = getDefaultEdgeCache()
            if (cfCache) {
              await cfCache.put(
                toSyntheticCfCacheRequest(cacheKey),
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
              const kvKey = `_om:meta:v2:${domain}:${claims.sub}:${selectedTenant}:${selectedOrg}:${locale}:${epoch}:${pathname}${url.search}`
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
