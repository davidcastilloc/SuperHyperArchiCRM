import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const appDir = path.resolve(__dirname, '..')
const repoRoot = path.resolve(appDir, '..', '..')
const require = createRequire(import.meta.url)
const esbuild = require(path.join(repoRoot, 'node_modules', 'esbuild'))

process.chdir(appDir)

const { normalizeRuntimeSqlForD1, inlineExcessD1Parameters, hydrateD1ReaderRows } = await import(
  pathToFileURL(path.join(repoRoot, 'packages/shared/dist/lib/db/d1.js')).href
)
const { generateMarkdownFromOpenApi } = await import(
  pathToFileURL(path.join(repoRoot, 'packages/shared/dist/lib/openapi/index.js')).href
)
const { createWorkersAiBindingFetch } = await import(
  pathToFileURL(
    path.join(
      repoRoot,
      'packages/ai-assistant/dist/modules/ai_assistant/lib/llm-adapters/cloudflare-ai-gateway.js',
    ),
  ).href
)
const { compileConfig, getNormalizedOptions } = await import(
  pathToFileURL(
    path.join(
      repoRoot,
      'node_modules/@opennextjs/cloudflare/dist/cli/commands/utils/utils.js',
    ),
  ).href
)
const { bundleServer } = await import(
  pathToFileURL(
    path.join(repoRoot, 'node_modules/@opennextjs/cloudflare/dist/cli/build/bundle-server.js'),
  ).href
)

function extractReferencedChunkFiles(code) {
  const ids = new Set()
  for (const m of code.matchAll(/chunks\/([0-9A-Za-z._-]+)\.js/g)) {
    ids.add(`${m[1]}.js`)
  }
  for (const m of code.matchAll(/\.e\(\/\*[^*]*\*\/\s*(\d+)\)|\.e\((\d+)\)/g)) {
    const id = m[1] ?? m[2]
    ids.add(`${id}.js`)
  }
  for (const m of code.matchAll(/\.X\(\d+,\s*\[([0-9,\s]+)\]/g)) {
    for (const num of m[1].split(',')) {
      const t = num.trim()
      if (t) ids.add(`${t}.js`)
    }
  }
  return ids
}

function walkReachableChunks(serverDir, entryRelFiles, customRouteSource = new Map()) {
  const chunksDir = path.join(serverDir, 'chunks')
  const reachable = new Set()
  const queue = []
  for (const rel of entryRelFiles) {
    const full = path.join(serverDir, rel)
    if (!fs.existsSync(full) || !full.endsWith('.js')) continue
    const src = customRouteSource.get(rel) ?? fs.readFileSync(full, 'utf8')
    for (const c of extractReferencedChunkFiles(src)) {
      if (!reachable.has(c) && fs.existsSync(path.join(chunksDir, c))) {
        reachable.add(c)
        queue.push(c)
      }
    }
  }
  while (queue.length > 0) {
    const cur = queue.shift()
    const code = fs.readFileSync(path.join(chunksDir, cur), 'utf8')
    for (const c of extractReferencedChunkFiles(code)) {
      if (!reachable.has(c) && fs.existsSync(path.join(chunksDir, c))) {
        reachable.add(c)
        queue.push(c)
      }
    }
  }
  return reachable
}

function collectJsFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name)
    if (ent.isDirectory()) collectJsFiles(full, out)
    else if (ent.name.endsWith('.js') || ent.name.endsWith('.mjs')) out.push(full)
  }
  return out
}

