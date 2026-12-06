import { DurableObject } from 'cloudflare:workers'
import type { OpenMercatoCloudflareEnv } from '@open-mercato/cloudflare-runtime'

export interface AgentSqlStorage {
  exec<TRow = Record<string, unknown>>(query: string, ...bindings: unknown[]): Iterable<TRow>
}

export interface AgentDurableStorage {
  readonly sql: AgentSqlStorage
  setAlarm(scheduledTime: number | Date): Promise<void>
  getAlarm(): Promise<number | null>
}

export interface AgentSqlStateContext {
  readonly storage: AgentDurableStorage
  blockConcurrencyWhile<TResult>(callback: () => Promise<TResult>): Promise<TResult>
}

const CALLABLE_METHODS_SYMBOL = Symbol.for('@open-mercato/agents-worker.callables.v1')

type CallableRegistryHost = {
  [CALLABLE_METHODS_SYMBOL]?: Set<string>
}

/**
 * TC39 Stage 3 `@callable()` method decorator compatible with Cloudflare Agents SDK.
 * Requires `experimentalDecorators: false` in tsconfig.json.
 */
export function callable() {
  return function registerCallableMethod<TThis extends object, TArgs extends unknown[], TReturn>(
    target: (this: TThis, ...args: TArgs) => TReturn,
    context: ClassMethodDecoratorContext<TThis, (this: TThis, ...args: TArgs) => TReturn>,
  ): (this: TThis, ...args: TArgs) => TReturn {
    const methodName = String(context.name)
    context.addInitializer(function initializeCallable(this: TThis) {
      const host = this as TThis & CallableRegistryHost
      if (!host[CALLABLE_METHODS_SYMBOL]) {
        host[CALLABLE_METHODS_SYMBOL] = new Set<string>()
      }
      host[CALLABLE_METHODS_SYMBOL].add(methodName)
    })
    return target
  }
}

export abstract class StatefulCrmAgent<TState extends object> extends DurableObject<OpenMercatoCloudflareEnv> {
  abstract readonly initialState: TState
  private cachedState: TState | null = null

  constructor(
    ctx: AgentSqlStateContext,
    env: OpenMercatoCloudflareEnv,
  ) {
    super(ctx, env)
    void this.ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS agent_state (
          key TEXT PRIMARY KEY,
          state_json TEXT NOT NULL
        )
      `)
      this.initializeCustomSchema()
    })
  }

  protected initializeCustomSchema(): void {}

  protected validateStateChange(_nextState: TState): void {}

  get state(): TState {
    if (this.cachedState) return this.cachedState
    const rows = [
      ...this.ctx.storage.sql.exec<{ state_json: string }>(
        'SELECT state_json FROM agent_state WHERE key = ?',
        'singleton',
      ),
    ]
    const rawJson = rows[0]?.state_json
    if (!rawJson) {
      this.cachedState = { ...this.initialState }
      return this.cachedState
    }
    this.cachedState = JSON.parse(rawJson) as TState
    return this.cachedState
  }

  setState(nextState: TState): void {
    this.validateStateChange(nextState)
    const serialized = JSON.stringify(nextState)
    this.ctx.storage.sql.exec(
      `INSERT INTO agent_state (key, state_json) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET state_json = excluded.state_json`,
      'singleton',
      serialized,
    )
    this.cachedState = nextState
  }

  protected async scheduleAlarmInMs(delayMs: number): Promise<number> {
    const targetTimestamp = Date.now() + Math.max(1_000, Math.floor(delayMs))
    await this.ctx.storage.setAlarm(targetTimestamp)
    return targetTimestamp
  }

  private getCallableMethodSet(): Set<string> {
    const host = this as unknown as CallableRegistryHost
    return host[CALLABLE_METHODS_SYMBOL] ?? new Set<string>()
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url)

    if (request.method === 'GET' && url.pathname === '/state') {
      return Response.json({ state: this.state })
    }

    if (request.method === 'POST' && url.pathname === '/rpc') {
      let payload: { method?: unknown; args?: unknown }
      try {
        payload = (await request.json()) as { method?: unknown; args?: unknown }
      } catch {
        return Response.json({ error: 'Invalid JSON payload' }, { status: 400 })
      }
      const methodName = typeof payload.method === 'string' ? payload.method : ''
      const callables = this.getCallableMethodSet()
      if (!methodName || !callables.has(methodName)) {
        return Response.json(
          { error: `Callable method "${methodName}" is not registered` },
          { status: 404 },
        )
      }
      const args = Array.isArray(payload.args) ? payload.args : []
      const methodRef = (this as unknown as Record<string, (...params: unknown[]) => unknown>)[
        methodName
      ]
      if (typeof methodRef !== 'function') {
        return Response.json({ error: 'Invalid callable target' }, { status: 500 })
      }
      const result = await methodRef.apply(this, args)
      return Response.json({ result })
    }

    return Response.json({ error: 'Not Found' }, { status: 404 })
  }
}
