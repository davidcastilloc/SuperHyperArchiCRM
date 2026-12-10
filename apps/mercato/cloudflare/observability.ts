import crypto from 'node:crypto'
import type {
  CloudflareD1Database,
  CloudflareExecutionContext,
  OpenMercatoCloudflareEnv,
} from '@open-mercato/cloudflare-runtime'

export type OpsGatewayEnv = OpenMercatoCloudflareEnv & {
  JWT_SECRET?: string
  GITHUB_ISSUES_TOKEN?: string
  GITHUB_ISSUES_REPO?: string
  APP_URL?: string
}

export interface OpsSessionClaims {
  readonly sub: string
  readonly email?: string
  readonly roles: string[]
  readonly isSuperAdmin: boolean
}

const DEFAULT_GITHUB_REPO = 'davidcastilloc/SuperHyperArchiCRM'
const BEACON_SCRIPT_TAG = '<script src="/ops/beacon.js" defer></script>'

const UUID_SEGMENT_RE =
  /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi
const NUMERIC_SEGMENT_RE = /\/\d+(?=\/|$)/g
const STATIC_ASSET_PATH_RE =
  /^\/(_next\/static|_om-assets|favicon\.ico|robots\.txt|sitemap\.xml)\b|\.(?:js|mjs|css|png|jpg|jpeg|gif|webp|svg|ico|woff|woff2|ttf|map)$/i

let initializedDbRef: CloudflareD1Database | null = null
let initSchemaPromise: Promise<void> | null = null

export function scrubSensitiveText(input: string): string {
  if (!input) return ''
  let out = String(input)

  // Redact JWT tokens (header.payload.signature)
  out = out.replace(
    /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
    '[REDACTED_JWT]',
  )

  // Redact Authorization headers & Bearer / ApiKey credentials
  out = out.replace(
    /\b(Authorization\s*:\s*(?:Bearer|ApiKey|Basic)\s+)[^\s,;'"`]+/gi,
    '$1[REDACTED_TOKEN]',
  )
  out = out.replace(/\b(Bearer|ApiKey)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 [REDACTED_TOKEN]')

  // Redact Cookie / Set-Cookie values
  out = out.replace(
    /\b((?:Set-)?Cookie\s*:\s*)[^\r\n]+/gi,
    '$1[REDACTED_COOKIES]',
  )
  out = out.replace(
    /\b(auth_token|session_token|refresh_token|csrf_token|api_key|apikey)\s*=\s*[^;\s&'"`]+/gi,
    '$1=[REDACTED]',
  )

  // Redact GitHub / OpenAI / Anthropic / secret token prefixes
  out = out.replace(
    /\b(gh[pousr]_[A-Za-z0-9_]{12,}|github_pat_[A-Za-z0-9_]{16,}|sk-[A-Za-z0-9_-]{12,}|omk_[A-Za-z0-9_-]{10,})\b/g,
    '[REDACTED_API_KEY]',
  )

  // Redact sensitive URL query parameters
  out = out.replace(
    /([?&](?:token|access_token|id_token|api_key|apiKey|key|secret|password|code|auth|signature)=)[^&#\s'"`]+/gi,
    '$1[REDACTED]',
  )

  // Mask email addresses: admin@pc911.cloud -> a***@pc911.cloud
  out = out.replace(
    /\b([A-Za-z0-9._%+-])([A-Za-z0-9._%+-]*)@([A-Za-z0-9.-]+\.[A-Za-z]{2,})\b/g,
    (_m, firstChar: string, _rest: string, domain: string) => `${firstChar}***@${domain}`,
  )

  return out
}

export function normalizePathname(pathname: string): string {
  const clean = (pathname || '/').split('?')[0]?.trim() || '/'
  return clean
    .replace(UUID_SEGMENT_RE, ':id')
    .replace(NUMERIC_SEGMENT_RE, '/:id')
    .replace(/\/{2,}/g, '/')
}

export function computeIssueFingerprint(
  kind: string,
  method: string,
  normalizedPathname: string,
  statusOrCode: number | string,
): string {
  return crypto
    .createHash('sha256')
    .update(`${kind}:${method.toUpperCase()}:${normalizedPathname}:${statusOrCode}`)
    .digest('hex')
    .slice(0, 32)
}

export async function ensureOpsSchema(d1: CloudflareD1Database): Promise<void> {
  if (initializedDbRef === d1 && initSchemaPromise) {
    return initSchemaPromise
  }
  initializedDbRef = d1
  initSchemaPromise = (async () => {
    const ddl = [
      `CREATE TABLE IF NOT EXISTS _om_ops_telemetry_events (
        id TEXT PRIMARY KEY,
        ts_ms INTEGER NOT NULL,
        kind TEXT NOT NULL,
        method TEXT NOT NULL,
        pathname TEXT NOT NULL,
        slice TEXT NOT NULL,
        status INTEGER NOT NULL,
        duration_ms REAL NOT NULL,
        colo TEXT,
        cf_ray TEXT,
        lcp_ms REAL,
        cls REAL,
        user_role TEXT
      )`,
      `CREATE INDEX IF NOT EXISTS idx_om_ops_telemetry_ts ON _om_ops_telemetry_events (ts_ms DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_om_ops_telemetry_route ON _om_ops_telemetry_events (pathname, ts_ms DESC)`,
      `CREATE TABLE IF NOT EXISTS _om_ops_issues (
        fingerprint TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        severity TEXT NOT NULL,
        title TEXT NOT NULL,
        route TEXT NOT NULL,
        status_code INTEGER NOT NULL DEFAULT 0,
        error_code TEXT,
        message TEXT NOT NULL,
        details TEXT NOT NULL,
        colo TEXT,
        cf_ray TEXT,
        occurrences INTEGER NOT NULL DEFAULT 1,
        first_seen_ms INTEGER NOT NULL,
        last_seen_ms INTEGER NOT NULL,
        state TEXT NOT NULL DEFAULT 'open',
        github_issue_number INTEGER,
        github_issue_url TEXT
      )`,
      `CREATE INDEX IF NOT EXISTS idx_om_ops_issues_state ON _om_ops_issues (state, last_seen_ms DESC)`,
    ]
    for (const stmt of ddl) {
      await d1.prepare(stmt).run()
    }
  })().catch((err) => {
    initSchemaPromise = null
    initializedDbRef = null
    throw err
  })
  return initSchemaPromise
}

function decodeBase64UrlToBuffer(segment: string): Buffer {
  const padded = segment.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((segment.length + 3) % 4)
  return Buffer.from(padded, 'base64')
}

function extractRawAuthToken(request: Request): string | null {
  const authHeader = request.headers.get('authorization') ?? ''
  const bearerMatch = authHeader.match(/^Bearer\s+([^\s]+)$/i)
  if (bearerMatch?.[1]) return bearerMatch[1]

  const cookieHeader = request.headers.get('cookie') ?? ''
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=')
    if (eqIdx < 0) continue
    const k = part.slice(0, eqIdx).trim()
    if (k === 'auth_token') {
      const v = part.slice(eqIdx + 1).trim()
      if (v.length > 0) return decodeURIComponent(v)
    }
  }
  return null
}

export function verifyOpsSession(request: Request, env: OpsGatewayEnv): OpsSessionClaims | null {
  const token = extractRawAuthToken(request)
  if (!token) return null
  const parts = token.split('.')
  if (parts.length !== 3) return null
  const [headerB64, payloadB64, sigB64] = parts as [string, string, string]

  const secret = typeof env.JWT_SECRET === 'string' && env.JWT_SECRET.length > 0 ? env.JWT_SECRET : null
  if (secret) {
    const actualSig = decodeBase64UrlToBuffer(sigB64)
    const staffDerivedKey = crypto
      .createHmac('sha256', secret)
      .update('open-mercato:jwt:v1:staff')
      .digest('hex')
    const derivedExpectedSig = crypto
      .createHmac('sha256', staffDerivedKey)
      .update(`${headerB64}.${payloadB64}`)
      .digest()
    const rawExpectedSig = crypto
      .createHmac('sha256', secret)
      .update(`${headerB64}.${payloadB64}`)
      .digest()

    const matchesDerived =
      derivedExpectedSig.length === actualSig.length &&
      crypto.timingSafeEqual(derivedExpectedSig, actualSig)
    const matchesRaw =
      rawExpectedSig.length === actualSig.length &&
      crypto.timingSafeEqual(rawExpectedSig, actualSig)

    if (!matchesDerived && !matchesRaw) {
      return null
    }
  }

  try {
    const payload = JSON.parse(decodeBase64UrlToBuffer(payloadB64).toString('utf8')) as Record<
      string,
      unknown
    >
    if (typeof payload.sub !== 'string' || payload.sub.length === 0) return null
    const nowSec = Math.floor(Date.now() / 1000)
    if (typeof payload.exp === 'number' && payload.exp < nowSec) return null
    const roles = Array.isArray(payload.roles)
      ? payload.roles.filter((r): r is string => typeof r === 'string')
      : []
    const isSuperAdmin =
      payload.isSuperAdmin === true ||
      roles.some((r) => r.trim().toLowerCase() === 'superadmin')
    return {
      sub: payload.sub,
      email: typeof payload.email === 'string' ? payload.email : undefined,
      roles,
      isSuperAdmin,
    }
  } catch {
    return null
  }
}

function isSuperAdminOpsSession(session: OpsSessionClaims | null): session is OpsSessionClaims {
  return Boolean(session?.isSuperAdmin)
}

interface StoredIssueRow {
  fingerprint: string
  occurrences: number
  github_issue_number: number | null
  github_issue_url: string | null
}

async function createGitHubIssueSafe(params: {
  env: OpsGatewayEnv
  title: string
  body: string
  labels: string[]
  fetchImpl?: typeof fetch
}): Promise<{ number: number; url: string } | null> {
  const token =
    typeof params.env.GITHUB_ISSUES_TOKEN === 'string' && params.env.GITHUB_ISSUES_TOKEN.trim().length > 0
      ? params.env.GITHUB_ISSUES_TOKEN.trim()
      : null
  if (!token) return null

  const repo =
    typeof params.env.GITHUB_ISSUES_REPO === 'string' && params.env.GITHUB_ISSUES_REPO.trim().length > 0
      ? params.env.GITHUB_ISSUES_REPO.trim()
      : DEFAULT_GITHUB_REPO

  const safeTitle = scrubSensitiveText(params.title).slice(0, 240)
  const safeBody = scrubSensitiveText(params.body).slice(0, 12_000)
  const doFetch = params.fetchImpl ?? globalThis.fetch.bind(globalThis)
  const endpoint = `https://api.github.com/repos/${repo}/issues`
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'Content-Type': 'application/json',
    'User-Agent': 'OpenMercato-Cloudflare-Ops/1.0',
    'X-GitHub-Api-Version': '2022-11-28',
  }

  let res = await doFetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      title: safeTitle,
      body: safeBody,
      labels: params.labels,
    }),
  })

  if (res.status === 422 && params.labels.length > 0) {
    res = await doFetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        title: safeTitle,
        body: safeBody,
      }),
    })
  }

  if (!res.ok) return null
  const data = (await res.json()) as { number?: unknown; html_url?: unknown }
  if (typeof data.number === 'number' && typeof data.html_url === 'string') {
    return { number: data.number, url: data.html_url }
  }
  return null
}

