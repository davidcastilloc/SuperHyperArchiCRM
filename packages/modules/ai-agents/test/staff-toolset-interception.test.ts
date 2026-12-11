import { env } from 'cloudflare:test';
import { createD1Client } from '@shac/db-d1';
import type { TenantMarketProfile } from '@shac/kernel';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import sql0001 from '../../../db-d1/migrations/0001_phase1_iam_core.sql?raw';
import sql0002 from '../../../db-d1/migrations/0002_phase2_universal_trunk.sql?raw';
import sql0003 from '../../../db-d1/migrations/0003_phase3_pos_wms_regional.sql?raw';
import sql0004 from '../../../db-d1/migrations/0004_phase6_spaces_leases.sql?raw';
import sql0005 from '../../../db-d1/migrations/0005_phase7_services_cases_finance_portal.sql?raw';
import sql0006 from '../../../db-d1/migrations/0006_phase8_physical_iot.sql?raw';
import sql0007 from '../../../db-d1/migrations/0007_hardening_outbox_and_audit.sql?raw';
import sql0008 from '../../../db-d1/migrations/0008_hash_chain_audit_and_cf_indexes.sql?raw';
import sql0009 from '../../../db-d1/migrations/0009_ai_agent_platform.sql?raw';
import {
  buildStaffCodemodeToolset,
  runStaffCodemodeSandbox,
  sanitizeInternalSpaPath,
  type StaffCodemodeCommandSpec,
} from '../src/index.js';

function makeProfile(tenantId: string): TenantMarketProfile {
  return {
    deploymentId: 'dep_ai_codemode',
    tenantId,
    editionPreset: 'omni-enterprise',
    regionPack: 've',
    activeModules: ['iam', 'customers', 'catalog', 'pos', 'finance', 'automation'],
    vocabulary: { partySingular: 'Cliente', partyPlural: 'Clientes', orderSingular: 'Orden', branchSingular: 'Sede', spaceSingular: 'Espacio', caseSingular: 'Caso' },
    currency: { baseCurrency: 'USD', operatingCurrencies: ['USD', 'VES'], rateSource: 'bcv', enforceAccountCurrencyMatch: true },
    entitlements: { maxBranches: 10, maxPosRegisters: 20, maxSpacesOrUnits: 100, aiCopilotEnabled: true, customEntitiesLimit: 25 },
    federation: { enabled: false, nodeDid: `did:shac:${tenantId}`, publishPublicCatalog: false, acceptPeerB2BOrders: false, consolidateLowStockHours: 24, allowedSupplierDids: [] },
    updatedAt: '2026-12-11T00:00:00.000Z',
  };
}

const INTERCEPT_COMMANDS: readonly StaffCodemodeCommandSpec[] = [
  {
    id: 'customers.parties.list', moduleId: 'customers', method: 'GET', summary: 'List CRM parties', requiredPermission: 'customers.parties.read',
    mcp: { expose: true, readOnlyHint: true, description: 'List CRM parties' },
    inputSchema: z.object({ limit: z.number().int().min(1).max(100).default(25), search: z.string().optional(), orgId: z.string().optional() }),
  },
  {
    id: 'customers.parties.upsert', moduleId: 'customers', method: 'POST', summary: 'Upsert CRM party', requiredPermission: 'customers.parties.write',
    mcp: { expose: true, description: 'Create or update a CRM party' },
    inputSchema: z.object({ id: z.string().optional(), orgId: z.string().optional(), displayName: z.string().min(1), rolesMask: z.array(z.enum(['customer', 'vendor', 'lead'])).min(1), notes: z.string().nullable().optional() }),
  },
];

async function applySqlScript(db: D1Database, sqlText: string): Promise<void> {
  const stmts = sqlText.replace(/--.*$/gm, '').split(';').map((s) => s.trim()).filter(Boolean);
  for (const stmt of stmts) await db.prepare(stmt).run();
}

