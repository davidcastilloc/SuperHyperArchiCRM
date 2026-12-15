import type { ShacD1Database } from '@shac/db-d1';
import {
  AppError,
  MAX_STUDIO_HISTORY,
  MAX_STUDIO_PAYLOAD_BYTES,
  StudioPublishInputSchema,
  StudioRollbackInputSchema,
  studioBlueprintKvKey,
  type AuthenticatedActor,
  type CommandSpec,
  type KvStore,
  type ProfileLoader,
  type StudioBlueprintGetResult,
  type StudioBlueprintMutateResult,
  type StudioBlueprintPayload,
  type StudioBlueprintRevision,
  type StudioPublishInput,
  type StudioRollbackInput,
  type TenantMarketProfile,
  type TenantStudioDocument,
} from '@shac/kernel';
import type { Context } from 'hono';
import { z } from 'zod';
import type { HonoEnv, WorkerEnv } from './command-registry.js';

const EmptyQuerySchema = z.object({});

function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

function hasPermPrefix(perms: readonly string[], required: string): boolean {
  if (perms.includes('*') || perms.includes(required)) return true;
  const parts = required.split('.');
  for (let i = parts.length - 1; i >= 1; i -= 1) {
    if (perms.includes(`${parts.slice(0, i).join('.')}.*`)) return true;
  }
  return false;
}

/** Loads the persisted Studio document for a tenant from CONFIG_KV. */
export async function loadTenantStudioDoc(
  kv: KvStore | undefined,
  tenantId: string,
): Promise<TenantStudioDocument> {
  if (!kv?.get) return { tenantId, current: null, history: [] };
  const raw = await kv.get(studioBlueprintKvKey(tenantId), 'text');
  if (!raw) return { tenantId, current: null, history: [] };
  try {
    const parsed = JSON.parse(raw) as Partial<TenantStudioDocument>;
    return {
      tenantId,
      current: parsed.current ?? null,
      history: Array.isArray(parsed.history) ? parsed.history.slice(0, MAX_STUDIO_HISTORY) : [],
    };
  } catch {
    return { tenantId, current: null, history: [] };
  }
}

/** Validates payload byte ceiling, trims revision history, and writes CONFIG_KV. */
export async function saveTenantStudioDoc(
  kv: KvStore | undefined,
  doc: TenantStudioDocument,
): Promise<void> {
  if (!kv?.put) {
    throw new AppError('CONFIG_KV_MISSING', 500, 'CONFIG_KV binding is not configured');
  }
  const normalized: TenantStudioDocument = {
    tenantId: doc.tenantId,
    current: doc.current,
    history: doc.history.slice(0, MAX_STUDIO_HISTORY),
  };
  if (utf8ByteLength(JSON.stringify(normalized.current?.blueprint ?? {})) > MAX_STUDIO_PAYLOAD_BYTES) {
    throw new AppError(
      'VALIDATION_ERROR',
      400,
      `Studio blueprint payload exceeds ${MAX_STUDIO_PAYLOAD_BYTES} bytes limit`,
    );
  }
  const serializedDoc = JSON.stringify(normalized);
  if (utf8ByteLength(serializedDoc) > MAX_STUDIO_PAYLOAD_BYTES) {
    const trimmed = [...normalized.history];
    while (trimmed.length > 0 && utf8ByteLength(JSON.stringify({ ...normalized, history: trimmed })) > MAX_STUDIO_PAYLOAD_BYTES) {
      trimmed.pop();
    }
    const compactRaw = JSON.stringify({ ...normalized, history: trimmed });
    if (utf8ByteLength(compactRaw) > MAX_STUDIO_PAYLOAD_BYTES) {
      throw new AppError(
        'VALIDATION_ERROR',
        400,
        `Studio blueprint payload exceeds ${MAX_STUDIO_PAYLOAD_BYTES} bytes limit`,
      );
    }
    await kv.put(studioBlueprintKvKey(doc.tenantId), compactRaw);
    return;
  }
  await kv.put(studioBlueprintKvKey(doc.tenantId), serializedDoc);
}

