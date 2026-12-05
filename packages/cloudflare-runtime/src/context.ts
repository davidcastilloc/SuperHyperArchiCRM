import { AsyncLocalStorage } from 'node:async_hooks'
import type {
  CloudflareExecutionContext,
  CloudflareSecretInput,
  OpenMercatoCloudflareEnv,
} from './bindings'
import { CloudflareRuntimeError } from './errors'

const CLOUDFLARE_CONTEXT_ALS_SYMBOL = Symbol.for('@open-mercato/cloudflare-runtime.als.v1')

export interface CloudflareRequestMetadata {
  readonly requestId?: string
  readonly colo?: string
  readonly country?: string
  readonly tenantId?: string | null
  readonly organizationId?: string | null
  readonly hostname?: string
}

export interface CloudflareRequestStore<
  TEnv extends OpenMercatoCloudflareEnv = OpenMercatoCloudflareEnv,
> {
  readonly env: TEnv
  readonly ctx: CloudflareExecutionContext
  readonly metadata?: Readonly<CloudflareRequestMetadata>
}

function getSharedAsyncLocalStorage(): AsyncLocalStorage<CloudflareRequestStore> {
  const globalRegistry = globalThis as Record<symbol, unknown>
  const existing = globalRegistry[CLOUDFLARE_CONTEXT_ALS_SYMBOL]
  if (existing instanceof AsyncLocalStorage) {
    return existing as AsyncLocalStorage<CloudflareRequestStore>
  }
  const created = new AsyncLocalStorage<CloudflareRequestStore>()
  globalRegistry[CLOUDFLARE_CONTEXT_ALS_SYMBOL] = created
  return created
}

export function runWithCloudflareContext<
  TResult,
  TEnv extends OpenMercatoCloudflareEnv = OpenMercatoCloudflareEnv,
>(store: CloudflareRequestStore<TEnv>, callback: () => TResult): TResult {
  const storage = getSharedAsyncLocalStorage()
  const normalizedStore: CloudflareRequestStore<TEnv> = Object.freeze({
    env: store.env,
    ctx: store.ctx,
    ...(store.metadata ? { metadata: Object.freeze({ ...store.metadata }) } : {}),
  })
  return storage.run(normalizedStore as CloudflareRequestStore, callback)
}

export function getCloudflareContextOrNull<
  TEnv extends OpenMercatoCloudflareEnv = OpenMercatoCloudflareEnv,
>(): CloudflareRequestStore<TEnv> | null {
  const storage = getSharedAsyncLocalStorage()
  const store = storage.getStore()
  return (store as CloudflareRequestStore<TEnv> | undefined) ?? null
}

export function getCloudflareContextOrThrow<
  TEnv extends OpenMercatoCloudflareEnv = OpenMercatoCloudflareEnv,
>(): CloudflareRequestStore<TEnv> {
  const store = getCloudflareContextOrNull<TEnv>()
  if (!store) {
    throw new CloudflareRuntimeError(
      'missing_context',
      '[internal] Cloudflare request context is not active. Wrap the Worker entrypoint in runWithCloudflareContext().',
    )
  }
  return store
}

export function isCloudflareWorkerRuntime(
  explicitStore?: CloudflareRequestStore | null,
): boolean {
  const activeStore = explicitStore !== undefined ? explicitStore : getCloudflareContextOrNull()
  if (activeStore !== null) return true
  const globalNavigator = (globalThis as { navigator?: { userAgent?: string } }).navigator
  return globalNavigator?.userAgent === 'Cloudflare-Workers'
}

export function requireCloudflareBinding<
  TKey extends keyof OpenMercatoCloudflareEnv & string,
  TEnv extends OpenMercatoCloudflareEnv = OpenMercatoCloudflareEnv,
>(bindingKey: TKey, explicitEnv?: TEnv): NonNullable<TEnv[TKey]> {
  const targetEnv = explicitEnv ?? getCloudflareContextOrThrow<TEnv>().env
  const bindingValue = targetEnv[bindingKey]
  if (bindingValue === undefined || bindingValue === null) {
    throw new CloudflareRuntimeError(
      'missing_binding',
      `[internal] Required Cloudflare Worker binding "${bindingKey}" is not configured.`,
      { bindingName: bindingKey },
    )
  }
  return bindingValue as NonNullable<TEnv[TKey]>
}

export function waitUntilCloudflare(promise: Promise<unknown>): boolean {
  const activeStore = getCloudflareContextOrNull()
  if (!activeStore) {
    void promise.catch(() => undefined)
    return false
  }
  activeStore.ctx.waitUntil(promise)
  return true
}

export async function resolveSecretValue(secret: CloudflareSecretInput): Promise<string | null> {
  if (secret === undefined || secret === null) return null
  if (typeof secret === 'string') {
    const trimmed = secret.trim()
    return trimmed.length > 0 ? trimmed : null
  }
  if (typeof secret === 'object' && typeof secret.get === 'function') {
    const resolved = await secret.get()
    if (typeof resolved !== 'string') {
      throw new CloudflareRuntimeError(
        'invalid_binding',
        '[internal] Cloudflare Secrets Store binding returned a non-string secret value.',
      )
    }
    const trimmed = resolved.trim()
    return trimmed.length > 0 ? trimmed : null
  }
  throw new CloudflareRuntimeError(
    'invalid_binding',
    '[internal] Unsupported secret binding shape.',
  )
}