describe('@shac/mod-ai-agents Staff Copilot server interception & tenant/org isolation', () => {
  const nowSec = 1796950000;

  beforeAll(async () => {
    for (const sql of [sql0001, sql0002, sql0003, sql0004, sql0005, sql0006, sql0007, sql0008, sql0009]) {
      await applySqlScript(env.DB, sql);
    }
    await env.DB.batch([
      env.DB.prepare(`INSERT OR IGNORE INTO iam_tenants (id, slug, name, primary_currency, default_locale, status, created_at, updated_at) VALUES ('ten_1', 'ten-1', 'Tenant 1', 'USD', 'es-VE', 'active', ?, ?)`).bind(nowSec, nowSec),
      env.DB.prepare(`INSERT OR IGNORE INTO iam_tenants (id, slug, name, primary_currency, default_locale, status, created_at, updated_at) VALUES ('ten_2', 'ten-2', 'Tenant 2', 'USD', 'en-US', 'active', ?, ?)`).bind(nowSec, nowSec),
      env.DB.prepare(`INSERT OR IGNORE INTO iam_organizations (id, tenant_id, parent_id, root_id, tree_path, depth, slug, name, org_kind, timezone, is_primary, is_active, created_at, updated_at) VALUES ('org_1', 'ten_1', NULL, 'org_1', '/org_1', 0, 'hq-1', 'HQ 1', 'company', 'UTC', 1, 1, ?, ?)`).bind(nowSec, nowSec),
      env.DB.prepare(`INSERT OR IGNORE INTO iam_organizations (id, tenant_id, parent_id, root_id, tree_path, depth, slug, name, org_kind, timezone, is_primary, is_active, created_at, updated_at) VALUES ('org_1_north', 'ten_1', 'org_1', 'org_1', '/org_1/north', 1, 'north', 'North Branch', 'branch', 'UTC', 0, 1, ?, ?)`).bind(nowSec, nowSec),
      env.DB.prepare(`INSERT OR IGNORE INTO iam_organizations (id, tenant_id, parent_id, root_id, tree_path, depth, slug, name, org_kind, timezone, is_primary, is_active, created_at, updated_at) VALUES ('org_1_south', 'ten_1', 'org_1', 'org_1', '/org_1/south', 1, 'south', 'South Branch', 'branch', 'UTC', 0, 1, ?, ?)`).bind(nowSec, nowSec),
      env.DB.prepare(`INSERT OR IGNORE INTO iam_organizations (id, tenant_id, parent_id, root_id, tree_path, depth, slug, name, org_kind, timezone, is_primary, is_active, created_at, updated_at) VALUES ('org_2', 'ten_2', NULL, 'org_2', '/org_2', 0, 'hq-2', 'HQ 2', 'company', 'UTC', 1, 1, ?, ?)`).bind(nowSec, nowSec),
    ]);
  });

  beforeEach(async () => {
    await env.DB.batch([env.DB.prepare(`DELETE FROM kernel_ai_proposals`), env.DB.prepare(`DELETE FROM crm_parties`)]);
  });

  it('Test 4 (Server Interrupt YELLOW/RED vs GREEN & ui_navigate Safety): executes GREEN, interrupts YELLOW, and sanitizes SPA routes', async () => {
    const db = createD1Client(env.DB);
    const executeGreenSpy = vi.fn(async (commandId: string, args: Record<string, unknown>) => ({
      commandId, items: [{ id: 'pty_1', displayName: 'Ana' }], receivedLimit: args.limit,
    }));

    const toolset = buildStaffCodemodeToolset({
      db, profile: makeProfile('ten_1'),
      actor: { id: 'usr_crm_1', tenantId: 'ten_1', orgId: 'org_1', orgPath: '/org_1', perms: ['customers.*', 'pos.*'] },
      commands: INTERCEPT_COMMANDS, executeGreenCommand: executeGreenSpy,
    });

    const greenAndYellow = await runStaffCodemodeSandbox({
      loader: env.LOADER, provider: toolset.provider,
      code: `async () => {
        const listRes = await codemode.customers_parties_list({ limit: 15 });
        const navRes = await codemode.ui_navigate({ path: '/pos' });
        const upsertRes = await codemode.customers_parties_upsert({ displayName: 'Ana Gomez', rolesMask: ['customer'] });
        return { listRes, navRes, upsertRes };
      }`,
    });

    expect(executeGreenSpy).toHaveBeenCalledTimes(1);
    expect(executeGreenSpy).toHaveBeenCalledWith('customers.parties.list', expect.objectContaining({ limit: 15 }));
    expect(greenAndYellow.result).toMatchObject({
      listRes: { commandId: 'customers.parties.list', receivedLimit: 15 },
      navRes: { ok: true, path: '/pos' },
      upsertRes: { status: 'REQUIRES_HUMAN_APPROVAL', riskLevel: 'YELLOW', requiresDiffPreview: true, targetCommandId: 'customers.parties.upsert' },
    });

    const partyCount = await env.DB.prepare(`SELECT COUNT(*) AS cnt FROM crm_parties`).first<{ cnt: number }>();
    expect(partyCount?.cnt).toBe(0);
    const propRows = await env.DB.prepare(`SELECT disposition, target_command_id FROM kernel_ai_proposals`).all<{ disposition: string; target_command_id: string }>();
    expect(propRows.results).toEqual([{ disposition: 'PENDING', target_command_id: 'customers.parties.upsert' }]);

    expect(sanitizeInternalSpaPath('/pos')).toBe('/pos');
    expect(sanitizeInternalSpaPath('/customers/list?tab=vip&page=2')).toBe('/customers/list?tab=vip&page=2');
    for (const badPath of ['https://evil.com', '//evil.com', 'javascript:alert(1)', '/pos/../admin']) {
      expect(() => sanitizeInternalSpaPath(badPath)).toThrow();
      await expect(toolset.provider.fns.ui_navigate!({ path: badPath })).rejects.toThrow();
      await expect(
        runStaffCodemodeSandbox({ loader: env.LOADER, provider: toolset.provider, code: `async () => await codemode.ui_navigate({ path: ${JSON.stringify(badPath)} })` }),
      ).rejects.toThrow();
    }
  });

  it('Test 5 (Cross-Org / Cross-Tenant Isolation): enforces actor.tenantId and assertOrgScope in server interceptor', async () => {
    const db = createD1Client(env.DB);
    const executeGreenSpy = vi.fn(async () => ({ items: [] }));

    const toolset = buildStaffCodemodeToolset({
      db, profile: makeProfile('ten_1'),
      actor: { id: 'usr_north', tenantId: 'ten_1', orgId: 'org_1_north', orgPath: '/org_1/north', perms: ['*'] },
      commands: INTERCEPT_COMMANDS, executeGreenCommand: executeGreenSpy,
    });

    await expect(toolset.provider.fns.customers_parties_list!({ orgId: 'org_1_south' })).rejects.toMatchObject({ code: 'FORBIDDEN_ORG_SCOPE', status: 403 });
    await expect(
      runStaffCodemodeSandbox({ loader: env.LOADER, provider: toolset.provider, code: `async () => await codemode.customers_parties_list({ orgId: 'org_1_south' })` }),
    ).rejects.toThrow(/FORBIDDEN_ORG_SCOPE/);

    await expect(
      toolset.provider.fns.customers_parties_upsert!({ tenantId: 'ten_2', displayName: 'Cross Tenant Probe', rolesMask: ['customer'] }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND', status: 404 });
    await expect(
      runStaffCodemodeSandbox({ loader: env.LOADER, provider: toolset.provider, code: `async () => await codemode.customers_parties_list({ tenantId: 'ten_2' })` }),
    ).rejects.toThrow(/NOT_FOUND/);

    await expect(toolset.provider.fns.customers_parties_list!({ orgId: 'org_2' })).rejects.toMatchObject({ code: 'NOT_FOUND', status: 404 });
    await expect(
      runStaffCodemodeSandbox({ loader: env.LOADER, provider: toolset.provider, code: `async () => await codemode.customers_parties_list({ orgId: 'org_2' })` }),
    ).rejects.toThrow(/NOT_FOUND/);

    expect(executeGreenSpy).not.toHaveBeenCalled();
    const propCount = await env.DB.prepare(`SELECT COUNT(*) AS cnt FROM kernel_ai_proposals`).first<{ cnt: number }>();
    expect(propCount?.cnt).toBe(0);
  });
});
