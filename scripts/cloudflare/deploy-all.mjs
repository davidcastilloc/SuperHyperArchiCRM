#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(__dirname, '../..')
const wranglerCli = path.join(repoRoot, 'node_modules', 'wrangler', 'bin', 'wrangler.js')
const dryRun = process.argv.includes('--dry-run')

const accountId = process.env.CLOUDFLARE_ACCOUNT_ID || 'aedd0159259bcb5220041dfe0f088976'
const appUrl = (process.env.APP_URL || 'https://crm.pc911itglobal.com').replace(/\/+$/, '')

const env = {
  ...process.env,
  CI: 'true',
  CLOUDFLARE_ACCOUNT_ID: accountId,
  APP_URL: appUrl,
}

const DEPLOY_STEPS = [
  {
    cmd: process.execPath,
    args: [wranglerCli, 'd1', 'migrations', 'apply', 'crm-edge-directory', '--remote', '--config', 'apps/mercato/wrangler.jsonc'],
    label: 'wrangler d1 migrations apply crm-edge-directory --remote --config apps/mercato/wrangler.jsonc',
  },
  {
    cmd: process.execPath,
    args: [wranglerCli, 'd1', 'migrations', 'apply', 'open-mercato-d1', '--remote', '--config', 'apps/mercato/wrangler.jsonc'],
    label: 'wrangler d1 migrations apply open-mercato-d1 --remote --config apps/mercato/wrangler.jsonc',
  },
  {
    cmd: process.execPath,
    args: [wranglerCli, 'deploy', '--config', 'apps/jobs-worker/wrangler.jsonc'],
    label: 'wrangler deploy --config apps/jobs-worker/wrangler.jsonc',
  },
  {
    cmd: process.execPath,
    args: [wranglerCli, 'deploy', '--config', 'apps/agents-worker/wrangler.jsonc'],
    label: 'wrangler deploy --config apps/agents-worker/wrangler.jsonc',
  },
  {
    cmd: process.execPath,
    args: ['apps/mercato/cloudflare/deploy-ext-and-web.mjs', '--all'],
    label: 'node apps/mercato/cloudflare/deploy-ext-and-web.mjs --all',
  },
]

if (dryRun) {
  console.log(
    JSON.stringify(
      {
        accountId,
        appUrl,
        steps: DEPLOY_STEPS.map((s) => s.label),
        executed: false,
      },
      null,
      2,
    ),
  )
  process.exit(0)
}

for (const step of DEPLOY_STEPS) {
  console.log(`[cloudflare:deploy] Running: ${step.label}`)
  const res = spawnSync(step.cmd, step.args, {
    cwd: repoRoot,
    stdio: 'inherit',
    env,
  })
  if (res.status !== 0) {
    process.exit(res.status ?? 1)
  }
}
console.log(`[cloudflare:deploy] Completed all 7 Workers + D1 migrations for ${appUrl}`)
