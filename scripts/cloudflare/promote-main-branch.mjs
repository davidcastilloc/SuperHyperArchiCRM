#!/usr/bin/env node
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(__dirname, '../..')

function parseArgs(argv) {
  const out = {
    remote: 'archicrm',
    source: 'feat/cloudflare-serverless',
    expectedArchiveSha: undefined,
    execute: false,
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--remote' && argv[i + 1]) {
      out.remote = argv[++i]
    } else if (arg === '--source' && argv[i + 1]) {
      out.source = argv[++i]
    } else if (arg === '--expected-archive-sha' && argv[i + 1]) {
      out.expectedArchiveSha = argv[++i]
    } else if (arg === '--execute') {
      out.execute = true
    }
  }
  return out
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const mod = await import(
    pathToFileURL(path.join(repoRoot, 'apps/mercato/cloudflare/main-promotion.ts')).href
  )
  const result = mod.executeMainBranchPromotion({
    remoteName: args.remote,
    sourceBranch: args.source,
    expectedArchiveSha: args.expectedArchiveSha,
    execute: args.execute,
    repoRoot,
  })
  console.log(JSON.stringify(result, null, 2))
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
})
