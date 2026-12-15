import type {
  StudioBlueprintGetResult,
  StudioBlueprintMutateResult,
  StudioBlueprintPayload,
  StudioBlueprintRevision,
} from '@shac/kernel';
import type { createRpcClient } from '../lib/rpc';
import type { InstanceStudioState } from './instance-studio-store';

type RpcClient = ReturnType<typeof createRpcClient>;

/** Extracts the serializable presentation payload from local InstanceStudioState. */
export function extractBlueprintPayload(studio: InstanceStudioState): StudioBlueprintPayload {
  return {
    activePovOverride: studio.activePovOverride,
    theme: studio.theme,
    vocabulary: { ...studio.vocabulary },
    navOverrides: { ...studio.navOverrides },
    routeSurfaces: studio.routeSurfaces as StudioBlueprintPayload['routeSurfaces'],
    classicRoutes: { ...studio.classicRoutes },
  };
}

async function readErrorMessage(
  res: { status: number; json(): Promise<unknown> },
  fallback: string,
): Promise<string> {
  try {
    const body = (await res.json()) as { error?: { message?: string } };
    if (body?.error?.message) return body.error.message;
  } catch {
    /* ignore parse failure */
  }
  return `${fallback} (HTTP ${res.status})`;
}

/** Fetches the active tenant's published Studio blueprint & permission flags. */
export async function fetchTenantStudioBlueprint(
  rpc: RpcClient,
): Promise<StudioBlueprintGetResult | null> {
  const res = await rpc.api.system.studio.blueprint.$get();
  if (!res.ok) return null;
  return (await res.json()) as StudioBlueprintGetResult;
}

/** Publishes the current Studio blueprint payload to CONFIG_KV for all tenant users. */
export async function publishTenantStudioBlueprint(
  rpc: RpcClient,
  blueprint: StudioBlueprintPayload,
  note?: string,
): Promise<StudioBlueprintMutateResult> {
  const trimmed = note?.trim();
  const res = await rpc.api.system.studio.blueprint.$post({
    json: {
      blueprint,
      ...(trimmed ? { note: trimmed } : {}),
    },
  });
  if (!res.ok) {
    throw new Error(await readErrorMessage(res, 'Error al publicar configuración Studio'));
  }
  return (await res.json()) as StudioBlueprintMutateResult;
}

/** Restores a prior revision or resets the tenant back to vertical defaults (null). */
export async function rollbackTenantStudioBlueprint(
  rpc: RpcClient,
  targetRevisionId: string | null,
  note?: string,
): Promise<StudioBlueprintMutateResult> {
  const trimmed = note?.trim();
  const res = await rpc.api.system.studio.blueprint.rollback.$post({
    json: {
      targetRevisionId,
      ...(trimmed ? { note: trimmed } : {}),
    },
  });
  if (!res.ok) {
    throw new Error(await readErrorMessage(res, 'Error al restaurar revisión Studio'));
  }
  return (await res.json()) as StudioBlueprintMutateResult;
}

/** Returns 'local-reset' when factory-resetting an unpublished draft, else 'remote-rollback'. */
export function resolveStudioRollbackAction(
  studio: Pick<InstanceStudioState, 'publishedRevision'>,
  targetRevisionId: string | null,
): 'local-reset' | 'remote-rollback' {
  return targetRevisionId === null && !studio.publishedRevision ? 'local-reset' : 'remote-rollback';
}

/** Updates the Studio query cache authoritatively after publish/rollback without stale KV reads. */
export function applyStudioBlueprintCacheUpdate(
  prev: StudioBlueprintGetResult | null | undefined,
  nextCurrent: StudioBlueprintRevision | null,
): StudioBlueprintGetResult | null | undefined {
  if (!prev) return prev;
  const nextHistory =
    prev.current && prev.current.revisionId !== nextCurrent?.revisionId
      ? [prev.current, ...prev.history].slice(0, 10)
      : prev.history;
  return { ...prev, current: nextCurrent, history: nextHistory };
}
