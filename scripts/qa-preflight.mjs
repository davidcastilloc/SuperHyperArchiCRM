import { performance } from 'node:perf_hooks';

const PROTECTED_GET_ENDPOINTS = [
  { path: '/api/iam/orgs', modules: ['iam'] },
  { path: '/api/iam/users', modules: ['iam'] },
  { path: '/api/iam/api-keys', modules: ['iam'] },
  { path: '/api/staff/profiles', modules: ['iam'] },
  { path: '/api/staff/timesheets', modules: ['iam'] },
  { path: '/api/staff/projects', modules: ['iam'] },
  { path: '/api/system/connectors', modules: ['iam'] },
  { path: '/api/system/audit-logs', modules: ['iam'] },
  { path: '/api/audit-chain/streams', modules: ['iam'] },
  { path: '/api/system/profile', modules: ['core', 'iam'] },
  { path: '/api/system/custom-fields', modules: ['core', 'iam'] },
  { path: '/api/federation/b2b/state', modules: ['core', 'iam'] },
  { path: '/api/customers/parties', modules: ['customers'] },
  { path: '/api/customers/deals', modules: ['customers'] },
  { path: '/api/customers/interactions', modules: ['customers'] },
  { path: '/api/catalog/products', modules: ['catalog'] },
  { path: '/api/catalog/categories', modules: ['catalog'] },
  { path: '/api/catalog/variants', modules: ['catalog'] },
  { path: '/api/catalog/promotions', modules: ['catalog'] },
  { path: '/api/catalog/rates/latest?from=USD&to=EUR', modules: ['catalog'] },
  { path: '/api/catalog/labels/batches', modules: ['catalog'] },
  { path: '/api/pos/orders', modules: ['pos', 'wms', 'catalog'] },
  { path: '/api/wms/pickings', modules: ['wms'] },
  { path: '/api/wms/locations', modules: ['wms', 'catalog'] },
  { path: '/api/wms/vehicles', modules: ['wms', 'catalog'] },
  { path: '/api/wms/fleet-and-qc', modules: ['wms', 'catalog'] },
  { path: '/api/spaces/rack', modules: ['spaces'] },
  { path: '/api/hospitality/overview', modules: ['spaces'] },
  { path: '/api/condo/overview', modules: ['leases'] },
  { path: '/api/services/claims', modules: ['services'] },
  { path: '/api/clinical/overview', modules: ['cases'] },
  { path: '/api/legal/overview', modules: ['cases'] },
  { path: '/api/legal/ediscovery-ethics', modules: ['cases'] },
  { path: '/api/finance/overview', modules: ['finance'] },
  { path: '/api/portal/records', modules: ['portal'] },
  { path: '/api/portal/forms', modules: ['portal'] },
  { path: '/api/automation/workflows', modules: ['automation'] },
  { path: '/api/automation/proposals', modules: ['automation'] },
  { path: '/api/physical/overview', modules: ['physical'] },
];

function resolveBaseUrl() {
  const urlArg = process.argv.find((arg) => arg.startsWith('--url='));
  const raw = urlArg ? urlArg.slice('--url='.length) : (process.env.SHAC_QA_URL ?? 'https://crm.pc911itglobal.com');
  return raw.trim().replace(/\/+$/, '');
}

async function timedFetch(url, init = {}) {
  const start = performance.now();
  const res = await fetch(url, init);
  const text = await res.text();
  const durationMs = performance.now() - start;
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // Non-JSON payload (HTML / WS upgrade notice)
  }
  return { status: res.status, text, json, durationMs };
}

function summarizeLatencies(samples) {
  if (samples.length === 0) return { p50: 0, p95: 0, max: 0 };
  const sorted = [...samples].sort((a, b) => a - b);
  const pick = (ratio) => Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * ratio))] ?? 0);
  return { p50: pick(0.5), p95: pick(0.95), max: Math.round(sorted[sorted.length - 1] ?? 0) };
}

function assertCheck(failures, label, ok, detail) {
  if (!ok) failures.push(`${label}: ${detail}`);
}

function isRouteEnabled(entry, activeModules) {
  return entry.modules.some((mod) => activeModules.has(mod));
}

async function runPublicGates(baseUrl, failures, latencies) {
  const rootRes = await timedFetch(`${baseUrl}/`);
  latencies.push(rootRes.durationMs);
  assertCheck(failures, 'GET /', rootRes.status === 200 && rootRes.text.includes('id="root"'), `status=${rootRes.status}`);

  const healthRes = await timedFetch(`${baseUrl}/api/health`);
  latencies.push(healthRes.durationMs);
  assertCheck(failures, 'GET /api/health', healthRes.status === 200 && healthRes.json?.ok === true, `status=${healthRes.status}`);

  const bootRes = await timedFetch(`${baseUrl}/api/auth/bootstrap`);
  latencies.push(bootRes.durationMs);
  const pinLen = bootRes.json?.commerce?.pinLength;
  const editionPreset = String(bootRes.json?.editionPreset ?? 'unknown');
  const activeModules = new Set(Array.isArray(bootRes.json?.activeModules) ? bootRes.json.activeModules : []);
  assertCheck(
    failures,
    'GET /api/auth/bootstrap',
    bootRes.status === 200 && typeof bootRes.json?.needsSetup === 'boolean' && (pinLen === 4 || pinLen === 6),
    `status=${bootRes.status} pinLength=${String(pinLen)}`,
  );

  const form404 = await timedFetch(`${baseUrl}/api/public/forms/__qa_probe_nonexistent__`);
  latencies.push(form404.durationMs);
  assertCheck(failures, 'GET /api/public/forms probe', form404.status === 404, `status=${form404.status}`);

  const quote404 = await timedFetch(`${baseUrl}/api/public/quotes/__qa_probe_nonexistent__`);
  latencies.push(quote404.durationMs);
  assertCheck(failures, 'GET /api/public/quotes probe', quote404.status === 404, `status=${quote404.status}`);

  const wsGate = await timedFetch(`${baseUrl}/api/branch/org_1/realtime/ws`);
  latencies.push(wsGate.durationMs);
  assertCheck(failures, 'GET /api/branch/org_1/realtime/ws (no Upgrade)', wsGate.status === 426, `status=${wsGate.status}`);

  console.log(`[qa:preflight] Phase 1 public/bootstrap/ws gates: 6 checked (pinLength=${String(pinLen)})`);
  return { editionPreset, activeModules };
}

