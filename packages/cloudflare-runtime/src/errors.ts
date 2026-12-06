const CLOUDFLARE_RUNTIME_ERROR_MARKER = Symbol.for('@open-mercato/cloudflare-runtime.error.v1')

export type CloudflareRuntimeErrorCode =
  | 'missing_context'
  | 'missing_binding'
  | 'invalid_binding'
  | 'tenant_db_unavailable'

export type CloudflareRuntimeErrorOptions = {
  readonly bindingName?: string
  readonly cause?: unknown
}

export class CloudflareRuntimeError extends Error {
  readonly [CLOUDFLARE_RUNTIME_ERROR_MARKER] = true
  readonly code: CloudflareRuntimeErrorCode
  readonly bindingName?: string

  constructor(
    code: CloudflareRuntimeErrorCode,
    message: string,
    options?: CloudflareRuntimeErrorOptions,
  ) {
    const normalizedMessage = message.startsWith('[internal]')
      ? message
      : `[internal] ${message}`
    super(normalizedMessage, options?.cause !== undefined ? { cause: options.cause } : undefined)
    this.name = 'CloudflareRuntimeError'
    this.code = code
    this.bindingName = options?.bindingName
  }
}

export function isCloudflareRuntimeError(value: unknown): value is CloudflareRuntimeError {
  if (value instanceof CloudflareRuntimeError) return true
  if (typeof value !== 'object' || value === null) return false
  return (value as Record<symbol, unknown>)[CLOUDFLARE_RUNTIME_ERROR_MARKER] === true
}
