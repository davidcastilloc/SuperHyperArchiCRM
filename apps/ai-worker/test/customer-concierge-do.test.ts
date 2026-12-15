import { env } from 'cloudflare:test';
import { getCurrentPeriodYm } from '@shac/mod-ai-agents';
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
import { MAX_CONCIERGE_TURNS } from '../src/customer-concierge-agent.js';
import { applySqlScript, makeProfile, seedTenantsAndOrgs } from './test-helpers.js';

describe('T-AI-09d CustomerConciergeAgent DO 40-turn sliding window & Tenant Lock', () => {
  beforeAll(async () => {
    for (const sql of [sql0001, sql0002, sql0003, sql0004, sql0005, sql0006, sql0007, sql0008, sql0009]) {
      await applySqlScript(env.DB, sql);
    }
    await seedTenantsAndOrgs(env.DB);
  });

  beforeEach(async () => {
    const profile = makeProfile(['core', 'iam', 'customers', 'catalog', 'pos', 'automation']);
    await env.CONFIG_KV.put('profile:current', JSON.stringify(profile));
    const nowSec = Math.floor(Date.now() / 1000);
    await env.DB.batch([
      env.DB.prepare('DELETE FROM ai_usage_ledger'),
      env.DB.prepare(
        `INSERT INTO ai_usage_ledger (id, tenant_id, org_id, agent_kind, provider_mode, model_id, period_ym, turns_count, input_tokens, output_tokens, estimated_cost_minor, updated_at)
         VALUES ('usg_do_fb', 'ten_1', 'org_1', 'customer_concierge', 'managed', 'm', ?1, 1000, 0, 0, 0, ?2)`,
      ).bind(getCurrentPeriodYm(nowSec), nowSec),
    ]);
  });

  it('enforces MAX_CONCIERGE_TURNS (40) and DO_TENANT_MISMATCH (403) on persisted DO stub', async () => {
    const doStub = env.CUSTOMER_CONCIERGE_AGENT!.get(
      env.CUSTOMER_CONCIERGE_AGENT!.idFromName('ten_1:org_1:cust:sess_do_40'),
    );
    for (let turn = 1; turn <= MAX_CONCIERGE_TURNS; turn += 1) {
      const okTurn = await doStub.fetch('https://concierge-agent/turn', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tenantId: 'ten_1', orgId: 'org_1', sessionId: 'sess_do_40', prompt: `Latte turn ${turn}` }),
      });
      expect(okTurn.status).toBe(200);
    }

    const hijackTurn = await doStub.fetch('https://concierge-agent/turn', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tenantId: 'ten_2', orgId: 'org_2', sessionId: 'sess_do_40', prompt: 'Steal state' }),
    });
    expect(hijackTurn.status).toBe(403);
    expect(await hijackTurn.json()).toMatchObject({ error: { code: 'DO_TENANT_MISMATCH' } });
    expect((await doStub.fetch('https://concierge-agent/state?tenantId=ten_2')).status).toBe(403);
    expect(await (await doStub.fetch('https://concierge-agent/state?tenantId=ten_1&orgId=org_1')).json())
      .toMatchObject({ tenantId: 'ten_1', turnsCount: 40 });

    const turn41 = await doStub.fetch('https://concierge-agent/turn', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tenantId: 'ten_1', orgId: 'org_1', sessionId: 'sess_do_40', prompt: 'Turn 41 blocked' }),
    });
    expect(turn41.status).toBe(429);
    expect(await turn41.json()).toMatchObject({ error: { code: 'CONVERSATION_TURN_LIMIT_EXCEEDED' } });
  });
});