async function upsertIssueAndMaybeOpenGitHub(params: {
  d1: CloudflareD1Database
  env: OpsGatewayEnv
  fingerprint: string
  kind: string
  severity: 'critical' | 'high' | 'medium' | 'info'
  title: string
  route: string
  statusCode: number
  errorCode: string | null
  message: string
  details: string
  colo: string | null
  cfRay: string | null
  labels: string[]
  forceGitHubIfMissing?: boolean
  fetchImpl?: typeof fetch
}): Promise<{ occurrences: number; githubIssueNumber: number | null; githubIssueUrl: string | null }> {
  await ensureOpsSchema(params.d1)
  const nowMs = Date.now()
  const safeTitle = scrubSensitiveText(params.title).slice(0, 240)
  const safeRoute = scrubSensitiveText(params.route).slice(0, 240)
  const safeMsg = scrubSensitiveText(params.message).slice(0, 2000)
  const safeDetails = scrubSensitiveText(params.details).slice(0, 6000)

  await params.d1
    .prepare(
      `INSERT INTO _om_ops_issues (
        fingerprint, kind, severity, title, route, status_code, error_code,
        message, details, colo, cf_ray, occurrences, first_seen_ms, last_seen_ms, state
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 'open')
      ON CONFLICT(fingerprint) DO UPDATE SET
        occurrences = _om_ops_issues.occurrences + 1,
        last_seen_ms = excluded.last_seen_ms,
        state = 'open',
        message = excluded.message,
        details = excluded.details,
        colo = COALESCE(excluded.colo, _om_ops_issues.colo),
        cf_ray = COALESCE(excluded.cf_ray, _om_ops_issues.cf_ray)`,
    )
    .bind(
      params.fingerprint,
      params.kind,
      params.severity,
      safeTitle,
      safeRoute,
      params.statusCode,
      params.errorCode,
      safeMsg,
      safeDetails,
      params.colo,
      params.cfRay,
      nowMs,
      nowMs,
    )
    .run()

  const row = await params.d1
    .prepare(
      `SELECT fingerprint, occurrences, github_issue_number, github_issue_url
       FROM _om_ops_issues WHERE fingerprint = ?`,
    )
    .bind(params.fingerprint)
    .first<StoredIssueRow>()

  const occurrences = Number(row?.occurrences ?? 1)
  let githubIssueNumber = row?.github_issue_number ?? null
  let githubIssueUrl = row?.github_issue_url ?? null

  const shouldCreateGitHub =
    !githubIssueUrl && (occurrences === 1 || params.forceGitHubIfMissing === true)

  if (shouldCreateGitHub) {
    const ghBody = [
      `## Automated Edge Telemetry Report (\`${params.kind}\`)`,
      '',
      `- **Environment**: \`https://crm.pc911itglobal.com\``,
      `- **Fingerprint**: \`${params.fingerprint}\``,
      `- **Severity**: \`${params.severity}\``,
      `- **Route**: \`${safeRoute}\``,
      params.statusCode ? `- **HTTP Status**: \`${params.statusCode}\`` : null,
      params.errorCode ? `- **Error Code**: \`${scrubSensitiveText(params.errorCode)}\`` : null,
      params.colo ? `- **Cloudflare Colo**: \`${params.colo}\`` : null,
      params.cfRay ? `- **CF-Ray**: \`${params.cfRay}\`` : null,
      `- **Timestamp (UTC)**: \`${new Date(nowMs).toISOString()}\``,
      '',
      '### Summary',
      safeMsg || '(no message)',
      '',
      safeDetails ? `### Sanitised Diagnostic Context\n\`\`\`\n${safeDetails}\n\`\`\`` : '',
      '',
      '_Privacy Guard: Cookies, Bearer/JWT tokens, API keys, secret query params, and full emails were automatically redacted prior to issue creation._',
    ]
      .filter((line) => line !== null)
      .join('\n')

    const created = await createGitHubIssueSafe({
      env: params.env,
      title: safeTitle,
      body: ghBody,
      labels: params.labels,
      fetchImpl: params.fetchImpl,
    })

    if (created) {
      githubIssueNumber = created.number
      githubIssueUrl = created.url
      await params.d1
        .prepare(
          `UPDATE _om_ops_issues SET github_issue_number = ?, github_issue_url = ? WHERE fingerprint = ?`,
        )
        .bind(created.number, created.url, params.fingerprint)
        .run()
    }
  }

  return { occurrences, githubIssueNumber, githubIssueUrl }
}

