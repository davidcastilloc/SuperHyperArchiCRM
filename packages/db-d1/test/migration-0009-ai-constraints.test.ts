import { env } from 'cloudflare:test';
import { and, eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import migration0001Sql from '../migrations/0001_phase1_iam_core.sql?raw';
import migration0002Sql from '../migrations/0002_phase2_universal_trunk.sql?raw';
import migration0003Sql from '../migrations/0003_phase3_pos_wms_regional.sql?raw';
import migration0004Sql from '../migrations/0004_phase6_spaces_leases.sql?raw';
import migration0005Sql from '../migrations/0005_phase7_services_cases_finance_portal.sql?raw';
import migration0006Sql from '../migrations/0006_phase8_physical_iot.sql?raw';
import migration0007Sql from '../migrations/0007_hardening_outbox_and_audit.sql?raw';
import migration0008Sql from '../migrations/0008_hash_chain_audit_and_cf_indexes.sql?raw';
import migration0009Sql from '../migrations/0009_ai_agent_platform.sql?raw';
import {
  aiAgentProfiles,
  aiConversations,
  aiUsageLedger,
  createD1Client,
  iamOrganizations,
  iamTenants,
  wrapD1WithCounter,
} from '../src/index.js';

async function applySqlScript(db: D1Database, sqlText: string): Promise<void> {
  const statements = sqlText
    .replace(/--.*$/gm, '')
    .split(';')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  for (const stmt of statements) {
    await db.prepare(stmt).run();
  }
}

describe('@shac/db-d1 Migration 0009 constraints & batch budget', () => {
  const now = 1765420000;

  beforeAll(async () => {
    for (const sql of [
      migration0001Sql, migration0002Sql, migration0003Sql, migration0004Sql,
      migration0005Sql, migration0006Sql, migration0007Sql, migration0008Sql, migration0009Sql,
    ]) {
      await applySqlScript(env.DB, sql);
    }

    const db = createD1Client(env.DB);
    await db.batch([
      db.insert(iamTenants).values({ id: 'ten_1', slug: 'ten-one', name: 'Tenant One', createdAt: now, updatedAt: now }),
      db.insert(iamOrganizations).values({
        id: 'org_1', tenantId: 'ten_1', rootId: 'org_1', treePath: '/org_1',
        slug: 'org-one', name: 'Org One', createdAt: now, updatedAt: now,
      }),
      db.insert(aiAgentProfiles).values({
        id: 'prof_1', tenantId: 'ten_1', orgId: 'org_1', agentKind: 'staff_copilot',
        displayName: 'Alpha Copilot', personaPrompt: 'Assist staff.', tone: 'professional',
        providerMode: 'managed', providerId: 'workers-ai', modelId: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
        allowedOriginsJson: '[]', isEnabled: true, configJson: '{}', createdAt: now, updatedAt: now,
      }),
      db.insert(aiConversations).values({
        id: 'conv_1', tenantId: 'ten_1', orgId: 'org_1', agentKind: 'staff_copilot',
        channel: 'web_app', visitorOrUserId: 'usr_1', status: 'active', lastMessageAt: now, createdAt: now, updatedAt: now,
      }),
      db.insert(aiUsageLedger).values({
        id: 'usg_1', tenantId: 'ten_1', orgId: 'org_1', agentKind: 'staff_copilot',
        providerMode: 'managed', modelId: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
        periodYm: '2026-12', turnsCount: 1, inputTokens: 120, outputTokens: 45, estimatedCostMinor: 3, updatedAt: now,
      }),
    ]);
  });

  it('rejects float or negative estimated_cost_minor in ai_usage_ledger and ai_messages', async () => {
    await expect(
      env.DB.prepare(
        `INSERT INTO ai_usage_ledger
          (id, tenant_id, org_id, agent_kind, provider_mode, model_id, period_ym, turns_count, input_tokens, output_tokens, estimated_cost_minor, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind('usg_bad_float', 'ten_1', 'org_1', 'staff_copilot', 'managed', 'm1', '2026-11', 1, 10, 5, 12.5, now).run(),
    ).rejects.toThrow(/CHECK constraint failed/i);

    await expect(
      env.DB.prepare(
        `INSERT INTO ai_usage_ledger
          (id, tenant_id, org_id, agent_kind, provider_mode, model_id, period_ym, turns_count, input_tokens, output_tokens, estimated_cost_minor, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind('usg_bad_neg', 'ten_1', 'org_1', 'staff_copilot', 'managed', 'm1', '2026-10', 1, 10, 5, -1, now).run(),
    ).rejects.toThrow(/CHECK constraint failed/i);

    await expect(
      env.DB.prepare(
        `INSERT INTO ai_messages
          (id, tenant_id, conversation_id, role, content, input_tokens, output_tokens, estimated_cost_minor, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind('msg_bad_float', 'ten_1', 'conv_1', 'assistant', 'bad', 10, 5, 12.5, now).run(),
    ).rejects.toThrow(/CHECK constraint failed/i);

    await expect(
      env.DB.prepare(
        `INSERT INTO ai_messages
          (id, tenant_id, conversation_id, role, content, input_tokens, output_tokens, estimated_cost_minor, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind('msg_bad_neg', 'ten_1', 'conv_1', 'assistant', 'bad', 10, 5, -1, now).run(),
    ).rejects.toThrow(/CHECK constraint failed/i);
  });

  it('reads profile and monthly usage in <= 2 D1 queries via db.batch', async () => {
    const counted = wrapD1WithCounter(env.DB);
    const db = createD1Client(counted.db);

    const [profiles, usageRows] = await db.batch([
      db.select().from(aiAgentProfiles).where(
        and(eq(aiAgentProfiles.tenantId, 'ten_1'), eq(aiAgentProfiles.orgId, 'org_1'), eq(aiAgentProfiles.agentKind, 'staff_copilot')),
      ),
      db.select().from(aiUsageLedger).where(
        and(eq(aiUsageLedger.tenantId, 'ten_1'), eq(aiUsageLedger.orgId, 'org_1'), eq(aiUsageLedger.agentKind, 'staff_copilot'), eq(aiUsageLedger.periodYm, '2026-12')),
      ),
    ]);

    expect(counted.getQueryCount()).toBeLessThanOrEqual(2);
    expect(profiles).toHaveLength(1);
    expect(profiles[0]?.id).toBe('prof_1');
    expect(usageRows).toHaveLength(1);
    expect(usageRows[0]?.estimatedCostMinor).toBe(3);
  });
});
