import { createD1Client, type ShacD1Database } from '@shac/db-d1';
import {
  AppError,
  authenticateRequest,
  enforceModuleGate,
  getDefaultRegionalCommerceConfig,
  profileSchema,
  type AuthenticatedActor,
  type CommandSpec,
  type ExecutionContext,
  type ProfileLoader,
  type AiWorkerRpcContract,
  type TenantMarketProfile,
} from '@shac/kernel';
import { modCatalogManifest } from '@shac/mod-catalog';
import { modCustomersManifest } from '@shac/mod-customers';
import { iamModule } from '@shac/mod-iam';
import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { z } from 'zod';
import { authenticateCfAccessRequest } from './cf-access-auth.js';
import type { CorsEnv } from './cors.js';
import { aiKbUpsertCommand } from './ai-kb-routes.js';
import { registerAiWorkerForContext } from './ai-rpc-helpers.js';
import { PHASE7_COMMANDS } from './phase7-registry.js';
import { PHASE8_COMMANDS } from './phase8-registry.js';
import { PHASE3_COMMANDS } from './pos-wms-registry.js';
import { PHASE6_COMMANDS } from './spaces-leases-registry.js';
import { STUDIO_BLUEPRINT_COMMANDS } from './studio-blueprint-routes.js';
import { PHASE4_SYSTEM_COMMANDS } from './system-routes.js';

export interface WorkerEnv extends CorsEnv {
  DB: D1Database;
  CONFIG_KV: KVNamespace;
  SESSION_KV: KVNamespace;
  BRANCH_DO: DurableObjectNamespace;
  MEDIA_BUCKET?: R2Bucket;
  AI_WORKER?: AiWorkerRpcContract;
  JWT_PUBLIC_KEY_JWK?: string;
  LICENSE_HMAC_SECRET?: string;
  CF_ACCESS_TEAM_DOMAIN?: string;
  CF_ACCESS_AUD?: string;
  CF_ACCESS_JWKS_JSON?: string;
}

export type HonoEnv = { Bindings: WorkerEnv };
type QueryInput<T> = { [K in keyof T]?: string | string[] };
type ProposalCommandDispatcher = (params: {
  targetCommandId: string;
  targetRecordId: string | null;
  clientMutationId: string;
  payload: Record<string, unknown>;
}) => Promise<unknown>;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const ALL_COMMANDS: readonly CommandSpec<any, any, ShacD1Database>[] = [
  ...iamModule.commands,
  ...modCustomersManifest.commands,
  ...modCatalogManifest.commands,
  ...PHASE3_COMMANDS,
  ...PHASE4_SYSTEM_COMMANDS,
  ...STUDIO_BLUEPRINT_COMMANDS,
  ...PHASE6_COMMANDS,
  ...PHASE7_COMMANDS,
  ...PHASE8_COMMANDS,
  aiKbUpsertCommand,
];

function normalizeAuthHeaders(rawHeaders: Headers): Headers {
  const apiKey = rawHeaders.get('X-API-Key');
  if (apiKey && !rawHeaders.get('Authorization')) {
    const next = new Headers(rawHeaders);
    next.set('Authorization', `Bearer ${apiKey}`);
    return next;
  }
  return rawHeaders;
}

function parsePublicKeyJwk(raw?: string): JsonWebKey {
  if (!raw) return { kty: 'OKP' };
  try {
    return JSON.parse(raw) as JsonWebKey;
  } catch {
    throw new AppError('UNAUTHORIZED', 401, 'Invalid JWT public key config');
  }
}

export function hasPermission(perms: readonly string[], requiredPermission: string): boolean {
  if (perms.includes('*') || perms.includes(requiredPermission)) return true;
  const parts = requiredPermission.split('.');
  for (let i = parts.length - 1; i >= 1; i -= 1) {
    if (perms.includes(`${parts.slice(0, i).join('.')}.*`)) return true;
  }
  return false;
}

export function hasExplicitAuthHeader(h: Headers): boolean {
  return Boolean(h.get('Authorization') || h.get('X-API-Key') || h.get('X-Delegation-Pin') || h.get('Cf-Access-Jwt-Assertion'));
}

