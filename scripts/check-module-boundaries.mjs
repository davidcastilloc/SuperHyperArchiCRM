import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const ALLOWED_MODULE_DEPS = { pos: new Set(['@shac/mod-catalog']) };
const IMPORT_RE = /(?:import|export)\s+(?:type\s+)?[^;'"\n]*?from\s+['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)|import\s+['"]([^'"]+)['"]/g;
const norm = (p) => p.replace(/\\/g, '/').replace(/^\.\//, '');
const isTarget = (p) => /\.(ts|tsx)$/.test(p) && (/^packages\/modules\/[^/]+\/src\//.test(p) || /^apps\/(?:web-spa|node-worker)\/src\//.test(p));

function walk(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', 'dist', '.wrangler', '.turbo', '.git'].includes(e.name)) continue;
    const full = join(dir, e.name);
    if (e.isDirectory()) walk(full, out);
    else if (isTarget(norm(full))) out.push(norm(full));
  }
  return out;
}

const targets = process.argv.length > 2
  ? process.argv.slice(2).map(norm).filter((f) => existsSync(f) && isTarget(f))
  : [...walk('packages/modules'), ...walk('apps/web-spa/src'), ...walk('apps/node-worker/src')];
const violations = [];

for (const file of targets) {
  const src = readFileSync(file, 'utf8');
  const modMatch = file.match(/^packages\/modules\/([^/]+)\/src\//);
  for (const m of src.matchAll(IMPORT_RE)) {
    const spec = m[1] || m[2] || m[3];
    const stmt = m[0];
    if (modMatch) {
      const selfMod = modMatch[1];
      const allowed = ALLOWED_MODULE_DEPS[selfMod];
      if (spec.startsWith('@shac/mod-') && spec !== `@shac/mod-${selfMod}` && !allowed?.has(spec)) {
        violations.push(`${file}: cross-module import forbidden -> ${spec}`);
      } else if (spec.startsWith('.')) {
        const targetRel = norm(resolve(dirname(file), spec)).replace(`${norm(process.cwd())}/`, '');
        const targetMod = targetRel.match(/^packages\/modules\/([^/]+)\//)?.[1];
        if (targetMod && targetMod !== selfMod && !allowed?.has(`@shac/mod-${targetMod}`)) {
          violations.push(`${file}: relative cross-module import forbidden -> ${spec}`);
        }
      }
    } else if (file.startsWith('apps/web-spa/src/')) {
      const isWorkerTypeOnly = /^import\s+type\b/.test(stmt.trim()) && (spec === '@shac/node-worker' || /public-types(\.ts|\.js)?$/.test(spec));
      if ((spec.includes('node-worker') || spec.startsWith('@shac/node-worker')) && !isWorkerTypeOnly) {
        violations.push(`${file}: SPA must not import node-worker internals -> ${spec}`);
      }
    } else if (file.startsWith('apps/node-worker/src/')) {
      if (spec.startsWith('@shac/ai-worker') || spec.includes('apps/ai-worker') || spec.startsWith('@shac/mod-ai-agents') || spec === 'agents' || spec.startsWith('agents/')) {
        violations.push(`${file}: node-worker must only talk to ai-worker via @shac/kernel RPC -> ${spec}`);
      }
    }
  }
}

if (violations.length > 0) {
  console.error('[module-boundaries] Boundary violations found:');
  for (const v of violations) console.error(`  - ${v}`);
  process.exit(1);
}
console.log(`[module-boundaries] PASS (${targets.length} files checked)`);
