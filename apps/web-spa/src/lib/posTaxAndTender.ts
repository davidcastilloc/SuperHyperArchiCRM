import type { CommercePaymentMethodConfig, CommerceTaxRateConfig } from '@shac/kernel';
import { formatMinorToInput, parseMajorToMinor, usdToVesMinor } from '../views/phase2-format';

export type PosPaymentMethodKey =
  | 'USD_CASH' | 'ZELLE' | 'PAGO_MOVIL' | 'PUNTO_VES' | 'EFECTIVO_VES' | 'BIOPAGO_VES'
  | 'CARD_EMV' | 'TAP_PAY' | 'CHECK_ACH' | 'CASH' | 'CARD' | (string & {});

export const DEMO_POS_SKUS = [
  { sku: 'SKU-CAF-500', name: 'Café Gourmet Molido 500g', basePriceMinor: 750, costPriceMinor: 500, taxClass: 'GENERAL' as const, taxRateBps: 1600 },
  { sku: 'SKU-HAR-PAN', name: 'Harina de Maíz Blanco 1kg', basePriceMinor: 140, costPriceMinor: 95, taxClass: 'EXEMPT' as const, taxRateBps: 0 },
  { sku: 'SKU-ACE-1LT', name: 'Aceite Vegetal de Girasol 1L', basePriceMinor: 320, costPriceMinor: 220, taxClass: 'GENERAL' as const, taxRateBps: 1600 },
  { sku: 'SKU-LECH-1L', name: 'Leche Entera Larga Vida 1L', basePriceMinor: 195, costPriceMinor: 135, taxClass: 'EXEMPT' as const, taxRateBps: 0 },
  { sku: 'SKU-QSO-1KG', name: 'Queso Blanco Duro 1kg', basePriceMinor: 550, costPriceMinor: 400, taxClass: 'REDUCED' as const, taxRateBps: 800 },
  { sku: 'SKU-ARROZ-1K', name: 'Arroz Blanco Grano Entero 1kg', basePriceMinor: 125, costPriceMinor: 85, taxClass: 'EXEMPT' as const, taxRateBps: 0 },
] as const;

export interface PosPaymentMethodDraft {
  key: PosPaymentMethodKey;
  label: string;
  currency: 'USD' | 'VES' | (string & {});
  enabled: boolean;
  amountInput: string;
  reference?: string;
  accountId?: string;
  requiresReference?: boolean;
  tenderTaxBps?: number;
  tenderTaxLabel?: string;
}

export interface SeniatTaxBreakdownMinor {
  generalBaseMinor: number;
  generalTaxMinor: number;
  reducedBaseMinor: number;
  reducedTaxMinor: number;
  exemptBaseMinor: number;
  subtotalExclTaxMinor: number;
  totalTaxMinor: number;
  grandTotalMinor: number;
}

export interface DynamicTaxBucketMinor {
  code: string;
  label: string;
  rateBps: number;
  baseMinor: number;
  taxMinor: number;
}

export interface DynamicTaxBreakdownMinor {
  buckets: DynamicTaxBucketMinor[];
  subtotalExclTaxMinor: number;
  totalTaxMinor: number;
  grandTotalMinor: number;
  seniatCompat: SeniatTaxBreakdownMinor;
}

export interface MultiMethodTenderSummaryMinor {
  paidUsdMinor: number;
  paidVesMinor: number;
  totalPaidUsdEquivMinor: number;
  totalPaidVesEquivMinor: number;
  targetUsdMinor: number;
  targetVesMinor: number;
  remainingUsdMinor: number;
  remainingVesMinor: number;
  changeUsdMinor: number;
  changeVesMinor: number;
  isSettled: boolean;
}

function bpsOfMinor(amountMinor: number, bps: number): number {
  const safeMinor = BigInt(Math.max(0, Math.trunc(amountMinor)));
  const safeBps = BigInt(Math.max(0, Math.trunc(bps)));
  return Number((safeMinor * safeBps + 5000n) / 10_000n);
}

