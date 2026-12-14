import { env } from 'cloudflare:test';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import sql0001 from '../../../packages/db-d1/migrations/0001_phase1_iam_core.sql?raw';
import sql0002 from '../../../packages/db-d1/migrations/0002_phase2_universal_trunk.sql?raw';
import sql0003 from '../../../packages/db-d1/migrations/0003_phase3_pos_wms_regional.sql?raw';
import sql0004 from '../../../packages/db-d1/migrations/0004_phase6_spaces_leases.sql?raw';
import sql0005 from '../../../packages/db-d1/migrations/0005_phase7_services_cases_finance_portal.sql?raw';
import sql0006 from '../../../packages/db-d1/migrations/0006_phase8_physical_iot.sql?raw';
import sql0007 from '../../../packages/db-d1/migrations/0007_hardening_outbox_and_audit.sql?raw';
import sql0008 from '../../../packages/db-d1/migrations/0008_hash_chain_audit_and_cf_indexes.sql?raw';
import sql0009 from '../../../packages/db-d1/migrations/0009_ai_agent_platform.sql?raw';
import {
  executeStaffCopilotTurn,
  type StaffCopilotDoState,
  type StaffCopilotTurnInput,
} from '../src/staff-copilot-agent.js';
import { applySqlScript, makeProfile, seedTenantsAndOrgs } from './test-helpers.js';

const ACTIVE_MODULES = ['iam', 'customers', 'catalog', 'pos', 'wms', 'portal', 'services'];
const INITIAL_STATE: StaffCopilotDoState = {
  tenantId: '',
  orgId: '',
  conversationId: '',
  lastRoutePath: '/portal',
  turnsCount: 0,
  updatedAt: 0,
};

