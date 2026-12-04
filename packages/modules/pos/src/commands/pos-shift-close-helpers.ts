import type { ClosePosShiftResult } from '@shac/actor-branch';
import { iamOrganizations, iamUsers } from '@shac/db-d1';
import { AppError, sha256Hex } from '@shac/kernel';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { z } from 'zod';
import type { PosCtx } from '../lib/pos-helpers.js';

export type ClosingAuditStatus = 'balanced' | 'approved_variance' | 'pending_review';

const delegationKvSchema = z.object({
  userId: z.string().min(1),
  tenantId: z.string().min(1),
  orgId: z.string().min(1),
  orgPath: z.string().min(1),
  perms: z.array(z.string()),
  delegatedById: z.string().min(1),
  expiresAt: z.number().int(),
});

function hasSupervisorPerm(perms: readonly string[]): boolean {
  return perms.some(
    (p) => p === '*' || p === 'pos.*' || p === 'pos.shifts.*' || p === 'pos.shifts.audit' || p === 'pos.shifts.write',
  );
}

function parseUserPrefs(preferencesJson: string): { perms: string[]; allowedOrgIds: string[] } {
  try {
    const parsed = JSON.parse(preferencesJson) as { perms?: unknown; allowedOrgIds?: unknown };
    return {
      perms: Array.isArray(parsed.perms) ? parsed.perms.filter((p): p is string => typeof p === 'string') : [],
      allowedOrgIds: Array.isArray(parsed.allowedOrgIds)
        ? parsed.allowedOrgIds.filter((id): id is string => typeof id === 'string')
        : [],
    };
  } catch {
    return { perms: [], allowedOrgIds: [] };
  }
}

/** Verifies supervisor floor PIN (iamUsers) or active SESSION_KV delegation PIN for targetOrgId. */
export async function verifySupervisorClosingPin(
  ctx: Pick<PosCtx, 'tenantId' | 'db' | 'sessionKv'>,
  targetOrgId: string,
  pin: string,
): Promise<{ userId: string; fullName: string }> {
  const pinHash = await sha256Hex(pin.trim());
  const nowSec = Math.floor(Date.now() / 1000);

  if (ctx.sessionKv) {
    const raw = await ctx.sessionKv.get(`delegation:${pinHash}`, 'text');
    if (raw) {
      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(raw);
      } catch {
        throw new AppError('INVALID_SUPERVISOR_PIN', 401, 'Invalid supervisor PIN for branch');
      }
      const parsed = delegationKvSchema.safeParse(parsedJson);
      if (
        !parsed.success ||
        parsed.data.expiresAt <= nowSec ||
        parsed.data.tenantId !== ctx.tenantId ||
        parsed.data.orgId !== targetOrgId ||
        !hasSupervisorPerm(parsed.data.perms)
      ) {
        throw new AppError('INVALID_SUPERVISOR_PIN', 401, 'Invalid supervisor PIN for branch');
      }
      const [grantor] = await ctx.db
        .select({ fullName: iamUsers.fullName })
        .from(iamUsers)
        .where(and(eq(iamUsers.tenantId, ctx.tenantId), eq(iamUsers.id, parsed.data.delegatedById), isNull(iamUsers.deletedAt)))
        .limit(1);
      return { userId: parsed.data.delegatedById, fullName: grantor?.fullName ?? 'Supervisor Delegado' };
    }
  }

  const candidates = await ctx.db
    .select({
      id: iamUsers.id,
      defaultOrgId: iamUsers.defaultOrgId,
      fullName: iamUsers.fullName,
      preferencesJson: iamUsers.preferencesJson,
      lockedUntil: iamUsers.lockedUntil,
    })
    .from(iamUsers)
    .where(
      and(
        eq(iamUsers.tenantId, ctx.tenantId),
        eq(iamUsers.floorPinHash, pinHash),
        eq(iamUsers.isActive, true),
        isNull(iamUsers.deletedAt),
      ),
    )
    .limit(10);

  for (const user of candidates) {
    if (user.lockedUntil && user.lockedUntil > nowSec) continue;
    const prefs = parseUserPrefs(user.preferencesJson);
    if (!hasSupervisorPerm(prefs.perms)) continue;
    if (prefs.perms.includes('*') || prefs.allowedOrgIds.includes(targetOrgId) || user.defaultOrgId === targetOrgId) {
      return { userId: user.id, fullName: user.fullName };
    }
    const orgRows = await ctx.db
      .select({ id: iamOrganizations.id, treePath: iamOrganizations.treePath })
      .from(iamOrganizations)
      .where(
        and(
          eq(iamOrganizations.tenantId, ctx.tenantId),
          inArray(iamOrganizations.id, [user.defaultOrgId, targetOrgId]),
          isNull(iamOrganizations.deletedAt),
        ),
      );
    const rootOrg = orgRows.find((o) => o.id === user.defaultOrgId);
    const targetOrg = orgRows.find((o) => o.id === targetOrgId);
    if (rootOrg && targetOrg && (targetOrg.treePath === rootOrg.treePath || targetOrg.treePath.startsWith(`${rootOrg.treePath}/`))) {
      return { userId: user.id, fullName: user.fullName };
    }
  }

  throw new AppError('INVALID_SUPERVISOR_PIN', 401, 'Invalid supervisor PIN for branch');
}

