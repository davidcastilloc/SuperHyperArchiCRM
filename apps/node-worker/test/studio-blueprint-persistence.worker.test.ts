import { env } from 'cloudflare:test';
import {
  generateEd25519KeyPair,
  signJwtEdDsa,
  type StudioBlueprintGetResult,
  type StudioBlueprintMutateResult,
} from '@shac/kernel';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import sql0001 from '../../../packages/db-d1/migrations/0001_phase1_iam_core.sql?raw';
import sql0002 from '../../../packages/db-d1/migrations/0002_phase2_universal_trunk.sql?raw';
import sql0005 from '../../../packages/db-d1/migrations/0005_phase7_services_cases_finance_portal.sql?raw';
import sql0009 from '../../../packages/db-d1/migrations/0009_ai_agent_platform.sql?raw';
import { invalidateProfileCache, workerApp, type WorkerEnv } from '../src/router.js';
import { applySqlScript, MCP_HEADERS, makeProfile, seedTenantsAndOrgs } from './test-helpers.js';

async function httpJson<T>(
  workerEnv: WorkerEnv,
  path: string,
  options: { method?: string; token?: string; body?: unknown; headers?: Record<string, string> } = {},
): Promise<{ status: number; data: T }> {
  const headers: Record<string, string> = { ...(options.headers ?? {}) };
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    headers['Idempotency-Key'] = crypto.randomUUID();
    headers['X-Client-Mutation-Id'] = crypto.randomUUID();
  }
  const mockCtx = { waitUntil: () => {}, passThroughOnException: () => {}, props: {} } as unknown as ExecutionContext;
  const res = await workerApp.fetch(
    new Request(`https://edge.shac.local${path}`, {
      method: options.method ?? 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    }),
    workerEnv,
    mockCtx,
  );
  const data = (await res.json()) as T;
  return { status: res.status, data };
}

async function mcpPost(
  workerEnv: WorkerEnv,
  method: string,
  params: Record<string, unknown>,
  headers: Record<string, string> = {},
) {
  const mockCtx = { waitUntil: () => {}, passThroughOnException: () => {}, props: {} } as unknown as ExecutionContext;
  return workerApp.fetch(
    new Request('https://edge.shac.local/mcp', {
      method: 'POST',
      headers: { ...MCP_HEADERS, ...headers },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    }),
    workerEnv,
    mockCtx,
  );
}

