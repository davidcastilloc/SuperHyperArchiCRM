import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const cacheDir = process.env.TURBO_CACHE_DIR || join(homedir(), '.cache', 'turbo-shac');
mkdirSync(cacheDir, { recursive: true });

const turboArgs = ['exec', 'turbo', ...process.argv.slice(2), '--cache-dir', cacheDir];
const isWin = process.platform === 'win32';
const bin = isWin ? 'cmd.exe' : 'pnpm';
const args = isWin ? ['/d', '/c', 'pnpm', ...turboArgs] : turboArgs;
const result = spawnSync(bin, args, {
  stdio: 'inherit',
  env: { ...process.env, TURBO_CACHE_DIR: cacheDir },
});
if (result.error) throw result.error;
process.exit(result.status ?? 1);
