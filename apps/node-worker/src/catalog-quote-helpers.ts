import { z } from 'zod';
import { AppError } from '@shac/kernel';

export const CategorySchema = z.object({
  kind: z.enum(['product_category', 'dictionary', 'brand']).default('product_category'),
  code: z.string().min(1).max(48),
  name: z.string().min(1).max(120),
});

export const CategoryPatchSchema = z.object({
  kind: z.enum(['product_category', 'dictionary', 'brand']).optional(),
  code: z.string().min(1).max(48).optional(),
  name: z.string().min(1).max(120).optional(),
  isActive: z.boolean().optional(),
});

export const VariantSchema = z.object({
  productId: z.string().min(1),
  sku: z.string().min(1).max(64),
  presentationName: z.string().min(1).max(80).default('UNIDAD'),
  barcode: z.string().max(64).optional(),
  overridePriceMinor: z.number().int().nonnegative().optional(),
});

export const PromotionSchema = z.object({
  name: z.string().min(1).max(120),
  couponCode: z.string().min(2).max(40),
  discountType: z.enum(['percent', 'fixed']).default('percent'),
  discountBps: z.number().int().min(0).max(10_000).default(1000),
  discountFixedMinor: z.number().int().min(0).default(0),
  minPurchaseMinor: z.number().int().min(0).default(0),
  maxUses: z.number().int().positive().default(100),
  startsAt: z.number().int().nullable().optional(),
  endsAt: z.number().int().nullable().optional(),
  scopeKind: z.enum(['all', 'category', 'sku']).default('all'),
  scopeValue: z.string().max(80).optional(),
  isActive: z.boolean().default(true),
});

export const PromotionPatchSchema = PromotionSchema.partial();

const QuoteLineSchema = z.object({
  productId: z.string().max(128).optional(),
  sku: z.string().min(1).max(64),
  name: z.string().min(1).max(200),
  qty: z.number().int().positive().max(100_000),
  unitPriceMinor: z.number().int().nonnegative(),
  taxRateBps: z.number().int().min(0).max(10_000).default(0),
});

export const QuoteSchema = z.object({
  partyId: z.string().optional(),
  totalMinor: z.number().int().positive().optional(),
  currency: z.string().default('USD'),
  orderKind: z.enum(['quote', 'b2b_order']).default('quote'),
  channelId: z.string().max(48).optional(),
  lines: z.array(QuoteLineSchema).optional(),
  notes: z.string().max(1000).optional(),
  validUntil: z.string().max(40).optional(),
  paymentTerms: z.string().max(40).optional(),
});

export const OrderTransitionSchema = z.object({
  action: z.enum(['convert_to_b2b_order', 'mark_fulfilled', 'cancel']),
});

export function buildPromoJson(d: {
  discountType?: 'percent' | 'fixed';
  discountBps?: number;
  discountFixedMinor?: number;
  minPurchaseMinor?: number;
  scopeKind?: 'all' | 'category' | 'sku';
  scopeValue?: string;
}) {
  const discountType = d.discountType ?? ((d.discountFixedMinor ?? 0) > 0 ? 'fixed' : 'percent');
  const benefitsJson = JSON.stringify({
    discountType,
    discountBps: d.discountBps ?? 0,
    discountFixedMinor: d.discountFixedMinor ?? 0,
  });
  const rulesTreeJson = JSON.stringify({
    minPurchaseMinor: d.minPurchaseMinor ?? 0,
    scopeKind: d.scopeKind ?? 'all',
    ...(d.scopeValue?.trim() ? { scopeValue: d.scopeValue.trim() } : {}),
  });
  return { benefitsJson, rulesTreeJson };
}

/** Inserts multi-line quote or B2B order alongside com_order_lines in a single atomic D1 batch. */
export async function insertMultiLineOrder(
  db: D1Database,
  actor: { tenantId: string; orgId: string },
  d: z.infer<typeof QuoteSchema>,
) {
  const id = crypto.randomUUID();
  const nowSec = Math.floor(Date.now() / 1000);
  const isB2b = d.orderKind === 'b2b_order';
  const orderNo = `${isB2b ? 'ORD-B2B' : 'QT'}-${String(nowSec).slice(-4)}${id.slice(0, 2).toUpperCase()}`;
  const channelId = d.channelId ?? (isB2b ? 'wholesale_b2b' : null);

  const lines = d.lines ?? [];
  let subtotalExempt = 0;
  let subtotalGeneral = 0;
  let taxGeneral = 0;

  const lineInserts: D1PreparedStatement[] = [];
  if (lines.length > 0) {
    lines.forEach((line, idx) => {
      const lineSub = line.unitPriceMinor * line.qty;
      const lineTax = line.taxRateBps > 0 ? Math.round((lineSub * line.taxRateBps) / 10_000) : 0;
      if (line.taxRateBps > 0) {
        subtotalGeneral += lineSub;
        taxGeneral += lineTax;
      } else {
        subtotalExempt += lineSub;
      }
      lineInserts.push(
        db
          .prepare(
            `INSERT INTO com_order_lines
              (id, tenant_id, org_id, order_id, line_no, product_id, sku, name, qty_micros, unit_price_minor, base_price_minor, tax_rate_bps, tax_minor, line_total_minor, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?10, ?11, ?12, ?13, ?14, ?14)`,
          )
          .bind(
            crypto.randomUUID(),
            actor.tenantId,
            actor.orgId,
            id,
            idx + 1,
            line.productId?.trim() || 'manual',
            line.sku.trim(),
            line.name.trim(),
            line.qty * 1_000_000,
            line.unitPriceMinor,
            line.taxRateBps,
            lineTax,
            lineSub + lineTax,
            nowSec,
          ),
      );
    });
  } else {
    subtotalExempt = d.totalMinor ?? 0;
  }

  const grandTotal = lines.length > 0 ? subtotalExempt + subtotalGeneral + taxGeneral : (d.totalMinor ?? 0);
  if (grandTotal <= 0) {
    throw new AppError('VALIDATION_ERROR', 400, 'Order total must be greater than zero');
  }
  const customFields = JSON.stringify({
    ...(d.notes?.trim() ? { notes: d.notes.trim() } : {}),
    ...(d.validUntil?.trim() ? { validUntil: d.validUntil.trim() } : {}),
    ...(d.paymentTerms?.trim() ? { paymentTerms: d.paymentTerms.trim() } : {}),
  });

  await db.batch([
    db
      .prepare(
        `INSERT INTO com_orders
          (id, tenant_id, org_id, order_number, order_kind, channel_id, party_id, currency, subtotal_exempt_minor, subtotal_general_minor, tax_general_minor, grand_total_minor, status, fulfillment_status, payment_status, custom_fields, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, 'confirmed', 'unfulfilled', 'unpaid', ?13, ?14, ?14)`,
      )
      .bind(
        id,
        actor.tenantId,
        actor.orgId,
        orderNo,
        d.orderKind,
        channelId,
        d.partyId ?? null,
        d.currency,
        subtotalExempt,
        subtotalGeneral,
        taxGeneral,
        grandTotal,
        customFields,
        nowSec,
      ),
    ...lineInserts,
  ]);

  return { id, orderNumber: orderNo, orderKind: d.orderKind, grandTotalMinor: grandTotal, currency: d.currency, lineCount: lineInserts.length };
}