function applyDiscountBpsMinor(amountMinor: number, discountBps = 0): number {
  const safeMinor = BigInt(Math.max(0, Math.trunc(amountMinor)));
  const clampedBps = Math.max(0, Math.min(10_000, Math.trunc(discountBps)));
  return Number((safeMinor * BigInt(10_000 - clampedBps) + 5000n) / 10_000n);
}

function secondaryToBaseMinor(secondaryMinor: number, rateMicros: number): number {
  const safeRate = rateMicros > 0 ? BigInt(Math.trunc(rateMicros)) : 1_000_000n;
  return Number((BigInt(Math.max(0, Math.trunc(secondaryMinor))) * 1_000_000n + safeRate / 2n) / safeRate);
}

export function createDefaultPaymentMethods(): PosPaymentMethodDraft[] {
  return [
    { key: 'USD_CASH', label: 'Dólares Efectivo ($)', currency: 'USD', enabled: true, amountInput: '0.00' },
    { key: 'PAGO_MOVIL', label: 'Pago Móvil (Bs)', currency: 'VES', enabled: false, amountInput: '0.00', reference: '' },
    { key: 'PUNTO_VES', label: 'Tarjeta / Punto (Bs)', currency: 'VES', enabled: false, amountInput: '0.00' },
    { key: 'EFECTIVO_VES', label: 'Efectivo Bolívares (Bs)', currency: 'VES', enabled: false, amountInput: '0.00' },
    { key: 'BIOPAGO_VES', label: 'BioPago BDV (Bs)', currency: 'VES', enabled: false, amountInput: '0.00' },
    { key: 'ZELLE', label: 'Zelle ($ USD)', currency: 'USD', enabled: false, amountInput: '0.00', reference: '' },
  ];
}

/** Hydrates POS payment method drafts from resolved regional commerce configuration. */
export function createPaymentMethodDraftsFromConfig(
  methods: readonly CommercePaymentMethodConfig[],
): PosPaymentMethodDraft[] {
  return methods
    .filter((m) => m.enabled)
    .map((m, idx) => ({
      key: m.key, label: m.label, currency: m.currency, enabled: idx === 0, amountInput: '0.00',
      ...(m.requiresReference ? { reference: '', requiresReference: true } : {}),
      ...(m.accountId ? { accountId: m.accountId } : {}),
      ...(m.tenderTaxBps !== undefined ? { tenderTaxBps: m.tenderTaxBps } : {}),
      ...(m.tenderTaxLabel ? { tenderTaxLabel: m.tenderTaxLabel } : {}),
    }));
}

/** Computes Venezuelan SENIAT multi-rate IVA breakdown (16% General, 8% Reduced, 0% Exempt) with BigInt math. */
export function computeSeniatTaxBreakdownMinor(
  cart: readonly { unitPriceMinor: number; qty: number; discountBps?: number; taxRateBps?: number }[],
  couponDiscountBps = 0,
): SeniatTaxBreakdownMinor {
  let rawGeneral = 0;
  let rawReduced = 0;
  let rawExempt = 0;
  for (const line of cart) {
    const net = applyDiscountBpsMinor(line.unitPriceMinor * line.qty, line.discountBps ?? 0);
    const rateBps = line.taxRateBps ?? 0;
    if (rateBps >= 1200) rawGeneral += net;
    else if (rateBps > 0) rawReduced += net;
    else rawExempt += net;
  }
  const generalBaseMinor = applyDiscountBpsMinor(rawGeneral, couponDiscountBps);
  const reducedBaseMinor = applyDiscountBpsMinor(rawReduced, couponDiscountBps);
  const exemptBaseMinor = applyDiscountBpsMinor(rawExempt, couponDiscountBps);
  const generalTaxMinor = bpsOfMinor(generalBaseMinor, 1600);
  const reducedTaxMinor = bpsOfMinor(reducedBaseMinor, 800);
  const subtotalExclTaxMinor = generalBaseMinor + reducedBaseMinor + exemptBaseMinor;
  const totalTaxMinor = generalTaxMinor + reducedTaxMinor;
  return {
    generalBaseMinor, generalTaxMinor, reducedBaseMinor, reducedTaxMinor, exemptBaseMinor,
    subtotalExclTaxMinor, totalTaxMinor, grandTotalMinor: subtotalExclTaxMinor + totalTaxMinor,
  };
}

