import fs from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import { registerMcpTool, toolRegistry } from '@open-mercato/ai-assistant/tools'
import type {
  CloudflareD1Database,
  CloudflareExecutionContext,
  CloudflareQueue,
} from '@open-mercato/cloudflare-runtime'
import { authorizeFeatures } from '@open-mercato/shared/security/featurePolicy'
import agentsWorker, {
  CrmCopilotAgent,
  DealPipelineAgent,
  DocumentCollabDO,
  InboxOpsTriageAgent,
  bindAgentToolRuntime,
  type AgentSqlStateContext,
  type ExternalToolRegistryLike,
} from '../index'

function createInMemoryAgentState(): AgentSqlStateContext & {
  getScheduledAlarm(): number | null
} {
  const kvTables = new Map<string, Map<string, Record<string, unknown>>>()
  const appendTables = new Map<string, Array<Record<string, unknown>>>()
  let scheduledAlarm: number | null = null

  function ensureKv(table: string): Map<string, Record<string, unknown>> {
    let found = kvTables.get(table)
    if (!found) {
      found = new Map()
      kvTables.set(table, found)
    }
    return found
  }

  function ensureList(table: string): Array<Record<string, unknown>> {
    let found = appendTables.get(table)
    if (!found) {
      found = []
      appendTables.set(table, found)
    }
    return found
  }

  return {
    getScheduledAlarm: () => scheduledAlarm,
    blockConcurrencyWhile: async <TResult>(fn: () => Promise<TResult>) => fn(),
    storage: {
      setAlarm: async (scheduledTime: number | Date) => {
        scheduledAlarm = typeof scheduledTime === 'number' ? scheduledTime : scheduledTime.getTime()
      },
      getAlarm: async () => scheduledAlarm,
      sql: {
        exec<TRow = Record<string, unknown>>(query: string, ...bindings: unknown[]): Iterable<TRow> {
          const normalized = query.replace(/\s+/g, ' ').trim()
          if (normalized.startsWith('CREATE TABLE')) {
            return []
          }
          if (normalized.startsWith('INSERT INTO agent_state')) {
            const [key, json] = bindings
            ensureKv('agent_state').set(String(key), { key: String(key), state_json: String(json) })
            return []
          }
          if (normalized.startsWith('SELECT state_json FROM agent_state')) {
            const row = ensureKv('agent_state').get(String(bindings[0] ?? 'singleton'))
            return (row ? [row] : []) as unknown as Iterable<TRow>
          }
          if (normalized.startsWith('SELECT COALESCE(MAX(seq), 0) AS max_seq FROM copilot_stream_chunks')) {
            const streamId = String(bindings[0] ?? '')
            const matching = ensureList('copilot_stream_chunks').filter(
              (item) => item.stream_id === streamId,
            )
            const maxSeq = matching.reduce((max, item) => Math.max(max, Number(item.seq)), 0)
            return [{ max_seq: maxSeq }] as unknown as Iterable<TRow>
          }
          if (normalized.startsWith('INSERT INTO copilot_stream_chunks')) {
            const [streamId, seq, delta] = bindings
            const list = ensureList('copilot_stream_chunks')
            if (
              list.some(
                (item) => item.stream_id === String(streamId) && Number(item.seq) === Number(seq),
              )
            ) {
              throw new Error('[internal] UNIQUE constraint failed: copilot_stream_chunks.stream_id, copilot_stream_chunks.seq')
            }
            list.push({
              stream_id: String(streamId),
              seq: Number(seq),
              delta: String(delta),
            })
            return []
          }
          if (normalized.startsWith('SELECT seq, delta FROM copilot_stream_chunks')) {
            const [streamId, afterSeq] = bindings
            const rows = ensureList('copilot_stream_chunks')
              .filter(
                (item) =>
                  item.stream_id === String(streamId) && Number(item.seq) > Number(afterSeq),
              )
              .sort((left, right) => Number(left.seq) - Number(right.seq))
            return rows as unknown as Iterable<TRow>
          }
          if (normalized.startsWith('SELECT COALESCE(MAX(seq), 0) AS max_seq FROM collab_updates')) {
            const maxSeq = ensureList('collab_updates').reduce(
              (max, item) => Math.max(max, Number(item.seq)),
              0,
            )
            return [{ max_seq: maxSeq }] as unknown as Iterable<TRow>
          }
          if (normalized.startsWith('INSERT INTO collab_updates')) {
            const [seq, senderId, updateBase64, createdAt] = bindings
            const list = ensureList('collab_updates')
            if (list.some((item) => Number(item.seq) === Number(seq))) {
              throw new Error('[internal] UNIQUE constraint failed: collab_updates.seq')
            }
            list.push({
              seq: Number(seq),
              sender_id: String(senderId),
              update_base64: String(updateBase64),
              created_at: String(createdAt),
            })
            return []
          }
          if (normalized.startsWith('SELECT seq, sender_id, update_base64, created_at FROM collab_updates')) {
            const afterSeq = Number(bindings[0] ?? 0)
            const rows = ensureList('collab_updates')
              .filter((item) => Number(item.seq) > afterSeq)
              .sort((left, right) => Number(left.seq) - Number(right.seq))
            return rows as unknown as Iterable<TRow>
          }
          return []
        },
      },
    },
  }
}