describe('ADR-122 Multi-Tenant Studio Blueprint Persistence, RBAC & MCP proposal_only', () => {
  let publicKeyJwkJson = '';
  let adminTen1 = '';
  let cashierTen1 = '';
  let adminTen2 = '';

  function buildEnv(): WorkerEnv {
    return { ...(env as unknown as WorkerEnv), JWT_PUBLIC_KEY_JWK: publicKeyJwkJson };
  }

  beforeAll(async () => {
    for (const sql of [sql0001, sql0002, sql0005, sql0009]) {
      await applySqlScript(env.DB, sql);
    }
    await seedTenantsAndOrgs(env.DB);
    await env.DB.prepare(
      `INSERT OR IGNORE INTO iam_organizations (id, tenant_id, parent_id, root_id, tree_path, depth, slug, name, org_kind, timezone, is_primary, is_active, created_at, updated_at)
       VALUES ('org_2', 'ten_2', NULL, 'org_2', '/org_2', 0, 'hq-2', 'HQ Two', 'company', 'UTC', 1, 1, 1700000000, 1700000000)`,
    ).run();

    const keys = await generateEd25519KeyPair();
    publicKeyJwkJson = JSON.stringify(keys.publicKeyJwk);
    adminTen1 = await signJwtEdDsa(
      { sub: 'usr_admin_1', tenantId: 'ten_1', orgId: 'org_1', orgPath: '/org_1', actorType: 'staff', perms: ['*'] },
      keys.privateKeyJwk,
      600,
    );
    cashierTen1 = await signJwtEdDsa(
      { sub: 'usr_cashier_1', tenantId: 'ten_1', orgId: 'org_1', orgPath: '/org_1', actorType: 'staff', perms: ['pos.sales.write'] },
      keys.privateKeyJwk,
      600,
    );
    adminTen2 = await signJwtEdDsa(
      { sub: 'usr_admin_2', tenantId: 'ten_2', orgId: 'org_2', orgPath: '/org_2', actorType: 'staff', perms: ['*'] },
      keys.privateKeyJwk,
      600,
    );
  });

  beforeEach(async () => {
    invalidateProfileCache();
    await env.CONFIG_KV.put('profile:current', JSON.stringify(makeProfile(['core', 'iam', 'customers', 'pos'])));
    await env.CONFIG_KV.delete('studio:blueprint:ten_1');
    await env.CONFIG_KV.delete('studio:blueprint:ten_2');
    await env.DB.prepare('DELETE FROM kernel_ai_proposals').run();
  });

  it('enforces multi-tenant isolation, RBAC read vs publish/rollback, merge, versioning, reset, and 128 KiB limit', async () => {
    const wEnv = buildEnv();

    const unauth = await httpJson(wEnv, '/api/system/studio/blueprint');
    expect(unauth.status).toBe(401);

    const v1 = await httpJson<StudioBlueprintMutateResult>(wEnv, '/api/system/studio/blueprint', {
      method: 'POST',
      token: adminTen1,
      body: {
        note: 'Branding Retail v1',
        blueprint: {
          activePovOverride: 'retail-pos',
          vocabulary: { partySingular: 'Socio VIP' },
          navOverrides: { '/quotes': { hidden: true } },
        },
      },
    });
    expect(v1.status).toBe(200);
    expect(v1.data.current?.version).toBe(1);
    expect(v1.data.current?.blueprint.vocabulary?.partySingular).toBe('Socio VIP');

    const v2 = await httpJson<StudioBlueprintMutateResult>(wEnv, '/api/system/studio/blueprint', {
      method: 'POST',
      token: adminTen1,
      body: {
        merge: true,
        note: 'Merge branch label',
        blueprint: { vocabulary: { branchSingular: 'Boutique' } },
      },
    });
    expect(v2.status).toBe(200);
    expect(v2.data.current?.version).toBe(2);
    expect(v2.data.historyCount).toBe(1);
    expect(v2.data.current?.blueprint.vocabulary).toEqual({ partySingular: 'Socio VIP', branchSingular: 'Boutique' });

    const ten2Read = await httpJson<StudioBlueprintGetResult>(wEnv, '/api/system/studio/blueprint', { token: adminTen2 });
    expect(ten2Read.status).toBe(200);
    expect(ten2Read.data.current).toBeNull();

    const cashierRead = await httpJson<StudioBlueprintGetResult>(wEnv, '/api/system/studio/blueprint', { token: cashierTen1 });
    expect(cashierRead.status).toBe(200);
    expect(cashierRead.data.canPublish).toBe(false);
    expect(cashierRead.data.history).toEqual([]);
    expect(cashierRead.data.current?.version).toBe(2);

    const cashierDenyPublish = await httpJson(wEnv, '/api/system/studio/blueprint', {
      method: 'POST',
      token: cashierTen1,
      body: { blueprint: { vocabulary: { partySingular: 'Hack' } } },
    });
    expect(cashierDenyPublish.status).toBe(403);

    const cashierDenyRollback = await httpJson(wEnv, '/api/system/studio/blueprint/rollback', {
      method: 'POST',
      token: cashierTen1,
      body: { targetRevisionId: null },
    });
    expect(cashierDenyRollback.status).toBe(403);

    const v1RevId = v1.data.current!.revisionId;
    const rb = await httpJson<StudioBlueprintMutateResult>(wEnv, '/api/system/studio/blueprint/rollback', {
      method: 'POST',
      token: adminTen1,
      body: { targetRevisionId: v1RevId, note: 'Restore v1' },
    });
    expect(rb.status).toBe(200);
    expect(rb.data.current?.version).toBe(3);
    expect(rb.data.current?.blueprint.vocabulary).toEqual({ partySingular: 'Socio VIP' });

    const resetRes = await httpJson<StudioBlueprintMutateResult>(wEnv, '/api/system/studio/blueprint/rollback', {
      method: 'POST',
      token: adminTen1,
      body: { targetRevisionId: null, note: 'Reset to factory' },
    });
    expect(resetRes.status).toBe(200);
    expect(resetRes.data.current).toBeNull();
    expect(resetRes.data.historyCount).toBe(3);

    const huge = await httpJson<{ error: { code: string } }>(wEnv, '/api/system/studio/blueprint', {
      method: 'POST',
      token: adminTen1,
      body: { blueprint: { navOverrides: { '/huge': { label: 'x' } }, routeSurfaces: { '/big': { root: 'r', elements: { r: { type: 'Text', props: { text: 'a'.repeat(140_000) } } } } } } },
    });
    expect(huge.status).toBe(400);
    expect(huge.data.error.code).toBe('VALIDATION_ERROR');
  });

  it('exposes Studio tools over MCP and intercepts writes via proposal_only -> human approve applies to CONFIG_KV', async () => {
    const wEnv = buildEnv();

    const listRes = await mcpPost(wEnv, 'tools/list', {}, { Authorization: `Bearer ${adminTen1}` });
    expect(listRes.status).toBe(200);
    const listBody = await listRes.text();
    expect(listBody).toContain('system.studio.get_blueprint');
    expect(listBody).toContain('system.studio.publish_blueprint');
    expect(listBody).toContain('system.studio.rollback_blueprint');

    const callRes = await mcpPost(
      wEnv,
      'tools/call',
      {
        name: 'system.studio.publish_blueprint',
        arguments: {
          note: 'Propuesta MCP Studio',
          blueprint: {
            activePovOverride: 'tech-service',
            vocabulary: { partySingular: 'Cliente MCP' },
          },
        },
      },
      { Authorization: `Bearer ${adminTen1}`, 'X-SHAC-Proposal-Only': 'true' },
    );
    expect(callRes.status).toBe(200);
    const callText = await callRes.text();
    expect(callText).toContain('REQUIRES_HUMAN_APPROVAL');
    const propMatch = callText.match(/prop_mcp_[a-zA-Z0-9-]+/);
    expect(propMatch).not.toBeNull();
    const proposalId = propMatch![0];

    const beforeApprove = await httpJson<StudioBlueprintGetResult>(wEnv, '/api/system/studio/blueprint', { token: adminTen1 });
    expect(beforeApprove.data.current).toBeNull();

    const approve = await httpJson<{ executionStatus: string }>(wEnv, '/api/automation/proposals/decide', {
      method: 'POST',
      token: adminTen1,
      body: { proposalId, decision: 'APPROVED', humanConfirmed: true },
    });
    expect(approve.status).toBe(200);
    expect(approve.data.executionStatus).toBe('EXECUTED');

    const afterApprove = await httpJson<StudioBlueprintGetResult>(wEnv, '/api/system/studio/blueprint', { token: adminTen1 });
    expect(afterApprove.data.current?.version).toBe(1);
    expect(afterApprove.data.current?.blueprint.vocabulary?.partySingular).toBe('Cliente MCP');
  });
});