export function recordGatewayTelemetryAndErrors(params: {
  request: Request
  env: OpsGatewayEnv
  ctx: CloudflareExecutionContext
  status: number
  slice: string
  durationMs: number
  errorMessage?: string
  fetchImpl?: typeof fetch
}): void {
  const d1 = params.env.CRM_DB
  if (!d1) return

  const url = new URL(params.request.url)
  if (
    url.pathname === '/api/ops/collect' ||
    url.pathname === '/api/ops/summary' ||
    url.pathname === '/ops' ||
    url.pathname === '/ops/beacon.js' ||
    params.request.headers.get('next-router-prefetch') === '1' ||
    params.request.headers.get('purpose') === 'prefetch' ||
    (params.request.headers.get('x-om-warmup') === '1' && params.status < 500) ||
    STATIC_ASSET_PATH_RE.test(url.pathname)
  ) {
    return
  }

  const normalizedPath = normalizePathname(url.pathname)
  const eventKind = normalizedPath === '/api/events/stream' ? 'gateway_sse' : 'gateway_request'
  const colo =
    typeof (params.request as Request & { cf?: { colo?: unknown } }).cf?.colo === 'string'
      ? ((params.request as Request & { cf?: { colo?: string } }).cf?.colo ?? null)
      : null
  const cfRay = params.request.headers.get('cf-ray')
  const claims = verifyOpsSession(params.request, params.env)
  const userRole = claims?.roles[0] ?? null
  const isSyntheticProbe = params.request.headers.get('x-ops-synthetic-probe') === '1'

  params.ctx.waitUntil(
    (async () => {
      try {
        await ensureOpsSchema(d1)
        await d1
          .prepare(
            `INSERT INTO _om_ops_telemetry_events (
              id, ts_ms, kind, method, pathname, slice, status, duration_ms, colo, cf_ray, lcp_ms, cls, user_role
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?)`,
          )
          .bind(
            crypto.randomUUID(),
            Date.now(),
            eventKind,
            params.request.method.toUpperCase(),
            normalizedPath,
            params.slice,
            params.status,
            Math.round(params.durationMs * 100) / 100,
            colo,
            cfRay,
            userRole,
          )
          .run()

        if (params.status >= 500 && !isSyntheticProbe) {
          const method = params.request.method.toUpperCase()
          const fingerprint = computeIssueFingerprint(
            'gateway_5xx',
            method,
            normalizedPath,
            params.status,
          )
          await upsertIssueAndMaybeOpenGitHub({
            d1,
            env: params.env,
            fingerprint,
            kind: 'gateway_5xx',
            severity: params.status >= 502 ? 'critical' : 'high',
            title: `[Auto-5xx] ${method} ${normalizedPath} returned HTTP ${params.status} (${params.slice})`,
            route: `${method} ${normalizedPath}`,
            statusCode: params.status,
            errorCode: `http_${params.status}`,
            message:
              params.errorMessage ??
              `Worker slice "${params.slice}" returned HTTP ${params.status} in ${params.durationMs.toFixed(1)}ms.`,
            details: JSON.stringify(
              {
                method,
                route: normalizedPath,
                slice: params.slice,
                status: params.status,
                durationMs: Math.round(params.durationMs * 100) / 100,
                colo,
                cfRay,
              },
              null,
              2,
            ),
            colo,
            cfRay,
            labels: ['auto-telemetry', 'bug'],
            fetchImpl: params.fetchImpl,
          })
        }
      } catch {
        // Never disrupt user traffic if background telemetry fails
      }
    })(),
  )
}

