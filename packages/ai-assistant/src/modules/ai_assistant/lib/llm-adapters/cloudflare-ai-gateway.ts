import { createOpenAI } from '@ai-sdk/openai'
import { getCloudflareContextOrNull } from '@open-mercato/cloudflare-runtime'
import type {
  EnvLookup,
  LlmCreateModelOptions,
  LlmModelInfo,
  LlmProvider,
} from '@open-mercato/shared/lib/ai/llm-provider'

export const CLOUDFLARE_AI_GATEWAY_MODELS: readonly LlmModelInfo[] = [
  {
    id: 'openai/gpt-4o-mini',
    name: 'GPT-4o Mini (via Cloudflare AI Gateway)',
    contextWindow: 128_000,
    tags: ['budget', 'vision'],
  },
  {
    id: 'anthropic/claude-sonnet-4-5',
    name: 'Claude Sonnet 4.5 (via Cloudflare AI Gateway)',
    contextWindow: 200_000,
    tags: ['flagship', 'reasoning', 'coding'],
  },
  {
    id: 'google-ai-studio/gemini-2.5-flash',
    name: 'Gemini 2.5 Flash (via Cloudflare AI Gateway)',
    contextWindow: 1_000_000,
    tags: ['budget', 'vision'],
  },
  {
    id: 'workers-ai/@cf/meta/llama-3.3-70b-instruct-fp8-fast',
    name: 'Llama 3.3 70B FP8 Fast (Workers AI via Gateway)',
    contextWindow: 128_000,
    tags: ['budget'],
  },
]

export const CLOUDFLARE_WORKERS_AI_MODELS: readonly LlmModelInfo[] = [
  {
    id: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
    name: 'Llama 3.3 70B Instruct FP8 Fast (Workers AI)',
    contextWindow: 128_000,
    tags: ['flagship'],
  },
  {
    id: '@cf/qwen/qwq-32b',
    name: 'Qwen QwQ 32B Reasoning (Workers AI)',
    contextWindow: 32_768,
    tags: ['reasoning'],
  },
  {
    id: '@cf/meta/llama-3.1-8b-instruct-fast',
    name: 'Llama 3.1 8B Instruct Fast (Workers AI)',
    contextWindow: 128_000,
    tags: ['budget'],
  },
]

function readFirstNonEmpty(env: EnvLookup, keys: readonly string[]): string | null {
  for (const key of keys) {
    const candidate = env[key]
    if (typeof candidate === 'string') {
      const trimmed = candidate.trim()
      if (trimmed.length > 0) return trimmed
    }
  }
  return null
}

export function buildCloudflareAiGatewayCompatUrl(env?: EnvLookup): string | undefined {
  const lookup = env ?? process.env
  const explicitOverride = readFirstNonEmpty(lookup, ['CLOUDFLARE_AI_GATEWAY_BASE_URL'])
  if (explicitOverride) return explicitOverride.replace(/\/+$/, '')

  const cfContext = getCloudflareContextOrNull()
  const accountId =
    readFirstNonEmpty(lookup, ['CLOUDFLARE_ACCOUNT_ID']) ??
    cfContext?.env.CLOUDFLARE_ACCOUNT_ID?.trim() ??
    null
  const gatewayId =
    readFirstNonEmpty(lookup, ['AI_GATEWAY_ID', 'CLOUDFLARE_AI_GATEWAY_ID']) ??
    cfContext?.env.AI_GATEWAY_ID?.trim() ??
    null

  if (!accountId || !gatewayId) return undefined
  return `https://gateway.ai.cloudflare.com/v1/${encodeURIComponent(accountId)}/${encodeURIComponent(gatewayId)}/compat`
}

export function buildCloudflareWorkersAiBaseUrl(env?: EnvLookup): string | undefined {
  const lookup = env ?? process.env
  const explicitOverride = readFirstNonEmpty(lookup, ['CLOUDFLARE_WORKERS_AI_BASE_URL'])
  if (explicitOverride) return explicitOverride.replace(/\/+$/, '')

  const cfContext = getCloudflareContextOrNull()
  const accountId =
    readFirstNonEmpty(lookup, ['CLOUDFLARE_ACCOUNT_ID']) ??
    cfContext?.env.CLOUDFLARE_ACCOUNT_ID?.trim() ??
    null

  if (!accountId) return undefined
  return `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/v1`
}

export interface CloudflareAiGatewayHeaderOptions {
  readonly cacheTtlSeconds?: number
  readonly skipCache?: boolean
  readonly endUserIdentifier?: string
}

