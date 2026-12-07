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

const DEFAULT_APP_URL = 'https://crm.pc911itglobal.com'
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

const primaryWebEnv = {
  ...process.env,
  CLOUDFLARE_ACCOUNT_ID: 'aedd0159259bcb5220041dfe0f088976',
  APP_URL: (process.env.APP_URL || DEFAULT_APP_URL).replace(/\/+$/, ''),
  OPEN_NEXT_DEPLOY: 'true',
}

// Only the final mercato-web deploy should retain Workers Builds' single-worker CI overrides.
const companionEnv = stripSingleWorkerCiEnv(primaryWebEnv)

async function deployMultiModuleSlice(name, handlerFile, wranglerConfigFile) {
  const distDir = path.join(appDir, '.open-next', 'split', `${name}-dist`)
  fs.rmSync(distDir, { recursive: true, force: true })
  fs.mkdirSync(distDir, { recursive: true })

  const tmpPayloadTs = path.join(__dirname, `_tmp-${name}-payload.ts`)
  fs.writeFileSync(
    tmpPayloadTs,
    [
      "import 'reflect-metadata'",
      "import { registerGlobalD1CompiledFunctions, registerGlobalD1EntityMetadata } from '@open-mercato/shared/lib/db/d1'",
      "import { registerCloudflareDefaultAsyncQueueProvider } from '@open-mercato/queue-provider-cloudflare'",
      "import { registerCloudflareEdgeEmailTransport } from './edge-email-transport'",
      "import { d1AllEntitiesCompiledFunctions } from '../.mercato/generated/d1-compiled-functions.generated.mjs'",
      "import { d1EntityMetadataManifest } from '../.mercato/generated/d1-entity-metadata.generated.mjs'",
      '// @ts-expect-error',
      "import { runWithCloudflareRequestContext } from '../.open-next/cloudflare/init.js'",
      '// @ts-expect-error',
      `import { handler } from '../.open-next/split/${handlerFile}'`,
      'registerGlobalD1CompiledFunctions(d1AllEntitiesCompiledFunctions)',
      'registerGlobalD1EntityMetadata(d1EntityMetadataManifest)',
      'registerCloudflareDefaultAsyncQueueProvider()',
      'registerCloudflareEdgeEmailTransport()',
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
        '--outdir',
        distDir,
        '--config',
        path.join(__dirname, wranglerConfigFile),
      ],
      { cwd: appDir, stdio: 'inherit', env: companionEnv },
    )
    if (dry.status !== 0) process.exit(dry.status ?? 1)
  } finally {
    fs.rmSync(tmpPayloadTs, { force: true })
  }

  const payloadPath = path.join(distDir, 'payload.mjs')
  fs.renameSync(path.join(distDir, `_tmp-${name}-payload.js`), payloadPath)
  await esbuild.build({
    entryPoints: [payloadPath],
    outfile: payloadPath,
    allowOverwrite: true,
    bundle: false,
    minify: true,
    keepNames: true,
    format: 'esm',
    target: 'es2022',
  })

  await esbuild.build({
    stdin: {
      contents: `
        import { runWithCloudflareContext } from '@open-mercato/cloudflare-runtime'
        import { resolveRequestTenantD1, toTenantUnavailableResponse } from './request-tenant-d1'
        let cached = null
        let activeKvRef = null
        let activePublicOrigin = '${DEFAULT_APP_URL}'
        let fetchHookInstalled = false
        function ensureInternalDocsFetchHook() {
          if (fetchHookInstalled) return
          const origFetch = globalThis.fetch.bind(globalThis)
          globalThis.fetch = async (input, init) => {
            try {
              const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
              const parsed = new URL(rawUrl)
              if (parsed.pathname === '/api/docs/openapi' && activeKvRef) {
                const spec = await activeKvRef.get('_om:openapi:v1')
                if (spec) {
                  const rewritten = spec.replace(
                    /http:\\/\\/localhost:3000\\b|https:\\/\\/mercato-web\\.pc911itservices\\.workers\\.dev\\b/g,
                    activePublicOrigin,
                  )
                  return new Response(rewritten, {
                    status: 200,
                    headers: { 'content-type': 'application/json; charset=utf-8' },
                  })
                }
              }
            } catch {}
            return origFetch(input, init)
          }
          fetchHookInstalled = true
        }
        function hydrateProcessEnv(env, origin) {
          if (globalThis.process) {
            globalThis.process.cpuUsage = () => ({ user: 0, system: 0 })
          }
          const resolvedAppUrl = (typeof env.APP_URL === 'string' && env.APP_URL.length > 0 ? env.APP_URL : origin || '${DEFAULT_APP_URL}').replace(/\\/+$/, '')
          activePublicOrigin = resolvedAppUrl
          const procEnv = globalThis.process?.env
          if (!procEnv) return
          procEnv.OPEN_MERCATO_RUNTIME ??= 'cloudflare'
          procEnv.DATABASE_URL ??= 'postgres://cloudflare-d1.internal:5432/open-mercato-d1'
          if (typeof env.JWT_SECRET === 'string' && env.JWT_SECRET.length > 0) {
            procEnv.JWT_SECRET ??= env.JWT_SECRET
          }
          procEnv.APP_URL = resolvedAppUrl
          procEnv.NEXT_PUBLIC_APP_URL = procEnv.APP_URL
          procEnv.DEMO_MODE = typeof env.DEMO_MODE === 'string' && env.DEMO_MODE.length > 0 ? env.DEMO_MODE : 'false'
          procEnv.SELF_SERVICE_ONBOARDING_ENABLED =
            typeof env.SELF_SERVICE_ONBOARDING_ENABLED === 'string' && env.SELF_SERVICE_ONBOARDING_ENABLED.length > 0
              ? env.SELF_SERVICE_ONBOARDING_ENABLED
              : 'false'
          procEnv.CACHE_STRATEGY ??= 'memory'
          procEnv.QUEUE_STRATEGY ??= 'async'
          procEnv.OM_EVENT_BRIDGE ??= 'off'
          procEnv.EVENTS_CROSS_PROCESS ??= 'false'
          procEnv.OM_AI_PROVIDER =
            typeof env.OM_AI_PROVIDER === 'string' && env.OM_AI_PROVIDER.length > 0
              ? env.OM_AI_PROVIDER
              : 'cloudflare-workers-ai'
          procEnv.OM_AI_MODEL =
            typeof env.OM_AI_MODEL === 'string' && env.OM_AI_MODEL.length > 0
              ? env.OM_AI_MODEL
              : '@cf/meta/llama-3.3-70b-instruct-fp8-fast'
          procEnv.OM_AI_AVAILABLE_PROVIDERS =
            typeof env.OM_AI_AVAILABLE_PROVIDERS === 'string' && env.OM_AI_AVAILABLE_PROVIDERS.length > 0
              ? env.OM_AI_AVAILABLE_PROVIDERS
              : 'cloudflare-workers-ai'
          procEnv.OPENAI_API_KEY =
            typeof env.OPENAI_API_KEY === 'string' && env.OPENAI_API_KEY !== 'lm-studio'
              ? env.OPENAI_API_KEY
              : ''
          if (typeof env.OPENAI_BASE_URL === 'string' && env.OPENAI_BASE_URL.trim().length > 0) {
            procEnv.OPENAI_BASE_URL = env.OPENAI_BASE_URL.trim()
          } else {
            delete procEnv.OPENAI_BASE_URL
          }
          if (typeof env.EMAIL_FROM === 'string' && env.EMAIL_FROM.trim().length > 0) {
            procEnv.EMAIL_FROM = env.EMAIL_FROM.trim()
          }
          if (typeof env.NOTIFICATIONS_EMAIL_FROM === 'string' && env.NOTIFICATIONS_EMAIL_FROM.trim().length > 0) {
            procEnv.NOTIFICATIONS_EMAIL_FROM = env.NOTIFICATIONS_EMAIL_FROM.trim()
          }
        }
        export default {
          async fetch(request, env, ctx) {
            activeKvRef = env.CACHE_KV ?? null
            ensureInternalDocsFetchHook()
            const reqTz = request.headers.get('x-cf-timezone')
            if (reqTz && globalThis.process?.env) {
              globalThis.process.env.TZ = reqTz
            }
            hydrateProcessEnv(env, new URL(request.url).origin)
            cached ??= await import('./payload.mjs')
            let tenantD1
            try {
              tenantD1 = await resolveRequestTenantD1(request, env)
            } catch (err) {
              const unavailable = toTenantUnavailableResponse(err)
              if (unavailable) return unavailable
              throw err
            }
            return runWithCloudflareContext({ env, ctx, ...(tenantD1 ? { tenantD1 } : {}) }, () =>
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
    { cwd: appDir, stdio: 'inherit', env: companionEnv },
  )
  if (dep.status !== 0) process.exit(dep.status ?? 1)
}

const openApiAssetPath = path.join(appDir, '.open-next', 'assets', '_om-assets', 'openapi.json')
if (fs.existsSync(openApiAssetPath)) {
  const parsedSpec = JSON.parse(fs.readFileSync(openApiAssetPath, 'utf8'))
  parsedSpec.servers = [{ url: primaryWebEnv.APP_URL, description: 'Cloudflare Workers Edge' }]
  fs.writeFileSync(openApiAssetPath, JSON.stringify(parsedSpec), 'utf8')
  const kvPut = spawnSync(
    process.execPath,
    [
      wranglerCli,
      'kv',
      'key',
      'put',
      '_om:openapi:v1',
      '--path',
      openApiAssetPath,
      '--namespace-id',
      '724114ad0680481a8a6f4112704131a7',
      '--remote',
    ],
    { cwd: appDir, stdio: 'inherit', env: companionEnv },
  )
  if (kvPut.status !== 0) process.exit(kvPut.status ?? 1)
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
  { cwd: appDir, stdio: 'inherit', env: primaryWebEnv },
)
if (deployWeb.status !== 0) process.exit(deployWeb.status ?? 1)

const WARMUP_PATHS = [
  '/health',
  '/login',
  '/__om_ssr_warmup',
  '/api/auth/roles?page=1&pageSize=1',
  '/api/entities/definitions?entityId=warmup',
  '/api/search/search/global?q=warmup',
]

await Promise.all(
  WARMUP_PATHS.map(async (warmupPath) => {
    const targetUrl = `${primaryWebEnv.APP_URL}${warmupPath}`
    try {
      const res = await fetch(targetUrl, {
        method: 'GET',
        headers: { 'x-om-warmup': '1' },
        signal: AbortSignal.timeout(15_000),
      })
      console.log(`[warmup] ${res.status} ${warmupPath}`)
      if (res.status >= 500) {
        throw new Error(`Warmup probe ${targetUrl} returned HTTP ${res.status}`)
      }
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('Warmup probe ')) {
        throw err
      }
      console.warn(
        `[warmup] non-fatal warning for ${warmupPath}:`,
        err instanceof Error ? err.message : String(err),
      )
    }
  }),
)