const noopCtx: CloudflareExecutionContext = {
  waitUntil: () => undefined,
  passThroughOnException: () => undefined,
}

describe('@open-mercato/agents-worker (Cloudflare Agents SDK + Durable Objects + Edge MCP)', () => {
  beforeEach(() => {
    toolRegistry.clear()
    bindAgentToolRuntime({
      registry: toolRegistry as unknown as ExternalToolRegistryLike,
      authorizeFeatures,
    })
  })

  it('disables experimentalDecorators in tsconfig.json for TC39 @callable() compatibility and configures SQLite DO migrations', () => {
    const tsconfig = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, '../../tsconfig.json'), 'utf8'),
    ) as { compilerOptions: { experimentalDecorators?: boolean; emitDecoratorMetadata?: boolean } }
    expect(tsconfig.compilerOptions.experimentalDecorators).toBe(false)
    expect(tsconfig.compilerOptions.emitDecoratorMetadata).toBe(false)

    const wranglerRaw = fs
      .readFileSync(path.resolve(__dirname, '../../wrangler.jsonc'), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '')
    const wrangler = JSON.parse(wranglerRaw) as {
      name: string
      migrations: Array<{ new_sqlite_classes: string[] }>
    }
    expect(wrangler.name).toBe('mercato-agents')
    expect(wrangler.migrations[0]?.new_sqlite_classes).toEqual(
      expect.arrayContaining([
        'CrmCopilotAgent',
        'InboxOpsTriageAgent',
        'DealPipelineAgent',
        'DocumentCollabDO',
      ]),
    )
  })

  it('CrmCopilotAgent enforces RBAC wildcard tool filtering and supports SQLite resumable streaming via @callable RPC', async () => {
    registerMcpTool({
      name: 'customers_search',
      description: 'Search CRM customers',
      inputSchema: z.object({ query: z.string() }),
      requiredFeatures: ['customers.people.view'],
      handler: async () => ({ items: [] }),
    })
    registerMcpTool({
      name: 'sales_approve_discount',
      description: 'Approve enterprise discount',
      inputSchema: z.object({ dealId: z.string() }),
      requiredFeatures: ['sales.quotes.approve'],
      handler: async () => ({ approved: true }),
    })

    const state = createInMemoryAgentState()
    const copilot = new CrmCopilotAgent(state, {})

    const toolsResponse = await copilot.fetch(
      new Request('https://agents.internal/rpc', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          method: 'listAuthorizedTools',
          args: [{ grantedFeatures: ['customers.*'] }],
        }),
      }),
    )
    const toolsJson = (await toolsResponse.json()) as { result: string[] }
    expect(toolsJson.result).toEqual(['customers_search'])

    await copilot.appendStreamChunks('stream-1', ['Hola ', 'ejecutivo, '])
    await copilot.appendStreamChunks('stream-1', ['tienes 3 leads calientes.'])
    const resumed = await copilot.fetch(
      new Request('https://agents.internal/rpc', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          method: 'resumeStream',
          args: [{ streamId: 'stream-1', afterSeq: 1 }],
        }),
      }),
    )
    const resumedJson = (await resumed.json()) as {
      result: { chunks: Array<{ seq: number; delta: string }>; text: string }
    }
    expect(resumedJson.result.text).toBe('ejecutivo, tienes 3 leads calientes.')
    expect(resumedJson.result.chunks).toHaveLength(2)
  })

  it('InboxOpsTriageAgent pauses high-stakes quote replies at the Human-in-the-Loop gate until approved', async () => {
    const queuedEnvelopes: unknown[] = []
    const crmQueue: CloudflareQueue = {
      async send(body) {
        queuedEnvelopes.push(body)
      },
      async sendBatch() {
        return undefined
      },
    }

    const state = createInMemoryAgentState()
    const triage = new InboxOpsTriageAgent(state, { CRM_QUEUE: crmQueue })

    const triaged = await triage.triageInboundMessage({
      tenantId: 'tenant-acme',
      threadId: 'thr-55',
      senderEmail: 'cto@megacorp.com',
      subject: 'Cotizacion urgente 200 licencias y descuento anual',
      body: 'Necesitamos propuesta comercial formal con descuento por volumen hoy.',
    })

    expect(triaged.intent).toBe('quote_request')
    expect(triaged.urgency).toBe('high')
    expect(triaged.status).toBe('awaiting_human_approval')
    expect(queuedEnvelopes).toHaveLength(0)

    const approvalRes = await triage.fetch(
      new Request('https://agents.internal/rpc', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          method: 'approveDraft',
          args: [
            {
              reviewerId: 'rep-01',
              editedBody: 'Propuesta aprobada con 15% de descuento anual para 200 asientos.',
            },
          ],
        }),
      }),
    )
    const approvalJson = (await approvalRes.json()) as { result: { status: string } }
    expect(approvalJson.result.status).toBe('approved_and_queued')
    expect(queuedEnvelopes).toHaveLength(1)
    expect(JSON.stringify(queuedEnvelopes[0])).toContain('15% de descuento')
  })

  it('DealPipelineAgent scores deals, schedules DO alarms, and emits stalled-deal nudges on alarm()', async () => {
    const queuedEnvelopes: unknown[] = []
    const crmQueue: CloudflareQueue = {
      async send(body) {
        queuedEnvelopes.push(body)
      },
      async sendBatch() {
        return undefined
      },
    }

    const state = createInMemoryAgentState()
    const dealAgent = new DealPipelineAgent(state, { CRM_QUEUE: crmQueue })

    const evaluated = await dealAgent.evaluateDeal({
      tenantId: 'tenant-acme',
      dealId: 'deal-700',
      stage: 'negotiation',
      amountUsd: 48_000,
      daysSinceLastTouch: 9,
      positiveSignals: 3,
      followUpInHours: 12,
    })

    expect(evaluated.winProbability).toBeGreaterThan(50)
    expect(state.getScheduledAlarm()).not.toBeNull()

    await dealAgent.alarm()
    expect(queuedEnvelopes).toHaveLength(1)
    expect(JSON.stringify(queuedEnvelopes[0])).toContain('planner:deal_stalled_nudge')
  })

  it('DocumentCollabDO persists Yjs binary updates in SQLite and replays incremental updates', async () => {
    const state = createInMemoryAgentState()
    const collab = new DocumentCollabDO(state, {})

    await collab.fetch(
      new Request('https://collab.internal/updates', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ senderId: 'user-1', updateBase64: 'AQIDBA==' }),
      }),
    )
    // Simulate Durable Object eviction and re-instantiation over persistent SQLite storage
    const wokenCollab = new DocumentCollabDO(state, {})
    await wokenCollab.fetch(
      new Request('https://collab.internal/updates', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ senderId: 'user-2', updateBase64: 'BQYHCA==' }),
      }),
    )

    const replayRes = await wokenCollab.fetch(new Request('https://collab.internal/updates?afterSeq=1'))
    const replayJson = (await replayRes.json()) as {
      updates: Array<{ seq: number; senderId: string; updateBase64: string }>
    }
    expect(replayJson.updates).toEqual([
      expect.objectContaining({ seq: 2, senderId: 'user-2', updateBase64: 'BQYHCA==' }),
    ])
  })

  it('Edge MCP Handler (/mcp) authenticates D1 API key prefixes and enforces RBAC on tools/list and tools/call', async () => {
    registerMcpTool({
      name: 'customers_lookup',
      description: 'Lookup customer by email',
      inputSchema: z.object({ email: z.string() }),
      requiredFeatures: ['customers.people.view'],
      handler: async (input: { email: string }) => ({ found: true, email: input.email }),
    })

    const sampleKeyPrefix = ['omk', 'test1234'].join('_')
    const mockD1 = {
      prepare: () => ({
        bind: (prefix: unknown) => ({
          first: async () =>
            prefix === sampleKeyPrefix
              ? {
                  key_prefix: sampleKeyPrefix,
                  tenant_id: 'tenant-acme',
                  organization_id: 'org-acme',
                  rate_limit_rpm: 600,
                  is_revoked: 0,
                }
              : null,
          run: async () => ({
            results: [],
            success: true,
            meta: { duration: 1, changes: 0, last_row_id: 0, rows_read: 0, rows_written: 0 },
          }),
          all: async () => ({
            results: [],
            success: true,
            meta: { duration: 1, changes: 0, last_row_id: 0, rows_read: 0, rows_written: 0 },
          }),
          raw: async () => [],
        }),
      }),
      batch: async () => [],
      exec: async () => ({ count: 0, duration: 0 }),
    } as unknown as CloudflareD1Database

    const unauthRes = await agentsWorker.fetch(
      new Request('https://agents.mercato.cloud/mcp', {
        method: 'POST',
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
      }),
      { CRM_EDGE_DIRECTORY: mockD1 },
      noopCtx,
    )
    expect(unauthRes.status).toBe(401)

    const sampleMcpApiKey = process.env.TEST_MCP_API_KEY ?? `${sampleKeyPrefix}.fixture`
    const callRes = await agentsWorker.fetch(
      new Request('https://agents.mercato.cloud/mcp', {
        method: 'POST',
        headers: {
          authorization: ['Bearer', sampleMcpApiKey].join(' '),
          'x-mercato-granted-features': 'customers.people.view',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/call',
          params: { name: 'customers_lookup', arguments: { email: 'vip@acme.com' } },
        }),
      }),
      { CRM_EDGE_DIRECTORY: mockD1 },
      noopCtx,
    )
    expect(callRes.status).toBe(200)
    const callJson = (await callRes.json()) as { result: { content: Array<{ text: string }> } }
    expect(callJson.result.content[0]?.text).toContain('vip@acme.com')
  })

  it('returns 400 instead of throwing unhandled SyntaxError on malformed JSON payloads', async () => {
    const state = createInMemoryAgentState()
    const copilot = new CrmCopilotAgent(state, {})
    const badRpcRes = await copilot.fetch(
      new Request('https://agents.internal/rpc', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{invalid-json',
      }),
    )
    expect(badRpcRes.status).toBe(400)

    const collab = new DocumentCollabDO(createInMemoryAgentState(), {})
    const badCollabRes = await collab.fetch(
      new Request('https://collab.internal/updates', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{invalid-json',
      }),
    )
    expect(badCollabRes.status).toBe(400)
  })
})
