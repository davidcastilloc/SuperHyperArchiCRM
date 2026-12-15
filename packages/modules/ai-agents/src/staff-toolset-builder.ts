import {
  DynamicWorkerExecutor,
  generateTypesFromJsonSchema,
  runCode,
  sanitizeToolName,
  type JsonSchemaToolDescriptors,
  type ResolvedProvider,
} from '@cloudflare/codemode';
import { assertOrgScope, iamOrganizations, kernelAiProposals, type ShacD1Database } from '@shac/db-d1';
import { AppError, type TenantMarketProfile } from '@shac/kernel';
import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { DEFAULT_STAFF_MODEL_ID } from './ai-gateway-adapter.js';
import { classifyCommandRisk } from './risk-and-quota.js';
import { resolveStaffSpaPath } from './spa-routes.js';

type JsonSchema7 = JsonSchemaToolDescriptors[string]['inputSchema'];
type SandboxWorkerLoader = ConstructorParameters<typeof DynamicWorkerExecutor>[0]['loader'];

const uiNavigateSchema = z.object({ path: z.string().min(1).max(512) });
const catalogBatchPasteSchema = z.object({
  rawText: z.string().min(1).max(16_000), currency: z.string().trim().min(3).max(8).default('USD'), orgId: z.string().min(1).optional(),
});
const systemProfilePatchSchema = z.object({
  editionPreset: z.string().min(1).optional(), regionPack: z.string().min(1).optional(),
  activeModules: z.array(z.string().min(1)).optional(), currency: z.record(z.unknown()).optional(),
  entitlements: z.record(z.unknown()).optional(), commerce: z.record(z.unknown()).optional(), orgId: z.string().min(1).optional(),
});

export interface StaffCodemodeActor {
  readonly id: string; readonly tenantId: string; readonly orgId: string; readonly orgPath: string; readonly perms: readonly string[];
}
export interface StaffCodemodeCommandSpec {
  readonly id: string; readonly moduleId: string; readonly method?: string; readonly summary?: string; readonly requiredPermission: string;
  readonly mcp: { readonly expose: boolean; readonly readOnlyHint?: boolean; readonly description?: string }; readonly inputSchema?: z.ZodTypeAny; readonly inputJsonSchema?: Record<string, unknown>;
}
export interface ParsedCatalogPasteItem {
  readonly sku: string; readonly name: string; readonly basePriceMinor: number; readonly quantity: number; readonly primaryCurrency: string;
}
export interface StaffProposalCardMetadata {
  readonly proposalId: string; readonly targetCommandId: string; readonly targetRecordId: string | null;
  readonly riskLevel: 'YELLOW' | 'RED'; readonly requiresDiffPreview: boolean; readonly disposition: 'PENDING';
  readonly proposedDiff: Record<string, unknown>;
}
export interface StaffCodemodeToolset {
  readonly provider: ResolvedProvider; readonly typesText: string;
  readonly exposedToolNames: readonly string[]; readonly createdProposals: StaffProposalCardMetadata[];
}
export interface BuildStaffCodemodeToolsetOptions {
  readonly db: ShacD1Database; readonly profile: TenantMarketProfile; readonly actor: StaffCodemodeActor;
  readonly commands: readonly StaffCodemodeCommandSpec[];
  readonly executeGreenCommand: (commandId: string, args: Record<string, unknown>) => Promise<unknown>;
  readonly orgPathResolver?: (orgId: string) => Promise<{ tenantId: string; treePath: string } | null>;
  readonly resolveBeforeState?: (commandId: string, args: Record<string, unknown>) => Promise<Record<string, unknown> | null>;
  readonly modelId?: string; readonly includeProfilePatch?: boolean; readonly nowSec?: () => number;
}

/** Checks wildcard and exact RBAC permission grants (matches worker registry semantics). */
export function hasPermission(perms: readonly string[], requiredPermission: string): boolean {
  if (perms.includes('*') || perms.includes(requiredPermission)) return true;
  const parts = requiredPermission.split('.');
  for (let i = parts.length - 1; i >= 1; i -= 1) {
    if (perms.includes(`${parts.slice(0, i).join('.')}.*`)) return true;
  }
  return false;
}


const PRIMITIVE_ZOD_TYPES: Record<string, JsonSchema7> = {
  ZodString: { type: 'string' }, ZodNumber: { type: 'number' }, ZodBoolean: { type: 'boolean' },
};

