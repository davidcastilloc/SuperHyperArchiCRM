import {
  assertOrgScope, catCurrenciesAndRates, catProducts, catVariantsAndPresentations, type ShacD1Database,
} from '@shac/db-d1';
import { AppError, defineCommand } from '@shac/kernel';
import { MICROS_SCALE, multiplyMicros } from '@shac/mod-catalog';
import { and, desc, eq, isNull, lte, or, sql } from 'drizzle-orm';
import type { z } from 'zod';
import { computeTaxInclusiveAmounts } from '../tender-engine.js';
import { posKioskSmartCheckInputSchema, posKioskSmartCheckOutputSchema } from './pos-schemas.js';

function parseCustomStock(raw: string | null | undefined): number {
  if (!raw) return 0;
  try {
    const rec = JSON.parse(raw) as Record<string, unknown>;
    for (const k of ['stockQty', 'onHandQty', 'stock'] as const) {
      const v = rec[k];
      if (typeof v === 'number' && Number.isInteger(v) && v >= 0) return v;
    }
  } catch { /* ignore invalid JSON */ }
  return 0;
}

async function resolveLiveBranchQty(
  branchDo: { getByBranchKey(key: string): { fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> } } | undefined,
  tenantId: string,
  orgId: string,
  productId: string,
): Promise<number | null> {
  if (!branchDo) return null;
  try {
    const res = await branchDo.getByBranchKey(`${tenantId}:${orgId}`).fetch('https://do.internal/balances');
    if (!res.ok) return null;
    const data = (await res.json()) as { lots?: Array<{ productId?: string; availableQty?: number; quarantineStatus?: string }> };
    let total = 0;
    let foundAny = false;
    for (const lot of data.lots ?? []) {
      if (lot.productId === productId && (!lot.quarantineStatus || lot.quarantineStatus === 'RELEASED')) {
        foundAny = true;
        if (typeof lot.availableQty === 'number' && Number.isFinite(lot.availableQty)) {
          total += Math.max(0, Math.trunc(lot.availableQty));
        }
      }
    }
    return foundAny ? total : null;
  } catch { return null; }
}

export const posKioskSmartCheckCommand = defineCommand<
  typeof posKioskSmartCheckInputSchema,
  z.infer<typeof posKioskSmartCheckOutputSchema>,
  ShacD1Database
