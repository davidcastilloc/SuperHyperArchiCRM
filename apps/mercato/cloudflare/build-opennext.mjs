import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const appDir = path.resolve(__dirname, '..')
const repoRoot = path.resolve(appDir, '..', '..')
const require = createRequire(import.meta.url)
const skipNextBuild = process.argv.includes('--skipNextBuild')
const onlyPostProcess = process.argv.includes('--onlyPostProcess')

function runChecked(cmd, args, extraEnv = {}) {
  const res = spawnSync(cmd, args, {
    cwd: appDir,
    stdio: 'inherit',
    env: {
      ...process.env,
      ...extraEnv,
    },
  })
  if (res.status !== 0) {
    throw new Error(`Command failed with exit code ${res.status ?? 1}: ${cmd} ${args.join(' ')}`)
  }
}

async function inlineStrayExternalMjsInMiddleware(esbuild) {
  const middlewareHandler = path.join(appDir, '.open-next', 'middleware', 'handler.mjs')
  const metaPath = `${middlewareHandler}.meta.json`
  if (!fs.existsSync(middlewareHandler) || !fs.existsSync(metaPath)) {
    return
  }

  const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'))
  const resolutionMap = new Map()
  for (const [inputPath, info] of Object.entries(meta.inputs ?? {})) {
    const absImporterDir = path.dirname(path.resolve(appDir, inputPath))
    for (const imp of info.imports ?? []) {
      if (
        imp.external &&
        typeof imp.path === 'string' &&
        imp.path.endsWith('.mjs') &&
        imp.path !== './open-next.config.mjs'
      ) {
        const candidate = path.resolve(absImporterDir, imp.path)
        if (fs.existsSync(candidate)) {
          resolutionMap.set(imp.path, candidate)
        }
      }
    }
  }

  console.log(
    `[cloudflare-build] Optimizing .open-next/middleware/handler.mjs (${resolutionMap.size} external .mjs resolved)...`,
  )
  await esbuild.build({
    entryPoints: [middlewareHandler],
    outfile: middlewareHandler,
    allowOverwrite: true,
    bundle: true,
    minify: true,
    keepNames: true,
    format: 'esm',
    target: 'es2022',
    platform: 'node',
    external: ['cloudflare:*', './open-next.config.mjs', '*.wasm', '*.bin'],
    plugins: [
      {
        name: 'resolve-stray-external-mjs',
        setup(build) {
          build.onResolve({ filter: /\.mjs$/ }, (args) => {
            if (args.path === './open-next.config.mjs') {
              return { path: args.path, external: true }
            }
            const mapped = resolutionMap.get(args.path)
            if (mapped && args.importer === middlewareHandler) {
              return { path: mapped }
            }
            return undefined
          })
        },
      },
    ],
  })
}

function extractInlineBase64AssetsToStaticAssets() {
  const serverHandler = path.join(
    appDir,
    '.open-next',
    'server-functions',
    'default',
    'apps',
    'mercato',
    'handler.mjs',
  )
  const assetsOutDir = path.join(appDir, '.open-next', 'assets', '_om-assets')
  if (!fs.existsSync(serverHandler)) return

  fs.mkdirSync(assetsOutDir, { recursive: true })
  const code = fs.readFileSync(serverHandler, 'utf8')
  const extByMime = {
    png: 'png',
    jpeg: 'jpg',
    jpg: 'jpg',
    webp: 'webp',
    gif: 'gif',
    'svg+xml': 'svg',
  }

  let extractedCount = 0
  let savedBytes = 0
  const updated = code.replace(
    /data:image\/(png|jpeg|jpg|webp|gif|svg\+xml);base64,([A-Za-z0-9+/=]{1024,})/g,
    (fullMatch, subtype, b64) => {
      const ext = extByMime[subtype] ?? 'bin'
      const buf = Buffer.from(b64, 'base64')
      const hash = crypto.createHash('sha1').update(buf).digest('hex').slice(0, 20)
      const fileName = `${hash}.${ext}`
      const outPath = path.join(assetsOutDir, fileName)
      if (!fs.existsSync(outPath)) {
        fs.writeFileSync(outPath, buf)
      }
      extractedCount += 1
      savedBytes += fullMatch.length - `/_om-assets/${fileName}`.length
      return `/_om-assets/${fileName}`
    },
  )

  if (extractedCount > 0) {
    fs.writeFileSync(serverHandler, updated, 'utf8')
    console.log(
      `[cloudflare-build] Externalized ${extractedCount} inline base64 image(s) (${(savedBytes / 1048576).toFixed(2)} MB) to .open-next/assets/_om-assets/`,
    )
  }
}

async function minifyBundlesPreservingEntityNames(esbuild) {
  const targets = [
    path.join(appDir, '.open-next', 'server-functions', 'default', 'apps', 'mercato', 'handler.mjs'),
    path.join(appDir, '.mercato', 'generated', 'd1-compiled-functions.generated.mjs'),
  ]
  for (const target of targets) {
    if (!fs.existsSync(target)) continue
    const before = fs.statSync(target).size
    await esbuild.build({
      entryPoints: [target],
      outfile: target,
      allowOverwrite: true,
      bundle: false,
      minify: true,
      keepNames: true,
      format: 'esm',
      target: 'es2022',
    })
    const after = fs.statSync(target).size
    console.log(
      `[cloudflare-build] Minified ${path.basename(target)} (keepNames): ${(before / 1048576).toFixed(2)} MB -> ${(after / 1048576).toFixed(2)} MB`,
    )
  }
}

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

