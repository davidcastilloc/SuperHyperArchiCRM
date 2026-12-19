#!/usr/bin/env node
/**
 * Idempotent Local Dev Seed for SuperHyperArchiCRM (.wrangler/state).
 * 1. Applies local D1 migrations (`wrangler d1 migrations apply --local`).
 * 2. Provisions `omni-enterprise` (`ve`) + QA admin via `/api/auth/setup` (or logs in if already initialized).
 * 3. Seeds minimal catalog, AR invoice, and quote fixtures via real HTTP endpoints when empty.
 */
import { execFileSync } from 'node:child_process';

const WORKER_URL = (process.env.SHAC_LOCAL_WORKER_URL || 'http://127.0.0.1:8787').replace(/\/$/, '');
const SPA_URL = process.env.SHAC_LOCAL_SPA_URL || 'http://127.0.0.1:5173';
const EMAIL = process.env.SHAC_LOCAL_EMAIL || 'admin@shac.local';
const PASSWORD = process.env.SHAC_LOCAL_PASSWORD || 'LocalQa1234!';
const FLOOR_PIN = process.env.SHAC_LOCAL_PIN || '1234';
const MIGRATE_ONLY = process.argv.includes('--migrate-only');

function applyLocalMigrations() {
  execFileSync(
    'pnpm',
    ['--filter', '@shac/node-worker', 'exec', 'wrangler', 'd1', 'migrations', 'apply', 'shac-pc911itglobal', '--local'],
    { stdio: 'inherit', shell: process.platform === 'win32' },
  );
}

async function apiJson(path, init = {}) {
  const res = await fetch(`${WORKER_URL}${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', ...(init.headers || {}) },
  });
  const body = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, body };
}

async function ensureAuthToken() {
  const setup = await apiJson('/api/auth/setup', {
    method: 'POST',
    body: JSON.stringify({
      companyName: 'SHAC Local QA',
      branchName: 'Casa Matriz',
      editionPreset: 'omni-enterprise',
      regionPack: 've',
      adminName: 'QA Admin',
      email: EMAIL,
      password: PASSWORD,
      floorPin: FLOOR_PIN,
      initialUsdToLocalRate: 54.75,
    }),
  });
  if (setup.ok && setup.body?.token) return { token: setup.body.token, seededSetup: true };
  if (setup.status !== 409) {
    throw new Error(`Setup failed (${setup.status}): ${JSON.stringify(setup.body)}`);
  }
  const login = await apiJson('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email: EMAIL, password: PASSWORD, branchId: 'org_1' }),
  });
  if (!login.ok || !login.body?.token) {
    throw new Error(`Login failed (${login.status}): ${JSON.stringify(login.body)}`);
  }
  return { token: login.body.token, seededSetup: false };
}

async function main() {
  applyLocalMigrations();
  if (MIGRATE_ONLY) {
    console.log(JSON.stringify({ mode: 'MIGRATE_ONLY', ok: true }, null, 2));
    return;
  }

  let health;
  try {
    health = await apiJson('/api/auth/bootstrap');
  } catch {
    console.error(`Local worker not reachable at ${WORKER_URL}. Start it first with: pnpm dev:multi`);
    process.exit(1);
  }
  if (!health.ok) {
    throw new Error(`Bootstrap check failed (${health.status})`);
  }

  const { token, seededSetup } = await ensureAuthToken();
  const authHeaders = { authorization: `Bearer ${token}` };

  const existingProducts = await apiJson('/api/catalog/products', { headers: authHeaders });
  const hasProducts = Array.isArray(existingProducts.body?.items) && existingProducts.body.items.length > 0;
  let seededFixtures = false;

  if (!hasProducts) {
    await apiJson('/api/catalog/products', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        sku: 'SKU-CAF-500',
        name: 'Café Molido 500g',
        unitPriceMinor: 850,
        currency: 'USD',
        taxRateBps: 1600,
      }),
    });
    await apiJson('/api/catalog/products', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        sku: 'SKU-HAR-PAN',
        name: 'Harina Precocida 1kg',
        unitPriceMinor: 220,
        currency: 'USD',
        taxRateBps: 800,
      }),
    });
    await apiJson('/api/finance/ar-invoices', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        invoiceNo: 'AR-LOCAL-001',
        category: 'SALES',
        totalMinor: 12500,
        paidMinor: 0,
        currency: 'USD',
      }),
    });
    await apiJson('/api/pos/quotes', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        currency: 'USD',
        notes: 'Local QA Seed Quote',
        lines: [{ sku: 'SKU-CAF-500', name: 'Café Molido 500g', qty: 2, unitPriceMinor: 850, taxRateBps: 1600 }],
      }),
    });
    seededFixtures = true;
  }

  console.log(
    JSON.stringify(
      {
        ok: true,
        workerUrl: WORKER_URL,
        spaUrl: SPA_URL,
        email: EMAIL,
        password: PASSWORD,
        floorPin: FLOOR_PIN,
        seededSetup,
        seededFixtures,
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
