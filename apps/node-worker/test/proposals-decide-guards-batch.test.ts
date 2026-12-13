import { env } from 'cloudflare:test';
import {
  generateEd25519KeyPair,
  getDefaultRegionalCommerceConfig,
  sha256Hex,
  signJwtEdDsa,
  type TenantMarketProfile,
} from '@shac/kernel';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import sql0001 from '../../../packages/db-d1/migrations/0001_phase1_iam_core.sql?raw';
import sql0002 from '../../../packages/db-d1/migrations/0002_phase2_universal_trunk.sql?raw';
import sql0003 from '../../../packages/db-d1/migrations/0003_phase3_pos_wms_regional.sql?raw';
import sql0004 from '../../../packages/db-d1/migrations/0004_phase6_spaces_leases.sql?raw';
import sql0005 from '../../../packages/db-d1/migrations/0005_phase7_services_cases_finance_portal.sql?raw';
import sql0006 from '../../../packages/db-d1/migrations/0006_phase8_physical_iot.sql?raw';
import sql0007 from '../../../packages/db-d1/migrations/0007_hardening_outbox_and_audit.sql?raw';
import sql0008 from '../../../packages/db-d1/migrations/0008_hash_chain_audit_and_cf_indexes.sql?raw';
import sql0009 from '../../../packages/db-d1/migrations/0009_ai_agent_platform.sql?raw';
import { invalidateProfileCache, workerApp, type WorkerEnv } from '../src/router.js';
import { callWorkerJson } from './phase3-helpers.js';
import { applySqlScript, makeProfile, seedTenantsAndOrgs } from './test-helpers.js';

interface DecideResponse {
  id: string;
  disposition: string;
  executionStatus: string;
  executedAt: number | null;
  executionError?: string | null;
  batchSummary?: { total: number; succeeded: number; failed: number; errors: string[] };
}

interface ErrorResponse {
  error: { code: string; message: string };
}

