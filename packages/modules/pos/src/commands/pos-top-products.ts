import { comOrderLines, comOrders, iamOrganizations, type ShacD1Database } from '@shac/db-d1';
import { defineCommand } from '@shac/kernel';
import { and, desc, eq, isNull, like, ne, notInArray, or, sql } from 'drizzle-orm';
import { z } from 'zod';

const topProductsInputSchema = z.object({
  sortBy: z.enum(['units', 'revenue']).default('units'),
  limit: z.coerce.number().int().min(1).max(50).default(10),
  orderKind: z.string().min(1).optional(),
});

const topProductRowSchema = z.object({
  productId: z.string(),
  sku: z.string(),
  name: z.string(),
  currency: z.string(),
  netQtyMicros: z.number().int().nonnegative(),
  netUnitsSold: z.number().nonnegative(),
  grossRevenueMinor: z.number().int(),
  grossRevenueFormatted: z.string(),
  ordersCount: z.number().int().nonnegative(),
});

const topProductsOutputSchema = z.object({
  items: z.array(topProductRowSchema),
});

function formatMinorAmount(minor: number, currency: string): string {
  const safe = Math.trunc(minor);
  const abs = Math.abs(safe);
  return `${currency} ${safe < 0 ? '-' : ''}${Math.trunc(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

function buildOrgSubtreeFilter(ctx: { tenantId: string; orgId: string; orgPath: string; db: ShacD1Database }) {
  const clean = ctx.orgPath.trim().replace(/\/+$/, '') || '/';
  const pathCond =
    clean === '/'
      ? or(eq(iamOrganizations.treePath, '/'), like(iamOrganizations.treePath, '/%'))
      : or(eq(iamOrganizations.treePath, clean), like(iamOrganizations.treePath, `${clean}/%`));
  const allowedOrgIds = ctx.db
    .select({ id: iamOrganizations.id })
    .from(iamOrganizations)
    .where(and(eq(iamOrganizations.tenantId, ctx.tenantId), isNull(iamOrganizations.deletedAt), pathCond));
  return or(eq(comOrders.orgId, ctx.orgId), sql`${comOrders.orgId} in (${allowedOrgIds})`)!;
}

/** Ranks top-selling catalog products by net units sold or gross revenue from non-quote, non-void orders in 1 D1 query. */
export const posTopProductsCommand = defineCommand<
  typeof topProductsInputSchema,
  z.infer<typeof topProductsOutputSchema>,
  ShacD1Database
>({
  id: 'pos.sales.top_products',
  moduleId: 'pos',
  method: 'GET',
  path: '/api/pos/sales/top-products',
  summary: 'Rank top-selling catalog products by net units sold or gross revenue in 1 D1 query',
  requiredPermission: 'pos.sales.read',
  mcp: {
    expose: true,
    readOnlyHint: true,
    description:
      'Rank top-selling catalog products by net units sold or gross revenue from completed/open sales orders (excluding quotes and cancelled/void orders)',
  },
  inputSchema: topProductsInputSchema,
  outputSchema: topProductsOutputSchema,
  async handler(ctx, input) {
    const netQtyMicrosExpr = sql<number>`coalesce(sum(${comOrderLines.qtyMicros} - ${comOrderLines.returnedQtyMicros}), 0)`;
    const grossRevenueExpr = sql<number>`coalesce(sum(${comOrderLines.lineTotalMinor}), 0)`;
    const ordersCountExpr = sql<number>`count(distinct ${comOrders.id})`;

    const conditions = [
      eq(comOrders.tenantId, ctx.tenantId),
      eq(comOrderLines.tenantId, ctx.tenantId),
      isNull(comOrders.deletedAt),
      isNull(comOrderLines.deletedAt),
      buildOrgSubtreeFilter(ctx),
      ne(comOrders.orderKind, 'quote'),
      notInArray(comOrders.status, ['cancelled', 'void', 'draft']),
    ];
    if (input.orderKind) conditions.push(eq(comOrders.orderKind, input.orderKind));

    const rows = await ctx.db
      .select({
        productId: comOrderLines.productId,
        sku: comOrderLines.sku,
        name: comOrderLines.name,
        currency: comOrders.currency,
        netQtyMicros: netQtyMicrosExpr,
        grossRevenueMinor: grossRevenueExpr,
        ordersCount: ordersCountExpr,
      })
      .from(comOrderLines)
      .innerJoin(comOrders, and(eq(comOrderLines.orderId, comOrders.id), eq(comOrderLines.tenantId, comOrders.tenantId)))
      .where(and(...conditions))
      .groupBy(comOrderLines.productId, comOrderLines.sku, comOrderLines.name, comOrders.currency)
      .having(sql`coalesce(sum(${comOrderLines.qtyMicros} - ${comOrderLines.returnedQtyMicros}), 0) > 0`)
      .orderBy(input.sortBy === 'revenue' ? desc(grossRevenueExpr) : desc(netQtyMicrosExpr), desc(grossRevenueExpr))
      .limit(input.limit);

    return {
      items: rows.map((r) => {
        const netQtyMicros = Math.max(0, Number(r.netQtyMicros ?? 0));
        const grossRevenueMinor = Number(r.grossRevenueMinor ?? 0);
        return {
          productId: r.productId,
          sku: r.sku,
          name: r.name,
          currency: r.currency,
          netQtyMicros,
          netUnitsSold: Math.trunc((netQtyMicros + 500) / 1000) / 1000,
          grossRevenueMinor,
          grossRevenueFormatted: formatMinorAmount(grossRevenueMinor, r.currency),
          ordersCount: Math.max(0, Number(r.ordersCount ?? 0)),
        };
      }),
    };
  },
});