export async function resolveWorkerActor(env: WorkerEnv, rawHeaders: Headers, profile: TenantMarketProfile): Promise<AuthenticatedActor> {
  if (rawHeaders.get('Authorization') || rawHeaders.get('X-API-Key') || rawHeaders.get('X-Delegation-Pin')) {
    return authenticateRequest(normalizeAuthHeaders(rawHeaders), env.SESSION_KV, parsePublicKeyJwk(env.JWT_PUBLIC_KEY_JWK));
  }
  if (rawHeaders.get('Cf-Access-Jwt-Assertion')) return authenticateCfAccessRequest(env, rawHeaders, profile);
  throw new AppError('UNAUTHORIZED', 401, 'Missing Bearer token, delegation PIN, or Cloudflare Access JWT');
}

export async function authenticateWorkerActor(
  env: WorkerEnv,
  rawHeaders: Headers,
  profileLoader: ProfileLoader,
  moduleId: string,
  requiredPermission: string,
  options?: { allowAiCopilotEntitlement?: boolean },
): Promise<{ profile: TenantMarketProfile; actor: AuthenticatedActor }> {
  const profile = await profileLoader.load(env.CONFIG_KV);
  if (!(options?.allowAiCopilotEntitlement && profile.entitlements.aiCopilotEnabled)) {
    enforceModuleGate(profile, moduleId);
  }
  const actor = await resolveWorkerActor(env, rawHeaders, profile);
  if (!hasPermission(actor.perms, requiredPermission)) {
    throw new AppError('FORBIDDEN', 403, `Missing required permission: ${requiredPermission}`);
  }
  return { profile, actor };
}

export async function readJsonBodyWithMutationId(c: Context<HonoEnv>): Promise<unknown> {
  let rawInput: unknown;
  try {
    rawInput = await c.req.json();
  } catch {
    throw new AppError('BAD_REQUEST', 400, 'Invalid JSON request body');
  }
  const headerMutationId = c.req.header('X-Client-Mutation-Id');
  if (
    headerMutationId &&
    typeof rawInput === 'object' &&
    rawInput !== null &&
    !Array.isArray(rawInput) &&
    !('clientMutationId' in rawInput)
  ) {
    (rawInput as Record<string, unknown>).clientMutationId = headerMutationId;
  }
  return rawInput;
}

function asRecord(v: unknown): Record<string, unknown> | null {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
}

async function applyProfilePatch(
  env: WorkerEnv,
  profileLoader: ProfileLoader,
  actor: AuthenticatedActor,
  profile: TenantMarketProfile,
  payload: Record<string, unknown>,
): Promise<TenantMarketProfile> {
  if (actor.tenantId !== profile.tenantId) {
    throw new AppError('FORBIDDEN', 403, 'Tenant mismatch for profile patch');
  }
  const currency = asRecord(payload.currency);
  const entitlements = asRecord(payload.entitlements);
  const commerce = asRecord(payload.commerce);
  const baseCommerce = profile.commerce ?? getDefaultRegionalCommerceConfig(profile.regionPack);
  const candidate = {
    ...profile,
    ...(typeof payload.editionPreset === 'string' ? { editionPreset: payload.editionPreset } : {}),
    ...(typeof payload.regionPack === 'string' ? { regionPack: payload.regionPack } : {}),
    ...(Array.isArray(payload.activeModules) ? { activeModules: payload.activeModules } : {}),
    ...(currency ? { currency: { ...profile.currency, ...currency } } : {}),
    ...(entitlements ? { entitlements: { ...profile.entitlements, ...entitlements } } : {}),
    ...(commerce ? { commerce: { ...baseCommerce, ...commerce } } : {}),
    updatedAt: new Date().toISOString(),
  };
  const parsed = profileSchema.safeParse(candidate);
  if (!parsed.success) {
    throw new AppError('VALIDATION_ERROR', 400, 'Invalid profile patch', parsed.error.flatten());
  }
  await env.CONFIG_KV.put('profile:current', JSON.stringify(parsed.data));
  profileLoader.invalidate();
  return parsed.data;
}