describe('ADR-118 P1 StaffCopilotAgent operational reliability (no silent greeting fallback)', () => {
  beforeAll(async () => {
    for (const sql of [sql0001, sql0002, sql0003, sql0004, sql0005, sql0006, sql0007, sql0008, sql0009]) {
      await applySqlScript(env.DB, sql);
    }
    await seedTenantsAndOrgs(env.DB);
  });

  beforeEach(async () => {
    await env.DB.batch([
      env.DB.prepare('DELETE FROM kernel_ai_proposals'),
      env.DB.prepare('DELETE FROM crm_parties'),
    ]);
  });

  const baseInput: StaffCopilotTurnInput = {
    tenantId: 'ten_1',
    orgId: 'org_1',
    orgPath: '/org_1',
    conversationId: 'conv_adr118',
    routeContext: '/portal',
    actor: { id: 'usr_1', type: 'staff', perms: ['*'] },
    prompt: '',
  };

  it('1. executes pos_sales_top_products via direct tool call or bare fenced await and never returns canned greeting', async () => {
    const profile = makeProfile(ACTIVE_MODULES);
    const directRun = vi.fn()
      .mockResolvedValueOnce({
        response: '',
        tool_calls: [{ id: 'tc_1', name: 'pos_sales_top_products', arguments: '{}' }],
      })
      .mockResolvedValueOnce({ response: 'No hay ventas registradas todavia.' });
    const out1 = await executeStaffCopilotTurn(
      { ...env, AI: { run: directRun }, AI_GATEWAY_ID: 'shac-gw' },
      profile,
      INITIAL_STATE,
      { ...baseInput, prompt: '¿Cuáles son los productos más vendidos?' },
    );
    expect(out1.replyText).not.toContain('¡Hola! Soy Clippy Operativo');
    expect(out1.replyText).toContain('ventas');
    expect(Number((directRun.mock.calls[0]?.[1] as Record<string, unknown> | undefined)?.max_tokens ?? 0)).toBeGreaterThanOrEqual(768);
    expect(Number((directRun.mock.calls[1]?.[1] as Record<string, unknown> | undefined)?.max_tokens ?? 0)).toBeGreaterThanOrEqual(1024);

    const bareAwaitRun = vi.fn()
      .mockResolvedValueOnce({
        response: '```js\nawait codemode.pos_sales_top_products({ limit: 5 })\n```',
      })
      .mockResolvedValueOnce({ response: 'Top productos consultados: sin ordenes hoy.' });
    const out2 = await executeStaffCopilotTurn(
      { ...env, AI: { run: bareAwaitRun }, AI_GATEWAY_ID: 'shac-gw' },
      profile,
      INITIAL_STATE,
      { ...baseInput, prompt: '¿Cuáles son los productos más vendidos?' },
    );
    expect(out2.snippet).toContain('pos_sales_top_products');
    expect(out2.replyText).not.toContain('¡Hola! Soy Clippy Operativo');
    expect(out2.replyText).toMatch(/Consulta ejecutada en el CRM/i);
  });

  it('2. resolves "llévame a clientes" to /parties via direct ui_navigate or unprefixed path without falling back to greeting', async () => {
    const profile = makeProfile(ACTIVE_MODULES);
    const navRun = vi.fn().mockResolvedValueOnce({
      response: '',
      tool_calls: [{ id: 'tc_nav', name: 'ui_navigate', arguments: JSON.stringify({ path: 'clientes' }) }],
    });
    const out = await executeStaffCopilotTurn(
      { ...env, AI: { run: navRun }, AI_GATEWAY_ID: 'shac-gw' },
      profile,
      INITIAL_STATE,
      { ...baseInput, prompt: 'llévame a clientes' },
    );
    expect(out.navigationAction).toEqual({ path: '/parties' });
    expect(out.replyText).toBe('Abriendo /parties.');
    expect(out.replyText).not.toContain('¡Hola! Soy Clippy Operativo');
  });

  it('3. retries empty first LLM response for customer creation and returns clear operational retry message if still empty', async () => {
    const profile = makeProfile(ACTIVE_MODULES);
    const retryRun = vi.fn()
      .mockResolvedValueOnce({ response: '' })
      .mockResolvedValueOnce({
        response: '',
        tool_calls: [{
          id: 'tc_party',
          name: 'customers_parties_upsert',
          arguments: JSON.stringify({
            displayName: '[QA-E2E] Copilot Aprobado',
            primaryEmail: 'qa-e2e-copilot1@example.com',
            rolesMask: ['customer'],
          }),
        }],
      });
    const outOk = await executeStaffCopilotTurn(
      { ...env, AI: { run: retryRun }, AI_GATEWAY_ID: 'shac-gw' },
      profile,
      INITIAL_STATE,
      {
        ...baseInput,
        prompt: 'Crea el cliente [QA-E2E] Copilot Aprobado con correo qa-e2e-copilot1@example.com',
      },
    );
    expect(retryRun).toHaveBeenCalledTimes(2);
    expect(outOk.proposals).toHaveLength(1);
    expect(outOk.proposals[0]).toMatchObject({ targetCommandId: 'customers.parties.upsert', riskLevel: 'YELLOW' });
    expect(outOk.replyText).not.toContain('¡Hola! Soy Clippy Operativo');

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const alwaysEmptyRun = vi.fn().mockResolvedValue({ response: '' });
    const outEmpty = await executeStaffCopilotTurn(
      { ...env, AI: { run: alwaysEmptyRun }, AI_GATEWAY_ID: 'shac-gw' },
      profile,
      INITIAL_STATE,
      {
        ...baseInput,
        prompt: 'Crea el cliente [QA-E2E] Copilot Aprobado con correo qa-e2e-copilot1@example.com',
      },
    );
    expect(alwaysEmptyRun).toHaveBeenCalledTimes(2);
    expect(warnSpy).toHaveBeenCalled();
    expect(outEmpty.replyText).not.toContain('¡Hola! Soy Clippy Operativo');
    expect(outEmpty.replyText).toMatch(/reintent|procesar/i);
    warnSpy.mockRestore();

    const greetRun = vi.fn().mockResolvedValue({ response: "I'm happy to help you, but I don't see a specific question." });
    const greetOut = await executeStaffCopilotTurn(
      { ...env, AI: { run: greetRun }, AI_GATEWAY_ID: 'shac-gw' },
      profile,
      INITIAL_STATE,
      { ...baseInput, prompt: 'hola' },
    );
    expect(greetRun).toHaveBeenCalledTimes(0);
    expect(greetOut.replyText).toContain('¡Hola! Soy Clippy Operativo');

    const enGreetOut = await executeStaffCopilotTurn(
      { ...env, AI: { run: greetRun }, AI_GATEWAY_ID: 'shac-gw' },
      profile,
      INITIAL_STATE,
      { ...baseInput, prompt: 'hello' },
    );
    expect(greetRun).toHaveBeenCalledTimes(0);
    expect(enGreetOut.replyText).toContain("Hi! I'm Clippy Operativo");
  });
});
