import {
  runWithCloudflareContext,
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
})
