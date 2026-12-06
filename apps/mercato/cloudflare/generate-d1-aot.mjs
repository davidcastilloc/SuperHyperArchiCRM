import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const APP_ROOT = path.resolve(__dirname, '..')
const REPO_ROOT = path.resolve(APP_ROOT, '../..')
const requireRepo = createRequire(path.join(REPO_ROOT, 'package.json'))
requireRepo('reflect-metadata')

function walkEntityFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === '__tests__' || entry.name === 'src') continue
      walkEntityFiles(full, out)
    } else if (entry.isFile() && entry.name === 'entities.js' && full.replace(/\\/g, '/').includes('/data/entities.js')) {
      out.push(full)
    }
  }
  return out
}

const { MetadataStorage, Utils } = await import(
  pathToFileURL(path.join(REPO_ROOT, 'node_modules/@mikro-orm/core/index.js')).href
)
const { createCloudflareD1MikroOrm, extractStaticEntityMetadataManifest } = await import(
  pathToFileURL(path.join(REPO_ROOT, 'packages/shared/dist/lib/db/d1.js')).href
)

const entitiesGenTs = path.join(APP_ROOT, '.mercato/generated/entities.generated.ts')
let entityFiles = []
if (fs.existsSync(entitiesGenTs)) {
  const requireApp = createRequire(path.join(APP_ROOT, 'package.json'))
  const src = fs.readFileSync(entitiesGenTs, 'utf8')
  for (const m of src.matchAll(/from\s+"([^"]+)"/g)) {
    const spec = m[1]
    const resolved = spec.startsWith('.')
      ? path.resolve(path.dirname(entitiesGenTs), spec)
      : requireApp.resolve(spec)
    entityFiles.push(resolved)
  }
} else {
  entityFiles = walkEntityFiles(path.join(REPO_ROOT, 'packages')).sort((a, b) => a.localeCompare(b))
}
const seenNames = new Set()
const entityClasses = []

for (const file of entityFiles) {
  const mod = await import(pathToFileURL(file).href)
  for (const val of Object.values(mod)) {
    if (
      typeof val === 'function' &&
      Object.prototype.hasOwnProperty.call(val, MetadataStorage.PATH_SYMBOL) &&
      !seenNames.has(val.name)
    ) {
      seenNames.add(val.name)
      entityClasses.push(val)
    }
  }
}

const captured = new Map()
const origCreateFunction = Utils.createFunction.bind(Utils)
Utils.createFunction = function interceptCreateFunction(context, code, cf, key) {
  if (key) {
    const normalized = key.replace(/_\d+(?=-|$)/, '')
    captured.set(normalized, { params: [...context.keys()], code })
  }
  return origCreateFunction(context, code, cf, key)
}

const dummyD1 = {
  prepare: () => ({
    bind() {
      return this
    },
    first: async () => null,
    all: async () => ({ results: [], success: true, meta: {} }),
    run: async () => ({ results: [], success: true, meta: {} }),
    raw: async () => [],
  }),
  batch: async () => [],
  exec: async () => ({ count: 0, duration: 0 }),
}

const orm = await createCloudflareD1MikroOrm({ d1: dummyD1, entities: entityClasses })
const comparator = orm.config.getComparator(orm.getMetadata())
const hydrator = orm.config.getHydrator(orm.getMetadata())

for (const meta of orm.getMetadata().getAll().values()) {
  comparator.getPkGetter(meta)
  comparator.getPkGetterConverted(meta)
  comparator.getPkSerializer(meta)
  comparator.getSnapshotGenerator(meta)
  comparator.getResultMapper(meta)
  comparator.getEntityComparator(meta.class)
  for (const type of ['full', 'reference']) {
    for (const norm of [false, true]) {
      hydrator.getEntityHydrator(meta, type, norm)
    }
  }
}
const staticMetadataManifest = extractStaticEntityMetadataManifest(orm)
await orm.close(true)

const entries = [`  __version: ${JSON.stringify(Utils.getORMVersion())},`]
for (const [key, { params, code }] of captured.entries()) {
  entries.push(`  ${JSON.stringify(key)}: function(${params.join(', ')}) {\n${code}\n  },`)
}

const outDir = path.join(APP_ROOT, '.mercato/generated')
fs.mkdirSync(outDir, { recursive: true })
const legacyTsPath = path.join(outDir, 'd1-compiled-functions.generated.ts')
if (fs.existsSync(legacyTsPath)) fs.unlinkSync(legacyTsPath)

const mjsPath = path.join(outDir, 'd1-compiled-functions.generated.mjs')
const dtsPath = path.join(outDir, 'd1-compiled-functions.generated.d.ts')
fs.writeFileSync(
  mjsPath,
  `// Auto-generated AOT MikroORM compiled functions for Cloudflare Workers (workerd — zero eval)\nexport const d1AllEntitiesCompiledFunctions = {\n${entries.join('\n')}\n}\n`,
  'utf8',
)
fs.writeFileSync(
  dtsPath,
  `export declare const d1AllEntitiesCompiledFunctions: Record<string, unknown>\n`,
  'utf8',
)
const metaMjsPath = path.join(outDir, 'd1-entity-metadata.generated.mjs')
const metaDtsPath = path.join(outDir, 'd1-entity-metadata.generated.d.ts')
fs.writeFileSync(
  metaMjsPath,
  `// Auto-generated static MikroORM entity metadata manifest for Cloudflare Workers (zero Reflect.getMetadata)\nexport const d1EntityMetadataManifest = ${JSON.stringify(staticMetadataManifest)}\n`,
  'utf8',
)
fs.writeFileSync(
  metaDtsPath,
  `import type { StaticEntityMetadataManifest } from '@open-mercato/shared/lib/db/d1'\nexport declare const d1EntityMetadataManifest: StaticEntityMetadataManifest\n`,
  'utf8',
)
console.log(
  `[d1-aot] Emitted ${captured.size} AOT functions and ${Object.keys(staticMetadataManifest).length} entity manifests across ${entityClasses.length} entities -> ${mjsPath}`,
)
