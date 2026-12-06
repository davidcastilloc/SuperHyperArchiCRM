import type { CloudflareD1Database } from './bindings'
import { getCloudflareContextOrThrow, requireCloudflareBinding } from './context'

export interface D1OrmRunnerOptions {
  readonly bindingName?: 'CRM_DB' | 'CRM_EDGE_DIRECTORY'
}

export type WorkerD1OrmRunnerFn = <TResult>(
  options: {
    readonly d1: CloudflareD1Database
    readonly waitUntil?: (promise: Promise<unknown>) => void
  },
  callback: () => Promise<TResult>,
) => Promise<TResult>

export async function withD1Orm<TResult>(
  runD1WorkerOrm: WorkerD1OrmRunnerFn,
  callback: () => Promise<TResult>,
  options?: D1OrmRunnerOptions,
): Promise<TResult> {
  const { env, ctx } = getCloudflareContextOrThrow()
  const bindingName = options?.bindingName ?? 'CRM_DB'
  const d1 = requireCloudflareBinding(bindingName, env)
  return runD1WorkerOrm(
    {
      d1,
      waitUntil: (promise) => ctx.waitUntil(promise),
    },
    callback,
  )
}
