#!/usr/bin/env node
/**
 * E2E QA Harness over stateless MCP (`POST /mcp`).
 * Supports `--readonly` (forces `X-SHAC-Proposal-Only: true`, runs read-only tools,
 * verifies `REQUIRES_HUMAN_APPROVAL` on a write tool without approving, and verifies
 * `audit_verify_hash_chain`).
 */
const BASE_URL = (process.env.SHAC_MCP_URL || 'https://crm.pc911itglobal.com/mcp').trim();
const READONLY = process.argv.includes('--readonly') || !process.argv.includes('--write');

function buildAuthHeaders() {
  const headers = {
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
  };
  if (READONLY) headers['X-SHAC-Proposal-Only'] = 'true';
  if (process.env.SHAC_MCP_TOKEN) {
    headers.Authorization = `Bearer ${process.env.SHAC_MCP_TOKEN.trim()}`;
  } else if (process.env.CF_ACCESS_JWT) {
    headers['Cf-Access-Jwt-Assertion'] = process.env.CF_ACCESS_JWT.trim();
  }
  if (process.env.CF_ACCESS_CLIENT_ID && process.env.CF_ACCESS_CLIENT_SECRET) {
    headers['CF-Access-Client-Id'] = process.env.CF_ACCESS_CLIENT_ID.trim();
    headers['CF-Access-Client-Secret'] = process.env.CF_ACCESS_CLIENT_SECRET.trim();
  }
  return headers;
}

async function mcpRpc(method, params, id, headers) {
  const t0 = performance.now();
  const res = await fetch(BASE_URL, {
    method: 'POST',
    headers,
    body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
  });
  const latencyMs = Math.round(performance.now() - t0);
  const raw = await res.text();
  let parsed = null;
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (trimmed.startsWith('data:')) {
      try { parsed = JSON.parse(trimmed.slice(5).trim()); } catch { /* noop */ }
    }
  }
  if (!parsed) {
    try { parsed = JSON.parse(raw); } catch { parsed = { raw }; }
  }
  return { status: res.status, latencyMs, body: parsed };
}

async function main() {
  const headers = buildAuthHeaders();
  if (!headers.Authorization && !headers['Cf-Access-Jwt-Assertion'] && !headers['CF-Access-Client-Id']) {
    console.error('Missing auth: set SHAC_MCP_TOKEN or CF_ACCESS_JWT / CF_ACCESS_CLIENT_ID+SECRET');
    process.exit(2);
  }

  const listRes = await mcpRpc('tools/list', {}, 1, headers);
  if (listRes.status !== 200) {
    console.error(`tools/list failed with HTTP ${listRes.status}`);
    process.exit(1);
  }

  const tools = listRes.body?.result?.tools ?? [];
  const readTools = tools.filter((t) => t.annotations?.readOnlyHint === true);
  const results = [];
  let rpcId = 2;

  for (const tool of readTools) {
    const args = tool.name === 'audit_verify_hash_chain' ? { streamKey: 'pos_payments', limit: 100 } : {};
    const callRes = await mcpRpc('tools/call', { name: tool.name, arguments: args }, rpcId++, headers);
    const isErr = callRes.status !== 200 || callRes.body?.result?.isError === true;
    results.push({
      tool: tool.name,
      status: isErr ? `FAIL (${callRes.status})` : 'PASS',
      latencyMs: callRes.latencyMs,
      invariant: tool.name === 'audit_verify_hash_chain' ? 'hash_chain_verified' : 'read_only_ok',
    });
  }

  if (READONLY) {
    const propRes = await mcpRpc(
      'tools/call',
      { name: 'customers.parties.upsert', arguments: { clientMutationId: `qa_mcp_${Date.now()}`, displayName: '[QA-MCP] Proposal Probe' } },
      rpcId++,
      headers,
    );
    const txt = propRes.body?.result?.content?.[0]?.text ?? '';
    const okProp = propRes.status === 200 && txt.includes('REQUIRES_HUMAN_APPROVAL');
    results.push({
      tool: 'customers.parties.upsert (proposalOnly)',
      status: okProp ? 'PASS' : `FAIL (${propRes.status})`,
      latencyMs: propRes.latencyMs,
      invariant: 'REQUIRES_HUMAN_APPROVAL',
    });
  }

  console.log('| Tool | Status | Latencia | Invariante |');
  console.log('| --- | --- | --- | --- |');
  for (const r of results) {
    console.log(`| \`${r.tool}\` | ${r.status} | ${r.latencyMs}ms | ${r.invariant} |`);
  }
  console.log('\n' + JSON.stringify({ url: BASE_URL, readonly: READONLY, totalTools: tools.length, results }, null, 2));
  if (results.some((r) => r.status.startsWith('FAIL'))) process.exit(1);
}

main();