function unwrapZod(schema: z.ZodTypeAny): { inner: z.ZodTypeAny; optional: boolean; nullable: boolean } {
  let current = schema, optional = false, nullable = false;
  for (let i = 0; i < 6; i += 1) {
    const def = current._def as { typeName?: string; innerType?: z.ZodTypeAny; schema?: z.ZodTypeAny };
    if ((def.typeName === 'ZodOptional' || def.typeName === 'ZodDefault') && def.innerType) { optional = true; current = def.innerType; }
    else if (def.typeName === 'ZodNullable' && def.innerType) { nullable = true; current = def.innerType; }
    else if (def.typeName === 'ZodEffects' && def.schema) current = def.schema;
    else break;
  }
  return { inner: current, optional, nullable };
}

function zodToJsonSchema7(schema: z.ZodTypeAny): JsonSchema7 {
  const { inner, nullable } = unwrapZod(schema);
  const def = inner._def as {
    typeName?: string; shape?: () => Record<string, z.ZodTypeAny>; values?: readonly string[];
    value?: unknown; type?: z.ZodTypeAny; valueType?: z.ZodTypeAny; options?: readonly z.ZodTypeAny[];
  };
  let node: JsonSchema7 = PRIMITIVE_ZOD_TYPES[def.typeName ?? ''] ?? {};
  if (def.typeName === 'ZodEnum') node = { type: 'string', enum: [...(def.values ?? [])] };
  else if (def.typeName === 'ZodLiteral') node = { const: def.value as JsonSchema7['const'] };
  else if (def.typeName === 'ZodArray') node = { type: 'array', items: def.type ? zodToJsonSchema7(def.type) : {} };
  else if (def.typeName === 'ZodRecord') node = { type: 'object', additionalProperties: def.valueType ? zodToJsonSchema7(def.valueType) : true };
  else if (def.typeName === 'ZodUnion') node = { anyOf: (def.options ?? []).map(zodToJsonSchema7) };
  else if (def.typeName === 'ZodObject') {
    const properties: Record<string, JsonSchema7> = {};
    const required: string[] = [];
    for (const [key, field] of Object.entries(def.shape ? def.shape() : {})) {
      properties[key] = zodToJsonSchema7(field);
      if (!unwrapZod(field).optional) required.push(key);
    }
    node = { type: 'object', properties, ...(required.length > 0 ? { required } : {}) };
  }
  return nullable ? { anyOf: [node, { type: 'null' }] } : node;
}

function parseDecimalToMinorUnits(rawPrice: string): number {
  const trimmed = rawPrice.trim();
  if (!trimmed || trimmed.includes('-')) throw new AppError('INVALID_CATALOG_PASTE', 400, `Invalid or negative price: ${rawPrice}`);
  let cleaned = trimmed.replace(/^(?:USD|VES|EUR|BS)\s*/i, '').replace(/[\$\s]/g, '');
  if (/^\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?$/.test(cleaned)) cleaned = cleaned.replace(/,/g, '');
  else if (/^\d+,\d{1,2}$/.test(cleaned)) cleaned = cleaned.replace(',', '.');
  if (!/^\d+(?:\.\d{1,2})?$/.test(cleaned)) throw new AppError('INVALID_CATALOG_PASTE', 400, `Invalid decimal price: ${rawPrice}`);
  const [whole, frac = ''] = cleaned.split('.');
  const minor = Number.parseInt(`${whole}${frac.padEnd(2, '0')}`, 10);
  if (!Number.isSafeInteger(minor) || minor < 0) throw new AppError('INVALID_CATALOG_PASTE', 400, `Price out of range: ${rawPrice}`);
  return minor;
}

function buildUniqueSku(name: string, usedSkus: Set<string>, explicitSku?: string): string {
  const baseRaw = (explicitSku?.trim() || name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '') || 'SKU').slice(0, 48);
  let candidate = baseRaw;
  for (let seq = 2; usedSkus.has(candidate); seq += 1) candidate = `${baseRaw.slice(0, 44)}-${seq}`;
  usedSkus.add(candidate);
  return candidate;
}