describe('T-AI-03 automation.proposals.decide safety gates, failure handling, and batch support', () => {
  const nowSec = Math.floor(Date.now() / 1000);
  const systemApiKeyToken = 'mk_live_ai_proposal_system_key_002';
  let publicKeyJwkJson: string;
  let adminToken: string;

  async function seedProposal(params: { id: string; targetCommandId: string; diff: unknown }) {
    await env.DB.prepare(
      `INSERT INTO kernel_ai_proposals
       (id, tenant_id, org_id, owner_user_id, agent_id, model_id, target_command_id, target_record_id, proposed_diff_json, confidence_bps, disposition, created_at, updated_at)
       VALUES (?1, 'ten_1', 'org_1', 'usr_admin_1', 'staff_copilot', 'llama-3.3-70b', ?2, NULL, ?3, 9200, 'PENDING', ?4, ?4)`,
    ).bind(params.id, params.targetCommandId, JSON.stringify(params.diff), nowSec).run();
  }

  beforeAll(async () => {
    for (const sql of [sql0001, sql0002, sql0003, sql0004, sql0005, sql0006, sql0007, sql0008, sql0009]) {
      await applySqlScript(env.DB, sql);
    }
    await seedTenantsAndOrgs(env.DB);
    const keys = await generateEd25519KeyPair();
    publicKeyJwkJson = JSON.stringify(keys.publicKeyJwk);
    adminToken = await signJwtEdDsa(
      { sub: 'usr_admin_1', tenantId: 'ten_1', orgId: 'org_1', orgPath: '/org_1', actorType: 'staff', perms: ['*'] },
      keys.privateKeyJwk,
      600,
    );
    const apiKeyHash = await sha256Hex(systemApiKeyToken);
    await env.SESSION_KV.put(
      `apikey:${apiKeyHash}`,
      JSON.stringify({ keyId: 'key_sys_2', tenantId: 'ten_1', orgId: 'org_1', orgPath: '/org_1', perms: ['*'] }),
    );
  });

  beforeEach(async () => {
    const profile: TenantMarketProfile = {
      ...makeProfile(['iam', 'customers', 'catalog', 'pos', 'services', 'automation']),
      commerce: getDefaultRegionalCommerceConfig('ve'),
    };
    await env.CONFIG_KV.put('profile:current', JSON.stringify(profile));
    invalidateProfileCache();
  });

  const makeTestEnv = (): WorkerEnv => ({ ...env, JWT_PUBLIC_KEY_JWK: publicKeyJwkJson });

  it('4. blocks api_key (403) and unconfirmed humanConfirmed=false (422) approvals', async () => {
    const testEnv = makeTestEnv();
    await seedProposal({
      id: 'prop_gate_1',
      targetCommandId: 'catalog.products.upsert',
      diff: { sku: 'GATE-SKU-1', name: 'Gate Product', basePriceMinor: 500 },
    });

    const apiKeyRes = await callWorkerJson<ErrorResponse>(
      workerApp, testEnv, '/api/automation/proposals/decide', systemApiKeyToken,
      { clientMutationId: 'mut-gate-apikey', proposalId: 'prop_gate_1', decision: 'APPROVED', humanConfirmed: true },
    );
    expect(apiKeyRes.status).toBe(403);
    expect(apiKeyRes.data.error.code).toBe('HUMAN_APPROVAL_REQUIRED');

    const unconfirmedRes = await callWorkerJson<ErrorResponse>(
      workerApp, testEnv, '/api/automation/proposals/decide', adminToken,
      { clientMutationId: 'mut-gate-unconf', proposalId: 'prop_gate_1', decision: 'APPROVED', humanConfirmed: false },
    );
    expect(unconfirmedRes.status).toBe(422);
    expect(unconfirmedRes.data.error.code).toBe('HUMAN_APPROVAL_REQUIRED');

    const row = await env.DB.prepare(`SELECT disposition FROM kernel_ai_proposals WHERE id = 'prop_gate_1'`).first<{ disposition: string }>();
    expect(row?.disposition).toBe('PENDING');
  });

  it('5. sets disposition=FAILED and executionStatus=FAILED on invalid payload instead of false EXECUTED', async () => {
    const testEnv = makeTestEnv();
    await seedProposal({ id: 'prop_bad_1', targetCommandId: 'catalog.products.upsert', diff: { invalidFieldOnly: true } });

    const res = await callWorkerJson<DecideResponse>(
      workerApp, testEnv, '/api/automation/proposals/decide', adminToken,
      { clientMutationId: 'mut-bad-1', proposalId: 'prop_bad_1', decision: 'APPROVED', humanConfirmed: true },
    );
    expect(res.status).toBe(200);
    expect(res.data.disposition).toBe('FAILED');
    expect(res.data.executionStatus).toBe('FAILED');
    expect(res.data.executedAt).toBeNull();
    expect((res.data.executionError ?? '').length).toBeGreaterThan(0);

    const row = await env.DB.prepare(`SELECT disposition, executed_at FROM kernel_ai_proposals WHERE id = 'prop_bad_1'`).first<{ disposition: string; executed_at: number | null }>();
    expect(row).toEqual({ disposition: 'FAILED', executed_at: null });
  });

  it('6. executes batch items with PARTIAL when one fails and EXECUTED when all succeed', async () => {
    const testEnv = makeTestEnv();
    await seedProposal({
      id: 'prop_batch_partial',
      targetCommandId: 'catalog.products.upsert',
      diff: {
        items: [
          { sku: 'BATCH-SKU-1', name: 'Batch One', basePriceMinor: 1200 },
          { name: '' },
          { sku: 'BATCH-SKU-2', name: 'Batch Two', basePriceMinor: 2400 },
        ],
      },
    });

    const partialRes = await callWorkerJson<DecideResponse>(
      workerApp, testEnv, '/api/automation/proposals/decide', adminToken,
      { clientMutationId: 'mut-batch-partial', proposalId: 'prop_batch_partial', decision: 'APPROVED', humanConfirmed: true },
    );
    expect(partialRes.status).toBe(200);
    expect(partialRes.data.disposition).toBe('APPROVED');
    expect(partialRes.data.executionStatus).toBe('PARTIAL');
    expect(partialRes.data.executedAt).not.toBeNull();
    expect(partialRes.data.batchSummary).toEqual({ total: 3, succeeded: 2, failed: 1, errors: [expect.stringContaining('#1:')] });

    const createdSkus = await env.DB.prepare(
      `SELECT sku FROM cat_products WHERE tenant_id = 'ten_1' AND sku IN ('BATCH-SKU-1', 'BATCH-SKU-2') ORDER BY sku`,
    ).all<{ sku: string }>();
    expect(createdSkus.results?.map((r) => r.sku)).toEqual(['BATCH-SKU-1', 'BATCH-SKU-2']);

    await seedProposal({
      id: 'prop_batch_ok',
      targetCommandId: 'catalog.products.upsert',
      diff: {
        items: [
          { sku: 'BATCH-SKU-3', name: 'Batch Three', basePriceMinor: 3100 },
          { sku: 'BATCH-SKU-4', name: 'Batch Four', basePriceMinor: 4200 },
        ],
      },
    });

    const okRes = await callWorkerJson<DecideResponse>(
      workerApp, testEnv, '/api/automation/proposals/decide', adminToken,
      { clientMutationId: 'mut-batch-ok', proposalId: 'prop_batch_ok', decision: 'APPROVED', humanConfirmed: true },
    );
    expect(okRes.status).toBe(200);
    expect(okRes.data.disposition).toBe('APPROVED');
    expect(okRes.data.executionStatus).toBe('EXECUTED');
    expect(okRes.data.batchSummary).toEqual({ total: 2, succeeded: 2, failed: 0, errors: [] });
  });

  it('7. allows proposal list and decide when aiCopilotEnabled=true without automation module (e.g. tech-service preset), while keeping automation rules and disabled target modules gated', async () => {
    const techBase = makeProfile(['core', 'iam', 'customers', 'catalog', 'pos', 'wms', 'services', 'portal']);
    const techProfile: TenantMarketProfile = {
      ...techBase,
      editionPreset: 'tech-service',
      commerce: getDefaultRegionalCommerceConfig('global'),
      entitlements: { ...techBase.entitlements, aiCopilotEnabled: true },
    };
    await env.CONFIG_KV.put('profile:current', JSON.stringify(techProfile));
    invalidateProfileCache();
    const testEnv = makeTestEnv();

    await seedProposal({
      id: 'prop_copilot_cust',
      targetCommandId: 'customers.parties.upsert',
      diff: { partyKind: 'person', rolesMask: ['customer'], displayName: 'Juan Perez' },
    });
    await seedProposal({
      id: 'prop_copilot_fin',
      targetCommandId: 'finance.journal.post',
      diff: { entryNumber: 'JE-BLOCKED', entryDate: nowSec, fiscalYear: 2026, fiscalPeriod: 12, description: 'Blocked', lines: [] },
    });

    const listRes = await callWorkerJson<{ items: Array<{ id: string }> }>(
      workerApp, testEnv, '/api/automation/proposals', adminToken,
    );
    expect(listRes.status).toBe(200);
    expect(listRes.data.items.some((p) => p.id === 'prop_copilot_cust')).toBe(true);

    const custRes = await callWorkerJson<DecideResponse>(
      workerApp, testEnv, '/api/automation/proposals/decide', adminToken,
      { clientMutationId: 'mut-copilot-cust', proposalId: 'prop_copilot_cust', decision: 'APPROVED', humanConfirmed: true },
    );
    expect(custRes.status).toBe(200);
    expect(custRes.data.disposition).toBe('APPROVED');
    expect(custRes.data.executionStatus).toBe('EXECUTED');

    const createdParty = await env.DB.prepare(
      `SELECT display_name FROM crm_parties WHERE tenant_id = 'ten_1' AND display_name = 'Juan Perez' LIMIT 1`,
    ).first<{ display_name: string }>();
    expect(createdParty?.display_name).toBe('Juan Perez');

    const finRes = await callWorkerJson<ErrorResponse>(
      workerApp, testEnv, '/api/automation/proposals/decide', adminToken,
      { clientMutationId: 'mut-copilot-fin', proposalId: 'prop_copilot_fin', decision: 'APPROVED', humanConfirmed: true },
    );
    expect(finRes.status).toBe(403);
    expect(finRes.data.error.code).toBe('MODULE_NOT_ENABLED');
    const finRow = await env.DB.prepare(
      `SELECT disposition FROM kernel_ai_proposals WHERE id = 'prop_copilot_fin'`,
    ).first<{ disposition: string }>();
    expect(finRow?.disposition).toBe('PENDING');

    const rulesRes = await callWorkerJson<ErrorResponse>(
      workerApp, testEnv, '/api/automation/rules/evaluate', adminToken,
      { entityType: 'work_order', lifecycleEvent: 'on_create', payload: { priority: 'URGENT' } },
    );
    expect(rulesRes.status).toBe(403);
    expect(rulesRes.data.error.code).toBe('MODULE_NOT_ENABLED');
  });

  it('8. blocks proposal list and decide with 403 MODULE_NOT_ENABLED when both automation module and aiCopilotEnabled are disabled', async () => {
    const lockedBase = makeProfile(['core', 'iam', 'customers']);
    const lockedProfile: TenantMarketProfile = {
      ...lockedBase,
      commerce: getDefaultRegionalCommerceConfig('global'),
      entitlements: { ...lockedBase.entitlements, aiCopilotEnabled: false },
    };
    await env.CONFIG_KV.put('profile:current', JSON.stringify(lockedProfile));
    invalidateProfileCache();
    const testEnv = makeTestEnv();

    await seedProposal({
      id: 'prop_blocked_all',
      targetCommandId: 'customers.parties.upsert',
      diff: { partyKind: 'person', rolesMask: ['customer'], displayName: 'Blocked User' },
    });

    const listRes = await callWorkerJson<ErrorResponse>(
      workerApp, testEnv, '/api/automation/proposals', adminToken,
    );
    expect(listRes.status).toBe(403);
    expect(listRes.data.error.code).toBe('MODULE_NOT_ENABLED');

    const decideRes = await callWorkerJson<ErrorResponse>(
      workerApp, testEnv, '/api/automation/proposals/decide', adminToken,
      { clientMutationId: 'mut-blocked-all', proposalId: 'prop_blocked_all', decision: 'APPROVED', humanConfirmed: true },
    );
    expect(decideRes.status).toBe(403);
    expect(decideRes.data.error.code).toBe('MODULE_NOT_ENABLED');
    const blockedRow = await env.DB.prepare(
      `SELECT disposition FROM kernel_ai_proposals WHERE id = 'prop_blocked_all'`,
    ).first<{ disposition: string }>();
    expect(blockedRow?.disposition).toBe('PENDING');
  });
});
