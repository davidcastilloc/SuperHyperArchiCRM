#!/usr/bin/env node
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(__dirname, '../..')

function parseArgs(argv) {
  const out = {
    url: process.env.APP_URL || 'https://crm.pc911itglobal.com',
    window: '15m',
    maxP95Ms: 200,
    minSamples: 5,
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--url' && argv[i + 1]) {
      out.url = argv[++i]
    } else if (arg === '--window' && argv[i + 1]) {
      out.window = argv[++i]
    } else if (arg === '--max-p95-ms' && argv[i + 1]) {
      out.maxP95Ms = Number(argv[++i])
    } else if (arg === '--min-samples' && argv[i + 1]) {
      out.minSamples = Number(argv[++i])
    }
  }
  return out
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const token = (process.env.OPS_SLO_BEARER_TOKEN || '').trim()
  if (!token) {
    console.error('Missing OPS_SLO_BEARER_TOKEN environment variable')
    process.exit(1)
  }

  const mod = await import(
    pathToFileURL(path.join(repoRoot, 'apps/mercato/cloudflare/ops-slo-gate.ts')).href
  )
  const report = await mod.verifyOpsSloGate({
    baseUrl: args.url,
    bearerToken: token,
    window: args.window,
    thresholds: {
      maxP95Ms: args.maxP95Ms,
      minSamples: args.minSamples,
      maxErrorCount5xx: 0,
      maxErrorRatePct: 0,
    },
  })
  console.log(JSON.stringify(report, null, 2))
  if (!report.passed) {
    process.exit(1)
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
})