function stripBase64ImagesToStaticAssets(handlerPath) {
  const assetsOutDir = path.join(appDir, '.open-next', 'assets', '_om-assets')
  fs.mkdirSync(assetsOutDir, { recursive: true })
  const originalCode = fs.readFileSync(handlerPath, 'utf8')
  // Guard workerd createRequire(...).resolve("pdfjs-dist/package.json") where .resolve is undefined
  const code = originalCode.replace(
    /([A-Za-z0-9_$]+)\.resolve\("pdfjs-dist\/package\.json"\)/g,
    '(typeof $1.resolve==="function"?$1.resolve("pdfjs-dist/package.json"):"/package.json")',
  )
  const extByMime = { png: 'png', jpeg: 'jpg', jpg: 'jpg', webp: 'webp', gif: 'gif', 'svg+xml': 'svg' }
  let count = 0
  const updated = code.replace(
    /data:image\/(png|jpeg|jpg|webp|gif|svg\+xml);base64,([A-Za-z0-9+/=]{1024,})/g,
    (_m, subtype, b64) => {
      const ext = extByMime[subtype] ?? 'bin'
      const buf = Buffer.from(b64, 'base64')
      const hash = crypto.createHash('sha1').update(buf).digest('hex').slice(0, 20)
      const fileName = `${hash}.${ext}`
      const outPath = path.join(assetsOutDir, fileName)
      if (!fs.existsSync(outPath)) fs.writeFileSync(outPath, buf)
      count += 1
      return `/_om-assets/${fileName}`
    },
  )
  if (updated !== originalCode) fs.writeFileSync(handlerPath, updated, 'utf8')
}

async function minifyHandlerPreservingNames(handlerPath) {
  await esbuild.build({
    entryPoints: [handlerPath],
    outfile: handlerPath,
    allowOverwrite: true,
    bundle: false,
    minify: true,
    keepNames: true,
    format: 'esm',
    target: 'es2022',
  })
}

