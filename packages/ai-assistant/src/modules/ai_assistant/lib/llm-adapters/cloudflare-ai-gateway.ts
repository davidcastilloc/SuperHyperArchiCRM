import { createOpenAI } from '@ai-sdk/openai'
import {
  getCloudflareContextOrNull,
  type CloudflareAiBinding,
} from '@open-mercato/cloudflare-runtime'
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

const WORKERS_AI_BINDING_API_KEY = 'workers-ai-binding'
const WORKERS_AI_INTERNAL_BASE_URL = 'https://workers-ai.internal/v1'

export function createWorkersAiBindingFetch(
  getAiBinding: () => CloudflareAiBinding | null,
  defaultModelId: string,
): typeof fetch {
  const encodeToolName = (name: string): string => name.replace(/\./g, '__dot__')
  const decodeToolName = (name: string): string => name.replace(/__dot__/g, '.')

  function sanitizeSchemaNode(node: unknown): Record<string, unknown> {
    if (!node || typeof node !== 'object' || Array.isArray(node)) {
      return { type: 'object', properties: {} }
    }
    const out: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
      if (key === '$schema' || key === 'strict') continue
      if (key === 'properties' && value && typeof value === 'object' && !Array.isArray(value)) {
        const props: Record<string, unknown> = {}
        for (const [propKey, propVal] of Object.entries(value as Record<string, unknown>)) {
          props[propKey] =
            propVal && typeof propVal === 'object' && !Array.isArray(propVal)
              ? sanitizeSchemaSubtree(propVal as Record<string, unknown>)
              : propVal
        }
        out.properties = props
      } else if (key === 'items' && value && typeof value === 'object' && !Array.isArray(value)) {
        out.items = sanitizeSchemaSubtree(value as Record<string, unknown>)
      } else {
        out[key] = value
      }
    }
    if (!out.type) out.type = 'object'
    if (out.type === 'object' && !out.properties) out.properties = {}
    return out
  }

  function sanitizeSchemaSubtree(node: Record<string, unknown>): Record<string, unknown> {
    const out: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(node)) {
      if (key === '$schema' || key === 'strict') continue
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        out[key] = sanitizeSchemaSubtree(value as Record<string, unknown>)
      } else {
        out[key] = value
      }
    }
    return out
  }

  function extractTextContent(content: unknown): string {
    if (typeof content === 'string') return content
    if (Array.isArray(content)) {
      return content
        .map((part) => {
          if (typeof part === 'string') return part
          if (part && typeof part === 'object' && typeof (part as { text?: unknown }).text === 'string') {
            return (part as { text: string }).text
          }
          return ''
        })
        .filter((s) => s.length > 0)
        .join('\n')
    }
    return ''
  }

  const LANGUAGE_MATCH_DIRECTIVE =
    '\n\nIMPORTANT LANGUAGE RULE: Always write all user-facing prose, explanations, summaries, and follow-up questions in the exact same language used in the user\'s latest message (for example, respond completely in Spanish when the user asks in Spanish, even after reading English tool outputs or instructions). Keep any ```open-mercato:*``` JSON code fences intact.'

  function normalizeMessages(
    rawMessages: unknown,
    allowToolRoles: boolean,
  ): Array<Record<string, unknown>> {
    if (!Array.isArray(rawMessages)) return []
    const normalized: Array<Record<string, unknown>> = []
    let systemInjected = false
    for (const raw of rawMessages) {
      if (!raw || typeof raw !== 'object') continue
      const msg = raw as Record<string, unknown>
      const role = typeof msg.role === 'string' ? msg.role : 'user'
      const text = extractTextContent(msg.content)

      if (role === 'tool') {
        if (allowToolRoles) {
          normalized.push({
            role: 'tool',
            tool_call_id: typeof msg.tool_call_id === 'string' ? msg.tool_call_id : 'tool_call_0',
            ...(typeof msg.name === 'string' && msg.name.length > 0
              ? { name: encodeToolName(msg.name) }
              : {}),
            content: text || '{}',
          })
        } else {
          normalized.push({
            role: 'user',
            content: `Tool result: ${text || '{}'}`,
          })
        }
        continue
      }

      if (role === 'assistant' && Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0) {
        if (allowToolRoles) {
          const toolCalls = msg.tool_calls
            .filter((tc): tc is Record<string, unknown> => Boolean(tc && typeof tc === 'object'))
            .map((tc, idx) => {
              const fn = (tc.function && typeof tc.function === 'object'
                ? tc.function
                : {}) as Record<string, unknown>
              const rawName =
                typeof fn.name === 'string'
                  ? fn.name
                  : typeof tc.name === 'string'
                    ? tc.name
                    : `tool_${idx}`
              const rawArgs = fn.arguments ?? tc.arguments
              return {
                id: typeof tc.id === 'string' && tc.id.length > 0 ? tc.id : `call_${idx}`,
                type: 'function',
                function: {
                  name: encodeToolName(rawName),
                  arguments:
                    typeof rawArgs === 'string' ? rawArgs : JSON.stringify(rawArgs ?? {}),
                },
              }
            })
          normalized.push({
            role: 'assistant',
            content: text,
            tool_calls: toolCalls,
          })
        } else {
          normalized.push({
            role: 'assistant',
            content: text || '[Invoked CRM tool]',
          })
        }
        continue
      }

      const targetRole = role === 'developer' ? 'system' : role
      if (targetRole === 'system' && !systemInjected) {
        systemInjected = true
        normalized.push({
          role: 'system',
          content: text.includes('IMPORTANT LANGUAGE RULE:')
            ? text
            : `${text}${LANGUAGE_MATCH_DIRECTIVE}`,
        })
      } else {
        normalized.push({
          role: targetRole,
          content: text,
        })
      }
    }
    if (!systemInjected && normalized.length > 0) {
      normalized.unshift({
        role: 'system',
        content: LANGUAGE_MATCH_DIRECTIVE.trim(),
      })
    }
    const lastUserMsg = [...normalized].reverse().find((m) => m.role === 'user' && typeof m.content === 'string' && m.content.trim().length > 0)
    const lastMsg = normalized[normalized.length - 1]
    if (lastUserMsg && lastMsg && lastMsg.role === 'tool' && typeof lastMsg.content === 'string') {
      const userSample = String(lastUserMsg.content).trim().slice(0, 140)
      lastMsg.content = `${lastMsg.content}\n\n[IMPORTANT: Respond to the user in the exact same language used in their message ("${userSample}"). Translate all prose, headings, and follow-up questions into the user's language while keeping \`\`\`open-mercato:*\`\`\` code fences valid.]`
    }
    return normalized
  }

  function normalizeTools(rawTools: unknown): Array<Record<string, unknown>> | undefined {
    if (!Array.isArray(rawTools) || rawTools.length === 0) return undefined
    const out: Array<Record<string, unknown>> = []
    for (const item of rawTools) {
      if (!item || typeof item !== 'object') continue
      const toolObj = item as Record<string, unknown>
      const fn = (toolObj.function && typeof toolObj.function === 'object'
        ? toolObj.function
        : toolObj) as Record<string, unknown>
      if (typeof fn.name !== 'string' || fn.name.trim().length === 0) continue
      out.push({
        type: 'function',
        function: {
          name: encodeToolName(fn.name.trim()),
          description: typeof fn.description === 'string' ? fn.description : '',
          parameters: sanitizeSchemaNode(fn.parameters),
        },
      })
    }
    return out.length > 0 ? out : undefined
  }

  type NormalizedToolCall = {
    id: string
    type: 'function'
    function: { name: string; arguments: string }
  }

  function normalizeReturnedToolCalls(rawToolCalls: unknown): NormalizedToolCall[] {
    if (!Array.isArray(rawToolCalls) || rawToolCalls.length === 0) return []
    const calls: NormalizedToolCall[] = []
    for (let idx = 0; idx < rawToolCalls.length; idx += 1) {
      const raw = rawToolCalls[idx]
      if (!raw || typeof raw !== 'object') continue
      const tc = raw as Record<string, unknown>
      const fn = (tc.function && typeof tc.function === 'object'
        ? tc.function
        : null) as Record<string, unknown> | null
      const rawName =
        typeof fn?.name === 'string'
          ? fn.name
          : typeof tc.name === 'string'
            ? tc.name
            : ''
      if (!rawName) continue
      const rawArgs = fn ? fn.arguments : tc.arguments
      const argsStr =
        typeof rawArgs === 'string'
          ? rawArgs.trim() || '{}'
          : JSON.stringify(rawArgs ?? {})
      calls.push({
        id:
          typeof tc.id === 'string' && tc.id.length > 0
            ? tc.id
            : `call_${idx}_${Date.now()}`,
        type: 'function',
        function: {
          name: decodeToolName(rawName),
          arguments: argsStr,
        },
      })
    }
    return calls
  }

  function normalizeUsage(rawUsage: unknown): {
    prompt_tokens: number
    completion_tokens: number
    total_tokens: number
  } {
    const u = (rawUsage && typeof rawUsage === 'object' ? rawUsage : {}) as Record<string, unknown>
    const prompt = typeof u.prompt_tokens === 'number' ? u.prompt_tokens : 0
    const completion = typeof u.completion_tokens === 'number' ? u.completion_tokens : 0
    const total = typeof u.total_tokens === 'number' ? u.total_tokens : prompt + completion
    return {
      prompt_tokens: prompt,
      completion_tokens: completion,
      total_tokens: total,
    }
  }

  function extractCompletion(rawResult: unknown): {
    text: string
    toolCalls: NormalizedToolCall[]
    finishReason: string
    usage: { prompt_tokens: number; completion_tokens: number; total_tokens: number }
  } {
    if (typeof rawResult === 'string') {
      return {
        text: rawResult,
        toolCalls: [],
        finishReason: 'stop',
        usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
      }
    }
    const obj = (rawResult && typeof rawResult === 'object' ? rawResult : {}) as Record<string, unknown>
    if (Array.isArray(obj.choices) && obj.choices.length > 0) {
      const choice = (obj.choices[0] ?? {}) as Record<string, unknown>
      const message = (choice.message && typeof choice.message === 'object'
        ? choice.message
        : {}) as Record<string, unknown>
      const toolCalls = normalizeReturnedToolCalls(message.tool_calls ?? obj.tool_calls)
      const text = extractTextContent(message.content ?? obj.response)
      const finishReason =
        typeof choice.finish_reason === 'string' && choice.finish_reason.length > 0
          ? choice.finish_reason
          : toolCalls.length > 0
            ? 'tool_calls'
            : 'stop'
      return {
        text,
        toolCalls,
        finishReason,
        usage: normalizeUsage(obj.usage),
      }
    }

    const toolCalls = normalizeReturnedToolCalls(obj.tool_calls)
    const text =
      typeof obj.response === 'string'
        ? obj.response
        : extractTextContent(obj.result ?? obj.output_text ?? '')
    return {
      text,
      toolCalls,
      finishReason: toolCalls.length > 0 ? 'tool_calls' : 'stop',
      usage: normalizeUsage(obj.usage),
    }
  }

  function isReadableByteStream(val: unknown): val is ReadableStream<Uint8Array> {
    return Boolean(
      val &&
        typeof val === 'object' &&
        typeof (val as ReadableStream<Uint8Array>).getReader === 'function',
    )
  }

  function buildSynthesizedSseResponse(
    completionId: string,
    created: number,
    modelId: string,
    extracted: ReturnType<typeof extractCompletion>,
  ): Response {
    const encoder = new TextEncoder()
    const frames: string[] = []
    const pushChunk = (payload: Record<string, unknown>) => {
      frames.push(`data: ${JSON.stringify(payload)}\n\n`)
    }

    pushChunk({
      id: completionId,
      object: 'chat.completion.chunk',
      created,
      model: modelId,
      choices: [{ index: 0, delta: { role: 'assistant', content: '' }, finish_reason: null }],
    })

    if (extracted.text.length > 0) {
      const step = 64
      for (let i = 0; i < extracted.text.length; i += step) {
        pushChunk({
          id: completionId,
          object: 'chat.completion.chunk',
          created,
          model: modelId,
          choices: [
            {
              index: 0,
              delta: { content: extracted.text.slice(i, i + step) },
              finish_reason: null,
            },
          ],
        })
      }
    }

    if (extracted.toolCalls.length > 0) {
      pushChunk({
        id: completionId,
        object: 'chat.completion.chunk',
        created,
        model: modelId,
        choices: [
          {
            index: 0,
            delta: {
              tool_calls: extracted.toolCalls.map((tc, index) => ({
                index,
                id: tc.id,
                type: 'function',
                function: {
                  name: tc.function.name,
                  arguments: tc.function.arguments,
                },
              })),
            },
            finish_reason: null,
          },
        ],
      })
    }

    pushChunk({
      id: completionId,
      object: 'chat.completion.chunk',
      created,
      model: modelId,
      choices: [{ index: 0, delta: {}, finish_reason: extracted.finishReason }],
      usage: extracted.usage,
    })
    frames.push('data: [DONE]\n\n')

    const bodyBytes = encoder.encode(frames.join(''))
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bodyBytes)
        controller.close()
      },
    })
    return new Response(stream, {
      status: 200,
      headers: { 'content-type': 'text/event-stream; charset=utf-8' },
    })
  }

  function wrapWorkersAiSseStream(
    rawStream: ReadableStream<Uint8Array>,
    completionId: string,
    created: number,
    modelId: string,
  ): Response {
    const encoder = new TextEncoder()
    const decoder = new TextDecoder()
    let buffer = ''
    let roleSent = false
    let finishSent = false
    let latestUsage = { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 }

    const emitChunk = (
      controller: TransformStreamDefaultController<Uint8Array>,
      payload: Record<string, unknown>,
    ) => {
      controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`))
    }

    const handleSseLine = (
      line: string,
      controller: TransformStreamDefaultController<Uint8Array>,
    ) => {
      const trimmed = line.trim()
      if (!trimmed.startsWith('data:')) return
      const dataStr = trimmed.slice(5).trim()
      if (!dataStr) return
      if (dataStr === '[DONE]') {
        if (!finishSent) {
          finishSent = true
          emitChunk(controller, {
            id: completionId,
            object: 'chat.completion.chunk',
            created,
            model: modelId,
            choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
            usage: latestUsage,
          })
        }
        controller.enqueue(encoder.encode('data: [DONE]\n\n'))
        return
      }

      let parsed: Record<string, unknown>
      try {
        parsed = JSON.parse(dataStr) as Record<string, unknown>
      } catch {
        return
      }

      if (parsed.usage && typeof parsed.usage === 'object') {
        latestUsage = normalizeUsage(parsed.usage)
      }

      if (!roleSent) {
        roleSent = true
        emitChunk(controller, {
          id: completionId,
          object: 'chat.completion.chunk',
          created,
          model: modelId,
          choices: [{ index: 0, delta: { role: 'assistant', content: '' }, finish_reason: null }],
        })
      }

      if (Array.isArray(parsed.choices) && parsed.choices.length > 0) {
        const c0 = (parsed.choices[0] ?? {}) as Record<string, unknown>
        if (c0.finish_reason) finishSent = true
        emitChunk(controller, {
          id: typeof parsed.id === 'string' ? parsed.id : completionId,
          object: 'chat.completion.chunk',
          created: typeof parsed.created === 'number' ? parsed.created : created,
          model: typeof parsed.model === 'string' ? parsed.model : modelId,
          choices: parsed.choices,
          ...(parsed.usage ? { usage: latestUsage } : {}),
        })
        return
      }

      if (typeof parsed.response === 'string' && parsed.response.length > 0) {
        emitChunk(controller, {
          id: completionId,
          object: 'chat.completion.chunk',
          created,
          model: modelId,
          choices: [
            {
              index: 0,
              delta: { content: parsed.response },
              finish_reason: null,
            },
          ],
        })
      }

      const toolCalls = normalizeReturnedToolCalls(parsed.tool_calls)
      if (toolCalls.length > 0) {
        finishSent = true
        emitChunk(controller, {
          id: completionId,
          object: 'chat.completion.chunk',
          created,
          model: modelId,
          choices: [
            {
              index: 0,
              delta: {
                tool_calls: toolCalls.map((tc, index) => ({
                  index,
                  id: tc.id,
                  type: 'function',
                  function: { name: tc.function.name, arguments: tc.function.arguments },
                })),
              },
              finish_reason: 'tool_calls',
            },
          ],
        })
      }
    }

    const transformed = rawStream.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          buffer += decoder.decode(chunk, { stream: true })
          let nlIndex = buffer.indexOf('\n')
          while (nlIndex >= 0) {
            const line = buffer.slice(0, nlIndex)
            buffer = buffer.slice(nlIndex + 1)
            handleSseLine(line, controller)
            nlIndex = buffer.indexOf('\n')
          }
        },
        flush(controller) {
          buffer += decoder.decode()
          if (buffer.trim().length > 0) {
            for (const line of buffer.split('\n')) {
              handleSseLine(line, controller)
            }
          }
          if (!finishSent) {
            finishSent = true
            emitChunk(controller, {
              id: completionId,
              object: 'chat.completion.chunk',
              created,
              model: modelId,
              choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
              usage: latestUsage,
            })
            controller.enqueue(encoder.encode('data: [DONE]\n\n'))
          }
        },
      }),
    )

    return new Response(transformed, {
      status: 200,
      headers: { 'content-type': 'text/event-stream; charset=utf-8' },
    })
  }

  return async (_input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const ai = getAiBinding()
    if (!ai) {
      return Response.json(
        {
          error: {
            message: 'Cloudflare Workers AI binding (env.AI) is not available in current request context.',
            type: 'configuration_error',
            param: null,
            code: 'workers_ai_binding_missing',
          },
        },
        { status: 503 },
      )
    }

    let reqBody: Record<string, unknown> = {}
    if (typeof init?.body === 'string' && init.body.length > 0) {
      reqBody = JSON.parse(init.body) as Record<string, unknown>
    }

    const modelId =
      typeof reqBody.model === 'string' && reqBody.model.trim().length > 0
        ? reqBody.model.trim()
        : defaultModelId
    const isStream = reqBody.stream === true
    const tools = normalizeTools(reqBody.tools)
    const hasTools = Boolean(tools && tools.length > 0)
    const maxTokens =
      typeof reqBody.max_completion_tokens === 'number'
        ? reqBody.max_completion_tokens
        : typeof reqBody.max_tokens === 'number'
          ? reqBody.max_tokens
          : 2048
    const sharedParams: Record<string, unknown> = {
      max_tokens: maxTokens,
      ...(typeof reqBody.temperature === 'number' ? { temperature: reqBody.temperature } : {}),
      ...(typeof reqBody.top_p === 'number' ? { top_p: reqBody.top_p } : {}),
    }

    const completionId = `chatcmpl-cf-${Date.now()}`
    const created = Math.floor(Date.now() / 1000)

    const runTextOnlyFallback = async (): Promise<Response> => {
      const fallbackInputs: Record<string, unknown> = {
        ...sharedParams,
        messages: normalizeMessages(reqBody.messages, false),
        ...(isStream ? { stream: true } : {}),
      }
      const rawFallback = await ai.run(modelId, fallbackInputs)
      if (isStream) {
        if (isReadableByteStream(rawFallback)) {
          return wrapWorkersAiSseStream(rawFallback, completionId, created, modelId)
        }
        return buildSynthesizedSseResponse(
          completionId,
          created,
          modelId,
          extractCompletion(rawFallback),
        )
      }
      const extracted = extractCompletion(rawFallback)
      return Response.json({
        id: completionId,
        object: 'chat.completion',
        created,
        model: modelId,
        choices: [
          {
            index: 0,
            message: {
              role: 'assistant',
              content: extracted.text,
            },
            finish_reason: 'stop',
          },
        ],
        usage: extracted.usage,
      })
    }

    try {
      if (!hasTools && isStream) {
        const rawStreamRes = await ai.run(modelId, {
          ...sharedParams,
          messages: normalizeMessages(reqBody.messages, true),
          stream: true,
        })
        if (isReadableByteStream(rawStreamRes)) {
          return wrapWorkersAiSseStream(rawStreamRes, completionId, created, modelId)
        }
        return buildSynthesizedSseResponse(
          completionId,
          created,
          modelId,
          extractCompletion(rawStreamRes),
        )
      }

      const primaryInputs: Record<string, unknown> = {
        ...sharedParams,
        messages: normalizeMessages(reqBody.messages, true),
        ...(hasTools ? { tools } : {}),
      }
      const rawPrimary = await ai.run(modelId, primaryInputs)
      const extracted = extractCompletion(rawPrimary)

      if (hasTools && extracted.text.trim().length === 0 && extracted.toolCalls.length === 0) {
        return await runTextOnlyFallback()
      }

      if (isStream) {
        return buildSynthesizedSseResponse(completionId, created, modelId, extracted)
      }

      return Response.json({
        id: completionId,
        object: 'chat.completion',
        created,
        model: modelId,
        choices: [
          {
            index: 0,
            message: {
              role: 'assistant',
              content: extracted.text.length > 0 ? extracted.text : null,
              ...(extracted.toolCalls.length > 0 ? { tool_calls: extracted.toolCalls } : {}),
            },
            finish_reason: extracted.finishReason,
          },
        ],
        usage: extracted.usage,
      })
    } catch (error) {
      if (hasTools) {
        try {
          return await runTextOnlyFallback()
        } catch (fallbackErr) {
          const msg = fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr)
          return Response.json(
            { error: { message: msg, type: 'workers_ai_error', param: null, code: null } },
            { status: 502 },
          )
        }
      }
      const msg = error instanceof Error ? error.message : String(error)
      return Response.json(
        { error: { message: msg, type: 'workers_ai_error', param: null, code: null } },
        { status: 502 },
      )
    }
  }
}

export function createCloudflareWorkersAiAdapter(): LlmProvider {
  function getNativeAiBinding(): CloudflareAiBinding | null {
    const ai = getCloudflareContextOrNull()?.env?.AI
    return ai && typeof ai.run === 'function' ? ai : null
  }

  function resolveApiKey(env?: EnvLookup): string | null {
    const explicitToken = readFirstNonEmpty(env ?? process.env, WORKERS_AI_ENV_KEYS)
    if (explicitToken !== null) return explicitToken
    return getNativeAiBinding() !== null ? WORKERS_AI_BINDING_API_KEY : null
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
      if (getNativeAiBinding() !== null) return true
      return (
        readFirstNonEmpty(env ?? process.env, WORKERS_AI_ENV_KEYS) !== null &&
        buildCloudflareWorkersAiBaseUrl(env) !== undefined
      )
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
      const useNativeBinding =
        options.apiKey === WORKERS_AI_BINDING_API_KEY ||
        (!options.apiKey && getNativeAiBinding() !== null)
      if (useNativeBinding) {
        const client = createOpenAI({
          apiKey: WORKERS_AI_BINDING_API_KEY,
          baseURL: options.baseURL ?? WORKERS_AI_INTERNAL_BASE_URL,
          fetch: createWorkersAiBindingFetch(getNativeAiBinding, options.modelId),
        })
        return client.chat(options.modelId)
      }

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
