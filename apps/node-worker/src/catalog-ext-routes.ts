import { AppError, type ProfileLoader } from '@shac/kernel';
import { Hono } from 'hono';
import { z } from 'zod';
import { authenticateWorkerActor, type HonoEnv } from './command-registry.js';
import { authenticateAnyModule, createWmsVehiclesLocationsRoutes } from './wms-vehicles-locations-routes.js';

const CategorySchema = z.object({
  kind: z.enum(['product_category', 'dictionary', 'brand']).default('product_category'),
  code: z.string().min(1).max(48),
  name: z.string().min(1).max(120),
});

const VariantSchema = z.object({
  productId: z.string().min(1),
  sku: z.string().min(1).max(64),
  presentationName: z.string().min(1).max(80).default('UNIDAD'),
  barcode: z.string().max(64).optional(),
  overridePriceMinor: z.number().int().nonnegative().optional(),
});

const PromotionSchema = z.object({
  name: z.string().min(1).max(120),
  couponCode: z.string().min(2).max(40),
  discountBps: z.number().int().min(1).max(10_000).default(1000),
  maxUses: z.number().int().positive().default(100),
});

const QuoteSchema = z.object({
  partyId: z.string().optional(),
  totalMinor: z.number().int().positive(),
  currency: z.string().default('USD'),
  orderKind: z.enum(['quote', 'b2b_order']).default('quote'),
  channelId: z.string().max(48).optional(),
});

const OrderTransitionSchema = z.object({
  action: z.enum(['convert_to_b2b_order', 'mark_fulfilled', 'cancel']),
});

