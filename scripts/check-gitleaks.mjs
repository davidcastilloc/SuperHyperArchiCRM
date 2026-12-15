import { spawnSync } from 'node:child_process';

const probe = spawnSync('gitleaks', ['version'], { stdio: 'ignore' });
if (probe.error && probe.error.code === 'ENOENT') {
  if (process.env.CI === 'true') {
    console.error('[gitleaks] binary required in CI but missing in PATH.');
    process.exit(1);
  }
  console.warn('[gitleaks] binary not found in PATH — skipped locally (enforced in CI).');
  process.exit(0);
}

const scan = spawnSync('gitleaks', ['protect', '--staged', '--no-banner', '--redact'], {
  stdio: 'inherit',
});
process.exit(scan.status ?? 1);
