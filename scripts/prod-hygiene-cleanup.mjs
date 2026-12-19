#!/usr/bin/env node
/**
 * Idempotent Production Hygiene Script (D1 + CONFIG_KV) for SuperHyperArchiCRM.
 * Safe by default: runs in --dry-run mode unless --apply is explicitly passed.
 * Never touches `immutable_audit_chain_ledger` or runs `DROP TABLE`.
 */
import { execFileSync } from 'node:child_process';
import { unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const APPLY = process.argv.includes('--apply');
const DB_NAME = process.env.SHAC_D1_DB || 'shac-pc911itglobal';
const KV_NAMESPACE_ID = process.env.SHAC_CONFIG_KV_ID || '33d6aff38ad84e24a606c4d8725b7322';
const TENANT_ID = process.env.SHAC_TENANT_ID || 'ten_pc911itglobal';

function runWrangler(args) {
  return execFileSync('pnpm', ['--filter', '@shac/node-worker', 'exec', 'wrangler', ...args], {
    encoding: 'utf8',
    shell: process.platform === 'win32',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function d1SqlStatements() {
  return [
    // 1. Deduplicate wms_packages_and_lots by keeping earliest row per (tenant_id, org_id, product_id, lot_or_package_code)
    `DELETE FROM wms_packages_and_lots WHERE id NOT IN (SELECT MIN(id) FROM wms_packages_and_lots GROUP BY tenant_id, org_id, product_id, lot_or_package_code) AND lot_or_package_code = 'LOT-MAIN-01'`,
    // 2. Clean informal QA records without touching immutable_audit_chain_ledger
    `DELETE FROM crm_interactions_and_tasks WHERE title IN ('hola', 'Limpiar el ba;o', '11231231') OR body IN ('hola', 'Limpiar el ba;o', '11231231')`,
    `DELETE FROM psa_projects_and_tasks WHERE name = 'd'`,
  ];
}

function main() {
  const stmts = d1SqlStatements();
  console.log(JSON.stringify({ mode: APPLY ? 'APPLY' : 'DRY_RUN', db: DB_NAME, kvNamespace: KV_NAMESPACE_ID, tenantId: TENANT_ID, statements: stmts }, null, 2));

  if (!APPLY) {
    console.log('\n[dry-run] Pass --apply after explicit approval to execute D1 cleanup & CONFIG_KV label fix.');
    return;
  }

  const tmpSql = join(tmpdir(), `shac-hygiene-${Date.now()}.sql`);
  writeFileSync(tmpSql, stmts.join(';\n') + ';\n', 'utf8');
  try {
    runWrangler(['d1', 'execute', DB_NAME, '--remote', '--yes', '--file', tmpSql]);
  } finally {
    try { unlinkSync(tmpSql); } catch { /* noop */ }
  }

  const kvKey = `studio:blueprint:${TENANT_ID}`;
  const rawKv = runWrangler(['kv', 'key', 'get', kvKey, '--namespace-id', KV_NAMESPACE_ID, '--remote']);
  if (rawKv.includes('[QA-STUDIO] Cuentas v1') || rawKv.includes('[QA-STUDIO] CUENTAS V1')) {
    const patched = rawKv
      .replaceAll('[QA-STUDIO] Cuentas v1', 'CUENTAS')
      .replaceAll('[QA-STUDIO] CUENTAS V1', 'CUENTAS');
    const tmpKv = join(tmpdir(), `shac-kv-${Date.now()}.json`);
    writeFileSync(tmpKv, patched, 'utf8');
    try {
      runWrangler(['kv', 'key', 'put', kvKey, '--namespace-id', KV_NAMESPACE_ID, '--remote', '--path', tmpKv]);
    } finally {
      try { unlinkSync(tmpKv); } catch { /* noop */ }
    }
    console.log('[applied] Patched [QA-STUDIO] Cuentas v1 -> CUENTAS in CONFIG_KV');
  } else {
    console.log('[applied] CONFIG_KV already clean.');
  }
  console.log('[applied] Production hygiene cleanup completed.');
}

main();
