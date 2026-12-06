export interface CloudflareExecutionContext {
  waitUntil(promise: Promise<unknown>): void
  passThroughOnException(): void
}

export interface CloudflareHyperdriveBinding {
  readonly connectionString: string
  readonly host: string
  readonly port: number
  readonly user: string
  readonly password: string
  readonly database: string
}

export interface CloudflareD1Meta {
  readonly duration: number
  readonly changes: number
  readonly last_row_id: number
  readonly rows_read: number
  readonly rows_written: number
  readonly served_by_region?: string
  readonly served_by_primary?: boolean
}

export interface CloudflareD1Result<TRow = Record<string, unknown>> {
  readonly results: TRow[]
  readonly success: boolean
  readonly meta: CloudflareD1Meta
}

export interface CloudflareD1ExecResult {
  readonly count: number
  readonly duration: number
}

export interface CloudflareD1PreparedStatement {
  bind(...values: unknown[]): CloudflareD1PreparedStatement
  first<TRow = Record<string, unknown>>(columnName?: string): Promise<TRow | null>
  run<TRow = Record<string, unknown>>(): Promise<CloudflareD1Result<TRow>>
  all<TRow = Record<string, unknown>>(): Promise<CloudflareD1Result<TRow>>
  raw<TRow = unknown[]>(): Promise<TRow[]>
}

export interface CloudflareD1Database {
  prepare(query: string): CloudflareD1PreparedStatement
  batch<TRow = unknown>(statements: CloudflareD1PreparedStatement[]): Promise<CloudflareD1Result<TRow>[]>
  exec(query: string): Promise<CloudflareD1ExecResult>
}

export interface CloudflareKvPutOptions {
  readonly expiration?: number
  readonly expirationTtl?: number
  readonly metadata?: Record<string, unknown> | null
}

export interface CloudflareKvListOptions {
  readonly prefix?: string | null
  readonly limit?: number
  readonly cursor?: string | null
}

export interface CloudflareKvKeyInfo<TMetadata = Record<string, unknown>> {
  readonly name: string
  readonly expiration?: number
  readonly metadata?: TMetadata
}

export type CloudflareKvListResult<TMetadata = Record<string, unknown>> =
  | {
      readonly keys: CloudflareKvKeyInfo<TMetadata>[]
      readonly list_complete: true
      readonly cacheStatus: string | null
    }
  | {
      readonly keys: CloudflareKvKeyInfo<TMetadata>[]
      readonly list_complete: false
      readonly cursor: string
      readonly cacheStatus: string | null
    }

export interface CloudflareKvNamespace {
  get(key: string, type?: 'text'): Promise<string | null>
  get<TValue = unknown>(key: string, type: 'json'): Promise<TValue | null>
  get(key: string, type: 'arrayBuffer'): Promise<ArrayBuffer | null>
  get(key: string, type: 'stream'): Promise<ReadableStream<Uint8Array> | null>
  put(
    key: string,
    value: string | ArrayBuffer | ArrayBufferView | ReadableStream<Uint8Array>,
    options?: CloudflareKvPutOptions,
  ): Promise<void>
  delete(key: string): Promise<void>
  list<TMetadata = Record<string, unknown>>(
    options?: CloudflareKvListOptions,
  ): Promise<CloudflareKvListResult<TMetadata>>
}

export interface CloudflareR2HttpMetadata {
  readonly contentType?: string
  readonly contentLanguage?: string
  readonly contentDisposition?: string
  readonly contentEncoding?: string
  readonly cacheControl?: string
  readonly cacheExpiry?: Date
}

export interface CloudflareR2PutOptions {
  readonly httpMetadata?: CloudflareR2HttpMetadata
  readonly customMetadata?: Record<string, string>
  readonly onlyIf?: { readonly etagMatches?: string; readonly etagDoesNotMatch?: string }
}

export interface CloudflareR2Object {
  readonly key: string
  readonly version: string
  readonly size: number
  readonly etag: string
  readonly httpEtag: string
  readonly uploaded: Date
  readonly httpMetadata?: CloudflareR2HttpMetadata
  readonly customMetadata?: Record<string, string>
}

