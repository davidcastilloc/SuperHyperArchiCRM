import { getCloudflareContextOrThrow, requireCloudflareBinding } from './context'

export interface HyperdriveOrmRunnerOptions {
  readonly maxConnections?: number
}

export type WorkerOrmRunnerFn = <TResult>(
  options: {
    readonly connectionString: string
    readonly maxConnections?: number
    readonly waitUntil?: (promise: Promise<unknown>) => void
  },
  callback: () => Promise<TResult>,
) => Promise<TResult>

export async function withHyperdriveOrm<TResult>(
  runWorkerOrm: WorkerOrmRunnerFn,
  callback: () => Promise<TResult>,
  options?: HyperdriveOrmRunnerOptions,
): Promise<TResult> {
  const { env, ctx } = getCloudflareContextOrThrow()
  const hyperdrive = requireCloudflareBinding('HYPERDRIVE', env)
  return runWorkerOrm(
    {
      connectionString: hyperdrive.connectionString,
      maxConnections: options?.maxConnections ?? 5,
      waitUntil: (promise) => ctx.waitUntil(promise),
    },
    callback,
  )
}