function renderClientBeaconJs(): string {
  return `(function(){
  if (window.__omOpsBeaconLoaded) return;
  window.__omOpsBeaconLoaded = true;

  var lcpValue = null;
  var clsValue = 0;
  var vitalsSent = false;
  var seenAlerts = {};

  function postJson(url, payload) {
    try {
      fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'same-origin',
        keepalive: true,
        body: JSON.stringify(payload)
      }).catch(function(){});
    } catch (_) {}
  }

  try {
    if (typeof PerformanceObserver === 'function') {
      var lcpObs = new PerformanceObserver(function(list){
        var entries = list.getEntries();
        if (entries.length) lcpValue = Math.round(entries[entries.length - 1].startTime);
      });
      lcpObs.observe({ type: 'largest-contentful-paint', buffered: true });

      var clsObs = new PerformanceObserver(function(list){
        var entries = list.getEntries();
        for (var i = 0; i < entries.length; i++) {
          if (!entries[i].hadRecentInput && typeof entries[i].value === 'number') {
            clsValue += entries[i].value;
          }
        }
      });
      clsObs.observe({ type: 'layout-shift', buffered: true });
    }
  } catch (_) {}

  function sendVitalsOnce() {
    if (vitalsSent) return;
    vitalsSent = true;
    var navDur = 0;
    try {
      var nav = performance.getEntriesByType && performance.getEntriesByType('navigation')[0];
      if (nav && nav.duration > 0) navDur = Math.round(nav.duration);
    } catch (_) {}
    postJson('/api/ops/collect', {
      kind: 'page_vitals',
      pathname: location.pathname,
      durationMs: navDur,
      lcpMs: lcpValue,
      cls: Math.round(clsValue * 1000) / 1000
    });
  }

  window.addEventListener('load', function(){ setTimeout(sendVitalsOnce, 3500); });
  document.addEventListener('visibilitychange', function(){
    if (document.visibilityState === 'hidden') sendVitalsOnce();
  });

  window.addEventListener('error', function(ev){
    var msg = (ev && ev.message) ? String(ev.message) : 'Unhandled window error';
    if (msg.indexOf('ResizeObserver') >= 0) return;
    postJson('/api/ops/collect', {
      kind: 'client_error',
      pathname: location.pathname,
      message: msg,
      details: ev && ev.filename ? (ev.filename + ':' + (ev.lineno || 0)) : ''
    });
  });

  window.addEventListener('unhandledrejection', function(ev){
    var reason = ev && ev.reason ? (ev.reason.message || String(ev.reason)) : 'Unhandled promise rejection';
    postJson('/api/ops/collect', {
      kind: 'client_error',
      pathname: location.pathname,
      message: String(reason)
    });
  });

  var origFetch = window.fetch;
  if (typeof origFetch === 'function') {
    window.fetch = function(input, init) {
      var reqUrl = typeof input === 'string' ? input : (input && input.url ? input.url : '');
      var method = (init && init.method) ? String(init.method).toUpperCase() : 'GET';
      var t0 = performance.now ? performance.now() : Date.now();
      return origFetch.apply(this, arguments).then(function(res){
        if (reqUrl && reqUrl.indexOf('/api/ops/') === -1 && res && res.status >= 500) {
          var dur = (performance.now ? performance.now() : Date.now()) - t0;
          var parsedPath = reqUrl;
          try { parsedPath = new URL(reqUrl, location.origin).pathname; } catch (_) {}
          postJson('/api/ops/collect', {
            kind: 'client_fetch_5xx',
            method: method,
            pathname: parsedPath,
            status: res.status,
            durationMs: Math.round(dur),
            message: 'Client observed HTTP ' + res.status + ' on ' + method + ' ' + parsedPath
          });
        }
        return res;
      });
    };
  }

  function scanAlerts() {
    try {
      var alerts = document.querySelectorAll('[role="alert"]');
      for (var i = 0; i < alerts.length; i++) {
        var txt = (alerts[i].textContent || '').trim();
        if (!txt) continue;
        if (
          txt.indexOf('empty response') >= 0 ||
          txt.indexOf('Agent dispatch failed') >= 0 ||
          txt.indexOf('Stream interrupted') >= 0
        ) {
          var key = location.pathname + '|' + txt.slice(0, 100);
          if (!seenAlerts[key]) {
            seenAlerts[key] = true;
            postJson('/api/ops/collect', {
              kind: 'ai_alert',
              pathname: location.pathname,
              errorCode: 'ai_ui_alert',
              message: txt.slice(0, 400)
            });
          }
        }
      }
    } catch (_) {}
  }

  function mountFeedbackWidget() {
    if (!document.body || document.getElementById('om-ops-feedback-root')) return;
    var root = document.createElement('div');
    root.id = 'om-ops-feedback-root';
    root.innerHTML =
      '<style>' +
      '#om-ops-btn{position:fixed;left:16px;bottom:16px;z-index:2147483000;display:inline-flex;align-items:center;gap:7px;padding:8px 13px;border-radius:999px;border:1px solid rgba(56,189,248,0.4);background:rgba(15,23,42,0.92);color:#f8fafc;font:600 12px/1.2 Inter,system-ui,sans-serif;cursor:pointer;box-shadow:0 8px 24px rgba(0,0,0,0.35);backdrop-filter:blur(8px);transition:transform .15s,border-color .15s;}' +
      '#om-ops-btn:hover{transform:translateY(-1px);border-color:#38bdf8;}' +
      '#om-ops-backdrop{position:fixed;inset:0;z-index:2147483001;background:rgba(2,6,23,0.68);display:none;align-items:center;justify-content:center;padding:16px;}' +
      '#om-ops-backdrop[data-open="true"]{display:flex;}' +
      '#om-ops-modal{width:100%;max-width:460px;background:#0f172a;color:#f1f5f9;border:1px solid #1e293b;border-radius:14px;padding:20px;font:14px/1.45 Inter,system-ui,sans-serif;box-shadow:0 20px 50px rgba(0,0,0,0.55);}' +
      '#om-ops-modal h3{margin:0 0 4px;font-size:16px;font-weight:700;color:#f8fafc;}' +
      '#om-ops-modal p.sub{margin:0 0 14px;font-size:12px;color:#94a3b8;}' +
      '#om-ops-modal label{display:block;font-size:12px;font-weight:600;color:#cbd5e1;margin:10px 0 5px;}' +
      '#om-ops-modal select,#om-ops-modal textarea{width:100%;box-sizing:border-box;border-radius:8px;border:1px solid #334155;background:#020617;color:#f8fafc;padding:9px 11px;font:13px/1.4 Inter,system-ui,sans-serif;}' +
      '#om-ops-modal textarea{min-height:92px;resize:vertical;}' +
      '#om-ops-actions{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-top:14px;}' +
      '#om-ops-submit{padding:9px 15px;border-radius:8px;border:none;background:#0284c7;color:#fff;font-weight:600;font-size:13px;cursor:pointer;}' +
      '#om-ops-submit:disabled{opacity:.6;cursor:not-allowed;}' +
      '#om-ops-cancel{padding:8px 12px;border-radius:8px;border:1px solid #334155;background:transparent;color:#cbd5e1;font-size:12px;cursor:pointer;}' +
      '#om-ops-status{margin-top:12px;font-size:12px;line-height:1.45;word-break:break-word;}' +
      '#om-ops-status a{color:#38bdf8;text-decoration:underline;font-weight:600;}' +
      '</style>' +
      '<button type="button" id="om-ops-btn" data-ops-feedback-trigger="true" title="Reportar fallo o sugerencia">🐞 Feedback / Reportar fallo</button>' +
      '<div id="om-ops-backdrop" data-ops-feedback-modal="true" role="dialog" aria-modal="true" aria-label="Feedback y Reporte de Fallos">' +
      '  <div id="om-ops-modal">' +
      '    <div style="display:flex;justify-content:space-between;align-items:center;">' +
      '      <h3>🐞 Feedback / Reportar fallo</h3>' +
      '      <a href="/ops" style="font-size:12px;color:#38bdf8;text-decoration:none;font-weight:600;">📊 Panel /ops →</a>' +
      '    </div>' +
      '    <p class="sub">Registra telemetría en D1 y crea automáticamente un GitHub Issue sanitizado.</p>' +
      '    <label for="om-ops-cat">Categoría</label>' +
      '    <select id="om-ops-cat">' +
      '      <option value="Bug">Bug / Error funcional</option>' +
      '      <option value="Mejora UX">Mejora UX / Flujo</option>' +
      '      <option value="Lentitud">Lentitud / Latencia</option>' +
      '      <option value="IA">Asistente IA</option>' +
      '    </select>' +
      '    <label for="om-ops-msg">Descripción</label>' +
      '    <textarea id="om-ops-msg" placeholder="Describe qué ocurrió o qué podemos mejorar..."></textarea>' +
      '    <div id="om-ops-actions">' +
      '      <button type="button" id="om-ops-cancel">Cerrar</button>' +
      '      <button type="button" id="om-ops-submit">Enviar y crear GitHub Issue</button>' +
      '    </div>' +
      '    <div id="om-ops-status"></div>' +
      '  </div>' +
      '</div>';
    document.body.appendChild(root);

    var btn = document.getElementById('om-ops-btn');
    var backdrop = document.getElementById('om-ops-backdrop');
    var cancelBtn = document.getElementById('om-ops-cancel');
    var submitBtn = document.getElementById('om-ops-submit');
    var catEl = document.getElementById('om-ops-cat');
    var msgEl = document.getElementById('om-ops-msg');
    var statusEl = document.getElementById('om-ops-status');

    btn.addEventListener('click', function(){
      backdrop.setAttribute('data-open', 'true');
      statusEl.innerHTML = '';
      msgEl.focus();
    });
    cancelBtn.addEventListener('click', function(){
      backdrop.setAttribute('data-open', 'false');
    });
    backdrop.addEventListener('click', function(e){
      if (e.target === backdrop) backdrop.setAttribute('data-open', 'false');
    });

    submitBtn.addEventListener('click', function(){
      var text = (msgEl.value || '').trim();
      if (text.length < 4) {
        statusEl.style.color = '#fca5a5';
        statusEl.textContent = 'Por favor escribe una breve descripción (mínimo 4 caracteres).';
        return;
      }
      submitBtn.disabled = true;
      submitBtn.textContent = 'Creando GitHub Issue...';
      statusEl.style.color = '#94a3b8';
      statusEl.textContent = 'Enviando reporte y sincronizando con GitHub...';

      origFetch('/api/ops/feedback', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          category: catEl.value,
          message: text,
          route: location.pathname
        })
      }).then(function(r){ return r.json(); }).then(function(data){
        submitBtn.disabled = false;
        submitBtn.textContent = 'Enviar y crear GitHub Issue';
        if (data && data.ok) {
          msgEl.value = '';
          statusEl.style.color = '#6ee7b7';
          if (data.githubIssueUrl) {
            statusEl.innerHTML = '✅ Registrado con éxito: <a href="' + data.githubIssueUrl + '" target="_blank" rel="noopener noreferrer">GitHub Issue #' + data.githubIssueNumber + '</a>';
          } else {
            statusEl.textContent = '✅ Reporte guardado en telemetría D1.';
          }
        } else {
          statusEl.style.color = '#fca5a5';
          statusEl.textContent = (data && data.error) ? data.error : 'No se pudo enviar el reporte.';
        }
      }).catch(function(){
        submitBtn.disabled = false;
        submitBtn.textContent = 'Enviar y crear GitHub Issue';
        statusEl.style.color = '#fca5a5';
        statusEl.textContent = 'Error de red al enviar feedback.';
      });
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mountFeedbackWidget);
  } else {
    mountFeedbackWidget();
  }

  try {
    var mo = new MutationObserver(function(){ scanAlerts(); });
    if (document.documentElement) {
      mo.observe(document.documentElement, { childList: true, subtree: true });
    }
  } catch (_) {}
})();`
}

function percentile(sortedAsc: number[], p: number): number {
  if (sortedAsc.length === 0) return 0
  const idx = Math.min(sortedAsc.length - 1, Math.max(0, Math.ceil((p / 100) * sortedAsc.length) - 1))
  return Math.round((sortedAsc[idx] ?? 0) * 10) / 10
}