export interface CloudflareR2ObjectBody extends CloudflareR2Object {
  readonly body: ReadableStream<Uint8Array>
  readonly bodyUsed: boolean
  arrayBuffer(): Promise<ArrayBuffer>
  text(): Promise<string>
}

export interface CloudflareR2ListOptions {
  readonly limit?: number
  readonly prefix?: string
  readonly cursor?: string
  readonly delimiter?: string
}

export type CloudflareR2Objects =
  | {
      readonly objects: CloudflareR2Object[]
      readonly truncated: true
      readonly cursor: string
      readonly delimitedPrefixes: string[]
    }
  | {
      readonly objects: CloudflareR2Object[]
      readonly truncated: false
      readonly delimitedPrefixes: string[]
    }

export interface CloudflareR2Bucket {
  head(key: string): Promise<CloudflareR2Object | null>
  get(key: string): Promise<CloudflareR2ObjectBody | null>
  put(
    key: string,
    value: ReadableStream<Uint8Array> | ArrayBuffer | ArrayBufferView | string | Uint8Array | null,
    options?: CloudflareR2PutOptions,
  ): Promise<CloudflareR2Object | null>
  delete(keys: string | string[]): Promise<void>
  list(options?: CloudflareR2ListOptions): Promise<CloudflareR2Objects>
}

export type CloudflareQueueContentType = 'json' | 'text' | 'bytes' | 'v8'

export interface CloudflareQueueSendOptions {
  readonly contentType?: CloudflareQueueContentType
  readonly delaySeconds?: number
}

export interface CloudflareMessageSendRequest<TBody = unknown> {
  readonly body: TBody
  readonly contentType?: CloudflareQueueContentType
  readonly delaySeconds?: number
}

export interface CloudflareQueue<TBody = unknown> {
  send(message: TBody, options?: CloudflareQueueSendOptions): Promise<void>
  sendBatch(
    messages: Iterable<CloudflareMessageSendRequest<TBody>>,
    options?: { readonly delaySeconds?: number },
  ): Promise<void>
}

export interface CloudflareQueueMessage<TBody = unknown> {
  readonly id: string
  readonly timestamp: Date
  readonly body: TBody
  readonly attempts: number
  ack(): void
  retry(options?: { readonly delaySeconds?: number }): void
}

export interface CloudflareMessageBatch<TBody = unknown> {
  readonly queue: string
  readonly messages: readonly CloudflareQueueMessage<TBody>[]
  ackAll(): void
  retryAll(options?: { readonly delaySeconds?: number }): void
}

export interface CloudflareAiGatewayOptions {
  readonly id: string
  readonly skipCache?: boolean
  readonly cacheTtl?: number
  readonly metadata?: Record<string, string | number | boolean | null>
}

export interface CloudflareAiRunOptions {
  readonly gateway?: CloudflareAiGatewayOptions
}

export interface CloudflareAiBinding {
  run<TOutput = unknown>(
    model: string,
    inputs: Record<string, unknown>,
    options?: CloudflareAiRunOptions,
  ): Promise<TOutput>
}

export type CloudflareVectorizeMetadataValue = string | number | boolean | string[]

export interface CloudflareVectorizeVector {
  readonly id: string
  readonly values: number[] | Float32Array | Float64Array
  readonly namespace?: string
  readonly metadata?: Record<string, CloudflareVectorizeMetadataValue>
}

export interface CloudflareVectorizeMatch {
  readonly id: string
  readonly score: number
  readonly values?: number[]
  readonly namespace?: string
  readonly metadata?: Record<string, CloudflareVectorizeMetadataValue>
}

export interface CloudflareVectorizeMatches {
  readonly matches: CloudflareVectorizeMatch[]
  readonly count: number
}

export interface CloudflareVectorizeQueryOptions {
  readonly topK?: number
  readonly namespace?: string
  readonly returnValues?: boolean
  readonly returnMetadata?: boolean | 'none' | 'indexed' | 'all'
  readonly filter?: Record<string, unknown>
}

