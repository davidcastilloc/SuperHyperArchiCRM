#!/usr/bin/env node
import crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(__dirname, '../..')

function parseArgs(argv) {
  const out = {
    email: '',
    userId: '',
    database: 'open-mercato-d1',
    kvNamespaceId: '',
    execute: false,
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--email' && argv[i + 1]) {
      out.email = argv[++i]
    } else if (arg === '--user-id' && argv[i + 1]) {
      out.userId = argv[++i]
    } else if (arg === '--database' && argv[i + 1]) {
      out.database = argv[++i]
    } else if (arg === '--kv-namespace-id' && argv[i + 1]) {
      out.kvNamespaceId = argv[++i]
    } else if (arg === '--execute') {
      out.execute = true
    }
  }
  return out
}

function escapeSqlLiteral(value) {
  return `'${String(value).replace(/'/g, "''")}'`
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  if (!args.email.trim()) {
    console.error('Usage: node scripts/cloudflare/rotate-initial-credentials.mjs --email <admin-email> [--user-id <uuid>] [--database open-mercato-d1] [--kv-namespace-id <id>] [--execute]')
    process.exit(2)
  }

  const hasEnvPassword =
    typeof process.env.OM_NEW_ADMIN_PASSWORD === 'string' &&
    process.env.OM_NEW_ADMIN_PASSWORD.trim().length > 0
  const password = hasEnvPassword
    ? process.env.OM_NEW_ADMIN_PASSWORD.trim()
    : crypto.randomBytes(18).toString('base64url')

  const hasherMod = await import(
    pathToFileURL(path.join(repoRoot, 'packages/shared/dist/lib/auth/passwordHasher.js')).href
  )
  const hasher = hasherMod.createPasswordHasher({ algorithm: 'bcrypt', bcryptCost: 10 })
  const passwordHash = await hasher.hash(password)
  const nowIso = new Date().toISOString()
  const sql = 'UPDATE users SET password_hash = ?, updated_at = ? WHERE lower(email) = lower(?) AND deleted_at IS NULL'
  const params = [passwordHash, nowIso, args.email.trim()]
  const renderedSql = `UPDATE users SET password_hash = ${escapeSqlLiteral(passwordHash)}, updated_at = ${escapeSqlLiteral(nowIso)} WHERE lower(email) = lower(${escapeSqlLiteral(args.email.trim())}) AND deleted_at IS NULL;`

  if (!args.execute) {
    console.log(
      JSON.stringify(
        {
          mode: 'dry-run',
          email: args.email.trim(),
          passwordSource: hasEnvPassword ? 'env:OM_NEW_ADMIN_PASSWORD' : 'generated-24-char',
          sql,
          paramCount: params.length,
          clearRotationKeys: args.userId
            ? [`_om:sec:force_rotate:${args.userId}`, '_om:sec:force_rotate:global']
            : ['_om:sec:force_rotate:global'],
        },
        null,
        2,
      ),
    )
    return
  }

  const wranglerBin = path.join(repoRoot, 'node_modules', 'wrangler', 'bin', 'wrangler.js')
  execFileSync(
    process.execPath,
    [
      wranglerBin,
      'd1',
      'execute',
      args.database,
      '--remote',
      '--config',
      path.join(repoRoot, 'apps/mercato/wrangler.jsonc'),
      '--command',
      renderedSql,
    ],
    { cwd: repoRoot, stdio: 'inherit' },
  )

  if (args.kvNamespaceId) {
    const keysToDelete = args.userId
      ? [`_om:sec:force_rotate:${args.userId}`, '_om:sec:force_rotate:global']
      : ['_om:sec:force_rotate:global']
    for (const kvKey of keysToDelete) {
      execFileSync(
        process.execPath,
        [wranglerBin, 'kv', 'key', 'delete', '--namespace-id', args.kvNamespaceId, '--remote', kvKey],
        { cwd: repoRoot, stdio: 'inherit' },
      )
    }
  }

  console.log(
    JSON.stringify({
      mode: 'executed',
      email: args.email.trim(),
      updatedAt: nowIso,
      passwordRotated: true,
    }),
  )
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
})
