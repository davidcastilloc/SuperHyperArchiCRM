import { aiAgentProfiles, aiUsageLedger, type ShacD1Database } from '@shac/db-d1';
import { AppError, type AiProviderPlanTier, type TenantMarketProfile } from '@shac/kernel';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import type {
  AgentKind,
  LlmProviderMode,
  QuotaEvaluation,
  RiskClassification,
  TrafficLightLevel,
} from './ports.js';

export interface PlanAiLimits {
  readonly monthlyStaffTurnsLimit: number;
  readonly monthlyCustomerTurnsLimit: number;
  readonly allowByok: boolean;
}

export const DEFAULT_PLAN_LIMITS: Record<AiProviderPlanTier, PlanAiLimits> = {
  starter: { monthlyStaffTurnsLimit: 300, monthlyCustomerTurnsLimit: 1000, allowByok: false },
  growth: { monthlyStaffTurnsLimit: 2000, monthlyCustomerTurnsLimit: 5000, allowByok: true },
  pro: { monthlyStaffTurnsLimit: 5000, monthlyCustomerTurnsLimit: 5000, allowByok: true },
  enterprise: { monthlyStaffTurnsLimit: 10_000, monthlyCustomerTurnsLimit: 20_000, allowByok: true },
};

const GREEN_COMMAND_IDS = new Set([
  'ui.navigate', 'customers.parties.list', 'customers.interactions.list', 'customers.deals.list',
  'customers.conflicts.check', 'catalog.products.list', 'catalog.pricing.quote', 'automation.rules.evaluate',
  'system.app_store.get_profile', 'iam.orgs.list', 'pos.orders.list', 'wms.pickings.list',
  'spaces.rack.list', 'services.claims.list', 'portal.records.list', 'regional.tax_id.validate',
]);

const YELLOW_SINGLE_COMMAND_IDS = new Set([
  'customers.parties.upsert', 'customers.interactions.upsert', 'customers.deals.create',
  'customers.quotes.create', 'quotes.draft.create', 'ai.kb.upsert',
]);

const MUTATING_ID_RE =
  /\.(upsert|create|update|patch|delete|post|close|closing|transact|toggle_modules|settle|decide|approve|reject|change|reset|allocate|activate)$/i;
const CRITICAL_DOMAIN_RE = /(^|[._])(pin|tax|currency|rate|closing|close)([._]|$)/i;
const PRICE_KEYS = new Set([
  'basePriceMinor', 'costPriceMinor', 'standardPriceMinor', 'unitPriceMinor', 'priceMinor', 'overridePriceMinor', 'taxRateBps',
]);
const SENSITIVE_KEYS = new Set([
  'pinLength', 'newPin', 'pinHash', 'taxRates', 'taxRateBps', 'baseCurrency', 'operatingCurrencies', 'rateMicros',
]);

const recordUsageSchema = z.object({
  tenantId: z.string().min(1),
  orgId: z.string().min(1),
  agentKind: z.enum(['staff_copilot', 'customer_concierge']),
  providerMode: z.enum(['managed', 'byok']),
  modelId: z.string().min(1),
  periodYm: z.string().regex(/^\d{4}-\d{2}$/).optional(),
  turnsDelta: z.number().int().nonnegative().default(1),
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  estimatedCostMinor: z.number().int().nonnegative(),
  nowSec: z.number().int().nonnegative().optional(),
});

