import { env } from 'cloudflare:test';
import { createD1Client } from '@shac/db-d1';
import { getDefaultRegionalCommerceConfig, type TenantMarketProfile } from '@shac/kernel';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import migration0001Sql from '../../../db-d1/migrations/0001_phase1_iam_core.sql?raw';
import migration0002Sql from '../../../db-d1/migrations/0002_phase2_universal_trunk.sql?raw';
import migration0005Sql from '../../../db-d1/migrations/0005_phase7_services_cases_finance_portal.sql?raw';
import migration0009Sql from '../../../db-d1/migrations/0009_ai_agent_platform.sql?raw';
import { executeCustomerConciergeTurn } from '../src/customer-concierge-runtime.js';
import type { LlmProviderAdapter } from '../src/ports.js';

function makeTestProfile(): TenantMarketProfile {
  return {
    deploymentId: 'dep_lang',
    tenantId: 'ten_1',
    editionPreset: 'omni-enterprise',
    regionPack: 've',
    activeModules: ['iam', 'customers', 'catalog', 'pos', 'portal', 'automation'],
    vocabulary: {
      partySingular: 'Cliente', partyPlural: 'Clientes', orderSingular: 'Pedido',
      branchSingular: 'Sucursal', spaceSingular: 'Caja', caseSingular: 'Ticket',
    },
    currency: { baseCurrency: 'USD', operatingCurrencies: ['USD', 'VES'], rateSource: 'bcv', enforceAccountCurrencyMatch: true },
    commerce: getDefaultRegionalCommerceConfig('ve'),
    entitlements: { maxBranches: 5, maxPosRegisters: 10, maxSpacesOrUnits: 10, aiCopilotEnabled: true, customEntitiesLimit: 25 },
    federation: { enabled: false, nodeDid: 'did:web:test.local', publishPublicCatalog: false, acceptPeerB2BOrders: false, consolidateLowStockHours: 24, allowedSupplierDids: [] },
    updatedAt: '2026-12-13T00:00:00.000Z',
  };
}

async function applySql(db: D1Database, sqlText: string): Promise<void> {
  const statements = sqlText.replace(/--.*$/gm, '').split(';').map((s) => s.trim()).filter(Boolean);
  for (const stmt of statements) await db.prepare(stmt).run();
}

describe('ADR-118 P2 CustomerConciergeAgent handoff_escalate language guard', () => {
  const NOW = 1_760_000_000;
  beforeAll(async () => {
    for (const s of [migration0001Sql, migration0002Sql, migration0005Sql, migration0009Sql]) await applySql(env.DB, s);
    await env.DB.batch([
      env.DB.prepare(`INSERT OR IGNORE INTO iam_tenants (id, slug, name, primary_currency, default_locale, status, created_at, updated_at) VALUES ('ten_1', 'ten-1', 'T1', 'USD', 'es-VE', 'active', ?, ?)`).bind(NOW, NOW),
      env.DB.prepare(`INSERT OR IGNORE INTO iam_organizations (id, tenant_id, parent_id, root_id, tree_path, depth, slug, name, org_kind, timezone, is_primary, is_active, created_at, updated_at) VALUES ('org_1', 'ten_1', NULL, 'org_1', '/org_1', 0, 'hq1', 'HQ 1', 'company', 'UTC', 1, 1, ?, ?)`).bind(NOW, NOW),
    ]);
  });

  beforeEach(async () => {
    await env.DB.batch([
      env.DB.prepare('DELETE FROM ai_conversations'),
      env.DB.prepare('DELETE FROM auto_inbox_ops'),
      env.DB.prepare('DELETE FROM comm_notifications'),
      env.DB.prepare('DELETE FROM comm_threads_and_messages'),
    ]);
  });

  it('normalizes English handoff_escalate reply to Spanish when customer prompt is in Spanish', async () => {
    const db = createD1Client(env.DB);
    const generateTurn = vi.fn<LlmProviderAdapter['generateTurn']>()
      .mockResolvedValueOnce({
        content: '',
        modelId: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
        inputTokens: 20, outputTokens: 12, estimatedCostMinor: 0, finishReason: 'tool_calls',
        toolCalls: [{ id: 'tc_h1', name: 'handoff_escalate', argumentsJson: JSON.stringify({ reason: 'hablar con asesor humano', urgency: 'normal' }) }],
      })
      .mockResolvedValueOnce({
        content: 'Your case [QA-E2E] has been escalated to a human advisor.',
        modelId: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
        inputTokens: 30, outputTokens: 14, estimatedCostMinor: 0, finishReason: 'stop', toolCalls: [],
      });

    const out = await executeCustomerConciergeTurn({
      db,
      profile: makeTestProfile(),
      orgId: 'org_1',
      conversationId: 'qa-e2e-concierge-002',
      userMessage: '[Context: route=/chat]\nNecesito hablar con un asesor humano por mi caso [QA-E2E]',
      skipQuotaCheck: true,
      nowSec: NOW,
      llmAdapter: { providerId: 'workers-ai', generateTurn },
    });

    expect(out.executedTools.map((t) => t.name)).toContain('handoff_escalate');
    expect(out.replyText).not.toContain('has been escalated to a human advisor');
    expect(out.replyText).toMatch(/escalada a un asesor humano/i);
  });

  it('prevents duplicate handoff_escalate calls and enforces explicit Spanish confirmation over generic Spanish filler', async () => {
    const db = createD1Client(env.DB);
    const generateTurn = vi.fn<LlmProviderAdapter['generateTurn']>()
      .mockResolvedValueOnce({
        content: '',
        modelId: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
        inputTokens: 20, outputTokens: 12, estimatedCostMinor: 0, finishReason: 'tool_calls',
        toolCalls: [
          { id: 'tc_h1', name: 'handoff_escalate', argumentsJson: JSON.stringify({ reason: 'soporte humano', urgency: 'normal' }) },
          { id: 'tc_h2', name: 'handoff_escalate', argumentsJson: JSON.stringify({ reason: 'soporte humano', urgency: 'normal' }) },
        ],
      })
      .mockResolvedValueOnce({
        content: 'Gracias por escribirnos, ¿en qué más puedo ayudarte hoy?',
        modelId: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
        inputTokens: 30, outputTokens: 14, estimatedCostMinor: 0, finishReason: 'stop', toolCalls: [],
      });

    const out = await executeCustomerConciergeTurn({
      db,
      profile: makeTestProfile(),
      orgId: 'org_1',
      conversationId: 'qa-retest-concierge-single',
      userMessage: 'Necesito hablar con un asesor humano',
      skipQuotaCheck: true,
      nowSec: NOW,
      llmAdapter: { providerId: 'workers-ai', generateTurn },
    });

    expect(out.executedTools.filter((t) => t.name === 'handoff_escalate')).toHaveLength(1);
    expect(generateTurn.mock.calls[1]?.[0]?.tools).toBeUndefined();
    expect(out.replyText).toMatch(/escalada a un asesor humano/i);
  });
});
