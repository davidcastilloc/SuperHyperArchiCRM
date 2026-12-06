import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const appDir = path.resolve(__dirname, '..')
const repoRoot = path.resolve(appDir, '..', '..')
const require = createRequire(import.meta.url)
const esbuild = require(path.join(repoRoot, 'node_modules', 'esbuild'))
const wranglerCli = path.join(repoRoot, 'node_modules', 'wrangler', 'bin', 'wrangler.js')
const deployAll = process.argv.includes('--all')

const env = {
  ...process.env,
  CLOUDFLARE_ACCOUNT_ID: 'aedd0159259bcb5220041dfe0f088976',
  OPEN_NEXT_DEPLOY: 'true',
}

async function deployMultiModuleSlice(name, handlerFile, wranglerConfigFile) {
  const distDir = path.join(appDir, '.open-next', 'split', `${name}-dist`)
  fs.rmSync(distDir, { recursive: true, force: true })
  fs.mkdirSync(distDir, { recursive: true })

  const tmpPayloadTs = path.join(__dirname, `_tmp-${name}-payload.ts`)
  fs.writeFileSync(
    tmpPayloadTs,
    [
      "import 'reflect-metadata'",
      "import { registerGlobalD1CompiledFunctions } from '@open-mercato/shared/lib/db/d1'",
      "import { d1AllEntitiesCompiledFunctions } from '../.mercato/generated/d1-compiled-functions.generated.mjs'",
      '// @ts-expect-error',
      "import { runWithCloudflareRequestContext } from '../.open-next/cloudflare/init.js'",
      '// @ts-expect-error',
      `import { handler } from '../.open-next/split/${handlerFile}'`,
      'registerGlobalD1CompiledFunctions(d1AllEntitiesCompiledFunctions)',
      'export { handler, runWithCloudflareRequestContext }',
      '',
    ].join('\n'),
    'utf8',
  )

  try {
    const dry = spawnSync(
      process.execPath,
      [
        wranglerCli,
        'deploy',
        tmpPayloadTs,
        '--dry-run',
        '--minify',
        '--outdir',
        distDir,
        '--config',
        path.join(__dirname, wranglerConfigFile),
      ],
      { cwd: appDir, stdio: 'inherit', env },
    )
    if (dry.status !== 0) process.exit(dry.status ?? 1)
  } finally {
    fs.rmSync(tmpPayloadTs, { force: true })
  }

  fs.renameSync(path.join(distDir, `_tmp-${name}-payload.js`), path.join(distDir, 'payload.mjs'))

  await esbuild.build({
    stdin: {
      contents: `
        import { runWithCloudflareContext } from '@open-mercato/cloudflare-runtime'
        let cached = null
        function hydrateProcessEnv(env) {
          if (globalThis.process) {
            globalThis.process.cpuUsage = () => ({ user: 0, system: 0 })
          }
          const procEnv = globalThis.process?.env
          if (!procEnv) return
          procEnv.OPEN_MERCATO_RUNTIME ??= 'cloudflare'
          procEnv.DATABASE_URL ??= 'postgres://cloudflare-d1.internal:5432/open-mercato-d1'
          if (typeof env.JWT_SECRET === 'string' && env.JWT_SECRET.length > 0) {
            procEnv.JWT_SECRET ??= env.JWT_SECRET
          }
          procEnv.CACHE_STRATEGY ??= 'memory'
          procEnv.OM_EVENT_BRIDGE ??= 'off'
          procEnv.EVENTS_CROSS_PROCESS ??= 'false'
        }
        export default {
          async fetch(request, env, ctx) {
            hydrateProcessEnv(env)
            cached ??= await import('./payload.mjs')
            return runWithCloudflareContext({ env, ctx }, () =>
              cached.runWithCloudflareRequestContext(request, env, ctx, () =>
                cached.handler(request, env, ctx, request.signal)
              )
            )
          }
        }
      `,
      resolveDir: __dirname,
      loader: 'ts',
    },
    outfile: path.join(distDir, 'index.mjs'),
    bundle: true,
    minify: true,
    format: 'esm',
    platform: 'node',
    external: ['./payload.mjs', 'cloudflare:*', 'node:*'],
  })

  const dep = spawnSync(
    process.execPath,
    [
      wranglerCli,
      'deploy',
      path.join(distDir, 'index.mjs'),
      '--no-bundle',
      '--config',
      path.join(__dirname, wranglerConfigFile),
    ],
    { cwd: appDir, stdio: 'inherit', env },
  )
  if (dep.status !== 0) process.exit(dep.status ?? 1)
}

if (deployAll) {
  await deployMultiModuleSlice('ssr', 'ssr-handler.mjs', 'wrangler.ssr.jsonc')
  await deployMultiModuleSlice('api', 'api-handler.mjs', 'wrangler.api.jsonc')
}
await deployMultiModuleSlice('api-ops', 'api-ops-handler.mjs', 'wrangler.api-ops.jsonc')
await deployMultiModuleSlice('api-ext', 'api-ext-handler.mjs', 'wrangler.api-ext.jsonc')

const deployWeb = spawnSync(
  process.execPath,
  [wranglerCli, 'deploy', '--minify', '--config', path.join(appDir, 'wrangler.jsonc')],
  { cwd: appDir, stdio: 'inherit', env },
)
if (deployWeb.status !== 0) process.exit(deployWeb.status ?? 1)
