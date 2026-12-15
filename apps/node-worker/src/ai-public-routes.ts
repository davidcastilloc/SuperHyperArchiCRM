import { AppError, type ProfileLoader } from '@shac/kernel';
import { Hono, type Context } from 'hono';
import { requireAiWorker, unwrapAiRpc } from './ai-rpc-helpers.js';
import type { HonoEnv } from './command-registry.js';

type ConfigCtx = Context<HonoEnv, '/config', { in: { query: { tenantId?: string; orgId?: string } }; out: { query: { tenantId?: string; orgId?: string } } }>;
type ChatCtx = Context<HonoEnv, '/chat', {
  in: {
    json: {
      tenantId?: string; orgId?: string; sessionId: string; visitorName?: string; visitorEmail?: string;
      visitorPhone?: string; channel?: 'web_app' | 'widget' | 'whatsapp' | 'api'; routeContext?: string; orderNumber?: string; prompt: string;
    };
  };
  out: {
    json: {
      tenantId?: string; orgId?: string; sessionId: string; visitorName?: string; visitorEmail?: string;
      visitorPhone?: string; channel?: 'web_app' | 'widget' | 'whatsapp' | 'api'; routeContext?: string; orderNumber?: string; prompt: string;
    };
  };
}>;

function getOriginContext(c: Context<HonoEnv>): { origin: string | null; requestOrigin: string } {
  return {
    origin: c.req.header('Origin')?.trim() ?? null,
    requestOrigin: new URL(c.req.url).origin,
  };
}

/** Thin Service Binding RPC facade for `/api/public/ai` -> `shac-ai-worker`. */
export function createAiPublicRoutes(_profileLoader: ProfileLoader) {
  return new Hono<HonoEnv>()
    .options('/*', async (c) => {
      const aiWorker = requireAiWorker(c.env);
      const { origin, requestOrigin } = getOriginContext(c);
      const res = await aiWorker.handleAiConfig({
        action: 'public_config',
        tenantId: c.req.query('tenantId')?.trim() || undefined,
        orgId: c.req.query('orgId')?.trim() || undefined,
        origin,
        requestOrigin,
      });
      if (res.headers) {
        for (const [k, v] of Object.entries(res.headers)) c.header(k, v);
      }
      if (!res.ok) throw new AppError(res.code, res.status, res.message, res.details);
      return c.body(null, 204);
    })
    .get('/config', async (c: ConfigCtx) => {
      const aiWorker = requireAiWorker(c.env);
      const { origin, requestOrigin } = getOriginContext(c);
      const res = await aiWorker.handleAiConfig({
        action: 'public_config',
        tenantId: c.req.query('tenantId')?.trim() || undefined,
        orgId: c.req.query('orgId')?.trim() || undefined,
        origin,
        requestOrigin,
      });
      return c.json(unwrapAiRpc<Record<string, unknown>>(c, res), 200);
    })
    .post('/chat', async (c: ChatCtx) => {
      const aiWorker = requireAiWorker(c.env);
      const { origin, requestOrigin } = getOriginContext(c);
      const clientIp = c.req.header('CF-Connecting-IP')?.trim()
        || c.req.header('X-Forwarded-For')?.split(',')[0]?.trim()
        || 'unknown';
      const body = await c.req.json().catch(() => null);
      const res = await aiWorker.handleCustomerConcierge({
        action: 'chat',
        origin,
        requestOrigin,
        clientIp,
        orgIdHeader: c.req.header('X-Org-Id') ?? null,
        body,
      });
      return c.json(unwrapAiRpc<Record<string, unknown>>(c, res), 200);
    });
}