function renderOpsDashboardHtml(repo: string): string {
  return `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <link rel="icon" href="/open-mercato.svg" type="image/svg+xml" />
  <title>Ops & Reliability Telemetry — Open Mercato CRM</title>
  <style>
    :root { color-scheme: dark; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: Inter, system-ui, -apple-system, sans-serif; background: #050811; color: #e2e8f0; padding: 28px; }
    .wrap { max-width: 1320px; margin: 0 auto; }
    .header { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 16px; margin-bottom: 24px; }
    h1 { margin: 0 0 4px; font-size: 24px; color: #f8fafc; }
    .sub { font-size: 13px; color: #94a3b8; }
    .sub a { color: #38bdf8; text-decoration: none; }
    .actions { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
    .win-pills { display: inline-flex; background: #020617; border: 1px solid #334155; border-radius: 9px; padding: 3px; gap: 3px; }
    .win-pill { padding: 5px 11px; border-radius: 6px; border: none; background: transparent; color: #94a3b8; font-size: 12px; font-weight: 600; cursor: pointer; transition: all .15s; }
    .win-pill:hover { color: #f8fafc; }
    .win-pill.active { background: #0284c7; color: #fff; box-shadow: 0 2px 8px rgba(2,132,199,.35); }
    .btn { padding: 8px 14px; border-radius: 8px; border: 1px solid #334155; background: #0f172a; color: #f8fafc; font-size: 13px; font-weight: 600; cursor: pointer; text-decoration: none; }
    .btn-primary { background: #0284c7; border-color: #0284c7; color: #fff; }
    .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; margin-bottom: 24px; }
    .kpi { background: #0f172a; border: 1px solid #1e293b; border-radius: 12px; padding: 14px 16px; }
    .kpi-label { font-size: 11px; color: #94a3b8; text-transform: uppercase; letter-spacing: .04em; }
    .kpi-val { font-size: 22px; font-weight: 700; color: #f8fafc; margin-top: 6px; }
    .kpi-val.accent { color: #38bdf8; }
    .kpi-val.warn { color: #fbbf24; }
    .kpi-val.danger { color: #f87171; }
    .kpi-val.ok { color: #34d399; }
    .panel { background: #0f172a; border: 1px solid #1e293b; border-radius: 12px; padding: 18px 20px; margin-bottom: 22px; overflow-x: auto; }
    .panel h2 { margin: 0 0 4px; font-size: 16px; color: #f8fafc; }
    .panel .hint { margin: 0 0 14px; font-size: 12px; color: #94a3b8; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th, td { text-align: left; padding: 10px 8px; border-bottom: 1px solid #1e293b; vertical-align: middle; }
    th { font-size: 11px; text-transform: uppercase; letter-spacing: .04em; color: #94a3b8; font-weight: 600; }
    code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; background: #020617; padding: 2px 6px; border-radius: 5px; color: #cbd5e1; }
    .badge { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 700; white-space: nowrap; }
    .b-ok { background: rgba(16,185,129,.15); color: #6ee7b7; border: 1px solid rgba(16,185,129,.35); }
    .b-amber { background: rgba(245,158,11,.16); color: #fcd34d; border: 1px solid rgba(245,158,11,.4); }
    .b-red { background: rgba(239,68,68,.16); color: #fca5a5; border: 1px solid rgba(239,68,68,.4); }
    .b-blue { background: rgba(56,189,248,.16); color: #7dd3fc; border: 1px solid rgba(56,189,248,.35); }
    .b-edge { background: rgba(16,185,129,.18); color: #34d399; border: 1px solid rgba(16,185,129,.45); }
    .gh-link { color: #38bdf8; font-weight: 600; text-decoration: none; }
    .gh-link:hover { text-decoration: underline; }
    .resolve-btn { padding: 4px 10px; border-radius: 6px; border: 1px solid #334155; background: #1e293b; color: #e2e8f0; font-size: 12px; cursor: pointer; }
    .resolve-btn:hover { background: #334155; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="header">
      <div>
        <h1>Observabilidad Edge, Latencia & GitHub Issues</h1>
        <div class="sub">
          Cloudflare Workers + D1 Telemetry • Auto-sincronizado con
          <a href="https://github.com/${repo}/issues" target="_blank" rel="noopener noreferrer">${repo}</a>
        </div>
      </div>
      <div class="actions">
        <div class="win-pills" role="group" aria-label="Ventana de tiempo">
          <button type="button" class="win-pill" data-win="15m">15m (En vivo)</button>
          <button type="button" class="win-pill" data-win="1h">1h</button>
          <button type="button" class="win-pill" data-win="24h">24h (Histórico)</button>
        </div>
        <a class="btn" href="/backend">← Volver al CRM</a>
        <button class="btn btn-primary" id="btn-refresh">Actualizar métricas</button>
      </div>
    </div>

    <div class="kpis">
      <div class="kpi"><div class="kpi-label" id="lbl-reqs">Requests (15m)</div><div class="kpi-val accent" id="k-reqs">-</div></div>
      <div class="kpi"><div class="kpi-label">Fast-Path Edge %</div><div class="kpi-val ok" id="k-fast-pct">-</div></div>
      <div class="kpi"><div class="kpi-label">Error Rate 5xx</div><div class="kpi-val" id="k-err-rate">-</div></div>
      <div class="kpi"><div class="kpi-label">Latencia P50 / P95 / P99</div><div class="kpi-val" id="k-lat">-</div></div>
      <div class="kpi"><div class="kpi-label">Requests Lentos (&gt;1s)</div><div class="kpi-val warn" id="k-slow">-</div></div>
      <div class="kpi"><div class="kpi-label">Errores Abiertos</div><div class="kpi-val danger" id="k-open">-</div></div>
      <div class="kpi"><div class="kpi-label">Feedback Usuarios</div><div class="kpi-val accent" id="k-fb">-</div></div>
      <div class="kpi"><div class="kpi-label">GitHub Issues Creados</div><div class="kpi-val ok" id="k-gh">-</div></div>
    </div>

    <div class="panel">
      <h2 id="lbl-panel-routes">Latencia por Ruta & Worker Slice (15m — Tiempo Real)</h2>
      <p class="hint">Ordenado por latencia P95. Umbrales: ≤200ms verde (SLO Edge), 200–800ms azul, &gt;800ms ámbar, &gt;1500ms rojo. SSE mide handshake de cabeceras.</p>
      <table>
        <thead>
          <tr>
            <th>Ruta</th>
            <th>Slice</th>
            <th>Reqs</th>
            <th>Avg (ms)</th>
            <th>P95 (ms)</th>
            <th>Max (ms)</th>
            <th>LCP Avg</th>
            <th>5xx</th>
          </tr>
        </thead>
        <tbody id="tb-bottlenecks">
          <tr><td colspan="8">Cargando métricas de latencia...</td></tr>
        </tbody>
      </table>
    </div>

    <div class="panel">
      <h2>Errores del Sistema & Feedback de Usuarios (Auto GitHub Issues)</h2>
      <p class="hint">Deduplicados por huella SHA-256 con redacción automática de credenciales y PII.</p>
      <table>
        <thead>
          <tr>
            <th>Tipo</th>
            <th>Estado</th>
            <th>Título / Mensaje</th>
            <th>Ruta</th>
            <th>Eventos</th>
            <th>Última vez</th>
            <th>GitHub Issue</th>
            <th>Acción</th>
          </tr>
        </thead>
        <tbody id="tb-issues">
          <tr><td colspan="8">Cargando incidencias y feedback...</td></tr>
        </tbody>
      </table>
    </div>
  </div>

  <script>
    var activeWindow = (function(){
      var p = new URLSearchParams(location.search).get('window');
      return (p === '15m' || p === '1h' || p === '24h') ? p : '15m';
    })();

    function syncWindowPills() {
      var pills = document.querySelectorAll('.win-pill');
      for (var i = 0; i < pills.length; i++) {
        var w = pills[i].getAttribute('data-win');
        if (w === activeWindow) pills[i].classList.add('active');
        else pills[i].classList.remove('active');
      }
      document.getElementById('lbl-reqs').textContent = 'Requests (' + activeWindow + ')';
      var winDesc = activeWindow === '15m' ? '15m — Post-Optimización En Vivo' : (activeWindow === '1h' ? 'Última 1h' : '24h — Histórico Completo');
      document.getElementById('lbl-panel-routes').textContent = 'Latencia por Ruta & Worker Slice (' + winDesc + ')';
    }

    function esc(s) {
      return String(s == null ? '' : s)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    }

    function latBadge(ms) {
      var v = Number(ms || 0).toFixed(1) + ' ms';
      if (ms > 1500) return '<span class="badge b-red">' + v + '</span>';
      if (ms > 800) return '<span class="badge b-amber">' + v + '</span>';
      if (ms > 200) return '<span class="badge b-blue">' + v + '</span>';
      return '<span class="badge b-ok">' + v + '</span>';
    }

    function sliceBadge(slice) {
      var s = String(slice || '');
      if (s === 'mercato-edge' || s === 'edge-cache' || s === 'edge-sse' || s === 'edge-d1' || s === 'gateway') {
        return '<span class="badge b-edge">⚡ ' + esc(s) + '</span>';
      }
      return '<span class="badge b-blue">' + esc(s) + '</span>';
    }

    async function loadSummary() {
      syncWindowPills();
      var res = await fetch('/api/ops/summary?window=' + encodeURIComponent(activeWindow), { credentials: 'same-origin' });
      if (res.status === 401) {
        location.href = '/login?redirect=%2Fops';
        return;
      }
      var data = await res.json();
      var k = data.kpis;
      document.getElementById('k-reqs').textContent = String(k.totalRequests != null ? k.totalRequests : k.totalRequests24h);
      document.getElementById('k-fast-pct').textContent = (typeof k.fastPathPct === 'number' ? k.fastPathPct.toFixed(1) : '0.0') + '%';
      var errEl = document.getElementById('k-err-rate');
      errEl.textContent = k.errorRatePct.toFixed(2) + '%';
      errEl.className = 'kpi-val ' + (k.errorRatePct > 2 ? 'danger' : 'ok');
      var latEl = document.getElementById('k-lat');
      latEl.textContent = k.p50Ms + ' / ' + k.p95Ms + ' / ' + k.p99Ms + ' ms';
      latEl.className = 'kpi-val ' + (k.p95Ms <= 200 ? 'ok' : (k.p95Ms > 1000 ? 'warn' : 'accent'));
      var slowEl = document.getElementById('k-slow');
      slowEl.textContent = String(k.slowRequestsOver1000Ms);
      slowEl.className = 'kpi-val ' + (k.slowRequestsOver1000Ms === 0 ? 'ok' : 'warn');
      document.getElementById('k-open').textContent = String(k.openErrorsCount);
      document.getElementById('k-fb').textContent = String(k.userFeedbackCount);
      document.getElementById('k-gh').textContent = String(k.githubIssuesCount);

      var tbB = document.getElementById('tb-bottlenecks');
      if (!data.bottlenecks.length) {
        tbB.innerHTML = '<tr><td colspan="8">Sin eventos registrados aún en la ventana ' + esc(activeWindow) + '.</td></tr>';
      } else {
        tbB.innerHTML = data.bottlenecks.map(function(b){
          return '<tr>' +
            '<td><code>' + esc(b.pathname) + '</code></td>' +
            '<td>' + sliceBadge(b.slice) + '</td>' +
            '<td>' + b.count + '</td>' +
            '<td>' + b.avg_ms.toFixed(1) + '</td>' +
            '<td>' + latBadge(b.p95_ms) + '</td>' +
            '<td>' + b.max_ms.toFixed(1) + '</td>' +
            '<td>' + (b.avg_lcp_ms ? (b.avg_lcp_ms.toFixed(0) + ' ms') : '—') + '</td>' +
            '<td>' + (b.errors_5xx > 0 ? '<span class="badge b-red">' + b.errors_5xx + '</span>' : '0') + '</td>' +
            '</tr>';
        }).join('');
      }

      var tbI = document.getElementById('tb-issues');
      if (!data.issues.length) {
        tbI.innerHTML = '<tr><td colspan="8">Cero errores registrados. Sistema operando al 100%.</td></tr>';
      } else {
        tbI.innerHTML = data.issues.map(function(it){
          var kindBadge = it.kind === 'user_feedback'
            ? '<span class="badge b-blue">feedback</span>'
            : '<span class="badge b-red">' + esc(it.kind) + '</span>';
          var stateBadge = it.state === 'resolved'
            ? '<span class="badge b-ok">resuelto</span>'
            : '<span class="badge b-amber">abierto</span>';
          var ghCell = it.github_issue_url
            ? '<a class="gh-link" href="' + esc(it.github_issue_url) + '" target="_blank" rel="noopener noreferrer">GitHub #' + esc(it.github_issue_number) + ' ↗</a>'
            : '—';
          var actionCell = it.state === 'resolved'
            ? '—'
            : '<button class="resolve-btn" data-fp="' + esc(it.fingerprint) + '">Resolver</button>';
          var when = new Date(Number(it.last_seen_ms)).toLocaleString();
          return '<tr>' +
            '<td>' + kindBadge + '</td>' +
            '<td>' + stateBadge + '</td>' +
            '<td><strong>' + esc(it.title) + '</strong><div style="font-size:12px;color:#94a3b8;margin-top:2px;">' + esc(it.message).slice(0, 160) + '</div></td>' +
            '<td><code>' + esc(it.route) + '</code></td>' +
            '<td>' + it.occurrences + '</td>' +
            '<td style="white-space:nowrap;font-size:12px;color:#94a3b8;">' + esc(when) + '</td>' +
            '<td>' + ghCell + '</td>' +
            '<td>' + actionCell + '</td>' +
            '</tr>';
        }).join('');
      }
    }

    document.querySelector('.win-pills').addEventListener('click', function(e){
      var t = e.target;
      if (t && t.classList && t.classList.contains('win-pill')) {
        var w = t.getAttribute('data-win');
        if (w && w !== activeWindow) {
          activeWindow = w;
          history.replaceState(null, '', '/ops?window=' + encodeURIComponent(w));
          loadSummary();
        }
      }
    });
    document.getElementById('btn-refresh').addEventListener('click', loadSummary);
    document.getElementById('tb-issues').addEventListener('click', async function(e){
      var t = e.target;
      if (t && t.classList && t.classList.contains('resolve-btn')) {
        var fp = t.getAttribute('data-fp');
        t.disabled = true;
        await fetch('/api/ops/issues/resolve', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({ fingerprint: fp })
        });
        await loadSummary();
      }
    });

    loadSummary();
  </script>
</body>
</html>`
}