/** Merges partial Studio overrides onto an existing tenant blueprint payload. */
export function mergeStudioBlueprints(
  base: StudioBlueprintPayload,
  patch: StudioBlueprintPayload,
): StudioBlueprintPayload {
  return {
    activePovOverride:
      patch.activePovOverride !== undefined ? patch.activePovOverride : base.activePovOverride,
    theme: patch.theme !== undefined ? patch.theme : base.theme,
    vocabulary: { ...(base.vocabulary ?? {}), ...(patch.vocabulary ?? {}) },
    navOverrides: { ...(base.navOverrides ?? {}), ...(patch.navOverrides ?? {}) },
    routeSurfaces: { ...(base.routeSurfaces ?? {}), ...(patch.routeSurfaces ?? {}) },
    classicRoutes: { ...(base.classicRoutes ?? {}), ...(patch.classicRoutes ?? {}) },
  };
}

function nextMonotonicVersion(doc: TenantStudioDocument): number {
  let maxVersion = doc.current?.version ?? 0;
  for (const rev of doc.history) {
    if (rev.version > maxVersion) maxVersion = rev.version;
  }
  return maxVersion + 1;
}

/** Reads the tenant's published Studio blueprint and revision history (MCP/Admin). */
export const systemStudioGetBlueprintCommand: CommandSpec<
  typeof EmptyQuerySchema,
  StudioBlueprintGetResult,
  ShacD1Database
> = {
  id: 'system.studio.get_blueprint',
  moduleId: 'core',
  method: 'GET',
  path: '/api/system/studio/blueprint',
  summary: 'Get published A2UI Studio blueprint and revision history for active tenant',
  requiredPermission: 'iam.orgs.read',
  mcp: {
    expose: true,
    readOnlyHint: true,
    idempotentHint: true,
    description: 'Read published A2UI Studio theme, vocabulary, navigation overrides, and custom screens for the active tenant',
  },
  inputSchema: EmptyQuerySchema,
  outputSchema: z.custom<StudioBlueprintGetResult>(),
  async handler(ctx) {
    const doc = await loadTenantStudioDoc(ctx.configKv, ctx.tenantId);
    return {
      tenantId: ctx.tenantId,
      current: doc.current,
      history: doc.history,
      canPublish: hasPermPrefix(ctx.actor.perms, 'iam.orgs.write'),
    };
  },
};

/** Publishes a multi-tenant A2UI Studio blueprint revision into CONFIG_KV. */
export const systemStudioPublishBlueprintCommand: CommandSpec<
  typeof StudioPublishInputSchema,
  StudioBlueprintMutateResult,
  ShacD1Database
> = {
  id: 'system.studio.publish_blueprint',
  moduleId: 'core',
  method: 'POST',
  path: '/api/system/studio/blueprint',
  summary: 'Publish A2UI Studio presentation blueprint for active tenant in CONFIG_KV',
  requiredPermission: 'iam.orgs.write',
  mcp: {
    expose: true,
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    description: 'Publish A2UI Studio theme, vocabulary, navigation, or screen specs to CONFIG_KV for all tenant users',
  },
  inputSchema: StudioPublishInputSchema,
  outputSchema: z.custom<StudioBlueprintMutateResult>(),
  async handler(ctx, input: StudioPublishInput) {
    const doc = await loadTenantStudioDoc(ctx.configKv, ctx.tenantId);
    const mergedBlueprint =
      input.merge && doc.current
        ? mergeStudioBlueprints(doc.current.blueprint, input.blueprint)
        : input.blueprint;
    const nextRevision: StudioBlueprintRevision = {
      version: nextMonotonicVersion(doc),
      revisionId: `rev_${crypto.randomUUID().slice(0, 12)}`,
      publishedAt: new Date().toISOString(),
      publishedBy: ctx.actor.id,
      ...(input.note?.trim() ? { note: input.note.trim() } : {}),
      blueprint: mergedBlueprint,
    };
    const nextHistory = doc.current
      ? [doc.current, ...doc.history].slice(0, MAX_STUDIO_HISTORY)
      : doc.history.slice(0, MAX_STUDIO_HISTORY);
    await saveTenantStudioDoc(ctx.configKv, {
      tenantId: ctx.tenantId,
      current: nextRevision,
      history: nextHistory,
    });
    return {
      ok: true,
      tenantId: ctx.tenantId,
      current: nextRevision,
      historyCount: nextHistory.length,
    };
  },
};

