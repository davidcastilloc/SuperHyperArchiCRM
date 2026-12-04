import {
  AppError,
  resolveEffectiveBranchCommerce,
  type ResolvableBranchCommerceProfile,
} from '@shac/kernel';
import {
  computeBpsAmount,
  computeMarginBps,
  convertCurrencyMinor,
  MICROS_SCALE,
  multiplyMicros,
} from '@shac/mod-catalog';
import type { z } from 'zod';
import { computeTaxInclusiveAmounts } from '../tender-engine.js';
import type { posCheckoutLineInputSchema, posSalesCheckoutInputSchema } from './pos-schemas.js';

export interface CheckoutProductRow {
  id: string;
  tenantId: string;
  sku: string;
  name: string;
  itemKind: string;
  salesUom: string;
  basePriceMinor: number;
  costPriceMinor: number;
  primaryCurrency: string;
  taxClass: string;
  taxRateBps: number;
}

export interface CheckoutVariantRow {
  id: string;
  productId: string;
  sku: string;
  presentationName: string;
  uomFactorMicros: number;
  overridePriceMinor: number | null;
}

export interface CheckoutRateRow {
  fromCurrency: string;
  toCurrency: string;
  rateMicros: number;
}

export interface PreparedOrderLine {
  lineNo: number;
  productId: string;
  variantId: string | null;
  doVariantId: string;
  sku: string;
  name: string;
  presentationName: string;
  qty: number;
  qtyMicros: number;
  uom: string;
  unitCostMinor: number;
  basePriceMinor: number;
  unitPriceMinor: number;
  pricingSourceLayer: string;
  manualDiscountBps: number;
  taxRateBps: number;
  taxMinor: number;
  lineSubtotalMinor: number;
  lineTotalMinor: number;
  trackInventory: boolean;
  binCode?: string;
}

export function assertRegionalCheckoutPolicy(
  profile: ResolvableBranchCommerceProfile | undefined,
  targetOrgId: string,
  input: Pick<
    z.infer<typeof posSalesCheckoutInputSchema>,
    'isTaxExempt' | 'tipMinor' | 'tenderSurchargeMinor' | 'orderCurrency' | 'payments'
  >,
): void {
  if (!profile) return;
  const hasExplicitConfig = Boolean(
    profile.commerce || profile.branchCommerceOverrides?.[targetOrgId],
  );
  if (!hasExplicitConfig) return;

  const effective = resolveEffectiveBranchCommerce(profile, targetOrgId);
  if (input.isTaxExempt && !effective.commerce.localization.allowTaxExemptToggle) {
    throw new AppError(
      'FORBIDDEN_TAX_EXEMPT',
      403,
      'Tax-exempt override is disabled for this region or branch',
    );
  }
  if (input.tipMinor > 0 && !effective.commerce.tipping.enabled) {
    throw new AppError(
      'TIPPING_DISABLED',
      400,
      'Tipping is disabled for this region or branch',
    );
  }

  let requiredSurchargeBig = 0n;
  for (const payment of input.payments) {
    if (payment.currency !== input.orderCurrency) continue;
    const method = effective.commerce.paymentMethods.find(
      (m) => m.enabled && m.key === payment.methodCode && (m.tenderTaxBps ?? 0) > 0,
    );
    if (!method) continue;
    const rateBps = BigInt(method.tenderTaxBps ?? 0);
    const denom = 10_000n + rateBps;
    const expected = (BigInt(payment.amountMinor) * rateBps + denom / 2n) / denom;
    requiredSurchargeBig += expected > 0n ? expected - 1n : 0n;
  }

  if (BigInt(input.tenderSurchargeMinor) < requiredSurchargeBig) {
    throw new AppError(
      'TENDER_SURCHARGE_REQUIRED',
      400,
      `Required tender surcharge of at least ${requiredSurchargeBig} minor units was not applied`,
    );
  }
}

export function findRateMicros(
  rateRows: readonly CheckoutRateRow[],
  fromCurrency: string,
  toCurrency: string,
): number | null {
  if (fromCurrency === toCurrency) return MICROS_SCALE;
  const hit = rateRows.find(
    (r) => r.fromCurrency === fromCurrency && r.toCurrency === toCurrency,
  );
  return hit ? hit.rateMicros : null;
}