export async function handleOpsRoute(
  request: Request,
  env: OpsGatewayEnv,
  ctx: CloudflareExecutionContext,
  fetchImpl?: typeof fetch,
): Promise<Response | null> {
  const url = new URL(request.url)
  const { pathname } = url

  if (pathname === '/ops/beacon.js' && request.method === 'GET') {
    return new Response(renderClientBeaconJs(), {
      status: 200,
      headers: {
        'content-type': 'application/javascript; charset=utf-8',
        'cache-control': 'public, max-age=60',
      },
    })
  }

  if (pathname === '/ops' && request.method === 'GET') {
    const session = verifyOpsSession(request, env)
    if (!session) {
      const loginUrl = new URL('/login?redirect=%2Fops', url.origin)
      return Response.redirect(loginUrl.toString(), 302)
    }
    if (!isSuperAdminOpsSession(session)) {
      return new Response('Forbidden', {
        status: 403,
        headers: { 'cache-control': 'private, no-store' },
      })
    }
    const repo =
      typeof env.GITHUB_ISSUES_REPO === 'string' && env.GITHUB_ISSUES_REPO.trim().length > 0
        ? env.GITHUB_ISSUES_REPO.trim()
        : DEFAULT_GITHUB_REPO
    return new Response(renderOpsDashboardHtml(repo), {
      status: 200,
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'private, no-store',
      },
    })
  }

  if (pathname === '/api/ops/collect' && request.method === 'POST') {
    const d1 = env.CRM_DB
    if (!d1) return Response.json({ ok: false }, { status: 202 })

    let payload: Record<string, unknown> = {}
    try {
      payload = (await request.json()) as Record<string, unknown>
    } catch {
      return Response.json({ error: 'Invalid JSON' }, { status: 400 })
    }

    const kind = typeof payload.kind === 'string' ? payload.kind.slice(0, 40) : 'client_event'
    const method = typeof payload.method === 'string' ? payload.method.toUpperCase().slice(0, 12) : 'GET'
    const rawPath = typeof payload.pathname === 'string' ? payload.pathname : '/'
    const normalizedPath = normalizePathname(rawPath)
    const status = typeof payload.status === 'number' ? payload.status : kind === 'page_vitals' ? 200 : 500
    const durationMs = typeof payload.durationMs === 'number' && Number.isFinite(payload.durationMs) ? payload.durationMs : 0
    const lcpMs = typeof payload.lcpMs === 'number' && Number.isFinite(payload.lcpMs) ? payload.lcpMs : null
    const cls = typeof payload.cls === 'number' && Number.isFinite(payload.cls) ? payload.cls : null
    const message = typeof payload.message === 'string' ? payload.message : ''
    const details = typeof payload.details === 'string' ? payload.details : ''
    const errorCode = typeof payload.errorCode === 'string' ? payload.errorCode : null
    const colo =
      typeof (request as Request & { cf?: { colo?: unknown } }).cf?.colo === 'string'
        ? ((request as Request & { cf?: { colo?: string } }).cf?.colo ?? null)
        : null
    const cfRay = request.headers.get('cf-ray')
    const session = verifyOpsSession(request, env)

    ctx.waitUntil(
      (async () => {
        try {
          await ensureOpsSchema(d1)
          await d1
            .prepare(
              `INSERT INTO _om_ops_telemetry_events (
                id, ts_ms, kind, method, pathname, slice, status, duration_ms, colo, cf_ray, lcp_ms, cls, user_role
              ) VALUES (?, ?, ?, ?, ?, 'browser-beacon', ?, ?, ?, ?, ?, ?, ?)`,
            )
            .bind(
              crypto.randomUUID(),
              Date.now(),
              kind,
              method,
              normalizedPath,
              status,
              durationMs,
              colo,
              cfRay,
              lcpMs,
              cls,
              session?.roles[0] ?? null,
            )
            .run()

          if (kind === 'client_error' || kind === 'ai_alert' || kind === 'client_fetch_5xx') {
            const fpKey = errorCode || message.slice(0, 80) || String(status)
            const fingerprint = computeIssueFingerprint(kind, method, normalizedPath, fpKey)
            await upsertIssueAndMaybeOpenGitHub({
              d1,
              env,
              fingerprint,
              kind,
              severity: kind === 'ai_alert' ? 'high' : 'medium',
              title: `[Auto-Client] ${kind} on ${normalizedPath}: ${scrubSensitiveText(message).slice(0, 90)}`,
              route: normalizedPath,
              statusCode: status,
              errorCode,
              message: message || `Client ${kind} reported on ${normalizedPath}`,
              details,
              colo,
              cfRay,
              labels: ['auto-telemetry', 'bug'],
              fetchImpl,
            })
          }
        } catch {
          // Ignore background telemetry errors
        }
      })(),
    )

    return Response.json({ ok: true }, { status: 202 })
  }

  if (pathname === '/api/ops/feedback' && request.method === 'POST') {
    const d1 = env.CRM_DB
    if (!d1) {
      return Response.json({ ok: false, error: 'Missing CRM_DB binding' }, { status: 503 })
    }

    let payload: Record<string, unknown> = {}
    try {
      payload = (await request.json()) as Record<string, unknown>
    } catch {
      return Response.json({ ok: false, error: 'Invalid JSON payload' }, { status: 400 })
    }

    const category =
      typeof payload.category === 'string' && payload.category.trim().length > 0
        ? payload.category.trim().slice(0, 32)
        : 'Feedback'
    const rawMessage = typeof payload.message === 'string' ? payload.message.trim() : ''
    if (rawMessage.length < 4) {
      return Response.json(
        { ok: false, error: 'Feedback message must be at least 4 characters.' },
        { status: 400 },
      )
    }
    const route = normalizePathname(typeof payload.route === 'string' ? payload.route : '/backend')
    const session = verifyOpsSession(request, env)
    const colo =
      typeof (request as Request & { cf?: { colo?: unknown } }).cf?.colo === 'string'
        ? ((request as Request & { cf?: { colo?: string } }).cf?.colo ?? null)
        : null
    const cfRay = request.headers.get('cf-ray')

    const scrubbedMsg = scrubSensitiveText(rawMessage)
    const fingerprint = computeIssueFingerprint(
      'user_feedback',
      category,
      route,
      scrubbedMsg.toLowerCase().slice(0, 120),
    )

    const labelByCat: Record<string, string[]> = {
      Bug: ['user-feedback', 'bug'],
      'Mejora UX': ['user-feedback', 'enhancement'],
      Lentitud: ['user-feedback', 'performance'],
      IA: ['user-feedback', 'ai-assistant'],
    }

    const result = await upsertIssueAndMaybeOpenGitHub({
      d1,
      env,
      fingerprint,
      kind: 'user_feedback',
      severity: category === 'Bug' ? 'high' : 'info',
      title: `[Feedback • ${category}] ${scrubbedMsg.slice(0, 100)}`,
      route,
      statusCode: 0,
      errorCode: category.toLowerCase().replace(/\s+/g, '_'),
      message: scrubbedMsg,
      details: JSON.stringify(
        {
          category,
          route,
          reporterRole: session?.roles[0] ?? 'anonymous',
          reporterEmail: session?.email ? scrubSensitiveText(session.email) : undefined,
          colo,
          cfRay,
        },
        null,
        2,
      ),
      colo,
      cfRay,
      labels: labelByCat[category] ?? ['user-feedback'],
      forceGitHubIfMissing: true,
      fetchImpl,
    })

    return Response.json(
      {
        ok: true,
        fingerprint,
        occurrences: result.occurrences,
        githubIssueNumber: result.githubIssueNumber,
        githubIssueUrl: result.githubIssueUrl,
      },
      { status: 201 },
    )
  }

  if (pathname === '/api/ops/summary' && request.method === 'GET') {
    const session = verifyOpsSession(request, env)
    if (!session) {
      return Response.json({ error: 'Unauthorized' }, { status: 401 })
    }
    if (!isSuperAdminOpsSession(session)) {
      return Response.json({ error: 'Forbidden' }, { status: 403 })
    }
    const d1 = env.CRM_DB
    if (!d1) {
      return Response.json({ error: 'Missing CRM_DB binding' }, { status: 503 })
    }

    await ensureOpsSchema(d1)
    const rawWindow = url.searchParams.get('window')
    const activeWindow: '15m' | '1h' | '24h' =
      rawWindow === '15m' ? '15m' : rawWindow === '1h' ? '1h' : '24h'
    const windowMs =
      activeWindow === '15m' ? 900_000 : activeWindow === '1h' ? 3_600_000 : 86_400_000
    const cutoffMs = Date.now() - windowMs

    const [eventsRes, issuesRes] = await Promise.all([
      d1
        .prepare(
          `SELECT kind, method, pathname, slice, status, duration_ms, lcp_ms, cls
           FROM _om_ops_telemetry_events
           WHERE ts_ms >= ?
           ORDER BY ts_ms DESC
           LIMIT 5000`,
        )
        .bind(cutoffMs)
        .all<{
          kind: string
          method: string
          pathname: string
          slice: string
          status: number
          duration_ms: number
          lcp_ms: number | null
          cls: number | null
        }>(),
      d1
        .prepare(
          `SELECT fingerprint, kind, severity, title, route, status_code, error_code,
                  message, occurrences, first_seen_ms, last_seen_ms, state,
                  github_issue_number, github_issue_url
           FROM _om_ops_issues
           ORDER BY CASE WHEN state = 'open' THEN 0 ELSE 1 END ASC, last_seen_ms DESC
           LIMIT 100`,
        )
        .all<{
          fingerprint: string
          kind: string
          severity: string
          title: string
          route: string
          status_code: number
          error_code: string | null
          message: string
          occurrences: number
          first_seen_ms: number
          last_seen_ms: number
          state: string
          github_issue_number: number | null
          github_issue_url: string | null
        }>(),
    ])

    const routeEvents = eventsRes.results.filter(
      (e) =>
        (e.kind === 'gateway_request' || e.kind === 'gateway_sse') &&
        e.pathname !== '/ops' &&
        e.pathname !== '/api/ops/summary',
    )
    const httpLatencyEvents = routeEvents.filter(
      (e) => !(e.pathname === '/api/events/stream' && e.slice !== 'edge-sse'),
    )
    const vitalsEvents = eventsRes.results.filter((e) => e.kind === 'page_vitals')

    const durationsAsc = httpLatencyEvents
      .map((e) => Number(e.duration_ms ?? 0))
      .filter((n) => Number.isFinite(n) && n >= 0)
      .sort((a, b) => a - b)

    const totalRequests = routeEvents.length
    const fastPathSlices = new Set([
      'mercato-edge',
      'edge-cache',
      'edge-sse',
      'edge-d1',
      'gateway',
      'gateway-docs',
    ])
    const fastPathCount = routeEvents.filter((e) => fastPathSlices.has(e.slice)).length
    const fastPathPct = totalRequests > 0 ? Math.round((fastPathCount / totalRequests) * 1000) / 10 : 0
    const errorCount5xx = routeEvents.filter((e) => Number(e.status) >= 500).length
    const errorRatePct = totalRequests > 0 ? (errorCount5xx / totalRequests) * 100 : 0
    const slowRequestsOver1000Ms = durationsAsc.filter((d) => d > 1000).length

    const lcpValues = vitalsEvents
      .map((e) => e.lcp_ms)
      .filter((v): v is number => typeof v === 'number' && v > 0)
    const avgLcpMs =
      lcpValues.length > 0
        ? Math.round(lcpValues.reduce((a, b) => a + b, 0) / lcpValues.length)
        : null

    const lcpByPath = new Map<string, number[]>()
    for (const v of vitalsEvents) {
      if (typeof v.lcp_ms === 'number' && v.lcp_ms > 0) {
        const arr = lcpByPath.get(v.pathname) ?? []
        arr.push(v.lcp_ms)
        lcpByPath.set(v.pathname, arr)
      }
    }

    const groups = new Map<
      string,
      {
        pathname: string
        sliceCounts: Map<string, number>
        durations: number[]
        errors5xx: number
      }
    >()
    for (const ev of routeEvents) {
      const key = ev.pathname
      let g = groups.get(key)
      if (!g) {
        g = { pathname: ev.pathname, sliceCounts: new Map(), durations: [], errors5xx: 0 }
        groups.set(key, g)
      }
      g.sliceCounts.set(ev.slice, (g.sliceCounts.get(ev.slice) ?? 0) + 1)
      g.durations.push(Number(ev.duration_ms ?? 0))
      if (Number(ev.status) >= 500) g.errors5xx += 1
    }

    const bottlenecks = [...groups.values()]
      .map((g) => {
        const sorted = g.durations.slice().sort((a, b) => a - b)
        const sum = sorted.reduce((acc, v) => acc + v, 0)
        const pathLcps = lcpByPath.get(g.pathname)
        let dominantSlice = 'gateway'
        let bestCnt = -1
        for (const [sl, cnt] of g.sliceCounts.entries()) {
          if (cnt > bestCnt) {
            bestCnt = cnt
            dominantSlice = sl
          }
        }
        return {
          pathname: g.pathname,
          slice: dominantSlice,
          count: sorted.length,
          avg_ms: sorted.length > 0 ? Math.round((sum / sorted.length) * 10) / 10 : 0,
          p95_ms: percentile(sorted, 95),
          max_ms: sorted.length > 0 ? Math.round((sorted[sorted.length - 1] ?? 0) * 10) / 10 : 0,
          errors_5xx: g.errors5xx,
          avg_lcp_ms:
            pathLcps && pathLcps.length > 0
              ? Math.round(pathLcps.reduce((a, b) => a + b, 0) / pathLcps.length)
              : null,
        }
      })
      .sort((a, b) =>
        activeWindow === '24h'
          ? b.p95_ms - a.p95_ms || b.errors_5xx - a.errors_5xx || b.count - a.count
          : b.errors_5xx - a.errors_5xx || b.count - a.count || b.p95_ms - a.p95_ms,
      )
      .slice(0, 40)

    const issues = issuesRes.results
    const openErrorsCount = issues.filter(
      (i) => i.state === 'open' && i.kind !== 'user_feedback',
    ).length
    const userFeedbackCount = issues.filter((i) => i.kind === 'user_feedback').length
    const githubIssuesCount = issues.filter((i) => Boolean(i.github_issue_url)).length

    return Response.json({
      window: activeWindow,
      kpis: {
        totalRequests,
        totalRequests24h: totalRequests,
        fastPathCount,
        fastPathPct,
        errorCount5xx,
        errorRatePct: Math.round(errorRatePct * 100) / 100,
        p50Ms: percentile(durationsAsc, 50),
        p95Ms: percentile(durationsAsc, 95),
        p99Ms: percentile(durationsAsc, 99),
        slowRequestsOver1000Ms,
        avgLcpMs,
        openErrorsCount,
        userFeedbackCount,
        githubIssuesCount,
      },
      bottlenecks,
      issues,
    })
  }

  if (pathname === '/api/ops/issues/resolve' && request.method === 'POST') {
    const session = verifyOpsSession(request, env)
    if (!session) {
      return Response.json({ error: 'Unauthorized' }, { status: 401 })
    }
    if (!isSuperAdminOpsSession(session)) {
      return Response.json({ error: 'Forbidden' }, { status: 403 })
    }
    const d1 = env.CRM_DB
    if (!d1) {
      return Response.json({ error: 'Missing CRM_DB binding' }, { status: 503 })
    }
    let body: { fingerprint?: unknown } = {}
    try {
      body = (await request.json()) as { fingerprint?: unknown }
    } catch {
      return Response.json({ error: 'Invalid JSON' }, { status: 400 })
    }
    if (typeof body.fingerprint !== 'string' || body.fingerprint.length === 0) {
      return Response.json({ error: 'Missing fingerprint' }, { status: 400 })
    }
    await ensureOpsSchema(d1)
    await d1
      .prepare(`UPDATE _om_ops_issues SET state = 'resolved', last_seen_ms = ? WHERE fingerprint = ?`)
      .bind(Date.now(), body.fingerprint)
      .run()
    return Response.json({ ok: true })
  }

  return null
}

