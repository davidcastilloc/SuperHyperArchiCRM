import { assertOrgScope } from '@shac/db-d1';
import { AppError, type AiRpcActor, type AiRpcResponse, type NodeWorkerRpcContract } from '@shac/kernel';
import type { AiSearchLike, WorkersAiLike } from '@shac/mod-ai-agents';
import { DurableObject } from 'cloudflare:workers';

export interface WorkerLoaderBinding {
  get(id: string, callback: () => unknown): unknown;
  load?(options: unknown): Promise<unknown>;
}
export interface AiSearchNamespaceBinding {
  get?(instanceName: string): unknown;
  [key: string]: unknown;
}
export interface RateLimiterBinding {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export interface AiWorkerEnv {
  readonly DB: D1Database;
  readonly CONFIG_KV: KVNamespace;
  readonly SESSION_KV: KVNamespace;
  readonly AI?: WorkersAiLike;
  readonly LOADER?: WorkerLoaderBinding;
  readonly AI_SEARCH?: AiSearchNamespaceBinding;
  readonly PUBLIC_AI_RATE_LIMITER?: RateLimiterBinding;
  readonly STAFF_COPILOT_AGENT?: DurableObjectNamespace;
  readonly CUSTOMER_CONCIERGE_AGENT?: DurableObjectNamespace;
  readonly NODE_WORKER?: NodeWorkerRpcContract;
  readonly AI_GATEWAY_ID?: string;
  readonly AI_GATEWAY_ACCOUNT_ID?: string;
  readonly AI_GATEWAY_TOKEN?: string;
  readonly BYOK_KEK_SECRET?: string;
}

/** Lightweight native SQLite-backed Durable Object base compatible with `cf_agents_state`. */
export abstract class SqlStateDurableObject<TState> extends DurableObject<AiWorkerEnv> {
  abstract readonly initialState: TState;
  private cachedState: TState | null = null;
  private sqlReady = false;
  private turnQueue: Promise<void> = Promise.resolve();

  protected ensureTable(): void {
    if (this.sqlReady) return;
    this.ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS cf_agents_state (id TEXT PRIMARY KEY NOT NULL, state TEXT)');
    this.sqlReady = true;
  }

  get state(): TState {
    if (this.cachedState !== null) return this.cachedState;
    this.ensureTable();
    const row = this.ctx.storage.sql.exec<{ state: string | null }>('SELECT state FROM cf_agents_state ORDER BY id ASC LIMIT 1').toArray()[0];
    if (row?.state) {
      try {
        this.cachedState = JSON.parse(row.state) as TState;
        return this.cachedState;
      } catch { /* fall back to initial state */ }
    }
    this.cachedState = this.initialState;
    return this.cachedState;
  }

  setState(next: TState): void {
    this.ensureTable();
    this.cachedState = next;
    this.ctx.storage.sql.exec('INSERT OR REPLACE INTO cf_agents_state (id, state) VALUES (?1, ?2)', 'default', JSON.stringify(next));
  }

  protected runSerialized<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.turnQueue.then(fn, fn);
    this.turnQueue = next.then(() => undefined, () => undefined);
    return next;
  }

  override fetch(request: Request): Promise<Response> {
    return this.onRequest(request);
  }

  abstract onRequest(request: Request): Promise<Response>;
}

/** Wraps AI_SEARCH namespace defensively so missing remote bindings fall back to D1 SQL search. */
export function wrapSafeAiSearch(binding: AiSearchNamespaceBinding | undefined): AiSearchLike | undefined {
  if (!binding) return undefined;
  const raw = binding as unknown as AiSearchLike;
  const [putFn, searchFn] = [raw.put ?? raw.upsert, raw.search ?? raw.aiSearch];
  return {
    ...(typeof putFn === 'function' ? { put: (doc) => putFn.call(raw, doc) } : {}),
    ...(typeof searchFn === 'function' ? { search: async (opts) => { try { return await searchFn.call(raw, opts); } catch { return { data: [] }; } } } : {}),
  };
}

export async function resolveOrgScope(db: D1Database, actor: AiRpcActor, requestedOrgId?: string): Promise<{ orgId: string; orgPath: string }> {
  const targetOrgId = requestedOrgId?.trim();
  if (!targetOrgId || targetOrgId === actor.orgId) {
    assertOrgScope(actor, actor.tenantId, actor.orgPath);
    return { orgId: actor.orgId, orgPath: actor.orgPath };
  }
  const org = await db.prepare('SELECT tenant_id, tree_path FROM iam_organizations WHERE id = ?1 AND tenant_id = ?2 AND deleted_at IS NULL LIMIT 1')
    .bind(targetOrgId, actor.tenantId).first<{ tenant_id: string; tree_path: string }>();
  if (!org) throw new AppError('NOT_FOUND', 404, 'Organization not found');
  assertOrgScope(actor, org.tenant_id, org.tree_path);
  return { orgId: targetOrgId, orgPath: org.tree_path };
}

const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

export function sanitizeWidgetText(raw: unknown, fallback: string, maxLen: number): string {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.replace(/<script\b[\s\S]*?(?:<\/script>|$)/gi, '').replace(/<[^>]*>?/g, '').replace(/[<>]/g, '').trim().slice(0, maxLen);
  return cleaned || fallback;
}

export function sanitizeBrandLogoUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const u = new URL(raw.trim());
    const isLocal = u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1');
    return (u.protocol === 'https:' || isLocal) && !u.username && !u.password ? u.toString() : null;
  } catch { return null; }
}

export function sanitizePublicWidgetConfig(raw: Record<string, unknown>) {
  return {
    welcomeMessage: sanitizeWidgetText(raw.welcomeMessage, 'Hello! How can I help you today?', 500),
    brandColor: typeof raw.brandColor === 'string' && HEX_COLOR_RE.test(raw.brandColor.trim()) ? raw.brandColor.trim() : '#0f172a',
    brandLogoUrl: sanitizeBrandLogoUrl(raw.brandLogoUrl),
    requirePreChatForm: Boolean(raw.requirePreChatForm),
  };
}

export function toRpcFailure(err: unknown): AiRpcResponse<never> {
  if (err instanceof AppError) {
    return { ok: false, status: err.status, code: err.code, message: err.message, ...(err.details !== undefined ? { details: err.details } : {}) };
  }
  return { ok: false, status: 500, code: 'INTERNAL_ERROR', message: err instanceof Error ? err.message : 'Internal AI worker error' };
}
