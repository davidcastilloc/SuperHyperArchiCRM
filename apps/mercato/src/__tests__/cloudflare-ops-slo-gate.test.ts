import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import yaml from 'yaml'
import { evaluateOpsSloSummary, verifyOpsSloGate } from '../../cloudflare/ops-slo-gate'

describe('Cloudflare CI/CD workflow and /ops SLO gate', () => {
  it('warms cold 15m windows with 0 requests via real probes and enforces 0 5xx + p95 <= 200ms (Review Focus #4)', async () => {
    const seen: Array<{ url: string; auth: string | null; warmup: string | null; probe: string | null }> = []
    let summaryCalls = 0
    const report = await verifyOpsSloGate({
      baseUrl: 'https://crm.pc911itglobal.com',
      bearerToken: 'stub-ops-probe-header',
      settleDelayMs: 1,
      fetchImpl: async (input, init) => {
        const h = new Headers(init?.headers)
        seen.push({
          url: String(input),
          auth: h.get('authorization'),
          warmup: h.get('x-om-warmup'),
          probe: h.get('x-ops-synthetic-probe'),
        })
        if (String(input).endsWith('/health')) return Response.json({ status: 'ok' })
        if (String(input).includes('/api/ops/summary')) {
          summaryCalls += 1
          return Response.json({
            window: '15m',
            kpis:
              summaryCalls === 1
                ? { totalRequests: 0, errorCount5xx: 0, errorRatePct: 0, p50Ms: 0, p95Ms: 0, p99Ms: 0 }
                : { totalRequests: 21, errorCount5xx: 0, errorRatePct: 0, p50Ms: 14, p95Ms: 62, p99Ms: 88 },
          })
        }
        return new Response('ok', { status: 200 })
      },
    })
    expect(report).toMatchObject({ warmedUp: true, passed: true })
    const probes = seen.filter((s) => s.probe === '1')
    expect(probes.length).toBeGreaterThanOrEqual(21)
    expect(probes.every((p) => p.warmup === null)).toBe(true)
    const loginProbes = probes.filter((p) => p.url.endsWith('/login'))
    const dealsProbes = probes.filter((p) => p.url.includes('/api/customers/deals'))
    expect(loginProbes.length).toBeGreaterThan(0)
    expect(loginProbes.every((p) => p.auth === null)).toBe(true)
    expect(dealsProbes.length).toBeGreaterThan(0)
    expect(dealsProbes.every((p) => p.auth === 'Bearer stub-ops-probe-header')).toBe(true)
  })

  it('fails closed on p95 > 200ms, network errors, and validates cloudflare-deploy.yml jobs & builds', async () => {
    expect(
      evaluateOpsSloSummary({
        window: '15m',
        kpis: { totalRequests: 10, errorCount5xx: 0, errorRatePct: 0, p50Ms: 40, p95Ms: 245, p99Ms: 300 },
      }).passed,
    ).toBe(false)
    const networkFail = await verifyOpsSloGate({
      baseUrl: 'https://crm.pc911itglobal.com',
      bearerToken: 'stub-ops-probe-header',
      settleDelayMs: 1,
      fetchImpl: async () => {
        throw new Error('ECONNREFUSED')
      },
    })
    expect(networkFail.passed).toBe(false)
    expect(networkFail.reasons.some((r) => r.includes('ECONNREFUSED'))).toBe(true)

    const rawYaml = fs.readFileSync(
      path.resolve(__dirname, '../../../../.github/workflows/cloudflare-deploy.yml'),
      'utf8',
    )
    const parsed = yaml.parse(rawYaml)
    expect(Object.keys(parsed.jobs)).toEqual(['verify', 'deploy', 'slo-gate'])
    expect(Object.keys(parsed.on)).toEqual(['workflow_dispatch'])
    expect(rawYaml).toContain("node-version: '24'")
    expect(rawYaml).toContain('d1TenantIsolation.test.ts')
    expect(rawYaml).toContain('build:cloudflare')
    expect(rawYaml).toContain('scripts/cloudflare/deploy-all.mjs')
    expect(rawYaml).toContain('node apps/mercato/cloudflare/bundle-slices.mjs')
    expect((rawYaml.match(/node apps\/mercato\/cloudflare\/bundle-slices\.mjs/g) ?? []).length).toBeGreaterThanOrEqual(2)
    expect(rawYaml).toContain('checkedFiles === 0')

    const bundleSlicesSrc = fs.readFileSync(
      path.resolve(__dirname, '../../cloudflare/bundle-slices.mjs'),
      'utf8',
    )
    expect(bundleSlicesSrc).toContain("!patched.includes('D1_SAFE_BOUND_PARAM_BUDGET')")
    expect(bundleSlicesSrc).toContain("!patched.includes('WORKERS_AI_BINDING_API_KEY')")
    expect(bundleSlicesSrc).not.toContain("'node_modules/next/dist/compiled/next-server/app-page.runtime.prod.js'")
    expect(bundleSlicesSrc).toContain('node_modules/@opentelemetry/sdk-node/build/src/index.js')
    expect(bundleSlicesSrc).toContain('node_modules/@opentelemetry/exporter-metrics-otlp-http/build/src/index.js')
    expect(bundleSlicesSrc).toContain("k < 'customers'")
    expect(bundleSlicesSrc).toContain("k >= 'onboarding'")

    const workerdRuntimeFiles = [
      path.resolve(__dirname, '../../../../packages/cloudflare-runtime/src/tenant-d1-router.ts'),
      path.resolve(__dirname, '../../cloudflare/edge-fast-paths.ts'),
      path.resolve(__dirname, '../../cloudflare/entry.ts'),
    ]
    for (const filePath of workerdRuntimeFiles) {
      const src = fs.readFileSync(filePath, 'utf8')
      expect(src).not.toMatch(/Map<[^,]+,\s*Promise</)
      expect(src).not.toContain('ssrPrefetchQueueTail')
    }
  })

  it('provides unified build-all.mjs and deploy-all.mjs entrypoints for Cloudflare Workers Builds', () => {
    const repoRoot = path.resolve(__dirname, '../../../..')
    const buildDryOut = execFileSync(
      process.execPath,
      [path.join(repoRoot, 'scripts/cloudflare/build-all.mjs'), '--dry-run'],
      { cwd: repoRoot, encoding: 'utf8' },
    )
    const buildPlan = JSON.parse(buildDryOut) as { executed: boolean; steps: string[] }
    expect(buildPlan.executed).toBe(false)
    const firstPkgIdx = buildPlan.steps.findIndex((s) => s.startsWith('yarn build:packages'))
    const generateIdx = buildPlan.steps.indexOf('yarn generate')
    const secondPkgIdx = buildPlan.steps.findIndex(
      (s, i) => i > generateIdx && s.startsWith('yarn build:packages'),
    )
    const buildCfIdx = buildPlan.steps.findIndex((s) => s.includes('build:cloudflare'))
    expect(firstPkgIdx).toBeGreaterThanOrEqual(0)
    expect(generateIdx).toBeGreaterThan(firstPkgIdx)
    expect(secondPkgIdx).toBeGreaterThan(generateIdx)
    expect(buildCfIdx).toBeGreaterThan(secondPkgIdx)
    const joinedBuild = buildPlan.steps.join('\n')
    expect(joinedBuild).toContain('apps/jobs-worker')
    expect(joinedBuild).toContain('apps/agents-worker')
    expect(joinedBuild).toContain('bundle-slices.mjs')

    const deployDryOut = execFileSync(
      process.execPath,
      [path.join(repoRoot, 'scripts/cloudflare/deploy-all.mjs'), '--dry-run'],
      { cwd: repoRoot, encoding: 'utf8' },
    )
    const deployPlan = JSON.parse(deployDryOut) as { executed: boolean; steps: string[] }
    expect(deployPlan.executed).toBe(false)
    const joinedDeploy = deployPlan.steps.join('\n')
    expect(joinedDeploy).toContain('crm-edge-directory')
    expect(joinedDeploy).toContain('open-mercato-d1')
    expect(joinedDeploy).toContain('apps/jobs-worker/wrangler.jsonc')
    expect(joinedDeploy).toContain('apps/agents-worker/wrangler.jsonc')
    expect(joinedDeploy).toContain('apps/mercato/cloudflare/deploy-ext-and-web.mjs --all')

    const deployAllSrc = fs.readFileSync(
      path.join(repoRoot, 'scripts/cloudflare/deploy-all.mjs'),
      'utf8',
    )
    const deployExtSrc = fs.readFileSync(
      path.join(repoRoot, 'apps/mercato/cloudflare/deploy-ext-and-web.mjs'),
      'utf8',
    )
    for (const ciVar of [
      'WRANGLER_CI_OVERRIDE_NAME',
      'WRANGLER_CI_MATCH_TAG',
      'WRANGLER_CI_OVERRIDE_NETWORK_MODE_HOST',
      'WRANGLER_CI_GENERATE_PREVIEW_ALIAS',
      'WRANGLER_OUTPUT_FILE_DIRECTORY',
      'WRANGLER_OUTPUT_FILE_PATH',
    ]) {
      expect(deployAllSrc).toContain(ciVar)
      expect(deployExtSrc).toContain(ciVar)
    }
    expect(deployAllSrc).toContain('companionEnv')
    expect(deployAllSrc).toContain('primaryEnv')
    expect(deployExtSrc).toContain('companionEnv')
    expect(deployExtSrc).toContain('primaryWebEnv')
  })
})