/** Computes dynamic multi-rate regional tax breakdown with exact BigInt rounding and tax-exempt override. */
export function computeDynamicTaxBreakdownMinor(
  cart: readonly { unitPriceMinor: number; qty: number; discountBps?: number; taxRateBps?: number }[],
  taxRates: readonly CommerceTaxRateConfig[],
  couponDiscountBps = 0,
  isTaxExempt = false,
): DynamicTaxBreakdownMinor {
  const rawBuckets = taxRates
    .filter((r) => r.enabled)
    .map((r) => ({ code: r.code, label: r.label, rateBps: r.rateBps, rawMinor: 0 }));

  for (const line of cart) {
    const netLineMinor = applyDiscountBpsMinor(line.unitPriceMinor * line.qty, line.discountBps ?? 0);
    const rateBps = isTaxExempt ? 0 : Math.max(0, Math.trunc(line.taxRateBps ?? 0));
    let bucket = rawBuckets.find((b) => b.rateBps === rateBps);
    if (!bucket) {
      bucket = {
        code: rateBps === 0 ? 'EXEMPT' : `TAX_${rateBps}`,
        label: rateBps === 0 ? 'Exempt (0%)' : `Tax (${Math.trunc(rateBps / 100)}.${String(rateBps % 100).padStart(2, '0')}%)`,
        rateBps, rawMinor: 0,
      };
      rawBuckets.push(bucket);
    }
    bucket.rawMinor += netLineMinor;
  }

  let subtotalExclTaxMinor = 0;
  let totalTaxMinor = 0;
  let generalBaseMinor = 0;
  let generalTaxMinor = 0;
  let reducedBaseMinor = 0;
  let reducedTaxMinor = 0;
  let exemptBaseMinor = 0;

  const buckets: DynamicTaxBucketMinor[] = rawBuckets.map((b) => {
    const baseMinor = applyDiscountBpsMinor(b.rawMinor, couponDiscountBps);
    const taxMinor = bpsOfMinor(baseMinor, b.rateBps);
    subtotalExclTaxMinor += baseMinor;
    totalTaxMinor += taxMinor;
    if (b.rateBps >= 1200) { generalBaseMinor += baseMinor; generalTaxMinor += taxMinor; }
    else if (b.rateBps > 0) { reducedBaseMinor += baseMinor; reducedTaxMinor += taxMinor; }
    else { exemptBaseMinor += baseMinor; }
    return { code: b.code, label: b.label, rateBps: b.rateBps, baseMinor, taxMinor };
  });

  const grandTotalMinor = subtotalExclTaxMinor + totalTaxMinor;
  return {
    buckets, subtotalExclTaxMinor, totalTaxMinor, grandTotalMinor,
    seniatCompat: {
      generalBaseMinor, generalTaxMinor, reducedBaseMinor, reducedTaxMinor, exemptBaseMinor,
      subtotalExclTaxMinor, totalTaxMinor, grandTotalMinor,
    },
  };
}

/** Computes tip strictly on pre-tax subtotal using BigInt rounding (tips are never taxed). */
export function computePreTaxTipMinor(subtotalExclTaxMinor: number, tipBps: number, customTipMinor?: number): number {
  if (customTipMinor !== undefined && customTipMinor > 0) return Math.trunc(customTipMinor);
  return bpsOfMinor(subtotalExclTaxMinor, tipBps);
}

/** Computes per-method tender surcharge (e.g., VE IGTF 3% = 300 bps) on enabled methods. */
export function computeTenderSurchargeMinor(
  methods: readonly PosPaymentMethodDraft[],
  rateMicros: number,
  baseCurrency = 'USD',
): { totalSurchargeBaseMinor: number; byMethod: Array<{ key: string; label: string; surchargeBaseMinor: number }> } {
  let totalSurchargeBaseMinor = 0;
  const byMethod: Array<{ key: string; label: string; surchargeBaseMinor: number }> = [];
  for (const m of methods) {
    if (!m.enabled) continue;
    const taxBps = Math.max(0, Math.trunc(m.tenderTaxBps ?? 0));
    const rawMinor = taxBps > 0 ? parseMajorToMinor(m.amountInput) : 0;
    if (rawMinor <= 0) continue;
    const baseAmountMinor = m.currency === baseCurrency ? rawMinor : secondaryToBaseMinor(rawMinor, rateMicros);
    const surchargeBaseMinor = bpsOfMinor(baseAmountMinor, taxBps);
    if (surchargeBaseMinor > 0) {
      totalSurchargeBaseMinor += surchargeBaseMinor;
      byMethod.push({ key: m.key, label: m.tenderTaxLabel ?? m.label, surchargeBaseMinor });
    }
  }
  return { totalSurchargeBaseMinor, byMethod };
}