/** Parses pasted WhatsApp/chat lines or CSV (`SKU,Name,Price,Qty`) into exact integer minor units without floats. */
export function parseCatalogPasteToMinorUnits(rawText: string, options?: { currency?: string }): ParsedCatalogPasteItem[] {
  const currency = (options?.currency ?? 'USD').trim().toUpperCase();
  const segments = rawText.split(/[\r\n|]+/).map((s) => s.trim()).filter(Boolean);
  if (segments.length === 0) throw new AppError('INVALID_CATALOG_PASTE', 400, 'Catalog paste text is empty');
  const items: ParsedCatalogPasteItem[] = [];
  const usedSkus = new Set<string>();
  for (const seg of segments) {
    const csv = seg.includes(',') ? seg.split(',') : seg.includes(';') ? seg.split(';') : null;
    if (csv && csv.length >= 3) {
      const cols = csv.map((p) => p.trim());
      if (items.length === 0 && /^sku$/i.test(cols[0]!) && /name|nombre|producto/i.test(cols[1]!)) continue;
      const qtyRaw = cols[3];
      const quantity = qtyRaw ? Number.parseInt(qtyRaw, 10) : 1;
      if (!Number.isSafeInteger(quantity) || quantity <= 0 || (qtyRaw && !/^\d+$/.test(qtyRaw))) throw new AppError('INVALID_CATALOG_PASTE', 400, `Invalid CSV qty: ${seg}`);
      if (!cols[0] || !cols[1]) throw new AppError('INVALID_CATALOG_PASTE', 400, `Missing SKU/name in CSV: ${seg}`);
      items.push({ sku: buildUniqueSku(cols[1], usedSkus, cols[0]), name: cols[1], basePriceMinor: parseDecimalToMinorUnits(cols[2]!), quantity, primaryCurrency: currency });
      continue;
    }
    if (/-\s*\$|\$\s*-/.test(seg)) throw new AppError('INVALID_CATALOG_PASTE', 400, `Negative price in line: ${seg}`);
    const m = seg.match(/^(?:([A-Z0-9][A-Z0-9_-]{1,30})\s*[-:]\s+)?(.+?)\s+(?:(?:USD|VES|EUR|BS)\s*)?\$\s*([^\s]+)(?:\s*[x×*]\s*(-?\d+)\s*(?:unid(?:ades)?|units?|pcs|pzas?|u)?)?$/i);
    if (!m) throw new AppError('INVALID_CATALOG_PASTE', 400, `Unrecognized catalog paste line: ${seg}`);
    const quantity = m[4] !== undefined ? Number.parseInt(m[4], 10) : 1;
    if (!Number.isSafeInteger(quantity) || quantity <= 0) throw new AppError('INVALID_CATALOG_PASTE', 400, `Invalid qty in line: ${seg}`);
    const name = m[2]!.trim().replace(/[-:]+$/, '').trim();
    if (!name) throw new AppError('INVALID_CATALOG_PASTE', 400, `Missing product name in line: ${seg}`);
    items.push({ sku: buildUniqueSku(name, usedSkus, m[1]), name, basePriceMinor: parseDecimalToMinorUnits(m[3]!), quantity, primaryCurrency: currency });
  }
  if (items.length === 0) throw new AppError('INVALID_CATALOG_PASTE', 400, 'No catalog items parsed');
  return items;
}

async function enforceServerScope(
  opts: BuildStaffCodemodeToolsetOptions,
  rawInput: unknown,
): Promise<{ targetOrgId: string; cleanRawArgs: Record<string, unknown> }> {
  const raw = typeof rawInput === 'object' && rawInput !== null && !Array.isArray(rawInput) ? (rawInput as Record<string, unknown>) : {};
  if (raw.tenantId !== undefined) assertOrgScope(opts.actor, typeof raw.tenantId === 'string' ? raw.tenantId.trim() : '__invalid__', opts.actor.orgPath);
  const { tenantId: _ignored, ...cleanRawArgs } = raw;
  const targetOrgId = typeof cleanRawArgs.orgId === 'string' && cleanRawArgs.orgId.trim() ? cleanRawArgs.orgId.trim() : opts.actor.orgId;
  if (targetOrgId !== opts.actor.orgId) {
    const org = opts.orgPathResolver
      ? await opts.orgPathResolver(targetOrgId)
      : (await opts.db.select({ tenantId: iamOrganizations.tenantId, treePath: iamOrganizations.treePath }).from(iamOrganizations).where(and(eq(iamOrganizations.id, targetOrgId), eq(iamOrganizations.tenantId, opts.actor.tenantId), isNull(iamOrganizations.deletedAt))).limit(1))[0] ?? null;
    if (!org) throw new AppError('NOT_FOUND', 404, 'NOT_FOUND: Target organization not found');
    assertOrgScope(opts.actor, org.tenantId, org.treePath);
  } else assertOrgScope(opts.actor, opts.actor.tenantId, opts.actor.orgPath);
  return { targetOrgId, cleanRawArgs };
}

function stripEmptyArgs(val: unknown): unknown {
  if (Array.isArray(val)) return val.map(stripEmptyArgs);
  if (typeof val !== 'object' || val === null) return val;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
    if (v === null || v === undefined || (typeof v === 'string' && v.trim() === '')) continue;
    out[k] = stripEmptyArgs(v);
  }
  return out;
}

