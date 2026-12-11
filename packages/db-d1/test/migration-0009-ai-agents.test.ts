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
  aiKnowledgeDocs,
  aiMessages,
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

describe('@shac/db-d1 Migration 0009 AI Agent Platform schema', () => {
  beforeAll(async () => {
    await applySqlScript(env.DB, migration0001Sql);
    await applySqlScript(env.DB, migration0002Sql);
    await applySqlScript(env.DB, migration0003Sql);
    await applySqlScript(env.DB, migration0004Sql);
    await applySqlScript(env.DB, migration0005Sql);
    await applySqlScript(env.DB, migration0006Sql);
    await applySqlScript(env.DB, migration0007Sql);
    await applySqlScript(env.DB, migration0008Sql);
    await applySqlScript(env.DB, migration0009Sql);
  });

  it('creates all 5 AI agent tables in sqlite_master and exposes db.query handlers', async () => {
    const result = await env.DB.prepare(
      `SELECT name FROM sqlite_master WHERE type = 'table'`,
    ).all<{ name: string }>();
    const names = new Set(result.results.map((r) => r.name));
    const expectedTables = [
      'ai_agent_profiles',
      'ai_knowledge_docs',
      'ai_conversations',
      'ai_messages',
      'ai_usage_ledger',
    ];

    for (const tbl of expectedTables) {
      expect(names.has(tbl), `missing table ${tbl}`).toBe(true);
    }

    const db = createD1Client(env.DB);
    expect(db.query.aiAgentProfiles).toBeDefined();
    expect(db.query.aiKnowledgeDocs).toBeDefined();
    expect(db.query.aiConversations).toBeDefined();
    expect(db.query.aiMessages).toBeDefined();
    expect(db.query.aiUsageLedger).toBeDefined();
  });

  it('supports batch inserts and tenant-scoped reads across ten_1 and ten_2', async () => {
    const db = createD1Client(env.DB);
    const now = 1765420000;

    await db.batch([
      db.insert(iamTenants).values({
        id: 'ten_1',
        slug: 'ten-one',
        name: 'Tenant One',
        createdAt: now,
        updatedAt: now,
      }),
      db.insert(iamTenants).values({
        id: 'ten_2',
        slug: 'ten-two',
        name: 'Tenant Two',
        createdAt: now,
        updatedAt: now,
      }),
      db.insert(iamOrganizations).values({
        id: 'org_1',
        tenantId: 'ten_1',
        rootId: 'org_1',
        treePath: '/org_1',
        slug: 'org-one',
        name: 'Org One',
        createdAt: now,
        updatedAt: now,
      }),
      db.insert(iamOrganizations).values({
        id: 'org_2',
        tenantId: 'ten_2',
        rootId: 'org_2',
        treePath: '/org_2',
        slug: 'org-two',
        name: 'Org Two',
        createdAt: now,
        updatedAt: now,
      }),
      db.insert(aiAgentProfiles).values({
        id: 'prof_1',
        tenantId: 'ten_1',
        orgId: 'org_1',
        agentKind: 'staff_copilot',
        displayName: 'Alpha Copilot',
        personaPrompt: 'Assist staff with CRM workflows.',
        tone: 'professional',
        providerMode: 'managed',
        providerId: 'workers-ai',
        modelId: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
        allowedOriginsJson: '["https://alpha.example"]',
        isEnabled: true,
        configJson: '{"maxTokens":1024}',
        createdAt: now,
        updatedAt: now,
      }),
      db.insert(aiAgentProfiles).values({
        id: 'prof_2',
        tenantId: 'ten_2',
        orgId: 'org_2',
        agentKind: 'customer_concierge',
        displayName: 'Beta Concierge',
        personaPrompt: 'Help customers track orders.',
        tone: 'friendly',
        providerMode: 'byok',
        providerId: 'openai',
        modelId: 'gpt-4o-mini',
        apiKeyEnc: 'enc_v1_secret',
        allowedOriginsJson: '["https://beta.example"]',
        isEnabled: true,
        configJson: '{}',
        createdAt: now,
        updatedAt: now,
      }),
      db.insert(aiKnowledgeDocs).values({
        id: 'kb_1',
        tenantId: 'ten_1',
        orgId: 'org_1',
        category: 'faq',
        title: 'Alpha Return Policy',
        contentText: 'Returns accepted within 30 days.',
        keywordsJson: '["returns","policy"]',
        isPublic: true,
        priority: 10,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      }),
      db.insert(aiKnowledgeDocs).values({
        id: 'kb_2',
        tenantId: 'ten_2',
        orgId: 'org_2',
        category: 'internal',
        title: 'Beta SLA',
        contentText: 'Respond in 2 hours.',
        keywordsJson: '["sla"]',
        isPublic: false,
        priority: 50,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      }),
      db.insert(aiConversations).values({
        id: 'conv_1',
        tenantId: 'ten_1',
        orgId: 'org_1',
        agentKind: 'staff_copilot',
        channel: 'web_app',
        visitorOrUserId: 'usr_1',
        routeContext: '/deals/deal_1',
        status: 'active',
        lastMessageAt: now,
        createdAt: now,
        updatedAt: now,
      }),
      db.insert(aiConversations).values({
        id: 'conv_2',
        tenantId: 'ten_2',
        orgId: 'org_2',
        agentKind: 'customer_concierge',
        channel: 'widget',
        visitorOrUserId: 'vis_2',
        status: 'handed_off',
        handoffSummary: 'Customer wants invoice copy.',
        assignedUserId: 'usr_2',
        lastMessageAt: now,
        createdAt: now,
        updatedAt: now,
      }),
      db.insert(aiMessages).values({
        id: 'msg_1',
        tenantId: 'ten_1',
        conversationId: 'conv_1',
        role: 'assistant',
        content: 'Here is the deal summary.',
        toolCallsJson: '[]',
        modelId: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
        inputTokens: 120,
        outputTokens: 45,
        estimatedCostMinor: 3,
        createdAt: now,
      }),
      db.insert(aiMessages).values({
        id: 'msg_2',
        tenantId: 'ten_2',
        conversationId: 'conv_2',
        role: 'user',
        content: 'Send me my invoice.',
        toolCallsJson: '[]',
        inputTokens: 15,
        outputTokens: 0,
        estimatedCostMinor: 0,
        createdAt: now,
      }),
      db.insert(aiUsageLedger).values({
        id: 'usg_1',
        tenantId: 'ten_1',
        orgId: 'org_1',
        agentKind: 'staff_copilot',
        providerMode: 'managed',
        modelId: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
        periodYm: '2026-12',
        turnsCount: 1,
        inputTokens: 120,
        outputTokens: 45,
        estimatedCostMinor: 3,
        updatedAt: now,
      }),
      db.insert(aiUsageLedger).values({
        id: 'usg_2',
        tenantId: 'ten_2',
        orgId: 'org_2',
        agentKind: 'customer_concierge',
        providerMode: 'byok',
        modelId: 'gpt-4o-mini',
        periodYm: '2026-12',
        turnsCount: 4,
        inputTokens: 800,
        outputTokens: 300,
        estimatedCostMinor: 12,
        updatedAt: now,
      }),
    ]);

    const t1Profiles = await db
      .select()
      .from(aiAgentProfiles)
      .where(eq(aiAgentProfiles.tenantId, 'ten_1'));
    expect(t1Profiles).toHaveLength(1);
    expect(t1Profiles[0]?.displayName).toBe('Alpha Copilot');

    const t2Docs = await db
      .select()
      .from(aiKnowledgeDocs)
      .where(eq(aiKnowledgeDocs.tenantId, 'ten_2'));
    expect(t2Docs).toHaveLength(1);
    expect(t2Docs[0]?.title).toBe('Beta SLA');

    const t1Convs = await db
      .select()
      .from(aiConversations)
      .where(eq(aiConversations.tenantId, 'ten_1'));
    expect(t1Convs).toHaveLength(1);
    expect(t1Convs[0]?.id).toBe('conv_1');

    const t1Msgs = await db
      .select()
      .from(aiMessages)
      .where(and(eq(aiMessages.tenantId, 'ten_1'), eq(aiMessages.conversationId, 'conv_1')));
    expect(t1Msgs).toHaveLength(1);
    expect(t1Msgs[0]?.estimatedCostMinor).toBe(3);

    const t2Usage = await db
      .select()
      .from(aiUsageLedger)
      .where(eq(aiUsageLedger.tenantId, 'ten_2'));
    expect(t2Usage).toHaveLength(1);
    expect(t2Usage[0]?.turnsCount).toBe(4);
  });

  it('rejects float or negative estimated_cost_minor in ai_usage_ledger and ai_messages', async () => {
    const now = 1765420000;

    await expect(
      env.DB.prepare(
        `INSERT INTO ai_usage_ledger
          (id, tenant_id, org_id, agent_kind, provider_mode, model_id, period_ym, turns_count, input_tokens, output_tokens, estimated_cost_minor, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
        .bind('usg_bad_float', 'ten_1', 'org_1', 'staff_copilot', 'managed', 'm1', '2026-11', 1, 10, 5, 12.5, now)
        .run(),
    ).rejects.toThrow(/CHECK constraint failed/i);

    await expect(
      env.DB.prepare(
        `INSERT INTO ai_usage_ledger
          (id, tenant_id, org_id, agent_kind, provider_mode, model_id, period_ym, turns_count, input_tokens, output_tokens, estimated_cost_minor, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
        .bind('usg_bad_neg', 'ten_1', 'org_1', 'staff_copilot', 'managed', 'm1', '2026-10', 1, 10, 5, -1, now)
        .run(),
    ).rejects.toThrow(/CHECK constraint failed/i);

    await expect(
      env.DB.prepare(
        `INSERT INTO ai_messages
          (id, tenant_id, conversation_id, role, content, input_tokens, output_tokens, estimated_cost_minor, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
        .bind('msg_bad_float', 'ten_1', 'conv_1', 'assistant', 'bad', 10, 5, 12.5, now)
        .run(),
    ).rejects.toThrow(/CHECK constraint failed/i);

    await expect(
      env.DB.prepare(
        `INSERT INTO ai_messages
          (id, tenant_id, conversation_id, role, content, input_tokens, output_tokens, estimated_cost_minor, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
        .bind('msg_bad_neg', 'ten_1', 'conv_1', 'assistant', 'bad', 10, 5, -1, now)
        .run(),
    ).rejects.toThrow(/CHECK constraint failed/i);
  });

  it('reads profile and monthly usage in <= 2 D1 queries via db.batch', async () => {
    const counted = wrapD1WithCounter(env.DB);
    const db = createD1Client(counted.db);

    const [profiles, usageRows] = await db.batch([
      db
        .select()
        .from(aiAgentProfiles)
        .where(
          and(
            eq(aiAgentProfiles.tenantId, 'ten_1'),
            eq(aiAgentProfiles.orgId, 'org_1'),
            eq(aiAgentProfiles.agentKind, 'staff_copilot'),
          ),
        ),
      db
        .select()
        .from(aiUsageLedger)
        .where(
          and(
            eq(aiUsageLedger.tenantId, 'ten_1'),
            eq(aiUsageLedger.orgId, 'org_1'),
            eq(aiUsageLedger.agentKind, 'staff_copilot'),
            eq(aiUsageLedger.periodYm, '2026-12'),
          ),
        ),
    ]);

    expect(counted.getQueryCount()).toBeLessThanOrEqual(2);
    expect(profiles).toHaveLength(1);
    expect(profiles[0]?.id).toBe('prof_1');
    expect(usageRows).toHaveLength(1);
    expect(usageRows[0]?.estimatedCostMinor).toBe(3);
  });
});
