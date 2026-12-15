import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const MAX_LOC = 320;
const DOCUMENTED_EXCEPTIONS = new Set([]);
const norm = (p) => p.replace(/\\/g, '/').replace(/^\.\//, '');
const isCheckedSource = (p) => {
  const n = norm(p);
  if (!/\.(ts|tsx)$/.test(n) || n.endsWith('.d.ts')) return false;
  if (n.includes('/test/') || n.includes('/__tests__/')) return false;
  return /^(packages|apps|editions)\/(.+\/)?src\//.test(n);
};

function collectFiles(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', 'dist', '.wrangler', '.turbo', '.git'].includes(entry.name)) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) collectFiles(full, out);
    else if (isCheckedSource(full)) out.push(norm(full));
  }
  return out;
}

const cliArgs = process.argv.slice(2).map(norm).filter((f) => existsSync(f) && isCheckedSource(f));
const targets = process.argv.length > 2 ? cliArgs : ['packages', 'apps', 'editions'].flatMap((r) => collectFiles(r));
const violations = [];

for (const file of targets) {
  if (DOCUMENTED_EXCEPTIONS.has(file)) continue;
  const lines = readFileSync(file, 'utf8').split(/\r?\n/).length;
  if (lines > MAX_LOC) violations.push({ file, lines });
}

if (violations.length > 0) {
  console.error(`[loc-ratchet] Files exceeding ${MAX_LOC} LOC limit:`);
  for (const v of violations) console.error(`  - ${v.file}: ${v.lines} lines`);
  process.exit(1);
}
console.log(`[loc-ratchet] PASS (${targets.length} files <= ${MAX_LOC} LOC)`);