export interface CloudflareVectorizeMutationResult {
  readonly mutationId: string
}

export interface CloudflareVectorizeIndex {
  upsert(vectors: CloudflareVectorizeVector[]): Promise<CloudflareVectorizeMutationResult>
  query(
    vector: number[] | Float32Array | Float64Array,
    options?: CloudflareVectorizeQueryOptions,
  ): Promise<CloudflareVectorizeMatches>
  getByIds(ids: string[]): Promise<CloudflareVectorizeVector[]>
  deleteByIds(ids: string[]): Promise<CloudflareVectorizeMutationResult>
}

export interface CloudflareFetcher {
  fetch(input: string | URL | Request, init?: RequestInit): Promise<Response>
}

export interface CloudflareDurableObjectId {
  toString(): string
  equals(other: CloudflareDurableObjectId): boolean
  readonly name?: string
}

export interface CloudflareDurableObjectStub {
  readonly id: CloudflareDurableObjectId
  readonly name?: string
  fetch(input: string | URL | Request, init?: RequestInit): Promise<Response>
}

export interface CloudflareDurableObjectNamespace<
  TStub extends CloudflareDurableObjectStub = CloudflareDurableObjectStub,
> {
  newUniqueId(options?: { readonly jurisdiction?: string }): CloudflareDurableObjectId
  idFromName(name: string): CloudflareDurableObjectId
  idFromString(id: string): CloudflareDurableObjectId
  get(id: CloudflareDurableObjectId, options?: { readonly locationHint?: string }): TStub
  getByName?(name: string, options?: { readonly locationHint?: string }): TStub
}

export interface CloudflareSendEmailBinding {
  send(message: unknown): Promise<void>
}

export interface CloudflareSecretsStoreSecret {
  get(): Promise<string>
}

export type CloudflareSecretInput = CloudflareSecretsStoreSecret | string | undefined | null

export interface OpenMercatoCloudflareEnv {
  readonly CRM_DB?: CloudflareD1Database
  readonly CRM_EDGE_DIRECTORY?: CloudflareD1Database
  readonly HYPERDRIVE?: CloudflareHyperdriveBinding
  readonly CACHE_KV?: CloudflareKvNamespace
  readonly ATTACHMENTS_BUCKET?: CloudflareR2Bucket
  readonly CRM_QUEUE?: CloudflareQueue
  readonly AI?: CloudflareAiBinding
  readonly VECTORIZE_CRM?: CloudflareVectorizeIndex
  readonly BROWSER?: CloudflareFetcher
  readonly AGENTS_SERVICE?: CloudflareFetcher
  readonly TENANT_CACHE_TAGS?: CloudflareDurableObjectNamespace
  readonly TENANT_MASTER_KEK?: CloudflareSecretsStoreSecret | string
  readonly AI_GATEWAY_ID?: string
  readonly CLOUDFLARE_ACCOUNT_ID?: string
  readonly GITHUB_ISSUES_TOKEN?: string
  readonly GITHUB_ISSUES_REPO?: string
  readonly OPEN_MERCATO_RUNTIME?: 'cloudflare' | 'node'
  readonly OM_ENABLE_START_PAGE?: string
  readonly OM_FORCE_CREDENTIAL_ROTATION?: string
  readonly SEND_EMAIL?: CloudflareSendEmailBinding
  readonly RESEND_API_KEY?: CloudflareSecretInput
  readonly CLOUDFLARE_D1_API_TOKEN?: CloudflareSecretInput
  readonly STRIPE_WEBHOOK_SECRET?: CloudflareSecretInput
  readonly SHOPIFY_WEBHOOK_SECRET?: CloudflareSecretInput
  readonly MS365_WEBHOOK_CLIENT_SECRET?: CloudflareSecretInput
  readonly EMAIL_WEBHOOK_SECRET?: CloudflareSecretInput
  readonly EMAIL_FROM?: string
  readonly NOTIFICATIONS_EMAIL_FROM?: string
  readonly [bindingKey: string]: unknown
}
