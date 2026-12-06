export class DurableObject<TEnv = unknown> {
  protected readonly ctx: unknown
  protected readonly env: TEnv

  constructor(ctx: unknown, env: TEnv) {
    this.ctx = ctx
    this.env = env
  }
}

export class WorkflowEntrypoint<TEnv = unknown> {
  protected readonly ctx: unknown
  protected readonly env: TEnv

  constructor(ctx: unknown, env: TEnv) {
    this.ctx = ctx
    this.env = env
  }
}
