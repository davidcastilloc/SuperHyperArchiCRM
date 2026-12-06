import { generateText, streamText, tool, type LanguageModel } from 'ai'
import { z } from 'zod'
import {
  runWithCloudflareContext,
  type CloudflareAiBinding,
  type CloudflareExecutionContext,
} from '@open-mercato/cloudflare-runtime'
import { llmProviderRegistry } from '@open-mercato/shared/lib/ai/llm-provider-registry'
import { registerBuiltInLlmProviders, resetLlmBootstrapState } from '../llm-bootstrap'
import {
  buildCloudflareAiGatewayCompatUrl,
  buildCloudflareAiGatewayHeaders,
  createCloudflareAiGatewayAdapter,
  createCloudflareWorkersAiAdapter,
} from '../llm-adapters/cloudflare-ai-gateway'

const noopCtx: CloudflareExecutionContext = {
  waitUntil: () => undefined,
  passThroughOnException: () => undefined,
}

describe('Cloudflare AI Gateway & Workers AI LLM adapters', () => {
  beforeEach(() => {
    llmProviderRegistry.reset()
    resetLlmBootstrapState()
  })

  it('registers cloudflare-ai-gateway and cloudflare-workers-ai in llm-bootstrap', () => {
    registerBuiltInLlmProviders()
    const gateway = llmProviderRegistry.get('cloudflare-ai-gateway')
    const workersAi = llmProviderRegistry.get('cloudflare-workers-ai')

    expect(gateway).not.toBeNull()
    expect(gateway?.usesVendorPrefixedModelIds).toBe(true)
    expect(workersAi).not.toBeNull()
    expect(workersAi?.defaultModel).toContain('@cf/')
  })

  it('constructs AI Gateway /compat endpoint URLs and injects per-tenant cf-aig-metadata headers', () => {
    expect(
      buildCloudflareAiGatewayCompatUrl({
        CLOUDFLARE_ACCOUNT_ID: 'acct-12345',
        AI_GATEWAY_ID: 'crm-gateway',
      }),
    ).toBe('https://gateway.ai.cloudflare.com/v1/acct-12345/crm-gateway/compat')

    const headers = runWithCloudflareContext(
      {
        env: { CLOUDFLARE_ACCOUNT_ID: 'acct-12345', AI_GATEWAY_ID: 'crm-gateway' },
        ctx: noopCtx,
        metadata: { tenantId: 'tenant-acme', organizationId: 'org-sales' },
      },
      () => buildCloudflareAiGatewayHeaders({ cacheTtlSeconds: 300, endUserIdentifier: 'hmac-user-9' }),
    )

    expect(headers['cf-aig-cache-ttl']).toBe('300')
    expect(JSON.parse(headers['cf-aig-metadata'] ?? '{}')).toEqual({
      tenantId: 'tenant-acme',
      organizationId: 'org-sales',
      endUserIdentifier: 'hmac-user-9',
    })
  })

  it('creates AI SDK models for both Cloudflare AI Gateway and Workers AI', () => {
    const gatewayAdapter = createCloudflareAiGatewayAdapter()
    expect(
      gatewayAdapter.isConfigured({
        CLOUDFLARE_AI_GATEWAY_TOKEN: 'cf-aig-secret',
        CLOUDFLARE_ACCOUNT_ID: 'acct-1',
        AI_GATEWAY_ID: 'gw-1',
      }),
    ).toBe(true)

    const gatewayModel = gatewayAdapter.createModel({
      modelId: 'openai/gpt-4o-mini',
      apiKey: 'cf-aig-secret',
      baseURL: 'https://gateway.ai.cloudflare.com/v1/acct-1/gw-1/compat',
    })
    expect(gatewayModel).toBeDefined()

    const workersAiAdapter = createCloudflareWorkersAiAdapter()
    expect(
      workersAiAdapter.isConfigured({
        CLOUDFLARE_API_TOKEN: 'cf-api-token',
        CLOUDFLARE_ACCOUNT_ID: 'acct-1',
      }),
    ).toBe(true)
    const workersModel = workersAiAdapter.createModel({
      modelId: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
      apiKey: 'cf-api-token',
      baseURL: 'https://api.cloudflare.com/client/v4/accounts/acct-1/ai/v1',
    })
    expect(workersModel).toBeDefined()
  })

  it('configures and runs Cloudflare Workers AI directly via native env.AI.run binding with zero API keys', async () => {
    const runCalls: Array<{ model: string; inputs: Record<string, unknown> }> = []
    const mockAi: CloudflareAiBinding = {
      async run<TOutput = unknown>(model: string, inputs: Record<string, unknown>): Promise<TOutput> {
        runCalls.push({ model, inputs })
        if (inputs.stream === true) {
          const encoder = new TextEncoder()
          const sse = [
            'data: {"response":"Hola! Puedo ayudarte "}\n\n',
            'data: {"response":"con clientes, empresas y deals."}\n\n',
            'data: {"usage":{"prompt_tokens":24,"completion_tokens":12,"total_tokens":36}}\n\n',
            'data: [DONE]\n\n',
          ].join('')
          return new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(encoder.encode(sse))
              controller.close()
            },
          }) as unknown as TOutput
        }
        return {
          response: 'Respuesta directa desde Workers AI',
          usage: { prompt_tokens: 18, completion_tokens: 9, total_tokens: 27 },
        } as unknown as TOutput
      },
    }

    const adapter = createCloudflareWorkersAiAdapter()
    expect(adapter.isConfigured({})).toBe(false)

    await runWithCloudflareContext(
      { env: { AI: mockAi }, ctx: noopCtx },
      async () => {
        expect(adapter.isConfigured({})).toBe(true)
        expect(adapter.resolveApiKey({})).toBe('workers-ai-binding')

        const model = adapter.createModel({
          modelId: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
          apiKey: adapter.resolveApiKey({})!,
        }) as LanguageModel

        const generated = await generateText({
          model,
          prompt: 'Como uso esto?',
        })
        expect(generated.text).toBe('Respuesta directa desde Workers AI')

        const streamed = streamText({
          model,
          prompt: 'Como uso esto?',
        })
        expect(await streamed.text).toBe('Hola! Puedo ayudarte con clientes, empresas y deals.')
      },
    )

    expect(runCalls.length).toBe(2)
    expect(runCalls[0]?.model).toBe('@cf/meta/llama-3.3-70b-instruct-fp8-fast')
    const firstMessages = runCalls[0]?.inputs.messages as Array<{ role: string; content: string }>
    expect(firstMessages[0]?.role).toBe('system')
    expect(firstMessages[0]?.content).toContain('IMPORTANT LANGUAGE RULE:')
    expect(runCalls[1]?.inputs.stream).toBe(true)
  })

  it('supports dotted tool calls and falls back cleanly to text-only if Workers AI rejects tool schemas', async () => {
    let callIndex = 0
    const mockAiWithTools: CloudflareAiBinding = {
      async run<TOutput = unknown>(_model: string, inputs: Record<string, unknown>): Promise<TOutput> {
        callIndex += 1
        if (callIndex === 1) {
          expect(Array.isArray(inputs.tools)).toBe(true)
          return {
            response: '',
            tool_calls: [
              {
                name: 'customers__dot__list_deals',
                arguments: { limit: 3 },
              },
            ],
            usage: { prompt_tokens: 40, completion_tokens: 15, total_tokens: 55 },
          } as unknown as TOutput
        }
        return {
          response: 'Tienes 2 deals activos en el pipeline.',
          usage: { prompt_tokens: 60, completion_tokens: 12, total_tokens: 72 },
        } as unknown as TOutput
      },
    }

    const adapter = createCloudflareWorkersAiAdapter()
    await runWithCloudflareContext(
      { env: { AI: mockAiWithTools }, ctx: noopCtx },
      async () => {
        const model = adapter.createModel({
          modelId: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
          apiKey: 'workers-ai-binding',
        }) as LanguageModel

        const listDealsTool = tool({
          description: 'List active deals',
          inputSchema: z.object({ limit: z.number().optional() }),
          execute: async () => ({ items: [{ title: 'Deal A' }, { title: 'Deal B' }] }),
        })

        const streamed = streamText({
          model,
          tools: { 'customers.list_deals': listDealsTool },
          prompt: 'Muestra mis deals',
        })
        const firstStepCalls = await streamed.toolCalls
        expect(firstStepCalls).toHaveLength(1)
        expect(firstStepCalls[0]?.toolName).toBe('customers.list_deals')
      },
    )

    const mockAiRejectingTools: CloudflareAiBinding = {
      async run<TOutput = unknown>(_model: string, inputs: Record<string, unknown>): Promise<TOutput> {
        if (inputs.tools) {
          throw new Error('AiError: 5006: Invalid tool schema for model')
        }
        return {
          response: 'Puedo responder tus consultas sobre clientes y oportunidades.',
          usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 },
        } as unknown as TOutput
      },
    }

    await runWithCloudflareContext(
      { env: { AI: mockAiRejectingTools }, ctx: noopCtx },
      async () => {
        const model = adapter.createModel({
          modelId: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
          apiKey: 'workers-ai-binding',
        }) as LanguageModel

        const brokenTool = tool({
          description: 'Tool rejected by Workers AI',
          inputSchema: z.object({ q: z.string().optional() }),
        })

        const streamed = streamText({
          model,
          tools: { 'customers.list_people': brokenTool },
          prompt: 'Como uso esto?',
        })
        expect(await streamed.text).toBe('Puedo responder tus consultas sobre clientes y oportunidades.')
      },
    )
  })
})
