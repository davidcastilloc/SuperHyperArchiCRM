import {
  getCloudflareContextOrNull,
  type CloudflareAiBinding,
} from '@open-mercato/cloudflare-runtime'

export const DEFAULT_WORKERS_AI_EMBEDDING_MODEL = '@cf/baai/bge-m3'
export const DEFAULT_WORKERS_AI_EMBEDDING_DIMENSION = 1_024

export interface WorkersAiEmbeddingServiceOptions {
  readonly aiBinding?: CloudflareAiBinding
  readonly bindingName?: string
  readonly model?: string
  readonly gatewayId?: string
  readonly tenantId?: string | null
}

type BgeEmbeddingOutput = {
  readonly data?: readonly (readonly number[])[]
}

export class WorkersAiEmbeddingService {
  private readonly bindingName: string
  private readonly model: string
  private readonly explicitAi?: CloudflareAiBinding
  private readonly explicitGatewayId?: string
  private readonly explicitTenantId?: string | null

  constructor(options?: WorkersAiEmbeddingServiceOptions) {
    this.explicitAi = options?.aiBinding
    this.bindingName = options?.bindingName ?? 'AI'
    this.model = options?.model ?? DEFAULT_WORKERS_AI_EMBEDDING_MODEL
    this.explicitGatewayId = options?.gatewayId
    this.explicitTenantId = options?.tenantId
  }

  private resolveBinding(): CloudflareAiBinding | null {
    if (this.explicitAi) return this.explicitAi
    const cfContext = getCloudflareContextOrNull()
    const candidate = cfContext?.env[this.bindingName] as CloudflareAiBinding | undefined
    return candidate && typeof candidate.run === 'function' ? candidate : null
  }

  get available(): boolean {
    return this.resolveBinding() !== null
  }

  async createEmbedding(text: string): Promise<number[]> {
    const ai = this.resolveBinding()
    if (!ai) {
      throw new Error(
        `[internal] [vector.embedding] Cloudflare Workers AI binding "${this.bindingName}" is unavailable`,
      )
    }

    const cfContext = getCloudflareContextOrNull()
    const gatewayId = this.explicitGatewayId ?? cfContext?.env.AI_GATEWAY_ID?.trim() ?? undefined
    const tenantId = this.explicitTenantId ?? cfContext?.metadata?.tenantId ?? undefined

    const output = await ai.run<BgeEmbeddingOutput>(
      this.model,
      { text: [text] },
      gatewayId
        ? {
            gateway: {
              id: gatewayId,
              metadata: {
                ...(tenantId ? { tenantId } : {}),
                purpose: 'embedding',
              },
            },
          }
        : undefined,
    )

    const firstVector = output?.data?.[0]
    if (!Array.isArray(firstVector) || firstVector.length === 0) {
      throw new Error('[internal] [vector.embedding] Workers AI returned an empty embedding vector')
    }

    return [...firstVector]
  }
}
