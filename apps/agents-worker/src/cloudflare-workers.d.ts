declare module 'cloudflare:workers' {
  type AgentSqlStateContext = import('./runtime/agent-base').AgentSqlStateContext

  export class DurableObject<TEnv = unknown> {
    protected readonly ctx: AgentSqlStateContext
    protected readonly env: TEnv
    constructor(ctx: AgentSqlStateContext, env: TEnv)
    fetch?(request: Request): Promise<Response> | Response
    alarm?(): Promise<void> | void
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
