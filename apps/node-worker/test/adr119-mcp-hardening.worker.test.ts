import { env } from 'cloudflare:test';
import { generateEd25519KeyPair, signJwtEdDsa } from '@shac/kernel';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import migration0001 from '../../../packages/db-d1/migrations/0001_phase1_iam_core.sql?raw';
import migration0002 from '../../../packages/db-d1/migrations/0002_phase2_universal_trunk.sql?raw';
import migration0005 from '../../../packages/db-d1/migrations/0005_phase7_services_cases_finance_portal.sql?raw';
import { verifyCfAccessJwt } from '../src/cf-access-auth.js';
import { invalidateProfileCache, workerApp, type WorkerEnv } from '../src/router.js';
import {
  applySqlScript,
  MCP_HEADERS,
  makeProfile,
  parseMcpJson,
  seedTenantsAndOrgs,
} from './test-helpers.js';

type AccessRsaJwk = JsonWebKey & { kid: string; alg: string; use: string };

function encodeBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i] ?? 0);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

async function generateRs256AccessFixture(teamDomain: string, aud: string, email: string) {
  const keyPair = (await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair;
  const rawPub = (await crypto.subtle.exportKey('jwk', keyPair.publicKey)) as JsonWebKey;
  const publicJwk: AccessRsaJwk = { ...rawPub, kid: 'kid_adr119_1', alg: 'RS256', use: 'sig' };
  const nowSec = Math.floor(Date.now() / 1000);

  async function signJwt(overrides: Record<string, unknown> = {}, tamper = false): Promise<string> {
    const header = encodeBase64Url(
      new TextEncoder().encode(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: 'kid_adr119_1' })),
    );
    const payload = encodeBase64Url(
      new TextEncoder().encode(
        JSON.stringify({
          iss: `https://${teamDomain}`,
          sub: 'cf_acc_sub_1',
          aud: [aud],
          email,
          iat: nowSec,
          nbf: nowSec - 5,
          exp: nowSec + 300,
          ...overrides,
        }),
      ),
    );
    const sigBuf = await crypto.subtle.sign(
      'RSASSA-PKCS1-v1_5',
      keyPair.privateKey,
      new TextEncoder().encode(`${header}.${payload}`),
    );
    const sigBytes = new Uint8Array(sigBuf);
    if (tamper) sigBytes[0] = (sigBytes[0] ?? 0) ^ 0xff;
    return `${header}.${payload}.${encodeBase64Url(sigBytes)}`;
  }

  return { jwksJson: JSON.stringify({ keys: [publicJwk] }), signJwt };
}

