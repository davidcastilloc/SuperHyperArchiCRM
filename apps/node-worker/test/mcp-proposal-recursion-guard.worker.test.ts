import { env } from 'cloudflare:test';
import { generateEd25519KeyPair, signJwtEdDsa } from '@shac/kernel';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import migration0001 from '../../../packages/db-d1/migrations/0001_phase1_iam_core.sql?raw';
import migration0002 from '../../../packages/db-d1/migrations/0002_phase2_universal_trunk.sql?raw';
import migration0005 from '../../../packages/db-d1/migrations/0005_phase7_services_cases_finance_portal.sql?raw';
import { invalidateProfileCache, workerApp, type WorkerEnv } from '../src/router.js';
import { applySqlScript, MCP_HEADERS, makeProfile, parseMcpJson, seedTenantsAndOrgs } from './test-helpers.js';

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function mcpPost(workerEnv: WorkerEnv, method: string, params: Record<string, unknown>, headers: Record<string, string>) {
  const ctx = { waitUntil: () => {}, passThroughOnException: () => {}, props: {} } as unknown as ExecutionContext;
  return workerApp.fetch(
    new Request('https://edge.shac.local/mcp', {
      method: 'POST',
      headers: { ...MCP_HEADERS, ...headers },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    }),
    workerEnv,
    ctx,
  );
}

describe('MCP proposal_only anti-recursion guard & /automation proposal summaries', () => {
  let adminToken = '';
  let publicKeyJwkJson = '';
  const proposalApiKey = 'mk_live_mcp_recursion_guard_key';

  beforeAll(async () => {
    await applySqlScript(env.DB, migration0001);
    await applySqlScript(env.DB, migration0002);
    await applySqlScript(env.DB, migration0005);
    await seedTenantsAndOrgs(env.DB);
    const edKeys = await generateEd25519KeyPair();
    publicKeyJwkJson = JSON.stringify(edKeys.publicKeyJwk);
    adminToken = await signJwtEdDsa(
      { sub: 'usr_admin_rec', tenantId: 'ten_1', orgId: 'org_1', orgPath: '/org_1', actorType: 'staff', perms: ['*'] },
      edKeys.privateKeyJwk,
      600,
    );
    await env.SESSION_KV.put(
      `apikey:${await sha256Hex(proposalApiKey)}`,
      JSON.stringify({ keyId: 'key_rec_guard', tenantId: 'ten_1', orgId: 'org_1', orgPath: '/org_1', perms: ['*', 'mcp.proposal_only'] }),
    );
  });

  beforeEach(async () => {
    invalidateProfileCache();
    await env.CONFIG_KV.put('profile:current', JSON.stringify(makeProfile(['iam', 'customers', 'automation'])));
    await env.DB.batch([env.DB.prepare('DELETE FROM kernel_ai_proposals'), env.DB.prepare('DELETE FROM crm_parties')]);
  });

  it('hides and blocks automation.proposals.decide in proposal_only mode while returning summary in /automation', async () => {
    const workerEnv: WorkerEnv = { ...(env as unknown as WorkerEnv), JWT_PUBLIC_KEY_JWK: publicKeyJwkJson };

    const normalList = await parseMcpJson(await mcpPost(workerEnv, 'tools/list', {}, { Authorization: `Bearer ${adminToken}` }));
    const normalTools = (normalList.result as { tools: Array<{ name: string }> }).tools.map((t) => t.name);
    expect(normalTools).toContain('automation.proposals.decide');

    for (const authHdr of [
      { Authorization: `Bearer ${adminToken}`, 'X-SHAC-Proposal-Only': 'true' },
      { 'X-API-Key': proposalApiKey },
    ] as Array<Record<string, string>>) {
      const restrictedList = await parseMcpJson(await mcpPost(workerEnv, 'tools/list', {}, authHdr));
      const restrictedTools = (restrictedList.result as { tools: Array<{ name: string }> }).tools.map((t) => t.name);
      expect(restrictedTools).toContain('customers.parties.list');
      expect(restrictedTools).toContain('customers.parties.upsert');
      expect(restrictedTools).not.toContain('automation.proposals.decide');

      const blockedRes = await mcpPost(
        workerEnv,
        'tools/call',
        { name: 'automation.proposals.decide', arguments: { clientMutationId: 'loop_1', proposalId: 'prop_any_1', decision: 'APPROVED', humanConfirmed: true } },
        authHdr,
      );
      const blockedJson = await parseMcpJson(blockedRes);
      const blockedResult = blockedJson.result as { isError?: boolean } | undefined;
      expect(Boolean(blockedJson.error) || blockedResult?.isError === true).toBe(true);
      expect(JSON.stringify(blockedJson)).not.toContain('REQUIRES_HUMAN_APPROVAL');
    }

    const zeroCnt = await env.DB.prepare('SELECT COUNT(*) AS cnt FROM kernel_ai_proposals').first<{ cnt: number }>();
    expect(Number(zeroCnt?.cnt ?? -1)).toBe(0);

    const writeRes = await mcpPost(
      workerEnv,
      'tools/call',
      {
        name: 'customers.parties.upsert',
        arguments: {
          clientMutationId: 'mut_rec_party_1',
          partyKind: 'person',
          displayName: '[QA-MCP] Safe Proposed Party',
          primaryEmail: 'safe.party@example.com',
          rolesMask: ['customer'],
        },
      },
      { 'X-API-Key': proposalApiKey },
    );
    const writeJson = await parseMcpJson(writeRes);
    const writePayload = JSON.parse((writeJson.result as { content: Array<{ text: string }> }).content[0]?.text ?? '{}') as {
      status: string;
      humanActionRequired?: string;
    };
    expect(writePayload.status).toBe('REQUIRES_HUMAN_APPROVAL');
    expect(writePayload.humanActionRequired).toContain('/automation');

    const ctx = { waitUntil: () => {}, passThroughOnException: () => {}, props: {} } as unknown as ExecutionContext;
    const listRes = await workerApp.fetch(
      new Request('https://edge.shac.local/api/automation/proposals', {
        headers: { Authorization: `Bearer ${adminToken}` },
      }),
      workerEnv,
      ctx,
    );
    expect(listRes.status).toBe(200);
    const body = (await listRes.json()) as { items: Array<{ agent_id?: string; summary?: string | null }> };
    expect(body.items.length).toBe(1);
    expect(body.items[0]?.agent_id).toBe('mcp_external');
    expect(body.items[0]?.summary).toContain('[QA-MCP] Safe Proposed Party');
    expect(body.items[0]?.summary).toContain('safe.party@example.com');
  });
});
