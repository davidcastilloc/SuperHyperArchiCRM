import type { CommerceCashClosingConfig } from '@shac/kernel';
import type { CloseShiftPayload } from './posCheckoutHelpers';

export type DenomCountsByCurrency = Record<string, Record<string, number>>;

export interface DenominationDef {
  minor: number;
  kind: 'bill' | 'coin';
  label: string;
}

export interface VarianceChallengeInfo {
  exceededCurrencies: string[];
  requiresReason: boolean;
  requiresSupervisorPin: boolean;
}

const USD_DENOMINATIONS: readonly DenominationDef[] = [
  { minor: 10000, kind: 'bill', label: '$100' },
  { minor: 5000, kind: 'bill', label: '$50' },
  { minor: 2000, kind: 'bill', label: '$20' },
  { minor: 1000, kind: 'bill', label: '$10' },
  { minor: 500, kind: 'bill', label: '$5' },
  { minor: 100, kind: 'bill', label: '$1' },
  { minor: 25, kind: 'coin', label: '25¢' },
  { minor: 10, kind: 'coin', label: '10¢' },
  { minor: 5, kind: 'coin', label: '5¢' },
  { minor: 1, kind: 'coin', label: '1¢' },
];

const VES_DENOMINATIONS: readonly DenominationDef[] = [
  { minor: 50000, kind: 'bill', label: 'Bs 500' },
  { minor: 20000, kind: 'bill', label: 'Bs 200' },
  { minor: 10000, kind: 'bill', label: 'Bs 100' },
  { minor: 5000, kind: 'bill', label: 'Bs 50' },
  { minor: 2000, kind: 'bill', label: 'Bs 20' },
  { minor: 1000, kind: 'bill', label: 'Bs 10' },
  { minor: 500, kind: 'bill', label: 'Bs 5' },
  { minor: 100, kind: 'coin', label: 'Bs 1' },
  { minor: 50, kind: 'coin', label: '50¢' },
];

const COP_DENOMINATIONS: readonly DenominationDef[] = [
  { minor: 10_000_000, kind: 'bill', label: '$100,000' },
  { minor: 5_000_000, kind: 'bill', label: '$50,000' },
  { minor: 2_000_000, kind: 'bill', label: '$20,000' },
  { minor: 1_000_000, kind: 'bill', label: '$10,000' },
  { minor: 500_000, kind: 'bill', label: '$5,000' },
  { minor: 200_000, kind: 'bill', label: '$2,000' },
  { minor: 100_000, kind: 'coin', label: '$1,000' },
  { minor: 50_000, kind: 'coin', label: '$500' },
  { minor: 20_000, kind: 'coin', label: '$200' },
  { minor: 10_000, kind: 'coin', label: '$100' },
];

const MXN_DENOMINATIONS: readonly DenominationDef[] = [
  { minor: 100_000, kind: 'bill', label: '$1,000' },
  { minor: 50_000, kind: 'bill', label: '$500' },
  { minor: 20_000, kind: 'bill', label: '$200' },
  { minor: 10_000, kind: 'bill', label: '$100' },
  { minor: 5_000, kind: 'bill', label: '$50' },
  { minor: 2_000, kind: 'bill', label: '$20' },
  { minor: 1_000, kind: 'coin', label: '$10' },
  { minor: 500, kind: 'coin', label: '$5' },
  { minor: 200, kind: 'coin', label: '$2' },
  { minor: 100, kind: 'coin', label: '$1' },
  { minor: 50, kind: 'coin', label: '50¢' },
];

const EUR_DENOMINATIONS: readonly DenominationDef[] = [
  { minor: 50000, kind: 'bill', label: '€500' },
  { minor: 20000, kind: 'bill', label: '€200' },
  { minor: 10000, kind: 'bill', label: '€100' },
  { minor: 5000, kind: 'bill', label: '€50' },
  { minor: 2000, kind: 'bill', label: '€20' },
  { minor: 1000, kind: 'bill', label: '€10' },
  { minor: 500, kind: 'bill', label: '€5' },
  { minor: 200, kind: 'coin', label: '€2' },
  { minor: 100, kind: 'coin', label: '€1' },
  { minor: 50, kind: 'coin', label: '50c' },
  { minor: 20, kind: 'coin', label: '20c' },
  { minor: 10, kind: 'coin', label: '10c' },
  { minor: 5, kind: 'coin', label: '5c' },
];