function parseCommandInput(schema: z.ZodTypeAny | undefined, rawArgs: Record<string, unknown>, method?: string): Record<string, unknown> {
  if (!schema) {
    const cleaned = stripEmptyArgs(rawArgs) as Record<string, unknown>;
    return method?.toUpperCase() !== 'GET' && cleaned.clientMutationId === undefined ? { ...cleaned, clientMutationId: 'prop_draft_' + crypto.randomUUID() } : cleaned;
  }
  const needsMutation = method?.toUpperCase() !== 'GET';
  const withMut = (obj: Record<string, unknown>) =>
    needsMutation && obj.clientMutationId === undefined ? { ...obj, clientMutationId: `prop_draft_${crypto.randomUUID()}` } : obj;
  const first = schema.safeParse(rawArgs);
  if (first.success) return (typeof first.data === 'object' && first.data !== null ? first.data : {}) as Record<string, unknown>;
  const cleaned = withMut(stripEmptyArgs(rawArgs) as Record<string, unknown>);
  let next = schema.safeParse(cleaned);
  if (!next.success) {
    let clamped = false;
    for (const issue of next.error.issues) {
      if (issue.path.length === 1 && issue.path[0] === 'limit' && typeof cleaned.limit === 'number') {
        if (issue.code === 'too_big' && typeof issue.maximum === 'number') { cleaned.limit = issue.maximum; clamped = true; }
        else if (issue.code === 'too_small' && typeof issue.minimum === 'number') { cleaned.limit = issue.minimum; clamped = true; }
      }
    }
    if (clamped) next = schema.safeParse(cleaned);
  }
  if (next.success) return (typeof next.data === 'object' && next.data !== null ? next.data : {}) as Record<string, unknown>;
  const summary = next.error.issues.slice(0, 3).map((i) => `${i.path.join('.') || 'root'}: ${i.message}`).join('; ');
  throw new AppError('VALIDATION_ERROR', 400, `Invalid tool arguments (${summary})`, next.error.flatten());
}

