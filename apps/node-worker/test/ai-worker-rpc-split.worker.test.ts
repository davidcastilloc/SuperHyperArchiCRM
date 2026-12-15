import { env } from 'cloudflare:test';
import { generateEd25519KeyPair, signJwtEdDsa } from '@shac/kernel';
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
import shacWidgetSource from '../../web-spa/public/shac-widget.js?raw';
import { invalidateProfileCache, workerApp, type WorkerEnv } from '../src/router.js';
import { applySqlScript, makeProfile, seedTenantsAndOrgs } from './test-helpers.js';

const NOW = 1797100000;

describe('ADR-120 Multi-Worker Service Binding RPC (shac-node-worker <-> shac-ai-worker)', () => {
  let publicKeyJwkJson = '';
  let ten1AdminToken = '';
  let ten2AdminToken = '';

  beforeAll(async () => {
    for (const sql of [sql0001, sql0002, sql0003, sql0004, sql0005, sql0006, sql0007, sql0008, sql0009]) {
      await applySqlScript(env.DB, sql);
    }
    await seedTenantsAndOrgs(env.DB);
    const keys = await generateEd25519KeyPair();
    publicKeyJwkJson = JSON.stringify(keys.publicKeyJwk);
    ten1AdminToken = await signJwtEdDsa(
      { sub: 'usr_rpc_1', tenantId: 'ten_1', orgId: 'org_1', orgPath: '/org_1', actorType: 'staff', perms: ['*'] },
      keys.privateKeyJwk,
      600,
    );
    ten2AdminToken = await signJwtEdDsa(
      { sub: 'usr_rpc_2', tenantId: 'ten_2', orgId: 'org_2', orgPath: '/org_2', actorType: 'staff', perms: ['*'] },
      keys.privateKeyJwk,
      600,
    );
  });

  beforeEach(async () => {
    const profile = makeProfile(['core', 'iam', 'customers', 'catalog', 'pos', 'portal', 'automation']);
    profile.entitlements.aiCopilotEnabled = true;
    await env.CONFIG_KV.put('profile:current', JSON.stringify(profile));
    invalidateProfileCache();
    await env.DB.batch([
      env.DB.prepare('DELETE FROM ai_knowledge_docs'),
      env.DB.prepare('DELETE FROM ai_agent_profiles'),
      env.DB.prepare('DELETE FROM ai_usage_ledger'),
    ]);
  });

  it('1. enforces CORS allowlist on GET and OPTIONS /api/public/ai/config via real AI_WORKER RPC', async () => {
    expect(env.AI_WORKER).toBeDefined();
    await env.DB.prepare(
      `INSERT INTO ai_agent_profiles
        (id, tenant_id, org_id, agent_kind, display_name, tone, allowed_origins_json, is_enabled, config_json, created_at, updated_at)
       VALUES ('prof_rpc_pub', 'ten_1', 'org_1', 'customer_concierge', 'RPC Concierge', 'warm', '["https://portal.pc911.test"]', 1, '{"brandColor":"#2563eb"}', ?1, ?1)`,
    ).bind(NOW).run();

    const realEnv = { ...env, JWT_PUBLIC_KEY_JWK: publicKeyJwkJson } as WorkerEnv;
    const preflightOk = await workerApp.request(
      'https://crm.example.com/api/public/ai/config?tenantId=ten_1',
      { method: 'OPTIONS', headers: { Origin: 'https://portal.pc911.test' } },
      realEnv,
    );
    expect(preflightOk.status).toBe(204);
    expect(preflightOk.headers.get('Access-Control-Allow-Origin')).toBe('https://portal.pc911.test');

    const getOk = await workerApp.request(
      'https://crm.example.com/api/public/ai/config?tenantId=ten_1',
      { method: 'GET', headers: { Origin: 'https://portal.pc911.test' } },
      realEnv,
    );
    expect(getOk.status).toBe(200);
    expect(getOk.headers.get('Access-Control-Allow-Origin')).toBe('https://portal.pc911.test');
    expect(await getOk.json()).toMatchObject({
      ok: true,
      tenantId: 'ten_1',
      orgId: 'org_1',
      displayName: 'RPC Concierge',
      isEnabled: true,
    });

    const getEvil = await workerApp.request(
      'https://crm.example.com/api/public/ai/config?tenantId=ten_1',
      { method: 'GET', headers: { Origin: 'https://evil.example' } },
      realEnv,
    );
    expect(getEvil.status).toBe(403);
    expect(await getEvil.json()).toMatchObject({ error: { code: 'ORIGIN_NOT_ALLOWED' } });
  });

  it('2. isolates KB docs and AI profiles across tenants via real AI_WORKER Service Binding RPC', async () => {
    const realEnv = { ...env, JWT_PUBLIC_KEY_JWK: publicKeyJwkJson } as WorkerEnv;

    const createRes = await workerApp.request(
      'https://crm.example.com/api/ai/kb/docs',
      {
        method: 'POST',
        headers: { authorization: `Bearer ${ten1AdminToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          title: 'Politica RPC Ten1',
          category: 'policies',
          contentText: 'Garantia de 90 dias exclusiva de Tenant 1.',
          isPublic: false,
        }),
      },
      realEnv,
    );
    expect(createRes.status).toBe(201);

    const listTen1 = await workerApp.request(
      'https://crm.example.com/api/ai/kb/docs',
      { method: 'GET', headers: { authorization: `Bearer ${ten1AdminToken}` } },
      realEnv,
    );
    expect(listTen1.status).toBe(200);
    const body1 = (await listTen1.json()) as { ok: true; items: Array<{ title: string }> };
    expect(body1.items.map((d) => d.title)).toEqual(['Politica RPC Ten1']);

    const listTen2 = await workerApp.request(
      'https://crm.example.com/api/ai/kb/docs',
      { method: 'GET', headers: { authorization: `Bearer ${ten2AdminToken}` } },
      realEnv,
    );
    expect(listTen2.status).toBe(200);
    const body2 = (await listTen2.json()) as { ok: true; items: unknown[] };
    expect(body2.items).toEqual([]);

    const profTen1 = await workerApp.request(
      'https://crm.example.com/api/ai/kb/profiles',
      { method: 'GET', headers: { authorization: `Bearer ${ten1AdminToken}` } },
      realEnv,
    );
    expect(profTen1.status).toBe(200);
    expect(await profTen1.json()).toMatchObject({ ok: true, planTier: 'starter' });
  });

  it('3. fails controlled with 503 AI_WORKER_UNAVAILABLE when AI_WORKER is absent & preserves /shac-widget.js contract', async () => {
    const degradedEnv = { ...env, JWT_PUBLIC_KEY_JWK: publicKeyJwkJson, AI_WORKER: undefined } as WorkerEnv;

    const healthRes = await workerApp.request('https://crm.example.com/api/health', { method: 'GET' }, degradedEnv);
    expect(healthRes.status).toBe(200);

    const staffDegraded = await workerApp.request(
      'https://crm.example.com/api/ai/staff/chat',
      {
        method: 'POST',
        headers: { authorization: `Bearer ${ten1AdminToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ prompt: 'Hola' }),
      },
      degradedEnv,
    );
    expect(staffDegraded.status).toBe(503);
    expect(await staffDegraded.json()).toMatchObject({ error: { code: 'AI_WORKER_UNAVAILABLE' } });

    const kbDegraded = await workerApp.request(
      'https://crm.example.com/api/ai/kb/docs',
      { method: 'GET', headers: { authorization: `Bearer ${ten1AdminToken}` } },
      degradedEnv,
    );
    expect(kbDegraded.status).toBe(503);
    expect(await kbDegraded.json()).toMatchObject({ error: { code: 'AI_WORKER_UNAVAILABLE' } });

    const pubDegraded = await workerApp.request(
      'https://crm.example.com/api/public/ai/chat',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sessionId: 'sess_down', prompt: 'Hola' }),
      },
      degradedEnv,
    );
    expect(pubDegraded.status).toBe(503);
    expect(await pubDegraded.json()).toMatchObject({ error: { code: 'AI_WORKER_UNAVAILABLE' } });

    const widgetBytes = new TextEncoder().encode(shacWidgetSource).byteLength;
    expect(widgetBytes).toBeGreaterThan(200);
    expect(widgetBytes).toBeLessThan(8192);
    expect(shacWidgetSource).toContain('/api/public/ai/config');
    expect(shacWidgetSource).toContain('/api/public/ai/chat');
  });
});