function createProposalDispatcher(
  env: WorkerEnv,
  profileLoader: ProfileLoader,
  actor: AuthenticatedActor,
  profile: TenantMarketProfile,
  baseCtx: ExecutionContext<ShacD1Database>,
): ProposalCommandDispatcher {
  return async ({ targetCommandId, clientMutationId, payload }) => {
    if (targetCommandId === 'automation.proposals.decide') {
      throw new AppError('INVALID_PROPOSAL_TARGET', 400, 'Cannot recurse into proposals.decide');
    }
    if (targetCommandId === 'system.profile.patch') {
      enforceModuleGate(profile, 'iam');
      if (!hasPermission(actor.perms, 'iam.orgs.write')) {
        throw new AppError('FORBIDDEN', 403, 'Missing required permission: iam.orgs.write');
      }
      return applyProfilePatch(env, profileLoader, actor, profile, payload);
    }
    const targetCmd = ALL_COMMANDS.find((c) => c.id === targetCommandId);
    if (!targetCmd) throw new AppError('NOT_FOUND', 404, `Unknown command: ${targetCommandId}`);
    enforceModuleGate(profile, targetCmd.moduleId);
    if (!hasPermission(actor.perms, targetCmd.requiredPermission)) {
      throw new AppError('FORBIDDEN', 403, `Missing required permission: ${targetCmd.requiredPermission}`);
    }
    const parsed = targetCmd.inputSchema.safeParse({ ...payload, clientMutationId });
    if (!parsed.success) {
      throw new AppError('VALIDATION_ERROR', 400, 'Invalid proposal payload', parsed.error.flatten());
    }
    return targetCmd.handler(baseCtx, parsed.data);
  };
}

export async function executeCommand<TIn extends z.ZodTypeAny, TOut>(
  cmd: CommandSpec<TIn, TOut, ShacD1Database>,
  env: WorkerEnv,
  rawHeaders: Headers,
  rawInput: unknown,
  profileLoader: ProfileLoader,
  requestId: string,
): Promise<TOut> {
  const { profile, actor } = await authenticateWorkerActor(
    env,
    rawHeaders,
    profileLoader,
    cmd.moduleId,
    cmd.requiredPermission,
    { allowAiCopilotEntitlement: cmd.id === 'automation.proposals.decide' },
  );
  const parsed = cmd.inputSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new AppError('VALIDATION_ERROR', 400, 'Invalid command input', parsed.error.flatten());
  }
  const baseCtx: ExecutionContext<ShacD1Database> = {
    tenantId: actor.tenantId,
    orgId: actor.orgId,
    orgPath: actor.orgPath,
    actor: {
      id: actor.id,
      type: actor.type,
      perms: actor.perms,
      ...(actor.delegatedById ? { delegatedById: actor.delegatedById } : {}),
    },
    profile,
    db: createD1Client(env.DB),
    sessionKv: env.SESSION_KV,
    configKv: env.CONFIG_KV,
    branchDo: {
      getByBranchKey: (key: string) => env.BRANCH_DO.get(env.BRANCH_DO.idFromName(key)),
    },
    requestId,
  };
  registerAiWorkerForContext(env.CONFIG_KV, env.AI_WORKER);
  const ctx = {
    ...baseCtx,
    proposalDispatcher: createProposalDispatcher(env, profileLoader, actor, profile, baseCtx),
  };
  return cmd.handler(ctx, parsed.data);
}

function stampEdgeHeaders(c: Context<HonoEnv>): string {
  const requestId = c.req.header('X-Request-Id') ?? crypto.randomUUID();
  c.header('X-Request-Id', requestId);
  c.header('X-SHAC-Mode', 'edge');
  return requestId;
}

export function jsonCommandHandler<TIn extends z.ZodTypeAny, TOut>(
  cmd: CommandSpec<TIn, TOut, ShacD1Database>,
  profileLoader: ProfileLoader,
) {
  return async (
    c: Context<HonoEnv, string, { in: { json: z.input<TIn> }; out: { json: z.output<TIn> } }>,
  ) => {
    const requestId = stampEdgeHeaders(c);
    const rawInput = await readJsonBodyWithMutationId(c);
    const output = await executeCommand(cmd, c.env, c.req.raw.headers, rawInput, profileLoader, requestId);
    return c.json(output, 200);
  };
}

export function queryCommandHandler<TIn extends z.ZodTypeAny, TOut>(
  cmd: CommandSpec<TIn, TOut, ShacD1Database>,
  profileLoader: ProfileLoader,
) {
  return async (
    c: Context<HonoEnv, string, { in: { query: QueryInput<z.input<TIn>> }; out: { query: z.output<TIn> } }>,
  ) => {
    const requestId = stampEdgeHeaders(c);
    const output = await executeCommand(cmd, c.env, c.req.raw.headers, c.req.query(), profileLoader, requestId);
    return c.json(output, 200);
  };
}

export function onWorkerError(err: Error, c: Context<HonoEnv>): Response {
  if (err instanceof AppError) {
    return c.json(
      { error: { code: err.code, message: err.message, ...(err.details !== undefined ? { details: err.details } : {}) } },
      err.status as ContentfulStatusCode,
    );
  }
  return c.json({ error: { code: 'INTERNAL_ERROR', message: 'Internal Server Error' } }, 500);
}
