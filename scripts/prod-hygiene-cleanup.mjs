#!/usr/bin/env node
/**
 * Idempotent Production Hygiene Script (D1 + CONFIG_KV) for SuperHyperArchiCRM.
 * Safe by default: runs in --dry-run mode unless --apply is explicitly passed.
 * Never touches `immutable_audit_chain_ledger` or runs `DROP TABLE`.
 */
import { execFileSync } from 'node:child_process';

const APPLY = process.argv.includes('--apply');
const DB_NAME = process.env.SHAC_D1_DB || 'shac-pc911itglobal';
const KV_NAMESPACE_ID = process.env.SHAC_CONFIG_KV_ID || '33d6aff38ad84e24a606c4d8725b7322';
const TENANT_ID = process.env.SHAC_TENANT_ID || 'ten_pc911';

function runWrangler(args) {
  return execFileSync('pnpm', ['exec', 'wrangler', ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function d1SqlStatements() {
  return [
    // 1. Deduplicate wms_lot_balances by keeping earliest lot per (tenant_id, org_id, product_id, lot_code)
    `DELETE FROM wms_lot_balances WHERE id NOT IN (SELECT MIN(id) FROM wms_lot_balances GROUP BY tenant_id, org_id, product_id, lot_code) AND lot_code = 'LOT-MAIN-01'`,
    // 2. Clean informal QA records without touching immutable_audit_chain_ledger
    `DELETE FROM crm_interactions WHERE summary IN ('hola', 'Limpiar el ba;o', '11231231')`,
    `DELETE FROM crm_tasks WHERE title IN ('hola', 'Limpiar el ba;o', '11231231')`,
    `DELETE FROM psa_projects WHERE name = 'd'`,
  ];
}

function main() {
  const stmts = d1SqlStatements();
  console.log(JSON.stringify({ mode: APPLY ? 'APPLY' : 'DRY_RUN', db: DB_NAME, kvNamespace: KV_NAMESPACE_ID, tenantId: TENANT_ID, statements: stmts }, null, 2));

  if (!APPLY) {
    console.log('\n[dry-run] Pass --apply after explicit approval to execute D1 cleanup & CONFIG_KV label fix.');
    return;
  }

  for (const sql of stmts) {
    runWrangler(['d1', 'execute', DB_NAME, '--remote', '--command', sql]);
  }

  const kvKey = `studio:blueprint:${TENANT_ID}`;
  const rawKv = runWrangler(['kv', 'key', 'get', kvKey, '--namespace-id', KV_NAMESPACE_ID, '--remote']);
  if (rawKv.includes('[QA-STUDIO] CUENTAS V1')) {
    const patched = rawKv.replaceAll('[QA-STUDIO] CUENTAS V1', 'Cuentas Activas');
    runWrangler(['kv', 'key', 'put', kvKey, patched, '--namespace-id', KV_NAMESPACE_ID, '--remote']);
    console.log('[applied] Patched [QA-STUDIO] CUENTAS V1 -> Cuentas Activas in CONFIG_KV');
  }
  console.log('[applied] Production hygiene cleanup completed.');
}

main();
