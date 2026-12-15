import { z } from 'zod';

export const STUDIO_POV_IDS = [
  'retail-pos',
  'distro-wms',
  'tech-service',
  'hospitality-pms',
  'property-condo',
  'clinic-practice',
  'legal-psa',
  'industrial-gate',
  'omni-enterprise',
] as const;

export type StudioPovId = (typeof STUDIO_POV_IDS)[number];

export const MAX_STUDIO_HISTORY = 10;
export const MAX_STUDIO_PAYLOAD_BYTES = 131_072;

/** Returns the per-tenant CONFIG_KV key storing published A2UI Studio revisions. */
export function studioBlueprintKvKey(tenantId: string): string {
  return `studio:blueprint:${tenantId}`;
}

export const StudioThemeSpecSchema = z.object({
  bg: z.string().min(1).max(64),
  surface: z.string().min(1).max(64),
  surfaceElevated: z.string().min(1).max(64),
  border: z.string().min(1).max(64),
  text: z.string().min(1).max(64),
  textMuted: z.string().min(1).max(64),
  accent: z.string().min(1).max(64),
  accentFg: z.string().min(1).max(64),
  radius: z.string().min(1).max(32),
  density: z.enum(['touch', 'compact', 'airy']),
  fontDisplay: z.string().min(1).max(160),
  fontMono: z.string().min(1).max(160),
});

export type StudioThemeSpec = z.infer<typeof StudioThemeSpecSchema>;

export const StudioNavOverrideSchema = z.object({
  label: z.string().max(120).optional(),
  hidden: z.boolean().optional(),
});

export type StudioNavOverride = z.infer<typeof StudioNavOverrideSchema>;

export const StudioRouteSpecSchema = z.object({
  root: z.string().min(1).max(120),
  state: z.record(z.string(), z.unknown()).optional(),
  elements: z.record(
    z.string(),
    z
      .object({
        type: z.string().min(1).max(80),
        props: z.record(z.string(), z.unknown()),
        children: z.array(z.string()).optional(),
      })
      .passthrough(),
  ),
});

export const StudioVocabularySchema = z.object({
  partySingular: z.string().max(80).optional(),
  partyPlural: z.string().max(80).optional(),
  orderSingular: z.string().max(80).optional(),
  branchSingular: z.string().max(80).optional(),
  spaceSingular: z.string().max(80).optional(),
  caseSingular: z.string().max(80).optional(),
});

export const StudioBlueprintPayloadSchema = z.object({
  activePovOverride: z.enum(STUDIO_POV_IDS).nullable().optional(),
  theme: StudioThemeSpecSchema.nullable().optional(),
  vocabulary: StudioVocabularySchema.optional(),
  navOverrides: z.record(z.string(), StudioNavOverrideSchema).optional(),
  routeSurfaces: z.record(z.string(), StudioRouteSpecSchema).optional(),
  classicRoutes: z.record(z.string(), z.boolean()).optional(),
});

export type StudioBlueprintPayload = z.infer<typeof StudioBlueprintPayloadSchema>;

export const StudioPublishInputSchema = z.object({
  blueprint: StudioBlueprintPayloadSchema,
  note: z.string().max(240).optional(),
  merge: z.boolean().optional(),
});

export type StudioPublishInput = z.infer<typeof StudioPublishInputSchema>;

export const StudioRollbackInputSchema = z.object({
  targetRevisionId: z.string().min(1).max(120).nullable(),
  note: z.string().max(240).optional(),
});

export type StudioRollbackInput = z.infer<typeof StudioRollbackInputSchema>;

export interface StudioBlueprintRevision {
  version: number;
  revisionId: string;
  publishedAt: string;
  publishedBy: string;
  note?: string;
  blueprint: StudioBlueprintPayload;
}

export interface TenantStudioDocument {
  tenantId: string;
  current: StudioBlueprintRevision | null;
  history: StudioBlueprintRevision[];
}

export interface StudioBlueprintGetResult {
  tenantId: string;
  current: StudioBlueprintRevision | null;
  history: StudioBlueprintRevision[];
  canPublish: boolean;
}

export interface StudioBlueprintMutateResult {
  ok: true;
  tenantId: string;
  current: StudioBlueprintRevision | null;
  historyCount: number;
}
