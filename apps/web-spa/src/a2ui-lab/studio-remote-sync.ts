import type {
  StudioBlueprintGetResult,
  StudioBlueprintMutateResult,
  StudioBlueprintPayload,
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