export function prepareCheckoutLines(params: {
  items: readonly z.infer<typeof posCheckoutLineInputSchema>[];
  productMap: ReadonlyMap<string, CheckoutProductRow>;
  variantMap: ReadonlyMap<string, CheckoutVariantRow>;
  rateRows: readonly CheckoutRateRow[];
  orderCurrency: string;
  allowBelowCost: boolean;
  isTaxExempt?: boolean;
}) {
  let subtotalExemptBig = 0n;
  let subtotalReducedBig = 0n;
  let subtotalGeneralBig = 0n;
  let discountBig = 0n;
  let taxGeneralBig = 0n;
  let taxReducedBig = 0n;
  let revenueExclBig = 0n;
  let costBig = 0n;

  const lines: PreparedOrderLine[] = [];

  for (let i = 0; i < params.items.length; i++) {
    const item = params.items[i]!;
    const product = params.productMap.get(item.productId);
    if (!product) {
      throw new AppError('NOT_FOUND', 404, `Product ${item.productId} not found`);
    }

    const variant =
      item.variantId && item.variantId !== 'default'
        ? params.variantMap.get(item.variantId)
        : undefined;
    if (item.variantId && item.variantId !== 'default' && !variant) {
      throw new AppError('NOT_FOUND', 404, `Variant ${item.variantId} not found`);
    }
    if (variant && variant.productId !== product.id) {
      throw new AppError(
        'VALIDATION_ERROR',
        400,
        `Variant ${variant.id} does not belong to product ${product.id}`,
      );
    }

    let prodBaseMinor = product.basePriceMinor;
    let prodCostMinor = product.costPriceMinor;
    if (product.primaryCurrency !== params.orderCurrency) {
      const fx = findRateMicros(
        params.rateRows,
        product.primaryCurrency,
        params.orderCurrency,
      );
      if (fx === null) {
        throw new AppError(
          'FX_RATE_NOT_FOUND',
          404,
          `No active FX rate found for ${product.primaryCurrency}->${params.orderCurrency}`,
        );
      }
      prodBaseMinor = convertCurrencyMinor(prodBaseMinor, fx);
      prodCostMinor = convertCurrencyMinor(prodCostMinor, fx);
    }

    const uomFactorMicros = variant?.uomFactorMicros ?? MICROS_SCALE;
    const unitCostMinor = variant
      ? multiplyMicros(prodCostMinor, uomFactorMicros)
      : prodCostMinor;

    const rawBaseMinor =
      variant?.overridePriceMinor != null
        ? variant.overridePriceMinor
        : variant
          ? multiplyMicros(prodBaseMinor, uomFactorMicros)
          : prodBaseMinor;

    const referenceUnitMinor = item.unitPriceMinor ?? rawBaseMinor;
    const unitDiscountMinor = computeBpsAmount(
      referenceUnitMinor,
      item.manualDiscountBps,
    );
    const netUnitPriceMinor = referenceUnitMinor - unitDiscountMinor;

    if (
      unitCostMinor > 0 &&
      !params.allowBelowCost &&
      netUnitPriceMinor < unitCostMinor
    ) {
      throw new AppError(
        'BELOW_MARGIN_FLOOR',
        422,
        `BELOW_MARGIN_FLOOR: SKU ${product.sku} net unit price ${netUnitPriceMinor} is below cost ${unitCostMinor}`,
      );
    }

    const taxRateBps = params.isTaxExempt
      ? 0
      : (item.taxRateBps ?? product.taxRateBps);
    const amounts = computeTaxInclusiveAmounts(
      netUnitPriceMinor,
      item.qty,
      taxRateBps,
    );

    const qtyMicros = Number(BigInt(item.qty) * BigInt(uomFactorMicros));
    if (!Number.isSafeInteger(qtyMicros)) {
      throw new AppError('INTEGER_OVERFLOW', 400, 'qtyMicros overflow');
    }

    if (taxRateBps === 0 || product.taxClass === 'EXEMPT') {
      subtotalExemptBig += BigInt(amounts.lineSubtotalMinor);
    } else if (product.taxClass === 'REDUCED' || taxRateBps === 800) {
      subtotalReducedBig += BigInt(amounts.lineSubtotalMinor);
      taxReducedBig += BigInt(amounts.lineTaxMinor);
    } else {
      subtotalGeneralBig += BigInt(amounts.lineSubtotalMinor);
      taxGeneralBig += BigInt(amounts.lineTaxMinor);
    }

    discountBig += BigInt(unitDiscountMinor) * BigInt(item.qty);
    revenueExclBig += BigInt(amounts.lineSubtotalMinor);
    costBig += BigInt(unitCostMinor) * BigInt(item.qty);

    lines.push({
      lineNo: i + 1,
      productId: product.id,
      variantId: variant?.id ?? null,
      doVariantId: variant?.id ?? 'default',
      sku: variant?.sku ?? product.sku,
      name: product.name,
      presentationName: variant?.presentationName ?? 'UNIDAD',
      qty: item.qty,
      qtyMicros,
      uom: product.salesUom,
      unitCostMinor,
      basePriceMinor: rawBaseMinor,
      unitPriceMinor: netUnitPriceMinor,
      pricingSourceLayer:
        item.unitPriceMinor !== undefined
          ? 'MANUAL_OVERRIDE'
          : variant?.overridePriceMinor != null
            ? 'VARIANT_UOM'
            : 'BASE_PRICE',
      manualDiscountBps: item.manualDiscountBps,
      taxRateBps,
      taxMinor: amounts.lineTaxMinor,
      lineSubtotalMinor: amounts.lineSubtotalMinor,
      lineTotalMinor: amounts.lineTotalMinor,
      trackInventory: item.trackInventory ?? product.itemKind === 'physical',
      binCode: item.binCode,
    });
  }

  const revenueExclTaxMinor = Number(revenueExclBig);
  const totalCostMinor = Number(costBig);

  return {
    lines,
    subtotalExemptMinor: Number(subtotalExemptBig),
    subtotalReducedMinor: Number(subtotalReducedBig),
    subtotalGeneralMinor: Number(subtotalGeneralBig),
    discountMinor: Number(discountBig),
    taxGeneralMinor: Number(taxGeneralBig),
    taxReducedMinor: Number(taxReducedBig),
    revenueExclTaxMinor,
    totalCostMinor,
    marginBps: computeMarginBps(revenueExclTaxMinor, totalCostMinor),
  };
}
