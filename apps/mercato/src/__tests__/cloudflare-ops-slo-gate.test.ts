import fs from 'node:fs'
import path from 'node:path'
import yaml from 'yaml'
import { evaluateOpsSloSummary, verifyOpsSloGate } from '../../cloudflare/ops-slo-gate'

describe('Cloudflare CI/CD workflow and /ops SLO gate', () => {
  it('warms cold 15m windows with 0 requests via real probes and enforces 0 5xx + p95 <= 200ms (Review Focus #4)', async () => {
    const seen: Array<{ warmup: string | null; probe: string | null }> = []
    let summaryCalls = 0
    const report = await verifyOpsSloGate({
      baseUrl: 'https://crm.pc911itglobal.com',
      bearerToken: 'stub-ops-probe-header',
      settleDelayMs: 1,
      fetchImpl: async (input, init) => {
        const h = new Headers(init?.headers)
        seen.push({ warmup: h.get('x-om-warmup'), probe: h.get('x-ops-synthetic-probe') })
        if (String(input).endsWith('/health')) return Response.json({ status: 'ok' })
        if (String(input).includes('/api/ops/summary')) {
          summaryCalls += 1
          return Response.json({
            window: '15m',
            kpis:
              summaryCalls === 1
                ? { totalRequests: 0, errorCount5xx: 0, errorRatePct: 0, p50Ms: 0, p95Ms: 0, p99Ms: 0 }
                : { totalRequests: 6, errorCount5xx: 0, errorRatePct: 0, p50Ms: 14, p95Ms: 62, p99Ms: 88 },
          })
        }
        return new Response('ok', { status: 200 })
      },
    })
    expect(report).toMatchObject({ warmedUp: true, passed: true })
    const probes = seen.filter((s) => s.probe === '1')
    expect(probes.length).toBeGreaterThanOrEqual(5)
    expect(probes.every((p) => p.warmup === null)).toBe(true)
  })

  it('fails closed on p95 > 200ms or 5xx > 0 and validates cloudflare-deploy.yml jobs', () => {
    expect(
      evaluateOpsSloSummary({
        window: '15m',
        kpis: { totalRequests: 10, errorCount5xx: 0, errorRatePct: 0, p50Ms: 40, p95Ms: 245, p99Ms: 300 },
      }).passed,
    ).toBe(false)
    const parsed = yaml.parse(
      fs.readFileSync(path.resolve(__dirname, '../../../../.github/workflows/cloudflare-deploy.yml'), 'utf8'),
    )
    expect(Object.keys(parsed.jobs)).toEqual(['verify', 'deploy', 'slo-gate'])
  })
})