function buildClassification(level: TrafficLightLevel, reason: string): RiskClassification {
  return { level, reason, requiresDiffPreview: level !== 'GREEN', requiresHumanApproval: level !== 'GREEN' };
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function extractMaxDiscountBps(value: unknown, depth = 0): number {
  if (depth > 4 || value === null || typeof value !== 'object') return 0;
  if (Array.isArray(value)) {
    return value.reduce((max, item) => Math.max(max, extractMaxDiscountBps(item, depth + 1)), 0);
  }
  const obj = value as Record<string, unknown>;
  let max = typeof obj.discountBps === 'number' && Number.isFinite(obj.discountBps) ? obj.discountBps : 0;
  for (const child of Object.values(obj)) {
    if (child !== null && typeof child === 'object') max = Math.max(max, extractMaxDiscountBps(child, depth + 1));
  }
  return max;
}

function hasAnyKey(record: Record<string, unknown>, keys: ReadonlySet<string>): boolean {
  for (const key of keys) {
    if (record[key] !== undefined) return true;
  }
  return false;
}

function hasProductIdOrPriceUpdate(payload?: Record<string, unknown>): boolean {
  if (!payload) return false;
  if (typeof payload.id === 'string' && payload.id.trim().length > 0) return true;
  if (hasAnyKey(payload, PRICE_KEYS)) return true;
  return isPlainRecord(payload.defaultVariant) && payload.defaultVariant.overridePriceMinor !== undefined;
}

/** Returns UTC YYYY-MM period string for the given epoch seconds or current time. */
export function getCurrentPeriodYm(nowSec?: number): string {
  const date = nowSec !== undefined ? new Date(nowSec * 1000) : new Date();
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** Classifies a command execution into GREEN (read-only/nav), YELLOW (single safe write), or RED (closed default). */
export function classifyCommandRisk(
  spec: { id: string; method?: string; mcp?: { readOnlyHint?: boolean } },
  payload?: Record<string, unknown>,
): RiskClassification {
  const id = spec.id.trim();
  const isReadOnlyMethod = spec.method?.toUpperCase() === 'GET' && !MUTATING_ID_RE.test(id);
  if (spec.mcp?.readOnlyHint === true || id === 'ui.navigate' || GREEN_COMMAND_IDS.has(id) || isReadOnlyMethod) {
    return buildClassification('GREEN', 'Read-only query or safe UI navigation');
  }
  if (Array.isArray(payload?.items) && payload.items.length > 1) {
    return buildClassification('RED', 'Batch mutations (> 1 item) require RED approval');
  }
  if (extractMaxDiscountBps(payload) > 1000) {
    return buildClassification('RED', 'Discounts exceeding 1000 bps (10%) require RED approval');
  }
  if (id.startsWith('iam.') || id.startsWith('system.') || id.startsWith('finance.')) {
    return buildClassification('RED', 'Critical IAM, system, or finance mutation requires RED approval');
  }
  if (id === 'pos.shifts.close' || id.startsWith('pos.closing.') || (id.startsWith('pos.') && CRITICAL_DOMAIN_RE.test(id))) {
    return buildClassification('RED', 'POS shift closing or critical register action requires RED approval');
  }
  if (id === 'catalog.rates.upsert' || id.startsWith('regional.') || CRITICAL_DOMAIN_RE.test(id)) {
    return buildClassification('RED', 'Rate, tax, currency, or PIN mutation requires RED approval');
  }
  if (payload && hasAnyKey(payload, SENSITIVE_KEYS)) {
    return buildClassification('RED', 'Sensitive tax, currency, PIN, or rate payload requires RED approval');
  }
  if (id === 'catalog.products.upsert') {
    return hasProductIdOrPriceUpdate(payload)
      ? buildClassification('RED', 'Existing product or price/cost mutation requires RED approval')
      : buildClassification('YELLOW', 'Single draft product metadata creation');
  }
  if (YELLOW_SINGLE_COMMAND_IDS.has(id) && !Array.isArray(payload?.items)) {
    return buildClassification('YELLOW', 'Single reversible CRM or knowledge-base mutation');
  }
  return buildClassification('RED', 'Unallowlisted mutating command defaults to RED (fail-closed)');
}

/** Evaluates tenant monthly AI turn quota and BYOK bypass using a single D1 batch (<= 2 queries). */
export async function evaluateTenantAiQuota(
  db: ShacD1Database,
  profile: TenantMarketProfile,
  params: { orgId: string; agentKind: AgentKind; periodYm?: string },
): Promise<QuotaEvaluation> {
  const aiProvider = profile.entitlements.aiProvider;
  const defaults = DEFAULT_PLAN_LIMITS[aiProvider?.planTier ?? 'starter'];
  const turnsLimit =
    params.agentKind === 'staff_copilot'
      ? (aiProvider?.monthlyStaffTurnsLimit ?? defaults.monthlyStaffTurnsLimit)
      : (aiProvider?.monthlyCustomerTurnsLimit ?? defaults.monthlyCustomerTurnsLimit);
  const allowByok = aiProvider?.allowByok ?? defaults.allowByok;
  const periodYm = params.periodYm ?? getCurrentPeriodYm();

  const [profileRows, usageRows] = await db.batch([
    db.select({ providerMode: aiAgentProfiles.providerMode, apiKeyEnc: aiAgentProfiles.apiKeyEnc })
      .from(aiAgentProfiles)
      .where(and(
        eq(aiAgentProfiles.tenantId, profile.tenantId),
        eq(aiAgentProfiles.orgId, params.orgId),
        eq(aiAgentProfiles.agentKind, params.agentKind),
        eq(aiAgentProfiles.isEnabled, true),
        isNull(aiAgentProfiles.deletedAt),
      )),
    db.select({ providerMode: aiUsageLedger.providerMode, turnsCount: aiUsageLedger.turnsCount })
      .from(aiUsageLedger)
      .where(and(
        eq(aiUsageLedger.tenantId, profile.tenantId),
        eq(aiUsageLedger.orgId, params.orgId),
        eq(aiUsageLedger.agentKind, params.agentKind),
        eq(aiUsageLedger.periodYm, periodYm),
      )),
  ]);

  const activeProfile = profileRows[0];
  const hasByokKey = typeof activeProfile?.apiKeyEnc === 'string' && activeProfile.apiKeyEnc.trim().length > 0;
  const bypassedManagedQuota = activeProfile?.providerMode === 'byok' && hasByokKey && allowByok;
  const providerMode: LlmProviderMode = bypassedManagedQuota ? 'byok' : 'managed';

  const turnsUsed = usageRows.find((row) => row.providerMode === 'managed')?.turnsCount ?? 0;
  const usagePct = turnsLimit > 0 ? Math.floor((turnsUsed * 100) / turnsLimit) : 100;
  const warning80Pct = !bypassedManagedQuota && (turnsLimit <= 0 || turnsUsed * 100 >= turnsLimit * 80);
  const allowed = bypassedManagedQuota || (turnsLimit > 0 && turnsUsed < turnsLimit);

  return {
    allowed, providerMode, agentKind: params.agentKind, periodYm, turnsUsed, turnsLimit,
    usagePct, warning80Pct, fallbackDeterministic: !allowed, bypassedManagedQuota,
  };
}

/** Atomically records and increments integer AI usage counters in ai_usage_ledger. */
export async function recordTenantAiUsage(
  db: ShacD1Database,
  params: {
    tenantId: string;
    orgId: string;
    agentKind: AgentKind;
    providerMode: LlmProviderMode;
    modelId: string;
    periodYm?: string;
    turnsDelta?: number;
    inputTokens: number;
    outputTokens: number;
    estimatedCostMinor: number;
    nowSec?: number;
  },
): Promise<void> {
  const parsed = recordUsageSchema.safeParse(params);
  if (!parsed.success) {
    throw new AppError('INVALID_AI_USAGE_INPUT', 400, 'AI usage metrics must be non-negative integers', parsed.error.flatten());
  }
  const data = parsed.data;
  const nowSec = data.nowSec ?? Math.floor(Date.now() / 1000);
  const periodYm = data.periodYm ?? getCurrentPeriodYm(nowSec);

  await db.insert(aiUsageLedger).values({
    id: `usg_${crypto.randomUUID()}`, tenantId: data.tenantId, orgId: data.orgId,
    agentKind: data.agentKind, providerMode: data.providerMode, modelId: data.modelId,
    periodYm, turnsCount: data.turnsDelta, inputTokens: data.inputTokens,
    outputTokens: data.outputTokens, estimatedCostMinor: data.estimatedCostMinor, updatedAt: nowSec,
  }).onConflictDoUpdate({
    target: [
      aiUsageLedger.tenantId, aiUsageLedger.orgId, aiUsageLedger.agentKind,
      aiUsageLedger.providerMode, aiUsageLedger.periodYm,
    ],
    set: {
      modelId: data.modelId,
      turnsCount: sql`${aiUsageLedger.turnsCount} + ${data.turnsDelta}`,
      inputTokens: sql`${aiUsageLedger.inputTokens} + ${data.inputTokens}`,
      outputTokens: sql`${aiUsageLedger.outputTokens} + ${data.outputTokens}`,
      estimatedCostMinor: sql`${aiUsageLedger.estimatedCostMinor} + ${data.estimatedCostMinor}`,
      updatedAt: nowSec,
    },
  });
}
