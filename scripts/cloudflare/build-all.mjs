#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import zlib from 'node:zlib'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(__dirname, '../..')
const dryRun = process.argv.includes('--dry-run')
const isWin = process.platform === 'win32'

const BUILD_STEPS = [
  { cmd: 'yarn', args: ['build:packages'], label: 'yarn build:packages (bootstrap)' },
  { cmd: 'yarn', args: ['generate'], label: 'yarn generate' },
  { cmd: 'yarn', args: ['build:packages'], label: 'yarn build:packages (generated)' },
  { cmd: 'yarn', args: ['--cwd', 'apps/jobs-worker', 'build'], label: 'yarn --cwd apps/jobs-worker build' },
  { cmd: 'yarn', args: ['--cwd', 'apps/agents-worker', 'build'], label: 'yarn --cwd apps/agents-worker build' },
  { cmd: 'yarn', args: ['--cwd', 'apps/mercato', 'build:cloudflare'], label: 'yarn --cwd apps/mercato build:cloudflare' },
  { cmd: process.execPath, args: ['apps/mercato/cloudflare/bundle-slices.mjs'], label: 'node apps/mercato/cloudflare/bundle-slices.mjs' },
]

const buildEnv = {
  ...process.env,
  NODE_OPTIONS: process.env.NODE_OPTIONS || '--max-old-space-size=6144',
}

if (dryRun) {
  console.log(
    JSON.stringify(
      {
        repoRoot,
        steps: [
          ...BUILD_STEPS.map((s) => s.label),
          'enforce < 10 MiB gzip-9 ceiling across apps/mercato/.open-next/split, apps/jobs-worker/dist, apps/agents-worker/dist',
        ],
        executed: false,
      },
      null,
      2,
    ),
  )
  process.exit(0)
}

for (const step of BUILD_STEPS) {
  console.log(`[cloudflare:build] Running: ${step.label}`)
  const res = spawnSync(step.cmd, step.args, {
    cwd: repoRoot,
    stdio: 'inherit',
    shell: isWin && step.cmd !== process.execPath,
    env: buildEnv,
  })
  if (res.status !== 0) {
    process.exit(res.status ?? 1)
  }
}

const limitBytes = 10 * 1024 * 1024
let checkedFiles = 0
for (const dir of ['apps/mercato/.open-next/split', 'apps/jobs-worker/dist', 'apps/agents-worker/dist']) {
  const fullDir = path.join(repoRoot, dir)
  if (!fs.existsSync(fullDir)) {
    throw new Error(`Missing expected Worker build output directory: ${dir}`)
  }
  for (const entry of fs.readdirSync(fullDir)) {
    if (!entry.endsWith('.js') && !entry.endsWith('.mjs')) continue
    const gzBytes = zlib.gzipSync(fs.readFileSync(path.join(fullDir, entry)), { level: 9 }).byteLength
    checkedFiles += 1
    if (gzBytes >= limitBytes) {
      throw new Error(`${dir}/${entry} exceeded 10 MiB gzip ceiling: ${gzBytes} bytes`)
    }
  }
}
if (checkedFiles === 0) {
  throw new Error('No Worker bundle files were inspected against the 10 MiB gzip ceiling')
}
console.log(`[cloudflare:build] All ${checkedFiles} Worker bundle files verified under 10 MiB gzip-9.`)