>({
  id: 'pos.kiosk.smartcheck',
  moduleId: 'pos',
  method: 'GET',
  path: '/api/pos/kiosk/smartcheck',
  summary: 'Look up tax-inclusive primary and secondary prices plus availability for the 10s SmartCheck kiosk in <= 2 D1 queries',
  requiredPermission: 'pos.kiosk.read',
  mcp: {
    expose: true,
    readOnlyHint: true,
    description: 'Fetch tax-inclusive product prices in primary/secondary currency and availability with autoCloseSeconds=10 in <= 2 D1 queries',
  },
  inputSchema: posKioskSmartCheckInputSchema,
  outputSchema: posKioskSmartCheckOutputSchema,
  async handler(ctx, input) {
    assertOrgScope(ctx, ctx.tenantId, ctx.orgPath);
    const nowSec = input.asOfSec ?? Math.floor(Date.now() / 1000);
    const code = input.code?.trim();
    const itemMatchFilter = input.productId
      ? eq(catProducts.id, input.productId)
      : or(
          eq(catProducts.sku, code!), eq(catProducts.gtin, code!),
          eq(catVariantsAndPresentations.sku, code!), eq(catVariantsAndPresentations.barcode, code!),
        )!;

    // Explicit SQL AS aliases & scalar stock subquery keep query count <= 2 D1 statements.
    const itemQuery = ctx.db
      .select({
        productId: catProducts.id, productSku: catProducts.sku, productGtin: catProducts.gtin,
        productName: catProducts.name, basePriceMinor: catProducts.basePriceMinor,
        primaryCurrency: catProducts.primaryCurrency, taxRateBps: catProducts.taxRateBps,
        customFields: catProducts.customFields,
        stockMicros: sql<number>`COALESCE((SELECT SUM(w.remaining_qty_micros) FROM wms_valuation_and_landed_costs w WHERE w.tenant_id = ${ctx.tenantId} AND w.org_id = ${ctx.orgId} AND w.product_id = ${catProducts.id} AND w.record_kind = 'valuation_layer' AND w.deleted_at IS NULL), 0)`.as('stock_micros'),
        variantId: sql<string | null>`${catVariantsAndPresentations.id}`.as('variant_id'),
        variantSku: sql<string | null>`${catVariantsAndPresentations.sku}`.as('variant_sku'),
        variantBarcode: catVariantsAndPresentations.barcode,
        presentationName: catVariantsAndPresentations.presentationName,
        uomFactorMicros: catVariantsAndPresentations.uomFactorMicros,
        overridePriceMinor: catVariantsAndPresentations.overridePriceMinor,
        variantIsDefault: catVariantsAndPresentations.isDefault,
      })
      .from(catProducts)
      .leftJoin(catVariantsAndPresentations, and(
        eq(catVariantsAndPresentations.productId, catProducts.id),
        eq(catVariantsAndPresentations.tenantId, ctx.tenantId),
        eq(catVariantsAndPresentations.isActive, true),
        isNull(catVariantsAndPresentations.deletedAt),
      ))
      .where(and(eq(catProducts.tenantId, ctx.tenantId), eq(catProducts.isActive, true), isNull(catProducts.deletedAt), itemMatchFilter))
      .limit(10);

    const ratesQuery = ctx.db
      .select({
        rateId: catCurrenciesAndRates.id, fromCurrency: catCurrenciesAndRates.fromCurrency,
        toCurrency: catCurrenciesAndRates.toCurrency, rateMicros: catCurrenciesAndRates.rateMicros,
        source: catCurrenciesAndRates.source, effectiveAt: catCurrenciesAndRates.effectiveAt,
      })
      .from(catCurrenciesAndRates)
      .where(and(eq(catCurrenciesAndRates.tenantId, ctx.tenantId), eq(catCurrenciesAndRates.isActive, true), lte(catCurrenciesAndRates.effectiveAt, nowSec)))
      .orderBy(desc(catCurrenciesAndRates.effectiveAt))
      .limit(20);

    const [matchedRows, rateRows] = await ctx.db.batch([itemQuery, ratesQuery]);
    if (matchedRows.length === 0) throw new AppError('NOT_FOUND', 404, 'Product not found for SmartCheck kiosk');

    const picked = (code ? matchedRows.find((r) => r.variantBarcode === code || r.variantSku === code) : undefined)
      ?? matchedRows.find((r) => r.variantIsDefault) ?? matchedRows[0]!;
    const useVariantPricing = Boolean(picked.variantId) && Boolean(code) && (picked.variantBarcode === code || picked.variantSku === code);
    const unitPriceExclTaxMinor = useVariantPricing && picked.overridePriceMinor != null
      ? picked.overridePriceMinor
      : useVariantPricing && picked.uomFactorMicros != null
        ? multiplyMicros(picked.basePriceMinor, picked.uomFactorMicros)
        : picked.basePriceMinor;

    const desiredSecondary = input.secondaryCurrency?.toUpperCase()
      ?? ctx.profile.currency.operatingCurrencies.map((c) => c.toUpperCase()).find((c) => c !== picked.primaryCurrency)
      ?? null;

    let effectiveRateMicros: number | null = null;
    let rateSource: string | null = null;
    if (desiredSecondary) {
      if (desiredSecondary === picked.primaryCurrency) {
        effectiveRateMicros = MICROS_SCALE;
        rateSource = 'PARITY';
      } else {
        const direct = rateRows.find((r) => r.fromCurrency === picked.primaryCurrency && r.toCurrency === desiredSecondary);
        if (direct) {
          effectiveRateMicros = direct.rateMicros;
          rateSource = direct.source;
        } else {
          const inverse = rateRows.find((r) => r.fromCurrency === desiredSecondary && r.toCurrency === picked.primaryCurrency && r.rateMicros > 0);
          if (inverse) {
            effectiveRateMicros = Math.max(1, Math.round((MICROS_SCALE * MICROS_SCALE) / inverse.rateMicros));
            rateSource = `${inverse.source}_INVERSE`;
          }
        }
      }
    }

    const amounts = computeTaxInclusiveAmounts(unitPriceExclTaxMinor, input.qty, picked.taxRateBps, effectiveRateMicros);
    const branchQty = await resolveLiveBranchQty(ctx.branchDo, ctx.tenantId, ctx.orgId, picked.productId);
    const d1Qty = Math.max(0, Math.floor(Number(picked.stockMicros ?? 0) / MICROS_SCALE));
    const availableQty = branchQty ?? (d1Qty > 0 ? d1Qty : parseCustomStock(picked.customFields));
    const availability = availableQty <= 0 ? 'OUT_OF_STOCK' : availableQty <= 5 ? 'LOW_STOCK' : 'IN_STOCK';

    return {
      autoCloseSeconds: 10, productId: picked.productId, variantId: picked.variantId,
      sku: picked.variantSku ?? picked.productSku, gtin: picked.productGtin, barcode: picked.variantBarcode,
      name: picked.productName, presentationName: picked.presentationName ?? 'UNIDAD', qty: input.qty,
      primaryCurrency: picked.primaryCurrency, taxRateBps: picked.taxRateBps,
      unitPriceExclTaxMinor: amounts.unitPriceExclTaxMinor, unitTaxMinor: amounts.unitTaxMinor,
      unitPriceInclTaxMinor: amounts.unitPriceInclTaxMinor, lineTotalMinor: amounts.lineTotalMinor,
      secondaryCurrency: desiredSecondary, rateMicros: effectiveRateMicros, rateSource,
      secondaryUnitPriceInclTaxMinor: amounts.secondaryUnitPriceInclTaxMinor,
      secondaryLineTotalMinor: amounts.secondaryLineTotalMinor,
      availableQty, availability,
    };
  },
});
