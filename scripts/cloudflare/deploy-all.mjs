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

const WRANGLER_SINGLE_WORKER_CI_ENV_KEYS = [
  'WRANGLER_CI_OVERRIDE_NAME',
  'WRANGLER_CI_MATCH_TAG',
  'WRANGLER_CI_OVERRIDE_NETWORK_MODE_HOST',
  'WRANGLER_CI_GENERATE_PREVIEW_ALIAS',
  'WRANGLER_OUTPUT_FILE_DIRECTORY',
  'WRANGLER_OUTPUT_FILE_PATH',
]

function stripSingleWorkerCiEnv(baseEnv) {
  const clean = { ...baseEnv }
  for (const key of WRANGLER_SINGLE_WORKER_CI_ENV_KEYS) {
    delete clean[key]
  }
  return clean
}

const primaryEnv = {
  ...process.env,
  CI: 'true',
  CLOUDFLARE_ACCOUNT_ID: accountId,
  APP_URL: appUrl,
}

// Companion D1/Worker steps must NOT inherit Workers Builds' primary-worker
// WRANGLER_CI_OVERRIDE_NAME / WRANGLER_CI_MATCH_TAG, or Wrangler would upload
// mercato-jobs/mercato-agents onto mercato-web.
const companionEnv = stripSingleWorkerCiEnv(primaryEnv)

const DEPLOY_STEPS = [
  {
    cmd: process.execPath,
    args: [wranglerCli, 'd1', 'migrations', 'apply', 'crm-edge-directory', '--remote', '--config', 'apps/mercato/wrangler.jsonc'],
    label: 'wrangler d1 migrations apply crm-edge-directory --remote --config apps/mercato/wrangler.jsonc',
    env: companionEnv,
  },
  {
    cmd: process.execPath,
    args: [wranglerCli, 'd1', 'migrations', 'apply', 'open-mercato-d1', '--remote', '--config', 'apps/mercato/wrangler.jsonc'],
    label: 'wrangler d1 migrations apply open-mercato-d1 --remote --config apps/mercato/wrangler.jsonc',
    env: companionEnv,
  },
  {
    cmd: process.execPath,
    args: [wranglerCli, 'deploy', '--config', 'apps/jobs-worker/wrangler.jsonc'],
    label: 'wrangler deploy --config apps/jobs-worker/wrangler.jsonc',
    env: companionEnv,
  },
  {
    cmd: process.execPath,
    args: [wranglerCli, 'deploy', '--config', 'apps/agents-worker/wrangler.jsonc'],
    label: 'wrangler deploy --config apps/agents-worker/wrangler.jsonc',
    env: companionEnv,
  },
  {
    cmd: process.execPath,
    args: ['apps/mercato/cloudflare/deploy-ext-and-web.mjs', '--all'],
    label: 'node apps/mercato/cloudflare/deploy-ext-and-web.mjs --all',
    env: primaryEnv,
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
    env: step.env,
  })
  if (res.status !== 0) {
    process.exit(res.status ?? 1)
  }
}
console.log(`[cloudflare:deploy] Completed all 7 Workers + D1 migrations for ${appUrl}`)