/** Builds an RBAC-filtered Code Mode toolset with server-side scope checks and YELLOW/RED proposal interception. */
export function buildStaffCodemodeToolset(opts: BuildStaffCodemodeToolsetOptions): StaffCodemodeToolset {
  const descriptors: JsonSchemaToolDescriptors = {};
  const fns: Record<string, (args?: unknown) => Promise<unknown>> = {};
  const createdProposals: StaffProposalCardMetadata[] = [];
  const modelId = opts.modelId ?? DEFAULT_STAFF_MODEL_ID;
  const nowSec = () => opts.nowSec?.() ?? Math.floor(Date.now() / 1000);

  const persistProposal = async (p: {
    targetOrgId: string; targetCommandId: string; targetRecordId: string | null;
    riskLevel: 'YELLOW' | 'RED'; requiresDiffPreview: boolean; proposedDiff: Record<string, unknown>;
  }) => {
    const proposalId = `prop_${crypto.randomUUID()}`;
    const ts = nowSec();
    await opts.db.insert(kernelAiProposals).values({
      id: proposalId, tenantId: opts.actor.tenantId, orgId: p.targetOrgId, ownerUserId: opts.actor.id,
      agentId: 'staff_copilot', modelId, targetCommandId: p.targetCommandId, targetRecordId: p.targetRecordId,
      proposedDiffJson: JSON.stringify(p.proposedDiff), confidenceBps: 9000, disposition: 'PENDING', createdAt: ts, updatedAt: ts,
    });
    createdProposals.push({ ...p, proposalId, disposition: 'PENDING' });
    return { status: 'REQUIRES_HUMAN_APPROVAL' as const, proposalId, riskLevel: p.riskLevel, requiresDiffPreview: p.requiresDiffPreview, targetCommandId: p.targetCommandId };
  };

  const registerTool = (name: string, description: string, schema: z.ZodTypeAny | Record<string, unknown>, fn: (args?: unknown) => Promise<unknown>) => {
    const safeName = sanitizeToolName(name);
    if (fns[safeName]) return;
    const inputSchema = '_def' in schema ? zodToJsonSchema7(schema as z.ZodTypeAny) : (schema as JsonSchema7);
    descriptors[safeName] = { description, inputSchema };
    fns[safeName] = fn;
  };

  registerTool('ui_navigate', 'Navigate the staff SPA to an exact registered route (e.g. /orders for sales, /pos, /parties for customers, /catalog, /wms, /claims, /quotes, /app-store).', uiNavigateSchema, async (rawArgs) => {
    const { cleanRawArgs } = await enforceServerScope(opts, rawArgs);
    const rawPath = String(parseCommandInput(uiNavigateSchema, cleanRawArgs, 'GET').path).trim();
    const normalizedPath = rawPath && !rawPath.startsWith('/') && !rawPath.includes(':') && !rawPath.includes('..') ? '/' + rawPath : rawPath;
    return { ok: true, path: resolveStaffSpaPath(normalizedPath, opts.profile.activeModules, opts.profile.editionPreset) };
  });

  if (opts.profile.activeModules.includes('catalog') && hasPermission(opts.actor.perms, 'catalog.products.write')) {
    registerTool('catalog_batch_import_paste', 'Parse pasted catalog text/CSV into minor-unit integer prices and propose batch import.', catalogBatchPasteSchema, async (rawArgs) => {
      const { targetOrgId, cleanRawArgs } = await enforceServerScope(opts, rawArgs);
      const parsed = parseCommandInput(catalogBatchPasteSchema, cleanRawArgs, 'POST');
      const items = parseCatalogPasteToMinorUnits(String(parsed.rawText), { currency: String(parsed.currency ?? 'USD') });
      return persistProposal({ targetOrgId, targetCommandId: 'catalog.products.upsert', targetRecordId: null, riskLevel: 'RED', requiresDiffPreview: true, proposedDiff: { items } });
    });
  }

  if (opts.includeProfilePatch !== false && opts.profile.activeModules.includes('iam') && hasPermission(opts.actor.perms, 'iam.orgs.write')) {
    registerTool('system_profile_patch', 'Propose a tenant profile configuration update (RED approval with Before/After diff).', systemProfilePatchSchema, async (rawArgs) => {
      const { targetOrgId, cleanRawArgs } = await enforceServerScope(opts, rawArgs);
      const parsed = parseCommandInput(systemProfilePatchSchema, cleanRawArgs, 'PATCH');
      const before = { editionPreset: opts.profile.editionPreset, regionPack: opts.profile.regionPack, activeModules: opts.profile.activeModules, currency: opts.profile.currency, entitlements: opts.profile.entitlements };
      return persistProposal({ targetOrgId, targetCommandId: 'system.profile.patch', targetRecordId: null, riskLevel: 'RED', requiresDiffPreview: true, proposedDiff: { before, after: parsed } });
    });
  }

  for (const cmd of opts.commands) {
    if (!cmd.mcp.expose || !opts.profile.activeModules.includes(cmd.moduleId) || !hasPermission(opts.actor.perms, cmd.requiredPermission)) continue;
    registerTool(cmd.id, cmd.mcp.description ?? cmd.summary ?? cmd.id, cmd.inputSchema ?? cmd.inputJsonSchema ?? { type: 'object' }, async (rawArgs) => {
      const { targetOrgId, cleanRawArgs } = await enforceServerScope(opts, rawArgs);
      const cleanArgs = parseCommandInput(cmd.inputSchema, cleanRawArgs, cmd.method);
      const risk = classifyCommandRisk(cmd, cleanArgs);
      if (risk.level === 'GREEN') return opts.executeGreenCommand(cmd.id, cleanArgs);
      const before = risk.level === 'RED' && opts.resolveBeforeState ? await opts.resolveBeforeState(cmd.id, cleanArgs) : null;
      const proposedDiff = Array.isArray(cleanArgs.items) ? { items: cleanArgs.items } : before ? { before, after: cleanArgs } : cleanArgs;
      const targetRecordId = typeof cleanArgs.id === 'string' && cleanArgs.id.trim() ? cleanArgs.id.trim() : null;
      return persistProposal({ targetOrgId, targetCommandId: cmd.id, targetRecordId, riskLevel: risk.level, requiresDiffPreview: risk.requiresDiffPreview, proposedDiff });
    });
  }

  return { provider: { name: 'codemode', fns }, typesText: generateTypesFromJsonSchema(descriptors), exposedToolNames: Object.keys(fns), createdProposals };
}

/** Executes generated staff JavaScript inside an isolated Dynamic Worker with globalOutbound: null. */
export async function runStaffCodemodeSandbox(opts: {
  readonly loader: unknown; readonly code: string; readonly provider: ResolvedProvider; readonly timeoutMs?: number;
}): Promise<{ result: unknown; logs?: string[] }> {
  if (!opts.loader || typeof opts.loader !== 'object') throw new AppError('SANDBOX_LOADER_UNAVAILABLE', 503, 'WorkerLoader binding (LOADER) is not available');
  const executor = new DynamicWorkerExecutor({ loader: opts.loader as SandboxWorkerLoader, globalOutbound: null, timeout: opts.timeoutMs ?? 15_000 });
  return runCode({ code: opts.code, executor, providers: [opts.provider] });
}
