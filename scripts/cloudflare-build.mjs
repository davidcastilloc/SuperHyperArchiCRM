import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const spaHtmlPath = resolve(repoRoot, 'apps', 'web-spa', 'dist', 'index.html');
const aiOutDir = resolve(repoRoot, 'apps', 'ai-worker', '.wrangler', 'dist');
const nodeOutDir = resolve(repoRoot, 'apps', 'node-worker', '.wrangler', 'dist');

/** Run a pnpm command synchronously in the repository root. */
function runPnpm(args) {
  const result = spawnSync('pnpm', args, {
    cwd: repoRoot,
    stdio: ['ignore', 'inherit', 'inherit'],
    shell: process.platform === 'win32',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`Command failed (${result.status}): pnpm ${args.join(' ')}`);
  }
}

/** Measure gzip level-9 byte length and enforce the worker/asset ceiling. */
function assertUnderGzipCeiling(filePath, label, maxKiB) {
  if (!existsSync(filePath)) {
    throw new Error(`Expected build artifact missing: ${label}`);
  }
  const gzipBytes = gzipSync(readFileSync(filePath), { level: 9 }).byteLength;
  const kib = (gzipBytes / 1024).toFixed(2);
  console.log(`[cloudflare:build] ${label}: ${kib} KiB gzip-9 (limit ${maxKiB} KiB)`);
  if (gzipBytes >= maxKiB * 1024) {
    throw new Error(`${label} exceeded ${maxKiB} KiB gzip-9 ceiling (${gzipBytes} bytes)`);
  }
}

try {
  rmSync(aiOutDir, { recursive: true, force: true });
  rmSync(nodeOutDir, { recursive: true, force: true });
  runPnpm(['turbo', 'run', 'typecheck']);
  runPnpm(['--filter', '@shac/web-spa', 'build']);
  runPnpm(['--filter', '@shac/ai-worker', 'exec', 'wrangler', 'deploy', '--dry-run', '--outdir', '.wrangler/dist']);
  runPnpm(['--filter', '@shac/node-worker', 'exec', 'wrangler', 'deploy', '--dry-run', '--outdir', '.wrangler/dist']);
  assertUnderGzipCeiling(spaHtmlPath, 'apps/web-spa/dist/index.html', 1024);
  assertUnderGzipCeiling(resolve(aiOutDir, 'index.js'), 'apps/ai-worker/.wrangler/dist/index.js', 256);
  assertUnderGzipCeiling(resolve(nodeOutDir, 'index.js'), 'apps/node-worker/.wrangler/dist/index.js', 512);
} finally {
  rmSync(aiOutDir, { recursive: true, force: true });
  rmSync(nodeOutDir, { recursive: true, force: true });
}