export function resolveClosingAuditStatus(
  discrepancyByCurrency: Record<string, number>,
  operatingCurrencies: readonly string[],
  supervisorUserId?: string | null,
): ClosingAuditStatus {
  const activeSet = new Set(operatingCurrencies.map((c) => c.trim().toUpperCase()));
  const hasVariance = Object.entries(discrepancyByCurrency).some(
    ([ccy, diff]) => diff !== 0 && (activeSet.size === 0 || activeSet.has(ccy.toUpperCase()) || diff !== 0),
  );
  if (!hasVariance) return 'balanced';
  return supervisorUserId ? 'approved_variance' : 'pending_review';
}

function formatMinorDecimal(amountMinor: number | bigint): string {
  const value = typeof amountMinor === 'bigint' ? amountMinor : BigInt(Math.trunc(amountMinor));
  const neg = value < 0n;
  const abs = neg ? -value : value;
  return `${neg ? '-' : ''}${abs / 100n}.${(abs % 100n).toString().padStart(2, '0')}`;
}

export interface FormatRichZReportParams {
  result: ClosePosShiftResult;
  auditStatus: ClosingAuditStatus;
  operatingCurrencies?: readonly string[];
  denominationCounts?: Record<string, Record<string, number>>;
  observations?: string;
  auditedByName?: string | null;
}

export function formatRichZReportPlainText(params: FormatRichZReportParams): string {
  const { result, auditStatus, operatingCurrencies, denominationCounts, observations, auditedByName } = params;
  const activeSet = new Set((operatingCurrencies ?? []).map((c) => c.toUpperCase()));
  const allCurrencies = new Set<string>([
    ...Object.keys(result.initialBalancesMinor),
    ...Object.keys(result.salesByCurrencyMinor),
    ...Object.keys(result.expensesByCurrencyMinor),
    ...Object.keys(result.expectedBalancesMinor),
    ...Object.keys(result.actualCountedBalancesMinor),
    ...Object.keys(result.discrepancyBalancesMinor),
  ]);
  const reportCurrencies = [...allCurrencies]
    .filter(
      (c) =>
        activeSet.size === 0 ||
        activeSet.has(c.toUpperCase()) ||
        (result.initialBalancesMinor[c] ?? 0) !== 0 ||
        (result.salesByCurrencyMinor[c] ?? 0) !== 0 ||
        (result.expensesByCurrencyMinor[c] ?? 0) !== 0 ||
        (result.expectedBalancesMinor[c] ?? 0) !== 0 ||
        (result.actualCountedBalancesMinor[c] ?? 0) !== 0 ||
        (result.discrepancyBalancesMinor[c] ?? 0) !== 0,
    )
    .sort();

  const lines = [
    '==========================================',
    'REPORTE Z - CIERRE DE TURNO',
    `SHIFT: ${result.shiftId} | CAJA: ${result.registerId}`,
    `CAJERO: ${result.cashierName} (${result.cashierUserId})`,
    `TICKETS: ${result.totalTickets} | DURACION: ${result.shiftDurationSec}s`,
    `ESTADO: ${auditStatus.toUpperCase()}`,
    '------------------------------------------',
  ];

  for (const ccy of reportCurrencies) {
    lines.push(`MONEDA: ${ccy}`);
    lines.push(`  FONDO:      ${formatMinorDecimal(result.initialBalancesMinor[ccy] ?? 0)}`);
    lines.push(`  VENTAS:     ${formatMinorDecimal(result.salesByCurrencyMinor[ccy] ?? 0)}`);
    lines.push(`  GASTOS:     ${formatMinorDecimal(result.expensesByCurrencyMinor[ccy] ?? 0)}`);
    lines.push(`  ESPERADO:   ${formatMinorDecimal(result.expectedBalancesMinor[ccy] ?? 0)}`);
    lines.push(`  CONTADO:    ${formatMinorDecimal(result.actualCountedBalancesMinor[ccy] ?? 0)}`);
    lines.push(`  DIFERENCIA: ${formatMinorDecimal(result.discrepancyBalancesMinor[ccy] ?? 0)}`);
  }

  lines.push('METODOS DE PAGO:');
  const methods = Object.entries(result.salesByMethodMinor).sort(([a], [b]) => a.localeCompare(b));
  if (methods.length === 0) lines.push('  (ninguno)');
  else for (const [method, amount] of methods) lines.push(`  ${method}: ${formatMinorDecimal(amount)}`);

  if (denominationCounts && Object.keys(denominationCounts).length > 0) {
    lines.push('DENOMINACIONES:');
    for (const ccy of Object.keys(denominationCounts).sort()) {
      const entries = Object.entries(denominationCounts[ccy] ?? {})
        .filter(([key, qty]) => /^\d+$/.test(key.trim()) && qty > 0)
        .sort(([a], [b]) => {
          const diff = BigInt(b.trim()) - BigInt(a.trim());
          return diff > 0n ? 1 : diff < 0n ? -1 : 0;
        });
      for (const [denomKey, qty] of entries) {
        const denomMinor = BigInt(denomKey.trim());
        const subtotal = denomMinor * BigInt(Math.trunc(qty));
        lines.push(`  ${ccy} ${formatMinorDecimal(denomMinor)} x${qty} = ${formatMinorDecimal(subtotal)}`);
      }
    }
  }

  if (observations) lines.push(`OBSERVACIONES: ${observations}`);
  if (auditedByName) lines.push(`AUTORIZADO POR: ${auditedByName}`);
  lines.push('------------------------------------------');
  lines.push('FIRMA CAJERO:      _______________________');
  lines.push('FIRMA SUPERVISOR:  _______________________');
  lines.push('==========================================');
  return lines.join('\n');
}
