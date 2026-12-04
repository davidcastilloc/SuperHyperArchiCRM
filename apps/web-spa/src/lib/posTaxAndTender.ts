import { applyLineDiscountMinor } from './usePosScanner';
import { formatMinorToInput, parseMajorToMinor, usdToVesMinor } from '../views/phase2-format';

export type PosPaymentMethodKey =
  | 'USD_CASH'
  | 'ZELLE'
  | 'PAGO_MOVIL'
  | 'PUNTO_VES'
  | 'EFECTIVO_VES'
  | 'BIOPAGO_VES';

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
  currency: 'USD' | 'VES';
  enabled: boolean;
  amountInput: string;
  reference?: string;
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

/**
 * Computes Venezuelan SENIAT multi-rate IVA breakdown (16% General, 8% Reduced, 0% Exempt)
 * using integer minor-unit math after line and cart-level coupon basis-point discounts.
 */
export function computeSeniatTaxBreakdownMinor(
  cart: readonly { unitPriceMinor: number; qty: number; discountBps?: number; taxRateBps?: number }[],
  couponDiscountBps = 0,
): SeniatTaxBreakdownMinor {
  let rawGeneralMinor = 0;
  let rawReducedMinor = 0;
  let rawExemptMinor = 0;

  for (const line of cart) {
    const netLineMinor = applyLineDiscountMinor(line.unitPriceMinor * line.qty, line.discountBps ?? 0);
    const rateBps = line.taxRateBps ?? 0;
    if (rateBps >= 1200) {
      rawGeneralMinor += netLineMinor;
    } else if (rateBps > 0) {
      rawReducedMinor += netLineMinor;
    } else {
      rawExemptMinor += netLineMinor;
    }
  }

  const generalBaseMinor = applyLineDiscountMinor(rawGeneralMinor, couponDiscountBps);
  const reducedBaseMinor = applyLineDiscountMinor(rawReducedMinor, couponDiscountBps);
  const exemptBaseMinor = applyLineDiscountMinor(rawExemptMinor, couponDiscountBps);

  const generalTaxMinor = Math.round((generalBaseMinor * 1600) / 10_000);
  const reducedTaxMinor = Math.round((reducedBaseMinor * 800) / 10_000);
  const subtotalExclTaxMinor = generalBaseMinor + reducedBaseMinor + exemptBaseMinor;
  const totalTaxMinor = generalTaxMinor + reducedTaxMinor;
  const grandTotalMinor = subtotalExclTaxMinor + totalTaxMinor;

  return {
    generalBaseMinor,
    generalTaxMinor,
    reducedBaseMinor,
    reducedTaxMinor,
    exemptBaseMinor,
    subtotalExclTaxMinor,
    totalTaxMinor,
    grandTotalMinor,
  };
}

function vesToUsdMinor(vesMinor: number, rateMicros: number): number {
  const safeRate = rateMicros > 0 ? BigInt(rateMicros) : 1_000_000n;
  return Number((BigInt(Math.max(0, Math.trunc(vesMinor))) * 1_000_000n + safeRate / 2n) / safeRate);
}

/**
 * Evaluates all enabled multi-method payment rows in integer USD/VES minor units,
 * preventing 0.01 Bs floating-point drift when mixing USD + VES.
 */
export function computeMultiMethodSummaryMinor(
  methods: readonly PosPaymentMethodDraft[],
  totalUsdMinor: number,
  rateMicros: number,
): MultiMethodTenderSummaryMinor {
  const targetUsdMinor = Math.max(0, Math.trunc(totalUsdMinor));
  const targetVesMinor = usdToVesMinor(targetUsdMinor, rateMicros);

  let paidUsdMinor = 0;
  let paidVesMinor = 0;
  for (const m of methods) {
    if (!m.enabled) continue;
    const minor = parseMajorToMinor(m.amountInput);
    if (m.currency === 'USD') paidUsdMinor += minor;
    else paidVesMinor += minor;
  }

  const usdInVesMinor = usdToVesMinor(paidUsdMinor, rateMicros);
  const vesInUsdMinor = vesToUsdMinor(paidVesMinor, rateMicros);
  const totalPaidUsdEquivMinor = paidUsdMinor + vesInUsdMinor;
  const totalPaidVesEquivMinor = usdInVesMinor + paidVesMinor;

  const isSettled =
    targetUsdMinor === 0 ||
    totalPaidUsdEquivMinor >= targetUsdMinor ||
    totalPaidVesEquivMinor >= targetVesMinor;

  if (!isSettled) {
    const remUsd = Math.max(0, targetUsdMinor - totalPaidUsdEquivMinor);
    const remVes = Math.max(0, targetVesMinor - totalPaidVesEquivMinor);
    return {
      paidUsdMinor,
      paidVesMinor,
      totalPaidUsdEquivMinor,
      totalPaidVesEquivMinor,
      targetUsdMinor,
      targetVesMinor,
      remainingUsdMinor: remUsd,
      remainingVesMinor: remVes,
      changeUsdMinor: 0,
      changeVesMinor: 0,
      isSettled: false,
    };
  }

  const overVesMinor = Math.max(0, totalPaidVesEquivMinor - targetVesMinor);
  const overUsdMinor = Math.max(0, totalPaidUsdEquivMinor - targetUsdMinor);
  const changeUsdMinor = overUsdMinor > 0 ? overUsdMinor : vesToUsdMinor(overVesMinor, rateMicros);
  const changeVesMinor = overVesMinor > 0 ? overVesMinor : usdToVesMinor(overUsdMinor, rateMicros);

  return {
    paidUsdMinor,
    paidVesMinor,
    totalPaidUsdEquivMinor,
    totalPaidVesEquivMinor,
    targetUsdMinor,
    targetVesMinor,
    remainingUsdMinor: 0,
    remainingVesMinor: 0,
    changeUsdMinor,
    changeVesMinor,
    isSettled: true,
  };
}

/**
 * Computes the exact remaining balance to auto-fill for `targetKey` ("Restante" button),
 * excluding `targetKey`'s own previous amount so re-clicking Restante replaces rather than compounds.
 */
export function computeMethodRemainingMinor(
  methods: readonly PosPaymentMethodDraft[],
  targetKey: PosPaymentMethodKey,
  totalUsdMinor: number,
  rateMicros: number,
): { currency: 'USD' | 'VES'; amountMinor: number; formattedInput: string } {
  const target = methods.find((m) => m.key === targetKey);
  const currency: 'USD' | 'VES' = target?.currency ?? 'VES';
  const others = methods.map((m) => (m.key === targetKey ? { ...m, enabled: false, amountInput: '0.00' } : m));
  const summaryWithoutTarget = computeMultiMethodSummaryMinor(others, totalUsdMinor, rateMicros);

  const amountMinor =
    currency === 'USD' ? summaryWithoutTarget.remainingUsdMinor : summaryWithoutTarget.remainingVesMinor;

  return {
    currency,
    amountMinor,
    formattedInput: formatMinorToInput(amountMinor),
  };
}
