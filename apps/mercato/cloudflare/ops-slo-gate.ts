export interface OpsSummaryPayload {
  readonly window: string
  readonly kpis: {
    readonly totalRequests: number
    readonly errorCount5xx: number
    readonly errorRatePct: number
    readonly p50Ms: number
    readonly p95Ms: number
    readonly p99Ms: number
  }
}

export interface OpsSloThresholds {
  readonly maxErrorCount5xx?: number
  readonly maxErrorRatePct?: number
  readonly maxP95Ms?: number
  readonly minSamples?: number
}

const DEFAULT_MAX_ERROR_COUNT_5XX = 0
const DEFAULT_MAX_ERROR_RATE_PCT = 0
const DEFAULT_MAX_P95_MS = 200
const DEFAULT_MIN_SAMPLES = 5
const DEFAULT_SETTLE_DELAY_MS = 1_500
const DEFAULT_HTTP_TIMEOUT_MS = 10_000

const SYNTHETIC_PROBE_PATHS = [
  '/login',
  '/api/docs/openapi',
  '/api/customers/deals?page=1&pageSize=5',
] as const

const EMPTY_SUMMARY = (window: string): OpsSummaryPayload => ({
  window,
  kpis: {
    totalRequests: 0,
    errorCount5xx: 0,
    errorRatePct: 0,
    p50Ms: 0,
    p95Ms: 0,
    p99Ms: 0,
  },
})

export function evaluateOpsSloSummary(
  summary: OpsSummaryPayload,
  thresholds?: OpsSloThresholds,
): { readonly passed: boolean; readonly reasons: string[] } {
  const minSamples = thresholds?.minSamples ?? DEFAULT_MIN_SAMPLES
  const maxErrorCount5xx = thresholds?.maxErrorCount5xx ?? DEFAULT_MAX_ERROR_COUNT_5XX
  const maxErrorRatePct = thresholds?.maxErrorRatePct ?? DEFAULT_MAX_ERROR_RATE_PCT
  const maxP95Ms = thresholds?.maxP95Ms ?? DEFAULT_MAX_P95_MS

  const reasons: string[] = []
  const kpis = summary?.kpis
  if (!kpis || typeof kpis.totalRequests !== 'number') {
    reasons.push('Missing kpis payload from /api/ops/summary')
    return { passed: false, reasons }
  }
  if (kpis.totalRequests < minSamples) {
    reasons.push(`Insufficient sample count: totalRequests=${kpis.totalRequests} < minSamples=${minSamples}`)
  }
  if (kpis.errorCount5xx > maxErrorCount5xx) {
    reasons.push(`5xx errors exceeded threshold: errorCount5xx=${kpis.errorCount5xx} > ${maxErrorCount5xx}`)
  }
  if (kpis.errorRatePct > maxErrorRatePct) {
    reasons.push(`Error rate exceeded threshold: errorRatePct=${kpis.errorRatePct}% > ${maxErrorRatePct}%`)
  }
  if (kpis.p95Ms > maxP95Ms) {
    reasons.push(`p95 latency exceeded SLO: p95Ms=${kpis.p95Ms}ms > ${maxP95Ms}ms`)
  }

  return { passed: reasons.length === 0, reasons }
}

async function fetchOpsSummary(
  baseUrl: string,
  window: string,
  bearerToken: string,
  fetchImpl: typeof fetch,
): Promise<OpsSummaryPayload> {
  const res = await fetchImpl(`${baseUrl}/api/ops/summary?window=${encodeURIComponent(window)}`, {
    method: 'GET',
    headers: {
      authorization: `Bearer ${bearerToken}`,
      accept: 'application/json',
    },
    signal: AbortSignal.timeout(DEFAULT_HTTP_TIMEOUT_MS),
  })
  if (!res.ok) {
    throw new Error(`/api/ops/summary returned HTTP ${res.status}`)
  }
  return (await res.json()) as OpsSummaryPayload
}

export async function verifyOpsSloGate(options: {
  readonly baseUrl: string
  readonly bearerToken: string
  readonly window?: '15m' | '1h' | '24h'
  readonly thresholds?: OpsSloThresholds
  readonly settleDelayMs?: number
  readonly fetchImpl?: typeof fetch
}): Promise<{
  readonly passed: boolean
  readonly warmedUp: boolean
  readonly summary: OpsSummaryPayload
  readonly reasons: string[]
}> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch
  const baseUrl = options.baseUrl.replace(/\/+$/, '')
  const window = options.window ?? '15m'
  const minSamples = options.thresholds?.minSamples ?? DEFAULT_MIN_SAMPLES
  const settleDelayMs = options.settleDelayMs ?? DEFAULT_SETTLE_DELAY_MS

  const reasons: string[] = []
  try {
    const healthRes = await fetchImpl(`${baseUrl}/health`, {
      method: 'GET',
      signal: AbortSignal.timeout(DEFAULT_HTTP_TIMEOUT_MS),
    })
    if (!healthRes.ok) {
      reasons.push(`/health returned HTTP ${healthRes.status}`)
    } else {
      const healthJson = (await healthRes.json().catch(() => null)) as { status?: string } | null
      if (healthJson?.status !== 'ok') {
        reasons.push(`/health status mismatch: ${String(healthJson?.status ?? 'null')}`)
      }
    }
  } catch (err) {
    reasons.push(`/health request failed: ${err instanceof Error ? err.message : String(err)}`)
  }

  try {
    const openApiRes = await fetchImpl(`${baseUrl}/api/docs/openapi`, {
      method: 'GET',
      signal: AbortSignal.timeout(DEFAULT_HTTP_TIMEOUT_MS),
    })
    if (!openApiRes.ok) {
      reasons.push(`/api/docs/openapi returned HTTP ${openApiRes.status}`)
    }
  } catch (err) {
    reasons.push(`/api/docs/openapi request failed: ${err instanceof Error ? err.message : String(err)}`)
  }

  let summary: OpsSummaryPayload
  let warmedUp = false
  try {
    summary = await fetchOpsSummary(baseUrl, window, options.bearerToken, fetchImpl)
    if (summary.kpis.totalRequests < minSamples) {
      warmedUp = true
      const probeCount = Math.max(minSamples, 21)
      for (let i = 0; i < probeCount; i += 1) {
        const probePath = SYNTHETIC_PROBE_PATHS[i % SYNTHETIC_PROBE_PATHS.length]
        const probeHeaders: Record<string, string> = {
          'x-ops-synthetic-probe': '1',
        }
        if (probePath.startsWith('/api/') && probePath !== '/api/docs/openapi') {
          probeHeaders.authorization = `Bearer ${options.bearerToken}`
        }
        await fetchImpl(`${baseUrl}${probePath}`, {
          method: 'GET',
          headers: probeHeaders,
          signal: AbortSignal.timeout(DEFAULT_HTTP_TIMEOUT_MS),
        }).catch(() => null)
      }
      if (settleDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, settleDelayMs))
      }
      summary = await fetchOpsSummary(baseUrl, window, options.bearerToken, fetchImpl)
    }
  } catch (err) {
    summary = EMPTY_SUMMARY(window)
    reasons.push(err instanceof Error ? err.message : String(err))
    return {
      passed: false,
      warmedUp,
      summary,
      reasons,
    }
  }

  const evaluation = evaluateOpsSloSummary(summary, options.thresholds)
  const allReasons = [...reasons, ...evaluation.reasons]
  return {
    passed: allReasons.length === 0,
    warmedUp,
    summary,
    reasons: allReasons,
  }
}