type HtmlRewriterConstructor = new () => {
  on(
    selector: string,
    handlers: {
      element(el: { append(content: string, options?: { html?: boolean }): void }): void
    },
  ): { transform(response: Response): Response }
}

export function injectOpsBeaconIntoHtml(url: URL, response: Response): Response {
  const contentType = response.headers.get('content-type') ?? ''
  if (!contentType.includes('text/html')) return response
  if (url.pathname === '/ops' || url.pathname.startsWith('/api/')) return response

  const RewriterCtor = (globalThis as unknown as { HTMLRewriter?: HtmlRewriterConstructor })
    .HTMLRewriter
  if (typeof RewriterCtor === 'function') {
    return new RewriterCtor()
      .on('body', {
        element(el) {
          el.append(BEACON_SCRIPT_TAG, { html: true })
        },
      })
      .transform(response)
  }

  // Fallback for Node.js unit test environments where HTMLRewriter is absent
  const transformedStream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const html = await response.text()
      const updated = html.includes('</body>')
        ? html.replace('</body>', `${BEACON_SCRIPT_TAG}</body>`)
        : `${html}${BEACON_SCRIPT_TAG}`
      controller.enqueue(new TextEncoder().encode(updated))
      controller.close()
    },
  })

  return new Response(transformedStream, {
    status: response.status,
    statusText: response.statusText,
    headers: new Headers(response.headers),
  })
}
