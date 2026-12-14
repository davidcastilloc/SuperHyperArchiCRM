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
import { invalidateProfileCache, workerApp, type WorkerEnv } from '../src/router.js';
import { applySqlScript, makeProfile, seedTenantsAndOrgs } from './test-helpers.js';

describe('ADR-118 P1 Public Forms (/forms <-> /f/:slug) immediate visibility & Cache-Control: no-store', () => {
  let publicKeyJwkJson = '';
  let adminToken = '';

  beforeAll(async () => {
    for (const sql of [sql0001, sql0002, sql0003, sql0004, sql0005, sql0006, sql0007, sql0008, sql0009]) {
      await applySqlScript(env.DB, sql);
    }
    await seedTenantsAndOrgs(env.DB);
    const keys = await generateEd25519KeyPair();
    publicKeyJwkJson = JSON.stringify(keys.publicKeyJwk);
    adminToken = await signJwtEdDsa(
      { sub: 'usr_1', tenantId: 'ten_1', orgId: 'org_1', orgPath: '/org_1', actorType: 'staff', perms: ['*'] },
      keys.privateKeyJwk,
      600,
    );
  });

  beforeEach(async () => {
    await env.CONFIG_KV.put(
      'profile:current',
      JSON.stringify(makeProfile(['iam', 'customers', 'catalog', 'portal', 'automation'])),
    );
    invalidateProfileCache();
    await env.DB.prepare('DELETE FROM doc_forms_and_submissions').run();
  });

  it('returns public form submission immediately in GET /api/portal/forms with no-store header', async () => {
    const testEnv = { ...env, JWT_PUBLIC_KEY_JWK: publicKeyJwkJson } as WorkerEnv;
    const createRes = await workerApp.request(
      'http://localhost/api/portal/forms',
      {
        method: 'POST',
        headers: { authorization: `Bearer ${adminToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          recordKind: 'form_definition',
          formSlug: 'qa-e2e-intake',
          schemaJson: JSON.stringify({
            title: 'Formulario qa-e2e-intake',
            fields: [{ name: 'nombre_completo', label: 'Nombre Completo', type: 'text', required: true }],
          }),
        }),
      },
      testEnv,
    );
    expect(createRes.status).toBe(201);

    const submitRes = await workerApp.request(
      'http://localhost/api/public/forms/qa-e2e-intake',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          answers: { nombre_completo: '[QA-E2E] Cliente Prueba', correo_electronico: 'qa-e2e@example.com' },
        }),
      },
      testEnv,
    );
    expect(submitRes.status).toBe(201);
    const submitted = (await submitRes.json()) as { ok: boolean; submissionId: string; status: string };
    expect(submitted.ok).toBe(true);
    expect(submitted.status).toBe('SUBMITTED');

    const listRes = await workerApp.request(
      'http://localhost/api/portal/forms',
      { method: 'GET', headers: { authorization: `Bearer ${adminToken}` } },
      testEnv,
    );
    expect(listRes.status).toBe(200);
    expect(listRes.headers.get('cache-control')).toBe('no-store');
    const body = (await listRes.json()) as {
      items: Array<{ id: string; recordKind: string; formSlug: string; answersJson: string; status: string }>;
    };
    const sub = body.items.find((row) => row.id === submitted.submissionId);
    expect(sub).toBeDefined();
    expect(sub?.recordKind).toBe('form_submission');
    expect(sub?.formSlug).toBe('qa-e2e-intake');
    expect(sub?.status).toBe('SUBMITTED');
    expect(sub?.answersJson).toContain('[QA-E2E] Cliente Prueba');
  });
});
