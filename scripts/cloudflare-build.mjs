import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const BUNDLE_CEILING_BYTES = 1024 * 1024;
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const spaHtmlPath = resolve(repoRoot, 'apps', 'web-spa', 'dist', 'index.html');
const wranglerOutDir = resolve(repoRoot, 'apps', 'node-worker', '.wrangler', 'dist');
const workerEntryPath = resolve(wranglerOutDir, 'index.js');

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

/** Measure gzip level-9 byte length and enforce the 1024 KiB invariant. */
function assertUnderGzipCeiling(filePath, label) {
  if (!existsSync(filePath)) {
    throw new Error(`Expected build artifact missing: ${label}`);
  }
  const gzipBytes = gzipSync(readFileSync(filePath), { level: 9 }).byteLength;
  const kib = (gzipBytes / 1024).toFixed(2);
  console.log(`[cloudflare:build] ${label}: ${kib} KiB gzip-9`);
  if (gzipBytes >= BUNDLE_CEILING_BYTES) {
    throw new Error(`${label} exceeded 1024 KiB gzip-9 ceiling (${gzipBytes} bytes)`);
  }
}

try {
  rmSync(wranglerOutDir, { recursive: true, force: true });
  runPnpm(['-r', 'typecheck']);
  runPnpm(['--filter', '@shac/web-spa', 'build']);
  runPnpm([
    '--filter',
    '@shac/node-worker',
    'exec',
    'wrangler',
    'deploy',
    '--dry-run',
    '--outdir',
    '.wrangler/dist',
  ]);
  assertUnderGzipCeiling(spaHtmlPath, 'apps/web-spa/dist/index.html');
  assertUnderGzipCeiling(workerEntryPath, 'apps/node-worker/.wrangler/dist/index.js');
} finally {
  rmSync(wranglerOutDir, { recursive: true, force: true });
}
