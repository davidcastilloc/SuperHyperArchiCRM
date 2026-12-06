declare module 'cloudflare:workers' {
  type SqliteStorageLike = import('@open-mercato/cache-provider-cloudflare-kv/tag-coordinator').SqliteStorageLike

  export class DurableObject<TEnv = unknown> {
    protected readonly ctx: { readonly storage: { readonly sql: SqliteStorageLike } }
    protected readonly env: TEnv
    constructor(ctx: { readonly storage: { readonly sql: SqliteStorageLike } }, env: TEnv)
    fetch?(request: Request): Promise<Response> | Response
  }

  export class WorkflowEntrypoint<TEnv = unknown, TParams = unknown> {
    protected readonly ctx: unknown
    protected readonly env: TEnv
    constructor(ctx: unknown, env: TEnv)
    run(
      event: { readonly payload: TParams; readonly timestamp?: Date; readonly instanceId?: string },
      step: {
        do<TResult>(name: string, callback: () => Promise<TResult>): Promise<TResult>
        sleep(name: string, duration: string): Promise<void>
      },
    ): Promise<unknown>
  }
}