function buildFallbackDenominations(currency: string): DenominationDef[] {
  const code = currency.trim().toUpperCase() || 'CUR';
  const bills = [10000, 5000, 2000, 1000, 500, 100];
  const coins = [50, 25, 10, 5, 1];
  return [
    ...bills.map((minor) => ({
      minor,
      kind: 'bill' as const,
      label: formatDenominationLabel(minor, code, 'en'),
    })),
    ...coins.map((minor) => ({
      minor,
      kind: 'coin' as const,
      label: formatDenominationLabel(minor, code, 'en'),
    })),
  ];
}

export function getDenominationsForCurrency(currency: string): readonly DenominationDef[] {
  const code = currency.trim().toUpperCase();
  if (code === 'USD') return USD_DENOMINATIONS;
  if (code === 'VES') return VES_DENOMINATIONS;
  if (code === 'COP') return COP_DENOMINATIONS;
  if (code === 'MXN') return MXN_DENOMINATIONS;
  if (code === 'EUR') return EUR_DENOMINATIONS;
  return buildFallbackDenominations(code);
}

function formatGroupedInt(value: bigint): string {
  return value.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

export function formatDenominationLabel(
  minor: number,
  currency: string,
  _locale: 'es' | 'en' = 'es',
): string {
  const code = currency.trim().toUpperCase();
  const safeMinor = BigInt(Math.max(0, Math.trunc(minor)));
  const whole = safeMinor / 100n;
  const rem = safeMinor % 100n;

  if (code === 'USD' || code === 'COP' || code === 'MXN') {
    if (safeMinor < 100n) return `${safeMinor.toString()}¢`;
    if (rem === 0n) return `$${formatGroupedInt(whole)}`;
    return `$${formatGroupedInt(whole)}.${rem.toString().padStart(2, '0')}`;
  }
  if (code === 'VES') {
    if (safeMinor < 100n) return `${safeMinor.toString()}¢`;
    if (rem === 0n) return `Bs ${formatGroupedInt(whole)}`;
    return `Bs ${formatGroupedInt(whole)}.${rem.toString().padStart(2, '0')}`;
  }
  if (code === 'EUR') {
    if (safeMinor < 100n) return `${safeMinor.toString()}c`;
    if (rem === 0n) return `€${formatGroupedInt(whole)}`;
    return `€${formatGroupedInt(whole)}.${rem.toString().padStart(2, '0')}`;
  }
  if (rem === 0n) return `${code} ${formatGroupedInt(whole)}`;
  return `${code} ${formatGroupedInt(whole)}.${rem.toString().padStart(2, '0')}`;
}

/** Exact integer denomination total using BigInt (zero IEEE-754 float math). */
export function computeDenominationsTotalMinor(counts: Record<string, number>): number {
  let total = 0n;
  for (const [denomKey, rawQty] of Object.entries(counts)) {
    const trimmed = denomKey.trim();
    if (!/^\d+$/.test(trimmed)) continue;
    const qty = Math.trunc(rawQty);
    if (!Number.isSafeInteger(qty) || qty <= 0) continue;
    total += BigInt(trimmed) * BigInt(qty);
  }
  return Number(total);
}

export function formatDenominationSummary(
  counts: Record<string, number>,
  currency: string,
  locale: 'es' | 'en' = 'es',
): string {
  const entries = Object.entries(counts)
    .filter(([key, qty]) => /^\d+$/.test(key.trim()) && Number.isSafeInteger(Math.trunc(qty)) && Math.trunc(qty) > 0)
    .sort(([a], [b]) => {
      const diff = BigInt(b.trim()) - BigInt(a.trim());
      return diff > 0n ? 1 : diff < 0n ? -1 : 0;
    });
  if (entries.length === 0) return '';
  return entries
    .map(([key, qty]) => `${Math.trunc(qty)}x${formatDenominationLabel(Number(key.trim()), currency, locale)}`)
    .join(' · ');
}

const CHALLENGE_ERROR_STATUS: Record<string, number> = {
  VARIANCE_CONFIRMATION_REQUIRED: 409,
  SUPERVISOR_PIN_REQUIRED: 401,
  VARIANCE_REASON_REQUIRED: 400,
};

export function parseVarianceChallengeError(err: unknown): VarianceChallengeInfo | null {
  if (!err || typeof err !== 'object') return null;
  const record = err as {
    status?: unknown;
    code?: unknown;
    details?: unknown;
    error?: { code?: unknown; details?: unknown };
  };
  const code = typeof record.code === 'string' ? record.code : record.error?.code;
  const expectedStatus = typeof code === 'string' ? CHALLENGE_ERROR_STATUS[code] : undefined;
  if (expectedStatus === undefined) return null;
  if (record.status !== undefined && record.status !== expectedStatus) return null;

  const rawDetails = (record.details ?? record.error?.details ?? {}) as Record<string, unknown>;
  const rawCurrencies = Array.isArray(rawDetails.exceededCurrencies) ? rawDetails.exceededCurrencies : [];
  return {
    exceededCurrencies: rawCurrencies
      .filter((c): c is string => typeof c === 'string' && c.trim().length > 0)
      .map((c) => c.trim().toUpperCase()),
    requiresReason: Boolean(rawDetails.requiresReason) || code === 'VARIANCE_REASON_REQUIRED',
    requiresSupervisorPin: Boolean(rawDetails.requiresSupervisorPin) || code === 'SUPERVISOR_PIN_REQUIRED',
  };
}

/** Updates one denomination count by a delta clamped to >= 0. */
export function applyDenominationDelta(
  countsByCurrency: DenomCountsByCurrency,
  currency: string,
  denomKey: string,
  delta: number,
): DenomCountsByCurrency {
  const curCounts = countsByCurrency[currency] ?? {};
  const nextQty = Math.max(0, Math.trunc(curCounts[denomKey] ?? 0) + Math.trunc(delta));
  return { ...countsByCurrency, [currency]: { ...curCounts, [denomKey]: nextQty } };
}

/** Parses keypad integer input for a denomination count clamped to >= 0. */
export function applyDenominationValue(
  countsByCurrency: DenomCountsByCurrency,
  currency: string,
  denomKey: string,
  rawValue: string,
): DenomCountsByCurrency {
  const digits = rawValue.replace(/\D/g, '');
  const nextQty = digits ? Math.max(0, Number.parseInt(digits, 10) || 0) : 0;
  return { ...countsByCurrency, [currency]: { ...(countsByCurrency[currency] ?? {}), [denomKey]: nextQty } };
}

/** Computes exact minor-unit declared totals per active currency from denomination counts. */
export function computeDeclaredTotalsByCurrency(
  countsByCurrency: DenomCountsByCurrency,
  currencies: readonly string[],
): Record<string, number> {
  const totals: Record<string, number> = {};
  for (const cur of currencies) totals[cur] = computeDenominationsTotalMinor(countsByCurrency[cur] ?? {});
  return totals;
}

/** Builds a CloseShiftPayload from blind denomination counts and closing policy. */
export function buildBlindClosePayload(params: {
  countsByCurrency: DenomCountsByCurrency;
  currencies: readonly string[];
  observations: string;
  supervisorPin?: string;
  policy: CommerceCashClosingConfig;
  recountAttempts: number;
  confirmVarianceOverride?: boolean;
}): CloseShiftPayload {
  const counted = computeDeclaredTotalsByCurrency(params.countsByCurrency, params.currencies);
  const denominationCounts: DenomCountsByCurrency = {};
  for (const cur of params.currencies) {
    const nonZero = Object.fromEntries(Object.entries(params.countsByCurrency[cur] ?? {}).filter(([, qty]) => Math.trunc(qty) > 0));
    if (Object.keys(nonZero).length > 0) denominationCounts[cur] = nonZero;
  }
  const gateActive =
    params.policy.enableRecountGate || params.policy.requireSupervisorPinOnVariance || params.policy.requireReasonOnVariance;
  const trimmedPin = params.supervisorPin?.trim();
  const trimmedObs = params.observations.trim();
  return {
    counted,
    confirmVariance: params.confirmVarianceOverride ?? !gateActive,
    recountAttempts: params.recountAttempts,
    ...(trimmedObs ? { observations: trimmedObs } : {}),
    ...(trimmedPin ? { supervisorPin: trimmedPin } : {}),
    ...(Object.keys(denominationCounts).length > 0 ? { denominationCounts } : {}),
  };
}