/** Mounts Categories, Variants, Promotions/Coupons, Quotes, and WMS Locations/Vehicles routes. */
export function createCatalogExtRoutes(profileLoader: ProfileLoader) {
  return new Hono<HonoEnv>()
    .get('/catalog/categories', async (c) => {
      const auth = await authenticateWorkerActor(c.env, c.req.raw.headers, profileLoader, 'catalog', 'catalog.products.read');
      const res = await c.env.DB.prepare(
        `SELECT id, kind, code, name, is_active, created_at FROM cat_categories_and_dictionaries
         WHERE tenant_id = ?1 AND deleted_at IS NULL ORDER BY sort_order ASC, created_at DESC LIMIT 100`,
      ).bind(auth.actor.tenantId).all<{ id: string; kind: string; code: string; name: string; is_active: number; created_at: number }>();
      return c.json({ items: (res.results ?? []).map((r) => ({ id: r.id, kind: r.kind, code: r.code, name: r.name, isActive: Boolean(r.is_active), createdAt: r.created_at })) });
    })
    .post('/catalog/categories', async (c) => {
      const auth = await authenticateWorkerActor(c.env, c.req.raw.headers, profileLoader, 'catalog', 'catalog.products.write');
      const parsed = CategorySchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) throw new AppError('VALIDATION_ERROR', 400, 'Invalid category', parsed.error.flatten());
      const d = parsed.data;
      const id = crypto.randomUUID();
      const nowSec = Math.floor(Date.now() / 1000);
      await c.env.DB.prepare(
        `INSERT INTO cat_categories_and_dictionaries (id, tenant_id, org_id, kind, code, name, is_active, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, 1, ?7, ?7)
         ON CONFLICT(tenant_id, kind, code) DO UPDATE SET name = excluded.name, updated_at = excluded.updated_at`,
      ).bind(id, auth.actor.tenantId, auth.actor.orgId, d.kind, d.code.trim(), d.name.trim(), nowSec).run();
      return c.json({ id, ...d }, 201);
    })
    .get('/catalog/variants', async (c) => {
      const auth = await authenticateWorkerActor(c.env, c.req.raw.headers, profileLoader, 'catalog', 'catalog.products.read');
      const res = await c.env.DB.prepare(
        `SELECT id, product_id, sku, barcode, presentation_name, override_price_minor, created_at
         FROM cat_variants_and_presentations WHERE tenant_id = ?1 AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 100`,
      ).bind(auth.actor.tenantId).all<{ id: string; product_id: string; sku: string; barcode: string | null; presentation_name: string; override_price_minor: number | null; created_at: number }>();
      return c.json({ items: (res.results ?? []).map((v) => ({ id: v.id, productId: v.product_id, sku: v.sku, barcode: v.barcode, presentationName: v.presentation_name, overridePriceMinor: v.override_price_minor, createdAt: v.created_at })) });
    })
    .post('/catalog/variants', async (c) => {
      const auth = await authenticateWorkerActor(c.env, c.req.raw.headers, profileLoader, 'catalog', 'catalog.products.write');
      const parsed = VariantSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) throw new AppError('VALIDATION_ERROR', 400, 'Invalid variant', parsed.error.flatten());
      const d = parsed.data;
      const id = crypto.randomUUID();
      const nowSec = Math.floor(Date.now() / 1000);
      await c.env.DB.prepare(
        `INSERT INTO cat_variants_and_presentations (id, tenant_id, org_id, product_id, sku, barcode, presentation_name, override_price_minor, is_active, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 1, ?9, ?9)`,
      ).bind(id, auth.actor.tenantId, auth.actor.orgId, d.productId, d.sku.trim(), d.barcode ?? null, d.presentationName.trim(), d.overridePriceMinor ?? null, nowSec).run();
      return c.json({ id, ...d }, 201);
    })
    .get('/catalog/promotions', async (c) => {
      const auth = await authenticateWorkerActor(c.env, c.req.raw.headers, profileLoader, 'catalog', 'catalog.products.read');
      const res = await c.env.DB.prepare(
        `SELECT id, name, coupon_code, benefits_json, max_uses, used_count, is_active, created_at
         FROM cat_promotions_and_coupons WHERE tenant_id = ?1 AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 100`,
      ).bind(auth.actor.tenantId).all<{ id: string; name: string; coupon_code: string | null; benefits_json: string; max_uses: number | null; used_count: number; is_active: number; created_at: number }>();
      return c.json({ items: (res.results ?? []).map((p) => ({ id: p.id, name: p.name, couponCode: p.coupon_code, benefitsJson: p.benefits_json, maxUses: p.max_uses, usedCount: p.used_count, isActive: Boolean(p.is_active), createdAt: p.created_at })) });
    })
    .post('/catalog/promotions', async (c) => {
      const auth = await authenticateWorkerActor(c.env, c.req.raw.headers, profileLoader, 'catalog', 'catalog.products.write');
      const parsed = PromotionSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) throw new AppError('VALIDATION_ERROR', 400, 'Invalid promotion', parsed.error.flatten());
      const d = parsed.data;
      const id = crypto.randomUUID();
      const nowSec = Math.floor(Date.now() / 1000);
      await c.env.DB.prepare(
        `INSERT INTO cat_promotions_and_coupons (id, tenant_id, org_id, name, coupon_code, benefits_json, max_uses, is_active, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 1, ?8, ?8)`,
      ).bind(id, auth.actor.tenantId, auth.actor.orgId, d.name.trim(), d.couponCode.trim().toUpperCase(), JSON.stringify({ discountBps: d.discountBps }), d.maxUses, nowSec).run();
      return c.json({ id, ...d }, 201);
    })
    .post('/pos/quotes', async (c) => {
      const auth = await authenticateAnyModule(
        c.env, c.req.raw.headers, profileLoader, ['pos', 'wms', 'catalog'], 'pos.sales.write',
      );
      const parsed = QuoteSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) throw new AppError('VALIDATION_ERROR', 400, 'Invalid quote', parsed.error.flatten());
      const d = parsed.data;
      const id = crypto.randomUUID();
      const nowSec = Math.floor(Date.now() / 1000);
      const isB2b = d.orderKind === 'b2b_order';
      const orderNo = `${isB2b ? 'ORD-B2B' : 'QT'}-${String(nowSec).slice(-4)}${id.slice(0, 2).toUpperCase()}`;
      const channelId = d.channelId ?? (isB2b ? 'wholesale_b2b' : null);
      await c.env.DB.prepare(
        `INSERT INTO com_orders (id, tenant_id, org_id, order_number, order_kind, channel_id, party_id, currency, subtotal_exempt_minor, grand_total_minor, status, fulfillment_status, payment_status, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9, 'confirmed', 'unfulfilled', 'unpaid', ?10, ?10)`,
      ).bind(id, auth.actor.tenantId, auth.actor.orgId, orderNo, d.orderKind, channelId, d.partyId ?? null, d.currency, d.totalMinor, nowSec).run();
      return c.json({ id, orderNumber: orderNo, orderKind: d.orderKind, grandTotalMinor: d.totalMinor, currency: d.currency }, 201);
    })
    .post('/pos/orders/:id/transition', async (c) => {
      const auth = await authenticateAnyModule(
        c.env, c.req.raw.headers, profileLoader, ['pos', 'wms', 'catalog'], 'pos.sales.write',
      );
      const orderId = c.req.param('id');
      const parsed = OrderTransitionSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) throw new AppError('VALIDATION_ERROR', 400, 'Invalid order transition', parsed.error.flatten());
      const existing = await c.env.DB.prepare(
        `SELECT id, order_number, order_kind, channel_id, status, fulfillment_status FROM com_orders
         WHERE tenant_id = ?1 AND id = ?2 AND deleted_at IS NULL LIMIT 1`,
      ).bind(auth.actor.tenantId, orderId).first<{
        id: string; order_number: string; order_kind: string; channel_id: string | null; status: string; fulfillment_status: string;
      }>();
      if (!existing) throw new AppError('ORDER_NOT_FOUND', 404, 'Order or quote not found');

      const nowSec = Math.floor(Date.now() / 1000);
      const act = parsed.data.action;
      let nextOrderNumber = existing.order_number;
      let nextKind = existing.order_kind;
      let nextChannel = existing.channel_id;
      let nextStatus = existing.status;
      let nextFulfillment = existing.fulfillment_status;

      if (act === 'convert_to_b2b_order') {
        nextKind = 'b2b_order';
        nextChannel = 'wholesale_b2b';
        nextOrderNumber = `ORD-B2B-${existing.id.slice(0, 6).toUpperCase()}`;
        nextStatus = 'confirmed';
        nextFulfillment = 'unfulfilled';
      } else if (act === 'mark_fulfilled') {
        nextStatus = 'fulfilled';
        nextFulfillment = 'fulfilled';
      } else if (act === 'cancel') {
        nextStatus = 'cancelled';
      }

      await c.env.DB.prepare(
        `UPDATE com_orders SET order_number = ?1, order_kind = ?2, channel_id = ?3, status = ?4, fulfillment_status = ?5, updated_at = ?6
         WHERE tenant_id = ?7 AND id = ?8`,
      ).bind(nextOrderNumber, nextKind, nextChannel, nextStatus, nextFulfillment, nowSec, auth.actor.tenantId, orderId).run();

      return c.json({ id: orderId, orderNumber: nextOrderNumber, orderKind: nextKind, channelId: nextChannel, status: nextStatus, fulfillmentStatus: nextFulfillment });
    })
    .get('/catalog/rates/latest', async (c) => {
      const auth = await authenticateWorkerActor(c.env, c.req.raw.headers, profileLoader, 'catalog', 'catalog.products.read');
      const fromCurrency = (c.req.query('from') ?? 'USD').trim().toUpperCase();
      const toCurrency = (c.req.query('to') ?? 'VES').trim().toUpperCase();
      const row = await c.env.DB.prepare(
        `SELECT id, from_currency, to_currency, rate_micros, source, effective_at FROM cat_currencies_and_rates
         WHERE tenant_id = ?1 AND from_currency = ?2 AND to_currency = ?3 AND is_active = 1
         ORDER BY effective_at DESC LIMIT 1`,
      ).bind(auth.actor.tenantId, fromCurrency, toCurrency).first<{
        id: string; from_currency: string; to_currency: string; rate_micros: number; source: string; effective_at: number;
      }>();
      return c.json({
        rate: row ? { id: row.id, fromCurrency: row.from_currency, toCurrency: row.to_currency, rateMicros: row.rate_micros, source: row.source, effectiveAt: row.effective_at } : null,
      });
    })
    .get('/catalog/labels/batches', async (c) => {
      const auth = await authenticateWorkerActor(c.env, c.req.raw.headers, profileLoader, 'catalog', 'catalog.products.read');
      const sinceSec = Math.floor(Date.now() / 1000) - 30 * 86_400;
      const [rowsRes, countRow] = await c.env.DB.batch([
        c.env.DB.prepare(
          `SELECT id, template_code, secondary_currency, rate_micros_snapshot, items_json, printed_by_user_id, printed_at
           FROM cat_label_print_batches WHERE tenant_id = ?1 ORDER BY printed_at DESC LIMIT 50`,
        ).bind(auth.actor.tenantId),
        c.env.DB.prepare(
          `SELECT COUNT(*) AS cnt FROM cat_label_print_batches WHERE tenant_id = ?1 AND printed_at >= ?2`,
        ).bind(auth.actor.tenantId, sinceSec),
      ]);
      const rows = (rowsRes?.results ?? []) as Array<{
        id: string; template_code: string; secondary_currency: string; rate_micros_snapshot: number; items_json: string; printed_by_user_id: string; printed_at: number;
      }>;
      const cntRaw = (countRow?.results?.[0] as { cnt?: number } | undefined)?.cnt;
      const count30d = typeof cntRaw === 'number' ? cntRaw : rows.filter((r) => r.printed_at >= sinceSec).length;
      return c.json({
        items: rows.map((r) => ({ id: r.id, templateCode: r.template_code, secondaryCurrency: r.secondary_currency, rateMicrosSnapshot: r.rate_micros_snapshot, itemsJson: r.items_json, printedByUserId: r.printed_by_user_id, printedAt: r.printed_at })),
        count30d,
      });
    })
    .route('/', createWmsVehiclesLocationsRoutes(profileLoader));
}