function preserveAwilixDiMetadata(keepChunkSet) {
  const awilixResolversPath = path.join(openNextFnDir, 'node_modules/awilix/lib/resolvers.js')
  if (fs.existsSync(awilixResolversPath)) {
    const src = fs.readFileSync(awilixResolversPath, 'utf8')
    const patched = src.replace(
      /parseParameterList\)\(fn\.toString\(\)\)/g,
      'parseParameterList)(fn.__awilixSrc || fn.toString())',
    )
    if (patched !== src) fs.writeFileSync(awilixResolversPath, patched, 'utf8')
  }

  for (const f of collectJsFiles(fnChunksDir)) {
    if (!keepChunkSet.has(path.basename(f))) continue
    const src = fs.readFileSync(f, 'utf8')
    let patched = src
      .replace(
        /parseParameterList\(fn\.toString\(\)\)/g,
        'parseParameterList(fn.__awilixSrc || fn.toString())',
      )
      .replace(
        /parseParameterList\)\(fn\.toString\(\)\)/g,
        'parseParameterList)(fn.__awilixSrc || fn.toString())',
      )
    patched = patched.replace(
      /\blet\s+([A-Z][A-Za-z0-9_$]*)\s*=\s*class\s*\{/g,
      'let $1 = class $1 {',
    )
    patched = patched.replace(
      /\bclass\s+([A-Za-z0-9_$]*(?:Service|Engine|Resolver|Provider|Factory|Manager)(?:\s+extends\s+[A-Za-z0-9_$.]+)?)\s*\{\s*constructor\s*\(([A-Za-z0-9_$,\s]+)\)\s*\{/g,
      (_m, clsHeader, params) =>
        `class ${clsHeader} { static __awilixSrc = ${JSON.stringify(`class { constructor(${params.trim()}) {} }`)}; constructor(${params}) {`,
    )
    if (!patched.includes('D1_SAFE_BOUND_PARAM_BUDGET')) {
      patched = patched.replace(
        /function normalizeRuntimeSqlForD1\(sql\)\s*\{\s*return sql\.replace\([\s\S]*?\}\r?\n/,
        `const D1_SAFE_BOUND_PARAM_BUDGET = 80;\n${hydrateD1ReaderRows.toString()}\n${inlineExcessD1Parameters.toString()}\n${normalizeRuntimeSqlForD1.toString()}\n`,
      )
      patched = patched.replace(
        /pg_try_advisory_xact_lock\\s\*\\\(\\s\*hashtextextended/g,
        'pg_(?:try_)?advisory_xact_lock\\s*\\(\\s*hashtextextended',
      )
      patched = patched.replace(
        /const sql = normalizeRuntimeSqlForD1\(rawSql\);\s*const params = compiledQuery\.parameters\.map\(normalizeD1BindParam\);/g,
        'const { sql, params } = inlineExcessD1Parameters(normalizeRuntimeSqlForD1(rawSql), compiledQuery.parameters.map(normalizeD1BindParam));',
      )
      patched = patched.replace(
        /if \(isReaderSql\(sql\)\)\s*\{\s*const (res\d*) = await stmt\.all\(\);\s*return \{\s*rows: \1\.results \?\? \[\]\s*\};\s*\}/g,
        'if (isReaderSql(sql)) { const $1 = await stmt.all(); return { rows: hydrateD1ReaderRows(rawSql, $1.results ?? []) }; }',
      )
    }
    if (!patched.includes('WORKERS_AI_BINDING_API_KEY')) {
      patched = patched.replace(
        /function createCloudflareWorkersAiAdapter\(\)\s*\{[\s\S]*?\r?\n\}\s*\/\/# sourceMappingURL=cloudflare-ai-gateway\.js\.map/,
        () =>
          [
            'const WORKERS_AI_BINDING_API_KEY = "workers-ai-binding";',
            'const WORKERS_AI_INTERNAL_BASE_URL = "https://workers-ai.internal/v1";',
            createWorkersAiBindingFetch.toString(),
            'function createCloudflareWorkersAiAdapter() {',
            '  function getNativeAiBinding() {',
            '    const ai = (0,_open_mercato_cloudflare_runtime__WEBPACK_IMPORTED_MODULE_1__.To)()?.env?.AI;',
            '    return ai && typeof ai.run === "function" ? ai : null;',
            '  }',
            '  function resolveApiKey(env) {',
            '    const explicitToken = readFirstNonEmpty(env ?? process.env, WORKERS_AI_ENV_KEYS);',
            '    if (explicitToken !== null) return explicitToken;',
            '    return getNativeAiBinding() !== null ? WORKERS_AI_BINDING_API_KEY : null;',
            '  }',
            '  return {',
            '    id: "cloudflare-workers-ai",',
            '    name: "Cloudflare Workers AI",',
            '    envKeys: WORKERS_AI_ENV_KEYS,',
            '    defaultModel: CLOUDFLARE_WORKERS_AI_MODELS[0].id,',
            '    defaultModels: CLOUDFLARE_WORKERS_AI_MODELS,',
            '    supportsInputModeration: false,',
            '    usesVendorPrefixedModelIds: false,',
            '    isConfigured(env) {',
            '      if (getNativeAiBinding() !== null) return true;',
            '      return readFirstNonEmpty(env ?? process.env, WORKERS_AI_ENV_KEYS) !== null && buildCloudflareWorkersAiBaseUrl(env) !== void 0;',
            '    },',
            '    resolveApiKey,',
            '    getConfiguredEnvKey(env) {',
            '      const lookup = env ?? process.env;',
            '      for (const key of WORKERS_AI_ENV_KEYS) {',
            '        const value = lookup[key];',
            '        if (typeof value === "string" && value.trim().length > 0) return key;',
            '      }',
            '      return WORKERS_AI_ENV_KEYS[0];',
            '    },',
            '    createModel(options) {',
            '      const useNativeBinding = options.apiKey === WORKERS_AI_BINDING_API_KEY || (!options.apiKey && getNativeAiBinding() !== null);',
            '      if (useNativeBinding) {',
            '        const client = (0,_ai_sdk_openai__WEBPACK_IMPORTED_MODULE_0__.createOpenAI)({',
            '          apiKey: WORKERS_AI_BINDING_API_KEY,',
            '          baseURL: options.baseURL ?? WORKERS_AI_INTERNAL_BASE_URL,',
            '          fetch: createWorkersAiBindingFetch(getNativeAiBinding, options.modelId),',
            '        });',
            '        return client.chat(options.modelId);',
            '      }',
            '      const baseURL = options.baseURL ?? buildCloudflareWorkersAiBaseUrl();',
            '      const headers = buildCloudflareAiGatewayHeaders({ endUserIdentifier: options.endUserIdentifier });',
            '      const client = (0,_ai_sdk_openai__WEBPACK_IMPORTED_MODULE_0__.createOpenAI)({',
            '        apiKey: options.apiKey,',
            '        ...(baseURL ? { baseURL } : {}),',
            '        ...(Object.keys(headers).length > 0 ? { headers } : {}),',
            '      });',
            '      return client.chat(options.modelId);',
            '    },',
            '  };',
            '}',
            '//# sourceMappingURL=cloudflare-ai-gateway.js.map',
          ].join('\n'),
      )
    }
    if (patched !== src) fs.writeFileSync(f, patched, 'utf8')
  }
}

function filterApiCatchAllShards(routeCode, keepPredicate) {
  return routeCode.replace(
    /case\s+"([a-z0-9_]+)":\s*return\s+__webpack_require__\.e\([\s\S]*?\)\);/g,
    (full, shardKey) =>
      keepPredicate(shardKey)
        ? full
        : `case "${shardKey}": return Promise.resolve(EMPTY_SHARD);`,
  )
}

// Copy generated OpenAPI spec + pre-rendered Markdown to Static Assets so /api/docs/openapi & /api/docs/markdown cost 0 Worker script bytes
const openApiSrc = path.join(appDir, '.mercato', 'generated', 'openapi.generated.json')
if (fs.existsSync(openApiSrc)) {
  const assetsOutDir = path.join(appDir, '.open-next', 'assets', '_om-assets')
  fs.mkdirSync(assetsOutDir, { recursive: true })
  const prodOrigin = (process.env.APP_URL || 'https://crm.pc911itglobal.com').replace(/\/+$/, '')
  const parsedDoc = JSON.parse(fs.readFileSync(openApiSrc, 'utf8'))
  parsedDoc.servers = [{ url: prodOrigin, description: 'Cloudflare Workers Edge' }]
  fs.writeFileSync(path.join(assetsOutDir, 'openapi.json'), JSON.stringify(parsedDoc), 'utf8')
  const markdownDoc = generateMarkdownFromOpenApi(parsedDoc)
  fs.writeFileSync(path.join(assetsOutDir, 'openapi.md'), markdownDoc, 'utf8')
}

const openNextFnDir = path.join(appDir, '.open-next', 'server-functions', 'default')
const fnServerDir = path.join(openNextFnDir, 'apps', 'mercato', '.next', 'server')
const fnChunksDir = path.join(fnServerDir, 'chunks')
const fnAppDir = path.join(fnServerDir, 'app')
const generatedHandlerPath = path.join(openNextFnDir, 'apps', 'mercato', 'handler.mjs')
const splitOutDir = path.join(appDir, '.open-next', 'split')
fs.mkdirSync(splitOutDir, { recursive: true })

const appPathsManifest = JSON.parse(
  fs.readFileSync(path.join(fnServerDir, 'app-paths-manifest.json'), 'utf8'),
)
const allRouteFiles = [...new Set(Object.values(appPathsManifest))]
const ssrRouteFiles = [
  ...allRouteFiles.filter((r) => !r.startsWith('app/api/')),
  'instrumentation.js',
]
const apiCoreRouteFiles = [
  ...allRouteFiles.filter((r) => r.startsWith('app/api/') && !r.startsWith('app/api/docs/')),
  'instrumentation.js',
]
const apiShardOnlyRouteFiles = ['app/api/[...slug]/route.js', 'instrumentation.js']

const catchAllRel = 'app/api/[...slug]/route.js'
const origCatchAllCode = fs.readFileSync(path.join(fnServerDir, catchAllRel), 'utf8')
const coreCatchAllCode = filterApiCatchAllShards(
  origCatchAllCode,
  (k) => k < 'customers',
)
const opsCatchAllCode = filterApiCatchAllShards(
  origCatchAllCode,
  (k) => k >= 'customers' && k < 'onboarding',
)
const extCatchAllCode = filterApiCatchAllShards(origCatchAllCode, (k) => k >= 'onboarding')

const ssrChunks = walkReachableChunks(fnServerDir, ssrRouteFiles)
const apiCoreChunks = walkReachableChunks(
  fnServerDir,
  apiCoreRouteFiles,
  new Map([[catchAllRel, coreCatchAllCode]]),
)
const apiOpsChunks = walkReachableChunks(
  fnServerDir,
  apiShardOnlyRouteFiles,
  new Map([[catchAllRel, opsCatchAllCode]]),
)
const apiExtChunks = walkReachableChunks(
  fnServerDir,
  apiShardOnlyRouteFiles,
  new Map([[catchAllRel, extCatchAllCode]]),
)
console.log(
  `[split] Chunks -> SSR: ${ssrChunks.size}, API-Core: ${apiCoreChunks.size}, API-Ops: ${apiOpsChunks.size}, API-Ext: ${apiExtChunks.size}`,
)

const backup = new Map()
for (const file of [...collectJsFiles(fnChunksDir), ...collectJsFiles(fnAppDir)]) {
  backup.set(file, fs.readFileSync(file))
}

const commonSdkShims = [
  ['node_modules/pdfjs-dist/legacy/build/pdf.mjs', 'export const getDocument = () => { throw new Error("pdfjs disabled on Workers"); }; export const GlobalWorkerOptions = {}; export default {};'],
  ['node_modules/ai-sdk-ollama/dist/index.mjs', 'export const createOllama = () => () => { throw new Error("Ollama disabled"); }; export const ollama = createOllama();'],
  ['node_modules/ai-sdk-ollama/dist/index.js', 'export const createOllama = () => () => { throw new Error("Ollama disabled"); }; export const ollama = createOllama();'],
  ['node_modules/@ai-sdk/amazon-bedrock/dist/index.mjs', 'export const createAmazonBedrock = () => () => { throw new Error("Bedrock disabled"); }; export const bedrock = createAmazonBedrock();'],
  ['node_modules/@ai-sdk/amazon-bedrock/dist/index.js', 'export const createAmazonBedrock = () => () => { throw new Error("Bedrock disabled"); }; export const bedrock = createAmazonBedrock();'],
  ['node_modules/@ai-sdk/azure/dist/index.mjs', 'export const createAzure = () => () => { throw new Error("Azure disabled"); }; export const azure = createAzure();'],
  ['node_modules/@ai-sdk/azure/dist/index.js', 'export const createAzure = () => () => { throw new Error("Azure disabled"); }; export const azure = createAzure();'],
  ['node_modules/@ai-sdk/google/dist/index.mjs', 'export const createGoogleGenerativeAI = () => () => { throw new Error("Google provider disabled"); }; export const google = createGoogleGenerativeAI();'],
  ['node_modules/@ai-sdk/google/dist/index.js', 'export const createGoogleGenerativeAI = () => () => { throw new Error("Google provider disabled"); }; export const google = createGoogleGenerativeAI();'],
  ['node_modules/@ai-sdk/mistral/dist/index.mjs', 'export const createMistral = () => () => { throw new Error("Mistral disabled"); }; export const mistral = createMistral();'],
  ['node_modules/@ai-sdk/mistral/dist/index.js', 'export const createMistral = () => () => { throw new Error("Mistral disabled"); }; export const mistral = createMistral();'],
  ['node_modules/@ai-sdk/cohere/dist/index.mjs', 'export const createCohere = () => () => { throw new Error("Cohere disabled"); }; export const cohere = createCohere();'],
  ['node_modules/@ai-sdk/cohere/dist/index.js', 'export const createCohere = () => () => { throw new Error("Cohere disabled"); }; export const cohere = createCohere();'],
  ['node_modules/@opentelemetry/configuration/build/src/generated/validator.js', 'exports.validate = () => true;'],
  ['node_modules/@opentelemetry/sdk-node/build/src/index.js', 'module.exports = { NodeSDK: class { start() {} async shutdown() {} } };'],
  ['node_modules/@opentelemetry/exporter-prometheus/build/src/index.js', 'module.exports = { PrometheusExporter: class {} };'],
  ['node_modules/@opentelemetry/exporter-metrics-otlp-http/build/src/index.js', 'module.exports = { OTLPMetricExporter: class {} };'],
  ['node_modules/@opentelemetry/exporter-metrics-otlp-http/build/esm/index.js', 'export class OTLPMetricExporter {}'],
  ['node_modules/@opentelemetry/exporter-metrics-otlp-http/build/esnext/index.js', 'export class OTLPMetricExporter {}'],
  ['node_modules/@opentelemetry/exporter-logs-otlp-http/build/src/index.js', 'module.exports = { OTLPLogExporter: class {} };'],
  ['node_modules/@opentelemetry/exporter-logs-otlp-http/build/esm/index.js', 'export class OTLPLogExporter {}'],
  ['node_modules/@opentelemetry/exporter-logs-otlp-http/build/esnext/index.js', 'export class OTLPLogExporter {}'],
  ['node_modules/@opentelemetry/exporter-trace-otlp-http/build/src/index.js', 'module.exports = { OTLPTraceExporter: class {} };'],
  ['node_modules/@opentelemetry/exporter-trace-otlp-http/build/esm/index.js', 'export class OTLPTraceExporter {}'],
  ['node_modules/@opentelemetry/exporter-trace-otlp-http/build/esnext/index.js', 'export class OTLPTraceExporter {}'],
  ['node_modules/@grpc/grpc-js/build/src/index.js', 'module.exports = { credentials: { createSsl: () => ({}), createInsecure: () => ({}) }, Metadata: class {}, status: {} };'],
  ['node_modules/bullmq/dist/esm/index.js', 'export class Queue {} export class Worker {} export class QueueEvents {} export class FlowProducer {}'],
  ['node_modules/bullmq/dist/cjs/index.js', 'module.exports = { Queue: class {}, Worker: class {}, QueueEvents: class {}, FlowProducer: class {} };'],
  ['node_modules/ioredis/built/index.js', 'class Redis { constructor() {} on() { return this; } quit() {} disconnect() {} } Redis.Cluster = Redis; module.exports = Redis; module.exports.default = Redis; module.exports.Redis = Redis;'],
  ['node_modules/@aws-sdk/client-sesv2/dist-cjs/index.js', 'module.exports = { SESv2Client: class {}, SendEmailCommand: class {} };'],
  ['node_modules/@aws-sdk/client-sesv2/dist-es/index.js', 'export class SESv2Client {} export class SendEmailCommand {}'],
  ['node_modules/@aws-sdk/client-s3/dist-cjs/index.js', 'module.exports = { S3Client: class {}, PutObjectCommand: class {}, GetObjectCommand: class {}, DeleteObjectCommand: class {}, HeadObjectCommand: class {} };'],
  ['node_modules/@aws-sdk/client-s3/dist-es/index.js', 'export class S3Client {} export class PutObjectCommand {} export class GetObjectCommand {} export class DeleteObjectCommand {} export class HeadObjectCommand {}'],
  ['node_modules/iconv-lite/encodings/tables/gb18030-ranges.json', '{"u":[],"b":[]}'],
  ['node_modules/iconv-lite/encodings/tables/cp936.json', '[]'],
  ['node_modules/iconv-lite/encodings/tables/big5-added.json', '{}'],
  ['node_modules/iconv-lite/encodings/tables/eucjp.json', '[]'],
  ['node_modules/iconv-lite/encodings/tables/shiftjis.json', '[]'],
  ['node_modules/iconv-lite/encodings/tables/cp949.json', '[]'],
  ['node_modules/iconv-lite/encodings/tables/cp950.json', '[]'],
  ['node_modules/next/dist/compiled/next-server/pages.runtime.prod.js', 'module.exports = {};'],
  ['node_modules/next/dist/compiled/next-server/pages-turbo.runtime.prod.js', 'module.exports = {};'],
]

const apiOnlyShims = [
  ['node_modules/next/dist/compiled/next-server/app-page-experimental.runtime.prod.js', 'module.exports = {};'],
  ['node_modules/next/dist/compiled/next-server/app-page-turbo.runtime.prod.js', 'module.exports = {};'],
  ['node_modules/next/dist/compiled/next-server/app-page-turbo-experimental.runtime.prod.js', 'module.exports = {};'],
  ['node_modules/react-dom/cjs/react-dom-server-legacy.browser.production.js', 'module.exports = {};'],
  ['node_modules/react-dom/cjs/react-dom-server.node.production.js', 'module.exports = {};'],
]

for (const baseDir of [openNextFnDir, repoRoot]) {
  const zodLocalesDir = path.join(baseDir, 'node_modules', 'zod', 'v4', 'locales')
  if (fs.existsSync(zodLocalesDir)) {
    for (const f of fs.readdirSync(zodLocalesDir)) {
      if ((f.endsWith('.js') || f.endsWith('.cjs')) && !['en.js', 'en.cjs', 'es.js', 'es.cjs', 'index.js', 'index.cjs'].includes(f)) {
        const full = path.join(zodLocalesDir, f)
        backup.set(full, fs.readFileSync(full))
      }
    }
  }
}

for (const [rel] of [...commonSdkShims, ...apiOnlyShims, ['node_modules/awilix/lib/resolvers.js', '']]) {
  const full = path.join(openNextFnDir, rel)
  if (fs.existsSync(full)) backup.set(full, fs.readFileSync(full))
}

function restoreServerFiles() {
  for (const [file, buf] of backup.entries()) {
    fs.writeFileSync(file, buf)
  }
}

function applySdkShims(extraShims = []) {
  for (const [rel, stub] of [...commonSdkShims, ...extraShims]) {
    const full = path.join(openNextFnDir, rel)
    if (fs.existsSync(full)) fs.writeFileSync(full, stub, 'utf8')
  }
  for (const baseDir of [openNextFnDir, repoRoot]) {
    const zodLocalesDir = path.join(baseDir, 'node_modules', 'zod', 'v4', 'locales')
    if (fs.existsSync(zodLocalesDir)) {
      for (const f of fs.readdirSync(zodLocalesDir)) {
        if ((f.endsWith('.js') || f.endsWith('.cjs')) && !['en.js', 'en.cjs', 'es.js', 'es.cjs', 'index.js', 'index.cjs'].includes(f)) {
          const full = path.join(zodLocalesDir, f)
          fs.writeFileSync(
            full,
            f.endsWith('.cjs')
              ? 'module.exports = () => ({ localeError: () => "Invalid input" });\n'
              : 'export default () => ({ localeError: () => "Invalid input" });\n',
            'utf8',
          )
        }
      }
    }
  }
}

const { config, buildDir } = await compileConfig(undefined)
const options = getNormalizedOptions(config, buildDir)
options.minify = false

async function buildSlice(outName, keepChunkSet, extraShims, customizeFn) {
  restoreServerFiles()
  applySdkShims(extraShims)
  for (const f of collectJsFiles(fnChunksDir)) {
    if (!keepChunkSet.has(path.basename(f))) {
      fs.writeFileSync(f, 'module.exports = { id: 0, ids: [], modules: {} };\n', 'utf8')
    }
  }
  preserveAwilixDiMetadata(keepChunkSet)
  customizeFn()
  await bundleServer(options, { minify: false, sourceDir: appDir })
  stripBase64ImagesToStaticAssets(generatedHandlerPath)
  await minifyHandlerPreservingNames(generatedHandlerPath)
  fs.copyFileSync(generatedHandlerPath, path.join(splitOutDir, outName))
}

function stubSpanishUiDictChunksOnApiOnly() {
  for (const f of collectJsFiles(fnChunksDir)) {
    const code = fs.readFileSync(f, 'utf8')
    if (code.length > 500_000 && code.includes('JSON.parse(') && (code.includes('"Paneles"') || code.includes('"Clientes"') || code.includes('"Configuración"'))) {
      fs.writeFileSync(f, 'module.exports = { id: 0, ids: [], modules: {} };\n', 'utf8')
    }
  }
}

try {
  // 1. SSR slice (keeps full EN + ES UI dictionaries!)
  await buildSlice('ssr-handler.mjs', ssrChunks, [], () => {
    for (const f of collectJsFiles(path.join(fnAppDir, 'api'))) {
      if (!f.endsWith('_client-reference-manifest.js')) {
        fs.writeFileSync(f, 'module.exports = {};\n', 'utf8')
      }
    }
  })

  // 2. API-Core slice (a..c + auth/login + healthz + dev-runtime)
  await buildSlice('api-handler.mjs', apiCoreChunks, apiOnlyShims, () => {
    stubSpanishUiDictChunksOnApiOnly()
    for (const rel of allRouteFiles) {
      if (rel.startsWith('app/api/') && !rel.startsWith('app/api/docs/')) continue
      const full = path.join(fnServerDir, rel)
      if (fs.existsSync(full)) fs.writeFileSync(full, 'module.exports = {};\n', 'utf8')
    }
    fs.writeFileSync(path.join(fnServerDir, catchAllRel), coreCatchAllCode, 'utf8')
  })

  // 3. API-Ops slice (d..m)
  await buildSlice('api-ops-handler.mjs', apiOpsChunks, apiOnlyShims, () => {
    stubSpanishUiDictChunksOnApiOnly()
    for (const rel of allRouteFiles) {
      if (rel === catchAllRel) continue
      const full = path.join(fnServerDir, rel)
      if (fs.existsSync(full)) fs.writeFileSync(full, 'module.exports = {};\n', 'utf8')
    }
    fs.writeFileSync(path.join(fnServerDir, catchAllRel), opsCatchAllCode, 'utf8')
  })

  // 4. API-Ext slice (n..z)
  await buildSlice('api-ext-handler.mjs', apiExtChunks, apiOnlyShims, () => {
    stubSpanishUiDictChunksOnApiOnly()
    for (const rel of allRouteFiles) {
      if (rel === catchAllRel) continue
      const full = path.join(fnServerDir, rel)
      if (fs.existsSync(full)) fs.writeFileSync(full, 'module.exports = {};\n', 'utf8')
    }
    fs.writeFileSync(path.join(fnServerDir, catchAllRel), extCatchAllCode, 'utf8')
  })
} finally {
  restoreServerFiles()
}

for (const [name, entry] of [
  ['mercato-web (Gateway)', path.join(__dirname, 'entry.ts')],
  ['mercato-ssr (Pages)', path.join(__dirname, 'ssr-entry.ts')],
  ['mercato-api (a..cu)', path.join(__dirname, 'api-entry.ts')],
  ['mercato-api-ops (customers..n)', path.join(__dirname, 'api-ops-entry.ts')],
  ['mercato-api-ext (o..z)', path.join(__dirname, 'api-ext-entry.ts')],
]) {
  const probe = esbuild.buildSync({
    entryPoints: [entry],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
    minify: true,
    keepNames: true,
    external: ['cloudflare:*', '*.wasm', '*.bin'],
  })
  const raw = probe.outputFiles[0].contents
  const gz = zlib.gzipSync(raw, { level: 9 })
  console.log(
    `[split] ${name.padEnd(23)} -> ${(raw.length / 1048576).toFixed(2)} MiB raw / ${(gz.length / 1048576).toFixed(2)} MiB gzip`,
  )
}