async function sha256HexLocal(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function mcpPost(
  workerEnv: WorkerEnv,
  method: string,
  params: Record<string, unknown>,
  headers: Record<string, string> = {},
) {
  const mockCtx = {
    waitUntil: () => {},
    passThroughOnException: () => {},
    props: {},
  } as unknown as ExecutionContext;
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

describe('ADR-119 MCP Server Hardening (module/RBAC tools/list, CF Access JWT, proposalOnly)', () => {
  const teamDomain = 'pc911itservices.cloudflareaccess.com';
  const expectedAud = 'aud_adr119_crm_mcp';
  let adminToken = '';
  let readOnlyToken = '';
  let publicKeyJwkJson = '';
  let accessJwksJson = '';
  let signAccessJwt: (overrides?: Record<string, unknown>, tamper?: boolean) => Promise<string>;
  const proposalApiKey = 'mk_live_adr119_proposal_only_test_key';

  beforeAll(async () => {
    await applySqlScript(env.DB, migration0001);
    await applySqlScript(env.DB, migration0002);
    await applySqlScript(env.DB, migration0005);
    await seedTenantsAndOrgs(env.DB);

    const edKeys = await generateEd25519KeyPair();
    publicKeyJwkJson = JSON.stringify(edKeys.publicKeyJwk);
    adminToken = await signJwtEdDsa(
      { sub: 'usr_admin_1', tenantId: 'ten_1', orgId: 'org_1', orgPath: '/org_1', actorType: 'staff', perms: ['*'] },
      edKeys.privateKeyJwk,
      600,
    );
    readOnlyToken = await signJwtEdDsa(
      {
        sub: 'usr_reader_1',
        tenantId: 'ten_1',
        orgId: 'org_1',
        orgPath: '/org_1',
        actorType: 'staff',
        perms: ['customers.parties.read'],
      },
      edKeys.privateKeyJwk,
      600,
    );

    const accessFx = await generateRs256AccessFixture(teamDomain, expectedAud, 'access.staff@example.com');
    accessJwksJson = accessFx.jwksJson;
    signAccessJwt = accessFx.signJwt;

    const nowSec = Math.floor(Date.now() / 1000);
    await env.DB.prepare(
      `INSERT OR REPLACE INTO iam_users
        (id, tenant_id, default_org_id, realm, email, email_hash, full_name, preferences_json, is_active, created_at, updated_at)
       VALUES ('usr_cf_access_1', 'ten_1', 'org_1', 'staff', 'access.staff@example.com', 'hash_cf_access_1', 'Access Staff', ?1, 1, ?2, ?2)`,
    )
      .bind(JSON.stringify({ perms: ['customers.*'] }), nowSec)
      .run();

    const apiKeyHash = await sha256HexLocal(proposalApiKey);
    await env.SESSION_KV.put(
      `apikey:${apiKeyHash}`,
      JSON.stringify({
        keyId: 'key_adr119_prop',
        tenantId: 'ten_1',
        orgId: 'org_1',
        orgPath: '/org_1',
        perms: ['*', 'mcp.proposal_only'],
      }),
    );
  });

  beforeEach(async () => {
    invalidateProfileCache();
    await env.CONFIG_KV.put('profile:current', JSON.stringify(makeProfile(['iam', 'customers'])));
    await env.DB.batch([
      env.DB.prepare('DELETE FROM kernel_ai_proposals'),
      env.DB.prepare('DELETE FROM crm_parties'),
    ]);
  });

  it('1. filters tools/list by activeModules and by actor RBAC permissions (and rejects bad tokens)', async () => {
    const workerEnv: WorkerEnv = {
      ...(env as unknown as WorkerEnv),
      JWT_PUBLIC_KEY_JWK: publicKeyJwkJson,
    };

    const unauthRes = await mcpPost(workerEnv, 'tools/list', {});
    expect(unauthRes.status).toBe(401);

    const adminListRes = await mcpPost(workerEnv, 'tools/list', {}, { Authorization: `Bearer ${adminToken}` });
    expect(adminListRes.status).toBe(200);
    const adminTools = ((await parseMcpJson(adminListRes)).result as { tools: Array<{ name: string }> }).tools.map(
      (t) => t.name,
    );
    expect(adminTools).toContain('customers.parties.list');
    expect(adminTools).toContain('audit_verify_hash_chain');
    expect(adminTools).toContain('system.qa.invariants');
    expect(adminTools).not.toContain('finance.trust.transact');
    expect(adminTools).not.toContain('catalog.products.list');

    const rbacRes = await mcpPost(workerEnv, 'tools/list', {}, { Authorization: `Bearer ${readOnlyToken}` });
    expect(rbacRes.status).toBe(200);
    const rbacTools = ((await parseMcpJson(rbacRes)).result as { tools: Array<{ name: string }> }).tools.map(
      (t) => t.name,
    );
    expect(rbacTools).toContain('customers.parties.list');
    expect(rbacTools).not.toContain('customers.parties.upsert');
    expect(rbacTools).not.toContain('audit_verify_hash_chain');

    const badTokenRes = await mcpPost(workerEnv, 'tools/list', {}, { Authorization: 'Bearer bad.jwt.token' });
    expect(badTokenRes.status).toBe(401);
  });

  it('2. authenticates Cloudflare Access JWT (RS256) against D1 iam_users and rejects wrong aud or tampered sig', async () => {
    const workerEnv: WorkerEnv = {
      ...(env as unknown as WorkerEnv),
      JWT_PUBLIC_KEY_JWK: publicKeyJwkJson,
      CF_ACCESS_TEAM_DOMAIN: teamDomain,
      CF_ACCESS_AUD: expectedAud,
      CF_ACCESS_JWKS_JSON: accessJwksJson,
    };

    const validJwt = await signAccessJwt();
    const verified = await verifyCfAccessJwt(validJwt, teamDomain, [expectedAud], { jwksJson: accessJwksJson });
    expect(verified.email).toBe('access.staff@example.com');

    const listRes = await mcpPost(workerEnv, 'tools/list', {}, { 'Cf-Access-Jwt-Assertion': validJwt });
    expect(listRes.status).toBe(200);
    const listTools = ((await parseMcpJson(listRes)).result as { tools: Array<{ name: string }> }).tools.map(
      (t) => t.name,
    );
    expect(listTools).toContain('customers.parties.list');
    expect(listTools).toContain('customers.parties.upsert');
    expect(listTools).not.toContain('iam.orgs.list');

    const callRes = await mcpPost(
      workerEnv,
      'tools/call',
      { name: 'customers.parties.list', arguments: { limit: 10, offset: 0 } },
      { 'Cf-Access-Jwt-Assertion': validJwt },
    );
    expect(callRes.status).toBe(200);
    const callJson = await parseMcpJson(callRes);
    expect((callJson.result as { isError?: boolean }).isError).not.toBe(true);

    const tamperedJwt = await signAccessJwt({}, true);
    expect((await mcpPost(workerEnv, 'tools/list', {}, { 'Cf-Access-Jwt-Assertion': tamperedJwt })).status).toBe(401);

    const wrongAudJwt = await signAccessJwt({ aud: ['wrong_aud'] });
    expect((await mcpPost(workerEnv, 'tools/list', {}, { 'Cf-Access-Jwt-Assertion': wrongAudJwt })).status).toBe(401);

    const unknownUserJwt = await signAccessJwt({ email: 'stranger@example.com' });
    expect((await mcpPost(workerEnv, 'tools/list', {}, { 'Cf-Access-Jwt-Assertion': unknownUserJwt })).status).toBe(401);
  });

  it('3. enforces proposalOnly mode via X-SHAC-Proposal-Only header and mcp.proposal_only API key permission', async () => {
    const workerEnv: WorkerEnv = {
      ...(env as unknown as WorkerEnv),
      JWT_PUBLIC_KEY_JWK: publicKeyJwkJson,
    };

    const headerWriteRes = await mcpPost(
      workerEnv,
      'tools/call',
      {
        name: 'customers.parties.upsert',
        arguments: {
          clientMutationId: 'mut_mcp_prop_hdr_1',
          partyKind: 'person',
          displayName: '[ADR119] Blocked Direct Write',
          rolesMask: ['customer'],
        },
      },
      { Authorization: `Bearer ${adminToken}`, 'X-SHAC-Proposal-Only': 'true' },
    );
    expect(headerWriteRes.status).toBe(200);
    const headerPayload = JSON.parse(
      ((await parseMcpJson(headerWriteRes)).result as { content: Array<{ text: string }> }).content[0]?.text ?? '{}',
    ) as { status: string; riskLevel: string; proposalId: string; targetCommandId: string };
    expect(headerPayload.status).toBe('REQUIRES_HUMAN_APPROVAL');
    expect(headerPayload.riskLevel).toBe('YELLOW');
    expect(headerPayload.targetCommandId).toBe('customers.parties.upsert');

    const keyReadRes = await mcpPost(
      workerEnv,
      'tools/call',
      { name: 'customers.parties.list', arguments: { limit: 10, offset: 0 } },
      { Authorization: `Bearer ${proposalApiKey}` },
    );
    expect(keyReadRes.status).toBe(200);
    expect(((await parseMcpJson(keyReadRes)).result as { isError?: boolean }).isError).not.toBe(true);

    const keyWriteRes = await mcpPost(
      workerEnv,
      'tools/call',
      {
        name: 'customers.parties.upsert',
        arguments: {
          clientMutationId: 'mut_mcp_prop_key_1',
          partyKind: 'company',
          displayName: '[ADR119] API Key Proposed Org',
          rolesMask: ['customer'],
        },
      },
      { 'X-API-Key': proposalApiKey },
    );
    expect(keyWriteRes.status).toBe(200);
    const keyPayload = JSON.parse(
      ((await parseMcpJson(keyWriteRes)).result as { content: Array<{ text: string }> }).content[0]?.text ?? '{}',
    ) as { status: string; proposalId: string };
    expect(keyPayload.status).toBe('REQUIRES_HUMAN_APPROVAL');

    const partiesCnt = await env.DB.prepare('SELECT COUNT(*) AS cnt FROM crm_parties').first<{ cnt: number }>();
    expect(Number(partiesCnt?.cnt ?? -1)).toBe(0);

    const props = await env.DB.prepare(
      `SELECT id, agent_id, disposition, target_command_id FROM kernel_ai_proposals ORDER BY created_at ASC`,
    ).all<{ id: string; agent_id: string; disposition: string; target_command_id: string }>();
    expect(props.results?.length).toBe(2);
    expect(props.results?.every((r) => r.agent_id === 'mcp_external' && r.disposition === 'PENDING')).toBe(true);
  });
});
