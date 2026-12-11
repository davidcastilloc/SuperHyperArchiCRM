import { env } from 'cloudflare:test';
import { aiAgentProfiles, aiUsageLedger, createD1Client, wrapD1WithCounter } from '@shac/db-d1';
import type { AiProviderEntitlements, TenantMarketProfile } from '@shac/kernel';
import { and, eq } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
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
  classifyCommandRisk,
  DEFAULT_PLAN_LIMITS,
  evaluateTenantAiQuota,
  getCurrentPeriodYm,
  recordTenantAiUsage,
} from '../src/risk-and-quota.js';

function makeProfile(tenantId: string, aiProvider?: AiProviderEntitlements): TenantMarketProfile {
  return {
    deploymentId: 'dep_ai_test',
    tenantId,
    editionPreset: 'omni-enterprise',
    regionPack: 've',
    activeModules: ['iam', 'customers', 'catalog', 'pos', 'finance', 'automation'],
    vocabulary: {
      partySingular: 'Cliente', partyPlural: 'Clientes', orderSingular: 'Orden',
      branchSingular: 'Sede', spaceSingular: 'Espacio', caseSingular: 'Caso',
    },
    currency: {
      baseCurrency: 'USD', operatingCurrencies: ['USD', 'VES'],
      rateSource: 'bcv', enforceAccountCurrencyMatch: true,
    },
    entitlements: {
      maxBranches: 10, maxPosRegisters: 20, maxSpacesOrUnits: 100,
      aiCopilotEnabled: true, customEntitiesLimit: 25,
      ...(aiProvider ? { aiProvider } : {}),
    },
    federation: {
      enabled: false, nodeDid: `did:shac:${tenantId}`, publishPublicCatalog: false,
      acceptPeerB2BOrders: false, consolidateLowStockHours: 24, allowedSupplierDids: [],
    },
    updatedAt: '2026-12-11T00:00:00.000Z',
  };
}

async function applySqlScript(db: D1Database, sqlText: string): Promise<void> {
  const stmts = sqlText.replace(/--.*$/gm, '').split(';').map((s) => s.trim()).filter(Boolean);
  for (const stmt of stmts) await db.prepare(stmt).run();
}