async function runZeroTrustGates(baseUrl, activeModules, failures, latencies) {
  for (const entry of PROTECTED_GET_ENDPOINTS) {
    const enabled = isRouteEnabled(entry, activeModules);
    const res = await timedFetch(`${baseUrl}${entry.path}`);
    latencies.push(res.durationMs);
    if (enabled) {
      assertCheck(failures, `UNAUTH ${entry.path}`, res.status === 401, `expected 401 got ${res.status}`);
    } else {
      assertCheck(
        failures,
        `GATED ${entry.path}`,
        res.status === 403 && res.json?.error?.code === 'MODULE_NOT_ENABLED',
        `expected 403 MODULE_NOT_ENABLED got ${res.status}`,
      );
    }
  }
  console.log(`[qa:preflight] Phase 2 zero-trust & module-gate enforcement: ${PROTECTED_GET_ENDPOINTS.length} endpoints checked`);
}

async function exchangePinToken(baseUrl, pin, branchId) {
  const res = await timedFetch(`${baseUrl}/api/auth/pin`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin, branchId, mode: 'cashier' }),
  });
  if (res.status !== 200 || !res.json?.token) {
    throw new Error(`SHAC_QA_PIN login failed with status ${res.status}`);
  }
  return res.json.token;
}

async function runAuthenticatedSweep(baseUrl, activeModules, failures, latencies) {
  const presetToken = process.env.SHAC_QA_TOKEN?.trim();
  const qaPin = process.env.SHAC_QA_PIN?.trim();
  if (!presetToken && !qaPin) {
    console.log('[qa:preflight] Phase 3 authenticated sweep: skipped (set SHAC_QA_TOKEN or SHAC_QA_PIN to run)');
    return;
  }

  const branchId = process.env.SHAC_QA_BRANCH_ID?.trim() || 'org_1';
  let token = presetToken ?? '';
  let minted = false;
  try {
    if (!token && qaPin) {
      token = await exchangePinToken(baseUrl, qaPin, branchId);
      minted = true;
    }
    for (const entry of PROTECTED_GET_ENDPOINTS) {
      const enabled = isRouteEnabled(entry, activeModules);
      const res = await timedFetch(`${baseUrl}${entry.path}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      latencies.push(res.durationMs);
      if (enabled) {
        assertCheck(
          failures,
          `AUTH ${entry.path}`,
          res.status === 200 && res.json !== null,
          `status=${res.status} json=${res.json !== null}`,
        );
      } else {
        assertCheck(
          failures,
          `AUTH_GATED ${entry.path}`,
          res.status === 403 && res.json?.error?.code === 'MODULE_NOT_ENABLED',
          `expected 403 MODULE_NOT_ENABLED got ${res.status}`,
        );
      }
    }
    console.log(`[qa:preflight] Phase 3 read-only authenticated sweep: ${PROTECTED_GET_ENDPOINTS.length} endpoints checked`);
  } finally {
    if (minted && token) {
      await timedFetch(`${baseUrl}/api/auth/logout`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      }).catch(() => undefined);
    }
  }
}

async function main() {
  const baseUrl = resolveBaseUrl();
  const failures = [];
  const latencies = [];

  const { editionPreset, activeModules } = await runPublicGates(baseUrl, failures, latencies);
  const enabledCount = PROTECTED_GET_ENDPOINTS.filter((entry) => isRouteEnabled(entry, activeModules)).length;
  const disabledCount = PROTECTED_GET_ENDPOINTS.length - enabledCount;
  console.log(`[qa:preflight] Profile preset=${editionPreset} (enabled=${enabledCount}, gated-off=${disabledCount})`);

  await runZeroTrustGates(baseUrl, activeModules, failures, latencies);
  await runAuthenticatedSweep(baseUrl, activeModules, failures, latencies);

  const stats = summarizeLatencies(latencies);
  console.log(`[qa:preflight] Latency ms -> P50=${stats.p50} P95=${stats.p95} max=${stats.max} (total=${latencies.length} probes)`);

  if (failures.length > 0) {
    console.error(`[qa:preflight] FAILED (${failures.length}):`);
    for (const err of failures) console.error(`  - ${err}`);
    process.exitCode = 1;
    return;
  }
  console.log('[qa:preflight] ALL CHECKS PASSED (0 errors, 0 writes)');
}

await main();
