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
const nodeWorkerDir = resolve(repoRoot, 'apps', 'node-worker');
const aiWorkerDir = resolve(repoRoot, 'apps', 'ai-worker');

const nodeSrcConfig = JSON.parse(readFileSync(resolve(nodeWorkerDir, 'wrangler.jsonc'), 'utf8'));
const aiSrcConfig = JSON.parse(readFileSync(resolve(aiWorkerDir, 'wrangler.jsonc'), 'utf8'));

const localNodeConfig = {
  ...nodeSrcConfig,
  main: '../src/index.ts',
  assets: {
    ...nodeSrcConfig.assets,
    directory: '../../web-spa/dist',
  },
  d1_databases: (nodeSrcConfig.d1_databases || []).map((db) => ({
    ...db,
    migrations_dir: '../../../packages/db-d1/migrations',
  })),
  migrations: (nodeSrcConfig.migrations || []).filter((m) => m.tag === 'v1'),
};

const localAiConfig = {
  ...aiSrcConfig,
  main: '../src/index.ts',
  d1_databases: (aiSrcConfig.d1_databases || []).map((db) => ({
    ...db,
    migrations_dir: '../../../packages/db-d1/migrations',
  })),
  migrations: [{ tag: 'v1', new_sqlite_classes: ['StaffCopilotAgent', 'CustomerConciergeAgent'] }],
};

for (const [dir, cfg] of [
  [nodeWorkerDir, localNodeConfig],
  [aiWorkerDir, localAiConfig],
]) {
  const outDir = resolve(dir, '.wrangler');
  mkdirSync(outDir, { recursive: true });
  writeFileSync(resolve(outDir, 'dev.jsonc'), JSON.stringify(cfg, null, 2), 'utf8');
}

const child = spawn(
  'pnpm',
  [
    '--filter',
    '@shac/node-worker',
    'exec',
    'wrangler',
    'dev',
    '-c',
    '.wrangler/dev.jsonc',
    '-c',
    '../ai-worker/.wrangler/dev.jsonc',
    '--persist-to',
    '.wrangler/state',
    '--port',
    '8787',
  ],
  { cwd: repoRoot, stdio: 'inherit', shell: process.platform === 'win32' },
);

child.on('exit', (code) => process.exit(code ?? 0));