function pruneUnreachableServerChunks() {
  const serverDir = path.join(appDir, '.next', 'server')
  const chunksDir = path.join(serverDir, 'chunks')
  if (!fs.existsSync(chunksDir)) return

  const entries = ['instrumentation.js', 'middleware.js']
  for (const manifestName of ['app-paths-manifest.json', 'pages-manifest.json']) {
    const mp = path.join(serverDir, manifestName)
    if (fs.existsSync(mp)) {
      entries.push(...Object.values(JSON.parse(fs.readFileSync(mp, 'utf8'))))
    }
  }

  const reachable = new Set()
  const queue = []
  for (const rel of new Set(entries)) {
    const full = path.join(serverDir, rel)
    if (!fs.existsSync(full) || !full.endsWith('.js')) continue
    for (const c of extractReferencedChunkFiles(fs.readFileSync(full, 'utf8'))) {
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

  let removed = 0
  for (const dir of [
    chunksDir,
    path.join(appDir, '.next', 'standalone', 'apps', 'mercato', '.next', 'server', 'chunks'),
  ]) {
    if (!fs.existsSync(dir)) continue
    for (const f of fs.readdirSync(dir)) {
      if (f.endsWith('.js') && !reachable.has(f)) {
        fs.unlinkSync(path.join(dir, f))
        if (dir === chunksDir) removed += 1
      }
    }
  }

  function cleanNftFiles(dir) {
    if (!fs.existsSync(dir)) return
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name)
      if (ent.isDirectory()) cleanNftFiles(full)
      else if (ent.name.endsWith('.nft.json')) {
        const data = JSON.parse(fs.readFileSync(full, 'utf8'))
        const absChunks = path.resolve(chunksDir)
        const standaloneAbsChunks = path.resolve(
          appDir,
          '.next/standalone/apps/mercato/.next/server/chunks',
        )
        const nextFiles = (data.files ?? []).filter((relPath) => {
          const target = path.resolve(path.dirname(full), relPath)
          if (
            (target.startsWith(absChunks + path.sep) ||
              target.startsWith(standaloneAbsChunks + path.sep)) &&
            target.endsWith('.js')
          ) {
            return reachable.has(path.basename(target))
          }
          return true
        })
        if (nextFiles.length !== (data.files ?? []).length) {
          data.files = nextFiles
          fs.writeFileSync(full, JSON.stringify(data), 'utf8')
        }
      }
    }
  }

  cleanNftFiles(serverDir)
  cleanNftFiles(path.join(appDir, '.next', 'standalone', 'apps', 'mercato', '.next', 'server'))
  console.log(
    `[cloudflare-build] Pruned ${removed} unreachable server chunk(s); kept ${reachable.size} reachable chunk(s)`,
  )
}

const esbuild = require(path.join(repoRoot, 'node_modules', 'esbuild'))

if (!onlyPostProcess) {
  if (!skipNextBuild) {
    const modulesTsPath = path.join(appDir, 'src', 'modules.ts')
    const crmProfilePath = path.join(__dirname, 'modules.cloudflare-crm.ts')
    const originalModulesTs = fs.readFileSync(modulesTsPath, 'utf8')
    try {
      console.log('[cloudflare-build] Applying Cloudflare AI CRM module profile & generating registries...')
      fs.writeFileSync(modulesTsPath, fs.readFileSync(crmProfilePath, 'utf8'), 'utf8')
      runChecked(process.execPath, [path.join(appDir, 'scripts', 'mercato-cli.mjs'), 'generate'])
      runChecked(process.execPath, [path.join(__dirname, 'generate-d1-aot.mjs')])

      console.log('[cloudflare-build] Running Next.js standalone Webpack build...')
      fs.rmSync(path.join(appDir, '.next', 'standalone'), { recursive: true, force: true })
      fs.rmSync(path.join(appDir, '.next', 'server'), { recursive: true, force: true })
      runChecked(process.execPath, [path.join(appDir, 'scripts', 'build-next.mjs'), '--webpack'], {
        OPEN_NEXT_CLOUDFLARE: '1',
        NODE_ENV: 'production',
      })
      pruneUnreachableServerChunks()
    } finally {
      fs.writeFileSync(modulesTsPath, originalModulesTs, 'utf8')
    }
  }

  const preloadUrl = pathToFileURL(path.join(__dirname, 'fs-limit-preload.mjs')).href
  const openNextCli = path.join(
    repoRoot,
    'node_modules',
    '@opennextjs',
    'cloudflare',
    'dist',
    'cli',
    'index.js',
  )

  console.log('[cloudflare-build] Bundling OpenNext Cloudflare Worker (--minify)...')
  runChecked(
    process.execPath,
    ['--import', preloadUrl, openNextCli, 'build', '--skipNextBuild', '--minify'],
    {
      OPEN_NEXT_CLOUDFLARE: '1',
    },
  )
}

await inlineStrayExternalMjsInMiddleware(esbuild)
extractInlineBase64AssetsToStaticAssets()
await minifyBundlesPreservingEntityNames(esbuild)

const probe = esbuild.buildSync({
  entryPoints: [path.join(__dirname, 'entry.ts')],
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node',
  minify: true,
  keepNames: true,
  external: ['cloudflare:*', '*.wasm', '*.bin'],
})
const rawBytes = probe.outputFiles[0].contents.length
const gzBytes = zlib.gzipSync(probe.outputFiles[0].contents, { level: 9 }).length
console.log(
  `[cloudflare-build] Final Worker size: ${(rawBytes / 1048576).toFixed(2)} MiB raw / ${(gzBytes / 1048576).toFixed(2)} MiB gzip`,
)
console.log('[cloudflare-build] OpenNext bundle ready in .open-next/')
