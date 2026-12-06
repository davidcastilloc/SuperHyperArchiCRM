import {
  CloudflareRuntimeError,
  getCloudflareContextOrNull,
  getCloudflareContextOrThrow,
  isCloudflareRuntimeError,
  isCloudflareWorkerRuntime,
  requireCloudflareBinding,
  resolveSecretValue,
  runWithCloudflareContext,
  waitUntilCloudflare,
  withD1Orm,
  type CloudflareD1Database,
  type CloudflareExecutionContext,
  type OpenMercatoCloudflareEnv,
} from '../index'

function createStrictExecutionContext(): {
  ctx: CloudflareExecutionContext
  trackedPromises: Promise<unknown>[]
} {
  const trackedPromises: Promise<unknown>[] = []
  const contextInstance: CloudflareExecutionContext & { readonly marker: symbol } = {
    marker: Symbol('strict-ctx'),
    waitUntil(this: { readonly marker?: symbol }, promise: Promise<unknown>) {
      if (!this || typeof this.marker !== 'symbol') {
        throw new TypeError('[internal] ExecutionContext.waitUntil called with unbound receiver')
      }
      trackedPromises.push(promise)
    },
    passThroughOnException(this: { readonly marker?: symbol }) {
      if (!this || typeof this.marker !== 'symbol') {
        throw new TypeError('[internal] ExecutionContext.passThroughOnException called with unbound receiver')
      }
    },
  }
  return { ctx: contextInstance, trackedPromises }
}