describe('@shac/mod-ai-agents risk classifier & quota engine', () => {
  const nowSec = 1796950000;
  const periodYm = getCurrentPeriodYm(nowSec);

  beforeAll(async () => {
    for (const sql of [sql0001, sql0002, sql0003, sql0004, sql0005, sql0006, sql0007, sql0008, sql0009]) {
      await applySqlScript(env.DB, sql);
    }
    await env.DB.batch([
      env.DB.prepare(
        `INSERT OR IGNORE INTO iam_tenants (id, slug, name, primary_currency, default_locale, status, created_at, updated_at)
         VALUES ('ten_1', 'ten-1', 'Tenant 1', 'USD', 'es-VE', 'active', ?, ?)`,
      ).bind(nowSec, nowSec),
      env.DB.prepare(
        `INSERT OR IGNORE INTO iam_organizations (id, tenant_id, parent_id, root_id, tree_path, depth, slug, name, org_kind, timezone, is_primary, is_active, created_at, updated_at)
         VALUES ('org_1', 'ten_1', NULL, 'org_1', '/org_1', 0, 'hq-1', 'HQ 1', 'company', 'UTC', 1, 1, ?, ?)`,
      ).bind(nowSec, nowSec),
    ]);
  });

  beforeEach(async () => {
    await env.DB.batch([
      env.DB.prepare(`DELETE FROM ai_usage_ledger`),
      env.DB.prepare(`DELETE FROM ai_agent_profiles`),
    ]);
  });

  it('classifyCommandRisk marks GREEN, YELLOW, and RED (including closed default)', () => {
    const green = [
      { id: 'custom.read', mcp: { readOnlyHint: true } },
      { id: 'custom.fetch', method: 'GET' },
      { id: 'ui.navigate' },
      { id: 'customers.parties.list', method: 'GET' },
      { id: 'catalog.products.list', method: 'GET' },
      { id: 'catalog.pricing.quote', method: 'POST', mcp: { readOnlyHint: true } },
      { id: 'automation.rules.evaluate', method: 'POST', mcp: { readOnlyHint: true } },
    ];
    for (const spec of green) {
      const r = classifyCommandRisk(spec);
      expect(r.level, spec.id).toBe('GREEN');
      expect(r.requiresDiffPreview).toBe(false);
      expect(r.requiresHumanApproval).toBe(false);
    }

    const yellow: Array<[{ id: string; method?: string }, Record<string, unknown>]> = [
      [{ id: 'customers.parties.upsert', method: 'POST' }, { displayName: 'Ana' }],
      [{ id: 'customers.interactions.upsert', method: 'POST' }, { summary: 'Call' }],
      [{ id: 'customers.deals.create', method: 'POST' }, { title: 'Draft Quote', discountBps: 1000 }],
      [{ id: 'ai.kb.upsert', method: 'POST' }, { title: 'FAQ', contentText: '9-5' }],
      [{ id: 'catalog.products.upsert', method: 'POST' }, { sku: 'DRAFT-1', name: 'Draft Widget' }],
    ];
    for (const [spec, payload] of yellow) {
      const r = classifyCommandRisk(spec, payload);
      expect(r.level, spec.id).toBe('YELLOW');
      expect(r.requiresDiffPreview).toBe(true);
      expect(r.requiresHumanApproval).toBe(true);
    }

    const red: Array<[{ id: string; method?: string }, Record<string, unknown>?]> = [
      [{ id: 'customers.parties.upsert', method: 'POST' }, { items: [{ displayName: 'A' }, { displayName: 'B' }] }],
      [{ id: 'iam.orgs.create', method: 'POST' }, { name: 'Branch' }],
      [{ id: 'system.profile.patch', method: 'PATCH' }, { commerce: { pinLength: 6 } }],
      [{ id: 'iam.pin.change', method: 'POST' }, { pinLength: 6 }],
      [{ id: 'regional.tax.patch', method: 'PATCH' }, { taxRateBps: 1600 }],
      [{ id: 'finance.journal.post', method: 'POST' }, { amountMinor: 5000 }],
      [{ id: 'pos.shifts.close', method: 'POST' }, { countedMinor: 1000 }],
      [{ id: 'pos.closing.reconcile', method: 'POST' }, {}],
      [{ id: 'catalog.rates.upsert', method: 'POST' }, { rateMicros: 50_000_000 }],
      [{ id: 'catalog.products.upsert', method: 'POST' }, { id: 'prod_1', name: 'Item' }],
      [{ id: 'catalog.products.upsert', method: 'POST' }, { sku: 'S1', basePriceMinor: 1500 }],
      [{ id: 'customers.deals.create', method: 'POST' }, { title: 'VIP', discountBps: 1001 }],
      [{ id: 'custom.unknown.mutate', method: 'POST' }, { foo: 'bar' }],
    ];
    for (const [spec, payload] of red) {
      const r = classifyCommandRisk(spec, payload);
      expect(r.level, spec.id).toBe('RED');
      expect(r.requiresDiffPreview).toBe(true);
      expect(r.requiresHumanApproval).toBe(true);
    }
  });

  it('applies default starter limits when omitted and explicit growth/pro limits', async () => {
    expect(DEFAULT_PLAN_LIMITS.starter).toEqual({
      monthlyStaffTurnsLimit: 300, monthlyCustomerTurnsLimit: 1000, allowByok: false,
    });
    const db = createD1Client(env.DB);
    const omitted = await evaluateTenantAiQuota(db, makeProfile('ten_1'), {
      orgId: 'org_1', agentKind: 'staff_copilot', periodYm,
    });
    expect(omitted.turnsLimit).toBe(300);

    const growth = await evaluateTenantAiQuota(db, makeProfile('ten_1', {
      planTier: 'growth', monthlyStaffTurnsLimit: 2000, monthlyCustomerTurnsLimit: 5000,
      allowByok: true, customerAgentEnabled: true, whatsappEnabled: false,
    }), { orgId: 'org_1', agentKind: 'customer_concierge', periodYm });
    expect(growth.turnsLimit).toBe(5000);

    const pro = await evaluateTenantAiQuota(db, makeProfile('ten_1', {
      planTier: 'pro', monthlyStaffTurnsLimit: 5000, monthlyCustomerTurnsLimit: 5000,
      allowByok: true, customerAgentEnabled: true, whatsappEnabled: true,
    }), { orgId: 'org_1', agentKind: 'staff_copilot', periodYm });
    expect(pro.turnsLimit).toBe(5000);
  });

  it('evaluates 79%, 80%, and 100% quota thresholds in <= 2 D1 queries via db.batch', async () => {
    const db = createD1Client(env.DB);
    const starter = makeProfile('ten_1');
    const baseUsage = {
      tenantId: 'ten_1', orgId: 'org_1', agentKind: 'staff_copilot' as const,
      providerMode: 'managed' as const, modelId: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
      periodYm, nowSec,
    };

    await recordTenantAiUsage(db, { ...baseUsage, turnsDelta: 237, inputTokens: 1000, outputTokens: 500, estimatedCostMinor: 25 });
    const counted = wrapD1WithCounter(env.DB);
    const q79 = await evaluateTenantAiQuota(createD1Client(counted.db), starter, {
      orgId: 'org_1', agentKind: 'staff_copilot', periodYm,
    });
    expect(counted.getQueryCount()).toBeLessThanOrEqual(2);
    expect(q79).toMatchObject({ allowed: true, usagePct: 79, warning80Pct: false, fallbackDeterministic: false });

    await recordTenantAiUsage(db, { ...baseUsage, turnsDelta: 3, inputTokens: 100, outputTokens: 50, estimatedCostMinor: 2 });
    const q80 = await evaluateTenantAiQuota(db, starter, { orgId: 'org_1', agentKind: 'staff_copilot', periodYm });
    expect(q80).toMatchObject({ allowed: true, turnsUsed: 240, usagePct: 80, warning80Pct: true, fallbackDeterministic: false });

    await recordTenantAiUsage(db, { ...baseUsage, turnsDelta: 60, inputTokens: 300, outputTokens: 150, estimatedCostMinor: 8 });
    const q100 = await evaluateTenantAiQuota(db, starter, { orgId: 'org_1', agentKind: 'staff_copilot', periodYm });
    expect(q100).toMatchObject({ allowed: false, turnsUsed: 300, usagePct: 100, warning80Pct: true, fallbackDeterministic: true });
  });

  it('handles BYOK bypass only when allowByok=true and api_key_enc is non-empty', async () => {
    const db = createD1Client(env.DB);
    await db.insert(aiAgentProfiles).values({
      id: 'prof_byok_1', tenantId: 'ten_1', orgId: 'org_1', agentKind: 'staff_copilot',
      displayName: 'Copilot BYOK', providerMode: 'byok', providerId: 'openai',
      modelId: 'gpt-4o-mini', apiKeyEnc: 'enc_v1_secret_key', isEnabled: true,
      createdAt: nowSec, updatedAt: nowSec,
    });
    await recordTenantAiUsage(db, {
      tenantId: 'ten_1', orgId: 'org_1', agentKind: 'staff_copilot', providerMode: 'managed',
      modelId: 'llama-3.3', periodYm, turnsDelta: 2000, inputTokens: 5000, outputTokens: 2000, estimatedCostMinor: 100, nowSec,
    });

    const growth = makeProfile('ten_1', {
      planTier: 'growth', monthlyStaffTurnsLimit: 2000, monthlyCustomerTurnsLimit: 5000,
      allowByok: true, customerAgentEnabled: true, whatsappEnabled: false,
    });
    expect(await evaluateTenantAiQuota(db, growth, { orgId: 'org_1', agentKind: 'staff_copilot', periodYm }))
      .toMatchObject({ allowed: true, providerMode: 'byok', bypassedManagedQuota: true, fallbackDeterministic: false });

    expect(await evaluateTenantAiQuota(db, makeProfile('ten_1'), { orgId: 'org_1', agentKind: 'staff_copilot', periodYm }))
      .toMatchObject({ allowed: false, providerMode: 'managed', bypassedManagedQuota: false, fallbackDeterministic: true });

    await db.update(aiAgentProfiles).set({ apiKeyEnc: '   ' }).where(eq(aiAgentProfiles.id, 'prof_byok_1'));
    expect(await evaluateTenantAiQuota(db, growth, { orgId: 'org_1', agentKind: 'staff_copilot', periodYm }))
      .toMatchObject({ allowed: false, providerMode: 'managed', bypassedManagedQuota: false, fallbackDeterministic: true });
  });

  it('atomically increments ai_usage_ledger and rejects non-integer or negative metrics', async () => {
    const db = createD1Client(env.DB);
    await expect(recordTenantAiUsage(db, {
      tenantId: 'ten_1', orgId: 'org_1', agentKind: 'staff_copilot', providerMode: 'managed',
      modelId: 'llama-3.3', periodYm, inputTokens: 10, outputTokens: 5, estimatedCostMinor: 1.5, nowSec,
    })).rejects.toThrow();
    await expect(recordTenantAiUsage(db, {
      tenantId: 'ten_1', orgId: 'org_1', agentKind: 'staff_copilot', providerMode: 'managed',
      modelId: 'llama-3.3', periodYm, inputTokens: -1, outputTokens: 5, estimatedCostMinor: 1, nowSec,
    })).rejects.toThrow();

    await recordTenantAiUsage(db, {
      tenantId: 'ten_1', orgId: 'org_1', agentKind: 'customer_concierge', providerMode: 'byok',
      modelId: 'gpt-4o-mini', periodYm, turnsDelta: 2, inputTokens: 150, outputTokens: 60, estimatedCostMinor: 7, nowSec,
    });
    await recordTenantAiUsage(db, {
      tenantId: 'ten_1', orgId: 'org_1', agentKind: 'customer_concierge', providerMode: 'byok',
      modelId: 'gpt-4o-mini', periodYm, turnsDelta: 3, inputTokens: 250, outputTokens: 90, estimatedCostMinor: 11, nowSec,
    });

    const rows = await db.select().from(aiUsageLedger).where(and(
      eq(aiUsageLedger.tenantId, 'ten_1'),
      eq(aiUsageLedger.orgId, 'org_1'),
      eq(aiUsageLedger.agentKind, 'customer_concierge'),
      eq(aiUsageLedger.providerMode, 'byok'),
      eq(aiUsageLedger.periodYm, periodYm),
    ));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ turnsCount: 5, inputTokens: 400, outputTokens: 150, estimatedCostMinor: 18 });
  });
});
