import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const CI_OVERRIDE_KEYS = [
  'WRANGLER_CI_OVERRIDE_NAME',
  'WRANGLER_CI_MATCH_TAG',
  'WRANGLER_CI_OVERRIDE_NETWORK_MODE_HOST',
  'WRANGLER_CI_GENERATE_PREVIEW_ALIAS',
  'WRANGLER_OUTPUT_FILE_DIRECTORY',
  'WRANGLER_OUTPUT_FILE_PATH',
];

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const spaHtmlPath = resolve(repoRoot, 'apps', 'web-spa', 'dist', 'index.html');

/** Build an isolated environment stripped of Workers Builds primary-worker overrides. */
function buildCompanionEnv() {
  const env = { ...process.env };
  for (const key of CI_OVERRIDE_KEYS) {
    delete env[key];
  }
  return env;
}

/** Run a pnpm command synchronously with explicit environment overrides. */
function runPnpm(args, env) {
  console.log(`[cloudflare:deploy] pnpm ${args.join(' ')}`);
  const result = spawnSync('pnpm', args, {
    cwd: repoRoot,
    env,
    stdio: ['ignore', 'inherit', 'inherit'],
    shell: process.platform === 'win32',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`Deploy step failed (${result.status}): pnpm ${args.join(' ')}`);
  }
}

if (!existsSync(spaHtmlPath)) {
  throw new Error('SPA bundle missing; run `pnpm cloudflare:build` before deploy.');
}

const companionEnv = buildCompanionEnv();
const primaryEnv = { ...process.env };

runPnpm(
  ['--filter', '@shac/node-worker', 'exec', 'wrangler', 'd1', 'migrations', 'apply', 'CP_DB', '--remote', '--cwd', '../control-plane'],
  companionEnv,
);
runPnpm(
  ['--filter', '@shac/node-worker', 'exec', 'wrangler', 'deploy', '--minify', '--cwd', '../control-plane'],
  companionEnv,
);

runPnpm(
  ['--filter', '@shac/node-worker', 'exec', 'wrangler', 'd1', 'migrations', 'apply', 'HUB_DB', '--remote', '--cwd', '../federation-hub'],
  companionEnv,
);
runPnpm(
  ['--filter', '@shac/node-worker', 'exec', 'wrangler', 'deploy', '--minify', '--cwd', '../federation-hub'],
  companionEnv,
);

runPnpm(
  ['--filter', '@shac/ai-worker', 'exec', 'wrangler', 'deploy', '--minify'],
  companionEnv,
);

runPnpm(
  ['--filter', '@shac/node-worker', 'exec', 'wrangler', 'd1', 'migrations', 'apply', 'shac-pc911itglobal', '--remote'],
  companionEnv,
);
runPnpm(
  ['--filter', '@shac/node-worker', 'exec', 'wrangler', 'deploy', '--minify'],
  primaryEnv,
);