/** Evaluates enabled payment rows in base and secondary minor units without float drift. */
export function computeMultiMethodSummaryMinor(
  methods: readonly PosPaymentMethodDraft[],
  totalBaseMinor: number,
  rateMicros: number,
  baseCurrency = 'USD',
): MultiMethodTenderSummaryMinor {
  const targetUsdMinor = Math.max(0, Math.trunc(totalBaseMinor));
  const targetVesMinor = usdToVesMinor(targetUsdMinor, rateMicros);
  let paidUsdMinor = 0;
  let paidVesMinor = 0;
  for (const m of methods) {
    if (!m.enabled) continue;
    const minor = parseMajorToMinor(m.amountInput);
    if (m.currency === baseCurrency) paidUsdMinor += minor;
    else paidVesMinor += minor;
  }

  const totalPaidUsdEquivMinor = paidUsdMinor + secondaryToBaseMinor(paidVesMinor, rateMicros);
  const totalPaidVesEquivMinor = usdToVesMinor(paidUsdMinor, rateMicros) + paidVesMinor;
  const isSettled =
    targetUsdMinor === 0 || totalPaidUsdEquivMinor >= targetUsdMinor || totalPaidVesEquivMinor >= targetVesMinor;

  if (!isSettled) {
    return {
      paidUsdMinor, paidVesMinor, totalPaidUsdEquivMinor, totalPaidVesEquivMinor, targetUsdMinor, targetVesMinor,
      remainingUsdMinor: Math.max(0, targetUsdMinor - totalPaidUsdEquivMinor),
      remainingVesMinor: Math.max(0, targetVesMinor - totalPaidVesEquivMinor),
      changeUsdMinor: 0, changeVesMinor: 0, isSettled: false,
    };
  }

  const overVesMinor = Math.max(0, totalPaidVesEquivMinor - targetVesMinor);
  const overUsdMinor = Math.max(0, totalPaidUsdEquivMinor - targetUsdMinor);
  return {
    paidUsdMinor, paidVesMinor, totalPaidUsdEquivMinor, totalPaidVesEquivMinor, targetUsdMinor, targetVesMinor,
    remainingUsdMinor: 0, remainingVesMinor: 0,
    changeUsdMinor: overUsdMinor > 0 ? overUsdMinor : secondaryToBaseMinor(overVesMinor, rateMicros),
    changeVesMinor: overVesMinor > 0 ? overVesMinor : usdToVesMinor(overUsdMinor, rateMicros),
    isSettled: true,
  };
}

/** Computes exact remaining balance for `targetKey` excluding its own previous amount. */
export function computeMethodRemainingMinor(
  methods: readonly PosPaymentMethodDraft[],
  targetKey: PosPaymentMethodKey,
  totalBaseMinor: number,
  rateMicros: number,
  baseCurrency = 'USD',
): { currency: string; amountMinor: number; formattedInput: string } {
  const target = methods.find((m) => m.key === targetKey);
  const currency = target?.currency ?? 'VES';
  const others = methods.map((m) => (m.key === targetKey ? { ...m, enabled: false, amountInput: '0.00' } : m));
  const summaryWithoutTarget = computeMultiMethodSummaryMinor(others, totalBaseMinor, rateMicros, baseCurrency);
  const amountMinor =
    currency === baseCurrency ? summaryWithoutTarget.remainingUsdMinor : summaryWithoutTarget.remainingVesMinor;
  return { currency, amountMinor, formattedInput: formatMinorToInput(amountMinor) };
}
