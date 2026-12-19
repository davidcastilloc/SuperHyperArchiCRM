#!/usr/bin/env node
/**
 * Local Wrangler Dev Launcher for `shac-node-worker`.
 * Generates `apps/node-worker/.wrangler/dev.jsonc` (gitignored) stripping legacy `v2` DO migrations
 * that were transferred to `shac-ai-worker`, so Miniflare boots cleanly on localhost:8787.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const workerDir = resolve(repoRoot, 'apps', 'node-worker');
const srcConfig = JSON.parse(readFileSync(resolve(workerDir, 'wrangler.jsonc'), 'utf8'));

const localConfig = {
  ...srcConfig,
  main: '../src/index.ts',
  assets: {
    ...srcConfig.assets,
    directory: '../../web-spa/dist',
  },
  d1_databases: (srcConfig.d1_databases || []).map((db) => ({
    ...db,
    migrations_dir: '../../../packages/db-d1/migrations',
  })),
  migrations: (srcConfig.migrations || []).filter((m) => m.tag === 'v1'),
};

const outDir = resolve(workerDir, '.wrangler');
mkdirSync(outDir, { recursive: true });
const outConfigPath = resolve(outDir, 'dev.jsonc');
writeFileSync(outConfigPath, JSON.stringify(localConfig, null, 2), 'utf8');

const child = spawn(
  'pnpm',
  ['--filter', '@shac/node-worker', 'exec', 'wrangler', 'dev', '-c', '.wrangler/dev.jsonc', '--persist-to', '.wrangler/state', '--port', '8787'],
  { cwd: repoRoot, stdio: 'inherit', shell: process.platform === 'win32' },
);

child.on('exit', (code) => process.exit(code ?? 0));
