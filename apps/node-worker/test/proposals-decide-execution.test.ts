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
  tenantId: string;
  orgId: string;
  targetCommandId: string;
  targetRecordId: string | null;
  disposition: string;
  executionStatus: string;
  resolvedByUserId: string;
  executedAt: number | null;
  executionError?: string | null;
  batchSummary?: {
    total: number;
    succeeded: number;
    failed: number;
    errors: string[];
  };
}

interface ErrorResponse {
  error: { code: string; message: string };
}

describe('T-AI-03 automation.proposals.decide real execution, RBAC, and batch support', () => {
  const nowSec = Math.floor(Date.now() / 1000);
  const systemApiKeyToken = 'mk_live_ai_proposal_system_key_001';
  let publicKeyJwkJson: string;
  let adminToken: string;
  let cashierToken: string;

  async function seedProposal(params: {
    id: string;
    targetCommandId: string;
    targetRecordId?: string | null;
    diff: unknown;
  }) {
    await env.DB.prepare(
      `INSERT INTO kernel_ai_proposals
       (id, tenant_id, org_id, owner_user_id, agent_id, model_id, target_command_id, target_record_id, proposed_diff_json, confidence_bps, disposition, created_at, updated_at)
       VALUES (?1, 'ten_1', 'org_1', 'usr_admin_1', 'staff_copilot', 'llama-3.3-70b', ?2, ?3, ?4, 9200, 'PENDING', ?5, ?5)`,
    )
      .bind(
        params.id,
        params.targetCommandId,
        params.targetRecordId ?? null,
        JSON.stringify(params.diff),
        nowSec,
      )
      .run();
  }

  beforeAll(async () => {
    for (const sql of [sql0001, sql0002, sql0003, sql0004, sql0005, sql0006, sql0007, sql0008, sql0009]) {
      await applySqlScript(env.DB, sql);
    }
    await seedTenantsAndOrgs(env.DB);

    const keys = await generateEd25519KeyPair();
    publicKeyJwkJson = JSON.stringify(keys.publicKeyJwk);
    adminToken = await signJwtEdDsa(
      {
        sub: 'usr_admin_1',
        tenantId: 'ten_1',
        orgId: 'org_1',
        orgPath: '/org_1',
        actorType: 'staff',
        perms: ['*'],
      },
      keys.privateKeyJwk,
      600,
    );
    cashierToken = await signJwtEdDsa(
      {
        sub: 'usr_cashier_1',
        tenantId: 'ten_1',
        orgId: 'org_1',
        orgPath: '/org_1',
        actorType: 'staff',
        perms: ['automation.proposals.decide', 'pos.*'],
      },
      keys.privateKeyJwk,
      600,
    );

    const apiKeyHash = await sha256Hex(systemApiKeyToken);
    await env.SESSION_KV.put(
      `apikey:${apiKeyHash}`,
      JSON.stringify({
        keyId: 'key_sys_1',
        tenantId: 'ten_1',
        orgId: 'org_1',
        orgPath: '/org_1',
        perms: ['*'],
      }),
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

  function makeTestEnv(): WorkerEnv {
    return { ...env, JWT_PUBLIC_KEY_JWK: publicKeyJwkJson };
  }

  it('1. executes real D1 (crm_parties) and CONFIG_KV (system.profile.patch) mutations on approval', async () => {
    const testEnv = makeTestEnv();
    await seedProposal({
      id: 'prop_cust_1',
      targetCommandId: 'customers.parties.upsert',
      diff: {
        partyKind: 'person',
        rolesMask: ['customer'],
        displayName: 'Ana Vargas',
        taxIdType: 'RIF',
        taxIdNumber: 'V-19888777-1',
      },
    });
    await seedProposal({
      id: 'prop_cfg_1',
      targetCommandId: 'system.profile.patch',
      diff: {
        before: { commerce: { pinLength: 4 } },
        after: { commerce: { pinLength: 6 } },
      },
    });

    const custRes = await callWorkerJson<DecideResponse>(
      workerApp,
      testEnv,
      '/api/automation/proposals/decide',
      adminToken,
      { clientMutationId: 'mut-cust-1', proposalId: 'prop_cust_1', decision: 'APPROVED', humanConfirmed: true },
    );
    expect(custRes.status).toBe(200);
    expect(custRes.data.disposition).toBe('APPROVED');
    expect(custRes.data.executionStatus).toBe('EXECUTED');

    const partyRow = await env.DB.prepare(
      `SELECT display_name, tax_id_type, tax_id_number FROM crm_parties WHERE tenant_id = 'ten_1' AND display_name = 'Ana Vargas' LIMIT 1`,
    ).first<{ display_name: string; tax_id_type: string; tax_id_number: string }>();
    expect(partyRow).not.toBeNull();
    expect(partyRow?.display_name).toBe('Ana Vargas');
    expect(partyRow?.tax_id_type).toBe('RIF');

    const cfgRes = await callWorkerJson<DecideResponse>(
      workerApp,
      testEnv,
      '/api/automation/proposals/decide',
      adminToken,
      { clientMutationId: 'mut-cfg-1', proposalId: 'prop_cfg_1', decision: 'APPROVED', humanConfirmed: true },
    );
    expect(cfgRes.status).toBe(200);
    expect(cfgRes.data.disposition).toBe('APPROVED');
    expect(cfgRes.data.executionStatus).toBe('EXECUTED');

    const storedProfile = JSON.parse((await env.CONFIG_KV.get('profile:current', 'text')) ?? '{}') as TenantMarketProfile;
    expect(storedProfile.commerce?.pinLength).toBe(6);
  });

  it('2. enforces deterministic idempotency by proposalId and returns 409 for different clientMutationId', async () => {
    const testEnv = makeTestEnv();
    await seedProposal({
      id: 'prop_idem_1',
      targetCommandId: 'customers.parties.upsert',
      diff: {
        partyKind: 'person',
        rolesMask: ['customer'],
        displayName: 'Carlos Mendez',
        taxIdType: 'CEDULA',
        taxIdNumber: 'V-15222333',
      },
    });

    const first = await callWorkerJson<DecideResponse>(
      workerApp,
      testEnv,
      '/api/automation/proposals/decide',
      adminToken,
      { clientMutationId: 'mut-idem-1', proposalId: 'prop_idem_1', decision: 'APPROVED', humanConfirmed: true },
    );
    expect(first.status).toBe(200);
    expect(first.data.executionStatus).toBe('EXECUTED');

    const replay = await callWorkerJson<DecideResponse>(
      workerApp,
      testEnv,
      '/api/automation/proposals/decide',
      adminToken,
      { clientMutationId: 'mut-idem-1', proposalId: 'prop_idem_1', decision: 'APPROVED', humanConfirmed: true },
    );
    expect(replay.status).toBe(200);
    expect(replay.data).toEqual(first.data);

    const countRow = await env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM crm_parties WHERE tenant_id = 'ten_1' AND display_name = 'Carlos Mendez'`,
    ).first<{ cnt: number }>();
    expect(countRow?.cnt).toBe(1);

    const conflict = await callWorkerJson<ErrorResponse>(
      workerApp,
      testEnv,
      '/api/automation/proposals/decide',
      adminToken,
      { clientMutationId: 'mut-idem-2', proposalId: 'prop_idem_1', decision: 'APPROVED', humanConfirmed: true },
    );
    expect(conflict.status).toBe(409);
    expect(conflict.data.error.code).toBe('PROPOSAL_ALREADY_DECIDED');
  });

  it('3. enforces RBAC 403 FORBIDDEN without mutating PENDING proposal disposition', async () => {
    const testEnv = makeTestEnv();
    await seedProposal({
      id: 'prop_rbac_cat',
      targetCommandId: 'catalog.products.upsert',
      diff: { sku: 'RBAC-SKU-1', name: 'RBAC Product', basePriceMinor: 1000 },
    });
    await seedProposal({
      id: 'prop_rbac_cfg',
      targetCommandId: 'system.profile.patch',
      diff: { after: { commerce: { pinLength: 6 } } },
    });

    const catDeny = await callWorkerJson<ErrorResponse>(
      workerApp,
      testEnv,
      '/api/automation/proposals/decide',
      cashierToken,
      { clientMutationId: 'mut-rbac-cat', proposalId: 'prop_rbac_cat', decision: 'APPROVED', humanConfirmed: true },
    );
    expect(catDeny.status).toBe(403);
    expect(catDeny.data.error.code).toBe('FORBIDDEN');

    const cfgDeny = await callWorkerJson<ErrorResponse>(
      workerApp,
      testEnv,
      '/api/automation/proposals/decide',
      cashierToken,
      { clientMutationId: 'mut-rbac-cfg', proposalId: 'prop_rbac_cfg', decision: 'APPROVED', humanConfirmed: true },
    );
    expect(cfgDeny.status).toBe(403);
    expect(cfgDeny.data.error.code).toBe('FORBIDDEN');

    const persistedCat = await env.DB.prepare(
      `SELECT disposition FROM kernel_ai_proposals WHERE id = 'prop_rbac_cat'`,
    ).first<{ disposition: string }>();
    const persistedCfg = await env.DB.prepare(
      `SELECT disposition FROM kernel_ai_proposals WHERE id = 'prop_rbac_cfg'`,
    ).first<{ disposition: string }>();
    expect(persistedCat?.disposition).toBe('PENDING');
    expect(persistedCfg?.disposition).toBe('PENDING');

    const adminApprove = await callWorkerJson<DecideResponse>(
      workerApp,
      testEnv,
      '/api/automation/proposals/decide',
      adminToken,
      { clientMutationId: 'mut-rbac-admin', proposalId: 'prop_rbac_cat', decision: 'APPROVED', humanConfirmed: true },
    );
    expect(adminApprove.status).toBe(200);
    expect(adminApprove.data.executionStatus).toBe('EXECUTED');
  });

  it('4. blocks api_key (403) and unconfirmed humanConfirmed=false (422) approvals', async () => {
    const testEnv = makeTestEnv();
    await seedProposal({
      id: 'prop_gate_1',
      targetCommandId: 'catalog.products.upsert',
      diff: { sku: 'GATE-SKU-1', name: 'Gate Product', basePriceMinor: 500 },
    });

    const apiKeyRes = await callWorkerJson<ErrorResponse>(
      workerApp,
      testEnv,
      '/api/automation/proposals/decide',
      systemApiKeyToken,
      { clientMutationId: 'mut-gate-apikey', proposalId: 'prop_gate_1', decision: 'APPROVED', humanConfirmed: true },
    );
    expect(apiKeyRes.status).toBe(403);
    expect(apiKeyRes.data.error.code).toBe('HUMAN_APPROVAL_REQUIRED');

    const unconfirmedRes = await callWorkerJson<ErrorResponse>(
      workerApp,
      testEnv,
      '/api/automation/proposals/decide',
      adminToken,
      { clientMutationId: 'mut-gate-unconf', proposalId: 'prop_gate_1', decision: 'APPROVED', humanConfirmed: false },
    );
    expect(unconfirmedRes.status).toBe(422);
    expect(unconfirmedRes.data.error.code).toBe('HUMAN_APPROVAL_REQUIRED');

    const row = await env.DB.prepare(
      `SELECT disposition FROM kernel_ai_proposals WHERE id = 'prop_gate_1'`,
    ).first<{ disposition: string }>();
    expect(row?.disposition).toBe('PENDING');
  });

  it('5. sets disposition=FAILED and executionStatus=FAILED on invalid payload instead of false EXECUTED', async () => {
    const testEnv = makeTestEnv();
    await seedProposal({
      id: 'prop_bad_1',
      targetCommandId: 'catalog.products.upsert',
      diff: { invalidFieldOnly: true },
    });

    const res = await callWorkerJson<DecideResponse>(
      workerApp,
      testEnv,
      '/api/automation/proposals/decide',
      adminToken,
      { clientMutationId: 'mut-bad-1', proposalId: 'prop_bad_1', decision: 'APPROVED', humanConfirmed: true },
    );
    expect(res.status).toBe(200);
    expect(res.data.disposition).toBe('FAILED');
    expect(res.data.executionStatus).toBe('FAILED');
    expect(res.data.executedAt).toBeNull();
    expect(typeof res.data.executionError).toBe('string');
    expect((res.data.executionError ?? '').length).toBeGreaterThan(0);

    const row = await env.DB.prepare(
      `SELECT disposition, executed_at FROM kernel_ai_proposals WHERE id = 'prop_bad_1'`,
    ).first<{ disposition: string; executed_at: number | null }>();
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
      workerApp,
      testEnv,
      '/api/automation/proposals/decide',
      adminToken,
      { clientMutationId: 'mut-batch-partial', proposalId: 'prop_batch_partial', decision: 'APPROVED', humanConfirmed: true },
    );
    expect(partialRes.status).toBe(200);
    expect(partialRes.data.disposition).toBe('APPROVED');
    expect(partialRes.data.executionStatus).toBe('PARTIAL');
    expect(partialRes.data.executedAt).not.toBeNull();
    expect(partialRes.data.batchSummary).toEqual({
      total: 3,
      succeeded: 2,
      failed: 1,
      errors: [expect.stringContaining('#1:')],
    });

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
      workerApp,
      testEnv,
      '/api/automation/proposals/decide',
      adminToken,
      { clientMutationId: 'mut-batch-ok', proposalId: 'prop_batch_ok', decision: 'APPROVED', humanConfirmed: true },
    );
    expect(okRes.status).toBe(200);
    expect(okRes.data.disposition).toBe('APPROVED');
    expect(okRes.data.executionStatus).toBe('EXECUTED');
    expect(okRes.data.batchSummary).toEqual({
      total: 2,
      succeeded: 2,
      failed: 0,
      errors: [],
    });
  });
});