export function buildCloudflareAiGatewayHeaders(
  options?: CloudflareAiGatewayHeaderOptions,
): Record<string, string> {
  const headers: Record<string, string> = {}
  const cfContext = getCloudflareContextOrNull()

  const metadata: Record<string, string> = {}
  if (cfContext?.metadata?.tenantId) {
    metadata.tenantId = cfContext.metadata.tenantId
  }
  if (cfContext?.metadata?.organizationId) {
    metadata.organizationId = cfContext.metadata.organizationId
  }
  if (options?.endUserIdentifier) {
    metadata.endUserIdentifier = options.endUserIdentifier
  }

  if (Object.keys(metadata).length > 0) {
    headers['cf-aig-metadata'] = JSON.stringify(metadata)
  }
  if (options?.cacheTtlSeconds !== undefined && options.cacheTtlSeconds > 0) {
    headers['cf-aig-cache-ttl'] = String(Math.floor(options.cacheTtlSeconds))
  }
  if (options?.skipCache === true) {
    headers['cf-aig-skip-cache'] = 'true'
  }
  return headers
}

const AI_GATEWAY_ENV_KEYS = ['CLOUDFLARE_AI_GATEWAY_TOKEN', 'CLOUDFLARE_API_TOKEN'] as const
const WORKERS_AI_ENV_KEYS = ['CLOUDFLARE_WORKERS_AI_TOKEN', 'CLOUDFLARE_API_TOKEN'] as const

export function createCloudflareAiGatewayAdapter(): LlmProvider {
  function resolveApiKey(env?: EnvLookup): string | null {
    return readFirstNonEmpty(env ?? process.env, AI_GATEWAY_ENV_KEYS)
  }

  return {
    id: 'cloudflare-ai-gateway',
    name: 'Cloudflare AI Gateway',
    envKeys: AI_GATEWAY_ENV_KEYS,
    defaultModel: CLOUDFLARE_AI_GATEWAY_MODELS[0]!.id,
    defaultModels: CLOUDFLARE_AI_GATEWAY_MODELS,
    supportsInputModeration: false,
    usesVendorPrefixedModelIds: true,

    isConfigured(env?: EnvLookup): boolean {
      return resolveApiKey(env) !== null && buildCloudflareAiGatewayCompatUrl(env) !== undefined
    },

    resolveApiKey,

    getConfiguredEnvKey(env?: EnvLookup): string {
      const lookup = env ?? process.env
      for (const key of AI_GATEWAY_ENV_KEYS) {
        const value = lookup[key]
        if (typeof value === 'string' && value.trim().length > 0) return key
      }
      return AI_GATEWAY_ENV_KEYS[0]
    },

    createModel(options: LlmCreateModelOptions): unknown {
      const baseURL = options.baseURL ?? buildCloudflareAiGatewayCompatUrl()
      const headers = buildCloudflareAiGatewayHeaders({
        endUserIdentifier: options.endUserIdentifier,
      })
      const client = createOpenAI({
        apiKey: options.apiKey,
        ...(baseURL ? { baseURL } : {}),
        ...(Object.keys(headers).length > 0 ? { headers } : {}),
      })
      return client.chat(options.modelId)
    },
  }
}

export function createCloudflareWorkersAiAdapter(): LlmProvider {
  function resolveApiKey(env?: EnvLookup): string | null {
    return readFirstNonEmpty(env ?? process.env, WORKERS_AI_ENV_KEYS)
  }

  return {
    id: 'cloudflare-workers-ai',
    name: 'Cloudflare Workers AI',
    envKeys: WORKERS_AI_ENV_KEYS,
    defaultModel: CLOUDFLARE_WORKERS_AI_MODELS[0]!.id,
    defaultModels: CLOUDFLARE_WORKERS_AI_MODELS,
    supportsInputModeration: false,
    usesVendorPrefixedModelIds: false,

    isConfigured(env?: EnvLookup): boolean {
      return resolveApiKey(env) !== null && buildCloudflareWorkersAiBaseUrl(env) !== undefined
    },

    resolveApiKey,

    getConfiguredEnvKey(env?: EnvLookup): string {
      const lookup = env ?? process.env
      for (const key of WORKERS_AI_ENV_KEYS) {
        const value = lookup[key]
        if (typeof value === 'string' && value.trim().length > 0) return key
      }
      return WORKERS_AI_ENV_KEYS[0]
    },

    createModel(options: LlmCreateModelOptions): unknown {
      const baseURL = options.baseURL ?? buildCloudflareWorkersAiBaseUrl()
      const headers = buildCloudflareAiGatewayHeaders({
        endUserIdentifier: options.endUserIdentifier,
      })
      const client = createOpenAI({
        apiKey: options.apiKey,
        ...(baseURL ? { baseURL } : {}),
        ...(Object.keys(headers).length > 0 ? { headers } : {}),
      })
      return client.chat(options.modelId)
    },
  }
}