describe('@open-mercato/cloudflare-runtime', () => {
  it('returns null from getCloudflareContextOrNull outside a request scope', () => {
    expect(getCloudflareContextOrNull()).toBeNull()
    expect(isCloudflareWorkerRuntime()).toBe(false)
  })

  it('throws a branded CloudflareRuntimeError from getCloudflareContextOrThrow outside a request scope', () => {
    let caughtError: unknown
    try {
      getCloudflareContextOrThrow()
    } catch (error) {
      caughtError = error
    }

    expect(isCloudflareRuntimeError(caughtError)).toBe(true)
    expect(caughtError).toBeInstanceOf(CloudflareRuntimeError)
    const runtimeError = caughtError as CloudflareRuntimeError
    expect(runtimeError.code).toBe('missing_context')
    expect(runtimeError.message.startsWith('[internal]')).toBe(true)
  })

  it('isolates concurrent tenant requests in AsyncLocalStorage without cross-request leakage', async () => {
    const firstExec = createStrictExecutionContext()
    const secondExec = createStrictExecutionContext()

    const firstEnv: OpenMercatoCloudflareEnv = {
      CLOUDFLARE_ACCOUNT_ID: 'acct-tenant-alpha',
      AI_GATEWAY_ID: 'gw-alpha',
    }
    const secondEnv: OpenMercatoCloudflareEnv = {
      CLOUDFLARE_ACCOUNT_ID: 'acct-tenant-beta',
      AI_GATEWAY_ID: 'gw-beta',
    }

    const [firstResult, secondResult] = await Promise.all([
      runWithCloudflareContext(
        {
          env: firstEnv,
          ctx: firstExec.ctx,
          metadata: { tenantId: 'tenant-alpha', requestId: 'req-1', colo: 'MIA' },
        },
        async () => {
          await new Promise((resolve) => setTimeout(resolve, 15))
          const active = getCloudflareContextOrThrow()
          return {
            accountId: active.env.CLOUDFLARE_ACCOUNT_ID,
            tenantId: active.metadata?.tenantId,
            isWorker: isCloudflareWorkerRuntime(),
          }
        },
      ),
      runWithCloudflareContext(
        {
          env: secondEnv,
          ctx: secondExec.ctx,
          metadata: { tenantId: 'tenant-beta', requestId: 'req-2', colo: 'BOG' },
        },
        async () => {
          await new Promise((resolve) => setTimeout(resolve, 5))
          const active = getCloudflareContextOrThrow()
          return {
            accountId: active.env.CLOUDFLARE_ACCOUNT_ID,
            tenantId: active.metadata?.tenantId,
            isWorker: isCloudflareWorkerRuntime(),
          }
        },
      ),
    ])

    expect(firstResult).toEqual({
      accountId: 'acct-tenant-alpha',
      tenantId: 'tenant-alpha',
      isWorker: true,
    })
    expect(secondResult).toEqual({
      accountId: 'acct-tenant-beta',
      tenantId: 'tenant-beta',
      isWorker: true,
    })
    expect(getCloudflareContextOrNull()).toBeNull()
  })

  it('stores AsyncLocalStorage on globalThis via Symbol.for so bundled server chunks share state', () => {
    const sharedSymbol = Symbol.for('@open-mercato/cloudflare-runtime.als.v1')
    const { ctx } = createStrictExecutionContext()

    runWithCloudflareContext({ env: { AI_GATEWAY_ID: 'shared-gw' }, ctx }, () => {
      const globalRegistry = globalThis as Record<symbol, unknown>
      expect(globalRegistry[sharedSymbol]).toBeDefined()
      expect(getCloudflareContextOrThrow().env.AI_GATEWAY_ID).toBe('shared-gw')
    })
  })

  it('resolves required bindings and throws missing_binding when absent', () => {
    const { ctx } = createStrictExecutionContext()
    const hyperdrive = {
      connectionString: 'postgresql://edge:secret@127.0.0.1:5432/mercato',
      host: '127.0.0.1',
      port: 5432,
      user: 'edge',
      password: 'secret',
      database: 'mercato',
    }

    runWithCloudflareContext({ env: { HYPERDRIVE: hyperdrive }, ctx }, () => {
      expect(requireCloudflareBinding('HYPERDRIVE')).toBe(hyperdrive)

      let missingError: unknown
      try {
        requireCloudflareBinding('CRM_QUEUE')
      } catch (error) {
        missingError = error
      }

      expect(isCloudflareRuntimeError(missingError)).toBe(true)
      expect((missingError as CloudflareRuntimeError).code).toBe('missing_binding')
      expect((missingError as CloudflareRuntimeError).bindingName).toBe('CRM_QUEUE')
    })
  })

  it('preserves ExecutionContext receiver binding in waitUntilCloudflare', async () => {
    const { ctx, trackedPromises } = createStrictExecutionContext()

    expect(waitUntilCloudflare(Promise.resolve('outside'))).toBe(false)
    expect(trackedPromises).toHaveLength(0)

    const scheduled = runWithCloudflareContext({ env: {}, ctx }, () => {
      return waitUntilCloudflare(Promise.resolve('background-cleanup'))
    })

    expect(scheduled).toBe(true)
    expect(trackedPromises).toHaveLength(1)
    await expect(trackedPromises[0]).resolves.toBe('background-cleanup')
  })

  it('resolves both plain string secrets and Cloudflare Secrets Store bindings', async () => {
    await expect(resolveSecretValue('  raw-secret-value  ')).resolves.toBe('raw-secret-value')
    await expect(
      resolveSecretValue({
        async get() {
          return 'secrets-store-kek-v1'
        },
      }),
    ).resolves.toBe('secrets-store-kek-v1')
    await expect(resolveSecretValue(undefined)).resolves.toBeNull()
    await expect(resolveSecretValue('   ')).resolves.toBeNull()
  })

  it('withD1Orm extracts CRM_DB binding and schedules cleanup via ctx.waitUntil', async () => {
    const { ctx, trackedPromises } = createStrictExecutionContext()
    const fakeD1 = {
      prepare: () => {
        throw new Error('unused')
      },
      batch: async () => [],
      exec: async () => ({ count: 0, duration: 0 }),
    } as unknown as CloudflareD1Database

    const outcome = await runWithCloudflareContext({ env: { CRM_DB: fakeD1 }, ctx }, () =>
      withD1Orm(
        async (opts, cb) => {
          expect(opts.d1).toBe(fakeD1)
          opts.waitUntil?.(Promise.resolve('d1-orm-closed'))
          return cb()
        },
        async () => 'd1-ok',
      ),
    )

    expect(outcome).toBe('d1-ok')
    expect(trackedPromises).toHaveLength(1)
    await expect(trackedPromises[0]).resolves.toBe('d1-orm-closed')
  })
})