/** Restores a previous Studio blueprint revision or resets to vertical defaults (null). */
export const systemStudioRollbackBlueprintCommand: CommandSpec<
  typeof StudioRollbackInputSchema,
  StudioBlueprintMutateResult,
  ShacD1Database
> = {
  id: 'system.studio.rollback_blueprint',
  moduleId: 'core',
  method: 'POST',
  path: '/api/system/studio/blueprint/rollback',
  summary: 'Rollback A2UI Studio blueprint to a prior revision or factory defaults',
  requiredPermission: 'iam.orgs.write',
  mcp: {
    expose: true,
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    description: 'Rollback A2UI Studio blueprint to a prior revisionId or null for factory defaults',
  },
  inputSchema: StudioRollbackInputSchema,
  outputSchema: z.custom<StudioBlueprintMutateResult>(),
  async handler(ctx, input: StudioRollbackInput) {
    const doc = await loadTenantStudioDoc(ctx.configKv, ctx.tenantId);
    const nextHistory = doc.current
      ? [doc.current, ...doc.history].slice(0, MAX_STUDIO_HISTORY)
      : doc.history.slice(0, MAX_STUDIO_HISTORY);

    if (input.targetRevisionId === null) {
      await saveTenantStudioDoc(ctx.configKv, {
        tenantId: ctx.tenantId,
        current: null,
        history: nextHistory,
      });
      return {
        ok: true,
        tenantId: ctx.tenantId,
        current: null,
        historyCount: nextHistory.length,
      };
    }

    const target =
      doc.history.find((h) => h.revisionId === input.targetRevisionId) ??
      (doc.current?.revisionId === input.targetRevisionId ? doc.current : undefined);
    if (!target) {
      throw new AppError('NOT_FOUND', 404, `Studio revision '${input.targetRevisionId}' not found`);
    }

    const restoredRevision: StudioBlueprintRevision = {
      version: nextMonotonicVersion(doc),
      revisionId: `rev_${crypto.randomUUID().slice(0, 12)}`,
      publishedAt: new Date().toISOString(),
      publishedBy: ctx.actor.id,
      note: input.note?.trim() || `Rollback to v${target.version}`,
      blueprint: target.blueprint,
    };
    await saveTenantStudioDoc(ctx.configKv, {
      tenantId: ctx.tenantId,
      current: restoredRevision,
      history: nextHistory,
    });
    return {
      ok: true,
      tenantId: ctx.tenantId,
      current: restoredRevision,
      historyCount: nextHistory.length,
    };
  },
};

export const STUDIO_BLUEPRINT_COMMANDS = [
  systemStudioGetBlueprintCommand,
  systemStudioPublishBlueprintCommand,
  systemStudioRollbackBlueprintCommand,
] as const;

type ResolveActorFn = (
  env: WorkerEnv,
  rawHeaders: Headers,
  profile: TenantMarketProfile,
) => Promise<AuthenticatedActor>;

/** Authenticates any active staff actor in the tenant and returns published Studio presentation state. */
export function createStudioBlueprintReadHandler(
  profileLoader: ProfileLoader,
  resolveActor: ResolveActorFn,
) {
  return async (c: Context<HonoEnv>) => {
    const profile = await profileLoader.load(c.env.CONFIG_KV);
    const actor = await resolveActor(c.env, c.req.raw.headers, profile);
    const doc = await loadTenantStudioDoc(c.env.CONFIG_KV, actor.tenantId);
    const canPublish = hasPermPrefix(actor.perms, 'iam.orgs.write');
    const canReadHistory = canPublish || hasPermPrefix(actor.perms, 'iam.orgs.read');
    const result: StudioBlueprintGetResult = {
      tenantId: actor.tenantId,
      current: doc.current,
      history: canReadHistory ? doc.history : [],
      canPublish,
    };
    return c.json(result, 200);
  };
}
