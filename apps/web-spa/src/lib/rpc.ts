import type { AppRouter } from '@shac/node-worker';
import { hc } from 'hono/client';
import { clearAuthSession, getAuthSession } from './authSession';

export interface RpcClientOptions {
  fetchImpl?: typeof fetch;
}

const NON_SESSION_401_CODES = new Set([
  'INVALID_SUPERVISOR_PIN',
  'SUPERVISOR_PIN_REQUIRED',
]);

async function shouldClearSessionOn401(response: Response): Promise<boolean> {
  try {
    const body = (await response.clone().json()) as { error?: { code?: unknown } };
    const code = typeof body?.error?.code === 'string' ? body.error.code : '';
    return !NON_SESSION_401_CODES.has(code);
  } catch {
    return true;
  }
}

/** Creates a typed Hono RPC client that attaches active session credentials. */
export function createRpcClient(baseUrl: string, options: RpcClientOptions = {}) {
  const baseFetch = options.fetchImpl ?? fetch;

  const authedFetch: typeof fetch = async (input, init) => {
    const session = getAuthSession();
    const headers = new Headers(init?.headers);
    if (session) {
      if (!headers.has('Authorization')) {
        headers.set('Authorization', `Bearer ${session.token}`);
      }
      if (!headers.has('X-Org-Id')) {
        headers.set('X-Org-Id', session.actor.orgId);
      }
    }
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    if (
      (method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE') &&
      !headers.has('Idempotency-Key')
    ) {
      headers.set('Idempotency-Key', crypto.randomUUID());
    }

    const response = await baseFetch(input, { ...init, headers });
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (
      response.status === 401 &&
      session &&
      !url.includes('/api/auth/') &&
      (await shouldClearSessionOn401(response))
    ) {
      clearAuthSession();
    }
    return response;
  };

  return hc<AppRouter>(baseUrl, { fetch: authedFetch });
}
