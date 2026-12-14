import { AppError, type ProfileLoader } from '@shac/kernel';
import { Hono } from 'hono';
import {
  buildPromoJson,
  CategoryPatchSchema,
  CategorySchema,
  insertMultiLineOrder,
  OrderTransitionSchema,
  PromotionPatchSchema,
  PromotionSchema,
  QuoteSchema,
  VariantSchema,
} from './catalog-quote-helpers.js';
import { authenticateWorkerActor, type HonoEnv } from './command-registry.js';
import { authenticateAnyModule, createWmsVehiclesLocationsRoutes } from './wms-vehicles-locations-routes.js';

/** Mounts Categories, Variants, Promotions/Coupons, Quotes, Order Lines, and WMS Locations/Vehicles routes. */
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
         ON CONFLICT(tenant_id, kind, code) DO UPDATE SET name = excluded.name, deleted_at = NULL, is_active = 1, updated_at = excluded.updated_at`,
      ).bind(id, auth.actor.tenantId, auth.actor.orgId, d.kind, d.code.trim(), d.name.trim(), nowSec).run();
      return c.json({ id, ...d }, 201);
    })
    .patch('/catalog/categories/:id', async (c) => {
      const auth = await authenticateWorkerActor(c.env, c.req.raw.headers, profileLoader, 'catalog', 'catalog.products.write');
      const id = c.req.param('id').trim();
      const parsed = CategoryPatchSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) throw new AppError('VALIDATION_ERROR', 400, 'Invalid category patch', parsed.error.flatten());
      const existing = await c.env.DB.prepare(
        `SELECT id, kind, code, name, is_active FROM cat_categories_and_dictionaries WHERE id = ?1 AND tenant_id = ?2 AND deleted_at IS NULL LIMIT 1`,
      ).bind(id, auth.actor.tenantId).first<{ id: string; kind: string; code: string; name: string; is_active: number }>();
      if (!existing) throw new AppError('NOT_FOUND', 404, 'Category not found');
      const d = parsed.data;
      const nowSec = Math.floor(Date.now() / 1000);
      const nextKind = d.kind ?? existing.kind;
      const nextCode = d.code?.trim() ?? existing.code;
      const nextName = d.name?.trim() ?? existing.name;
      const nextActive = d.isActive !== undefined ? (d.isActive ? 1 : 0) : existing.is_active;
      await c.env.DB.prepare(
        `UPDATE cat_categories_and_dictionaries SET kind = ?1, code = ?2, name = ?3, is_active = ?4, updated_at = ?5 WHERE id = ?6 AND tenant_id = ?7`,
      ).bind(nextKind, nextCode, nextName, nextActive, nowSec, id, auth.actor.tenantId).run();
      return c.json({ ok: true, id, kind: nextKind, code: nextCode, name: nextName, isActive: Boolean(nextActive) });
    })
    .delete('/catalog/categories/:id', async (c) => {
      const auth = await authenticateWorkerActor(c.env, c.req.raw.headers, profileLoader, 'catalog', 'catalog.products.write');
      const id = c.req.param('id').trim();
      const nowSec = Math.floor(Date.now() / 1000);
      const res = await c.env.DB.prepare(
        `UPDATE cat_categories_and_dictionaries SET deleted_at = ?1, updated_at = ?1 WHERE id = ?2 AND tenant_id = ?3 AND deleted_at IS NULL`,
      ).bind(nowSec, id, auth.actor.tenantId).run();
      if ((res.meta?.changes ?? 0) === 0) throw new AppError('NOT_FOUND', 404, 'Category not found');
      return c.json({ ok: true, id });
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
        `SELECT id, name, coupon_code, benefits_json, rules_tree_json, max_uses, used_count, starts_at, ends_at, is_active, created_at
         FROM cat_promotions_and_coupons WHERE tenant_id = ?1 AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 100`,
      ).bind(auth.actor.tenantId).all<{ id: string; name: string; coupon_code: string | null; benefits_json: string; rules_tree_json: string; max_uses: number | null; used_count: number; starts_at: number | null; ends_at: number | null; is_active: number; created_at: number }>();
      return c.json({
        items: (res.results ?? []).map((p) => ({
          id: p.id, name: p.name, couponCode: p.coupon_code, benefitsJson: p.benefits_json,
          rulesTreeJson: p.rules_tree_json, maxUses: p.max_uses, usedCount: p.used_count,
          startsAt: p.starts_at, endsAt: p.ends_at, isActive: Boolean(p.is_active), createdAt: p.created_at,
        })),
      });
    })
    .post('/catalog/promotions', async (c) => {
      const auth = await authenticateWorkerActor(c.env, c.req.raw.headers, profileLoader, 'catalog', 'catalog.products.write');
      const parsed = PromotionSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) throw new AppError('VALIDATION_ERROR', 400, 'Invalid promotion', parsed.error.flatten());
      const d = parsed.data;
      const id = crypto.randomUUID();
      const nowSec = Math.floor(Date.now() / 1000);
      const { benefitsJson, rulesTreeJson } = buildPromoJson(d);
      await c.env.DB.prepare(
        `INSERT INTO cat_promotions_and_coupons (id, tenant_id, org_id, name, coupon_code, benefits_json, rules_tree_json, max_uses, starts_at, ends_at, is_active, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?12)`,
      ).bind(id, auth.actor.tenantId, auth.actor.orgId, d.name.trim(), d.couponCode.trim().toUpperCase(), benefitsJson, rulesTreeJson, d.maxUses, d.startsAt ?? null, d.endsAt ?? null, d.isActive ? 1 : 0, nowSec).run();
      return c.json({ id, ...d }, 201);
    })
    .patch('/catalog/promotions/:id', async (c) => {
      const auth = await authenticateWorkerActor(c.env, c.req.raw.headers, profileLoader, 'catalog', 'catalog.products.write');
      const id = c.req.param('id').trim();
      const parsed = PromotionPatchSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) throw new AppError('VALIDATION_ERROR', 400, 'Invalid promotion patch', parsed.error.flatten());
      const ex = await c.env.DB.prepare(
        `SELECT id, name, coupon_code, benefits_json, rules_tree_json, max_uses, starts_at, ends_at, is_active FROM cat_promotions_and_coupons WHERE id = ?1 AND tenant_id = ?2 AND deleted_at IS NULL LIMIT 1`,
      ).bind(id, auth.actor.tenantId).first<{ id: string; name: string; coupon_code: string | null; benefits_json: string; rules_tree_json: string; max_uses: number | null; starts_at: number | null; ends_at: number | null; is_active: number }>();
      if (!ex) throw new AppError('NOT_FOUND', 404, 'Promotion not found');
      const d = parsed.data;
      const oldBen = JSON.parse(ex.benefits_json || '{}') as Record<string, unknown>;
      const oldRul = JSON.parse(ex.rules_tree_json || '{}') as Record<string, unknown>;
      const { benefitsJson, rulesTreeJson } = buildPromoJson({
        discountType: d.discountType ?? (oldBen.discountType as 'percent' | 'fixed' | undefined),
        discountBps: d.discountBps ?? (typeof oldBen.discountBps === 'number' ? oldBen.discountBps : 1000),
        discountFixedMinor: d.discountFixedMinor ?? (typeof oldBen.discountFixedMinor === 'number' ? oldBen.discountFixedMinor : 0),
        minPurchaseMinor: d.minPurchaseMinor ?? (typeof oldRul.minPurchaseMinor === 'number' ? oldRul.minPurchaseMinor : 0),
        scopeKind: d.scopeKind ?? (oldRul.scopeKind as 'all' | 'category' | 'sku' | undefined),
        scopeValue: d.scopeValue ?? (typeof oldRul.scopeValue === 'string' ? oldRul.scopeValue : undefined),
      });
      const nowSec = Math.floor(Date.now() / 1000);
      const nextActive = d.isActive !== undefined ? (d.isActive ? 1 : 0) : ex.is_active;
      await c.env.DB.prepare(
        `UPDATE cat_promotions_and_coupons SET name = ?1, coupon_code = ?2, benefits_json = ?3, rules_tree_json = ?4, max_uses = ?5, starts_at = ?6, ends_at = ?7, is_active = ?8, updated_at = ?9 WHERE id = ?10 AND tenant_id = ?11`,
      ).bind(d.name?.trim() ?? ex.name, d.couponCode?.trim().toUpperCase() ?? ex.coupon_code, benefitsJson, rulesTreeJson, d.maxUses ?? ex.max_uses, d.startsAt !== undefined ? d.startsAt : ex.starts_at, d.endsAt !== undefined ? d.endsAt : ex.ends_at, nextActive, nowSec, id, auth.actor.tenantId).run();
      return c.json({ ok: true, id, isActive: Boolean(nextActive) });
    })
    .delete('/catalog/promotions/:id', async (c) => {
      const auth = await authenticateWorkerActor(c.env, c.req.raw.headers, profileLoader, 'catalog', 'catalog.products.write');
      const id = c.req.param('id').trim();
      const nowSec = Math.floor(Date.now() / 1000);
      const res = await c.env.DB.prepare(
        `UPDATE cat_promotions_and_coupons SET deleted_at = ?1, updated_at = ?1 WHERE id = ?2 AND tenant_id = ?3 AND deleted_at IS NULL`,
      ).bind(nowSec, id, auth.actor.tenantId).run();
      if ((res.meta?.changes ?? 0) === 0) throw new AppError('NOT_FOUND', 404, 'Promotion not found');
      return c.json({ ok: true, id });
    })
    .post('/pos/quotes', async (c) => {
      const auth = await authenticateAnyModule(c.env, c.req.raw.headers, profileLoader, ['pos', 'wms', 'catalog'], 'pos.sales.write');
      const parsed = QuoteSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) throw new AppError('VALIDATION_ERROR', 400, 'Invalid quote', parsed.error.flatten());
      const created = await insertMultiLineOrder(c.env.DB, { tenantId: auth.actor.tenantId, orgId: auth.actor.orgId }, parsed.data);
      return c.json(created, 201);
    })
    .get('/pos/orders/:id/lines', async (c) => {
      const auth = await authenticateAnyModule(c.env, c.req.raw.headers, profileLoader, ['pos', 'wms', 'catalog'], 'pos.sales.read');
      const orderId = c.req.param('id').trim();
      const [ordRow, linesRes] = await c.env.DB.batch([
        c.env.DB.prepare(`SELECT id, custom_fields FROM com_orders WHERE tenant_id = ?1 AND id = ?2 AND deleted_at IS NULL LIMIT 1`).bind(auth.actor.tenantId, orderId),
        c.env.DB.prepare(
          `SELECT id, product_id, sku, name, qty_micros, unit_price_minor, tax_rate_bps, tax_minor, line_total_minor
           FROM com_order_lines WHERE tenant_id = ?1 AND order_id = ?2 AND deleted_at IS NULL ORDER BY line_no ASC LIMIT 100`,
        ).bind(auth.actor.tenantId, orderId),
      ]);
      const ord = ordRow?.results?.[0] as { id: string; custom_fields?: string } | undefined;
      if (!ord) throw new AppError('ORDER_NOT_FOUND', 404, 'Order or quote not found');
      let meta: Record<string, unknown> = {};
      try { meta = JSON.parse(ord.custom_fields || '{}') as Record<string, unknown>; } catch { meta = {}; }
      const rawLines = (linesRes?.results ?? []) as Array<{ id: string; product_id: string; sku: string; name: string; qty_micros: number; unit_price_minor: number; tax_rate_bps: number; tax_minor: number; line_total_minor: number }>;
      return c.json({
        orderId,
        meta,
        lines: rawLines.map((l) => ({
          id: l.id, productId: l.product_id, sku: l.sku, name: l.name,
          qty: Math.max(1, Math.round(l.qty_micros / 1_000_000)),
          unitPriceMinor: l.unit_price_minor, taxRateBps: l.tax_rate_bps,
          taxMinor: l.tax_minor, lineTotalMinor: l.line_total_minor,
        })),
      });
    })
    .post('/pos/orders/:id/transition', async (c) => {
      const auth = await authenticateAnyModule(c.env, c.req.raw.headers, profileLoader, ['pos', 'wms', 'catalog'], 'pos.sales.write');
      const orderId = c.req.param('id');
      const parsed = OrderTransitionSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) throw new AppError('VALIDATION_ERROR', 400, 'Invalid order transition', parsed.error.flatten());
      const existing = await c.env.DB.prepare(
        `SELECT id, order_number, order_kind, channel_id, status, fulfillment_status FROM com_orders WHERE tenant_id = ?1 AND id = ?2 AND deleted_at IS NULL LIMIT 1`,
      ).bind(auth.actor.tenantId, orderId).first<{ id: string; order_number: string; order_kind: string; channel_id: string | null; status: string; fulfillment_status: string }>();
      if (!existing) throw new AppError('ORDER_NOT_FOUND', 404, 'Order or quote not found');
      const nowSec = Math.floor(Date.now() / 1000);
      const act = parsed.data.action;
      let nextOrderNumber = existing.order_number;
      let nextKind = existing.order_kind;
      let nextChannel = existing.channel_id;
      let nextStatus = existing.status;
      let nextFulfillment = existing.fulfillment_status;
      if (act === 'convert_to_b2b_order') {
        nextKind = 'b2b_order'; nextChannel = 'wholesale_b2b';
        nextOrderNumber = `ORD-B2B-${existing.id.slice(0, 6).toUpperCase()}`;
        nextStatus = 'confirmed'; nextFulfillment = 'unfulfilled';
      } else if (act === 'mark_fulfilled') {
        nextStatus = 'fulfilled'; nextFulfillment = 'fulfilled';
      } else if (act === 'cancel') {
        nextStatus = 'cancelled';
      }
      await c.env.DB.prepare(
        `UPDATE com_orders SET order_number = ?1, order_kind = ?2, channel_id = ?3, status = ?4, fulfillment_status = ?5, updated_at = ?6 WHERE tenant_id = ?7 AND id = ?8`,
      ).bind(nextOrderNumber, nextKind, nextChannel, nextStatus, nextFulfillment, nowSec, auth.actor.tenantId, orderId).run();
      return c.json({ id: orderId, orderNumber: nextOrderNumber, orderKind: nextKind, channelId: nextChannel, status: nextStatus, fulfillmentStatus: nextFulfillment });
    })
    .get('/catalog/rates/latest', async (c) => {
      const auth = await authenticateWorkerActor(c.env, c.req.raw.headers, profileLoader, 'catalog', 'catalog.products.read');
      const fromCurrency = (c.req.query('from') ?? 'USD').trim().toUpperCase();
      const toCurrency = (c.req.query('to') ?? 'VES').trim().toUpperCase();
      const row = await c.env.DB.prepare(
        `SELECT id, from_currency, to_currency, rate_micros, source, effective_at FROM cat_currencies_and_rates
         WHERE tenant_id = ?1 AND from_currency = ?2 AND to_currency = ?3 AND is_active = 1 ORDER BY effective_at DESC LIMIT 1`,
      ).bind(auth.actor.tenantId, fromCurrency, toCurrency).first<{ id: string; from_currency: string; to_currency: string; rate_micros: number; source: string; effective_at: number }>();
      return c.json({ rate: row ? { id: row.id, fromCurrency: row.from_currency, toCurrency: row.to_currency, rateMicros: row.rate_micros, source: row.source, effectiveAt: row.effective_at } : null });
    })
    .get('/catalog/labels/batches', async (c) => {
      const auth = await authenticateWorkerActor(c.env, c.req.raw.headers, profileLoader, 'catalog', 'catalog.products.read');
      const sinceSec = Math.floor(Date.now() / 1000) - 30 * 86_400;
      const [rowsRes, countRow] = await c.env.DB.batch([
        c.env.DB.prepare(`SELECT id, template_code, secondary_currency, rate_micros_snapshot, items_json, printed_by_user_id, printed_at FROM cat_label_print_batches WHERE tenant_id = ?1 ORDER BY printed_at DESC LIMIT 50`).bind(auth.actor.tenantId),
        c.env.DB.prepare(`SELECT COUNT(*) AS cnt FROM cat_label_print_batches WHERE tenant_id = ?1 AND printed_at >= ?2`).bind(auth.actor.tenantId, sinceSec),
      ]);
      const rows = (rowsRes?.results ?? []) as Array<{ id: string; template_code: string; secondary_currency: string; rate_micros_snapshot: number; items_json: string; printed_by_user_id: string; printed_at: number }>;
      const cntRaw = (countRow?.results?.[0] as { cnt?: number } | undefined)?.cnt;
      return c.json({
        items: rows.map((r) => ({ id: r.id, templateCode: r.template_code, secondaryCurrency: r.secondary_currency, rateMicrosSnapshot: r.rate_micros_snapshot, itemsJson: r.items_json, printedByUserId: r.printed_by_user_id, printedAt: r.printed_at })),
        count30d: typeof cntRaw === 'number' ? cntRaw : rows.filter((r) => r.printed_at >= sinceSec).length,
      });
    })
    .route('/', createWmsVehiclesLocationsRoutes(profileLoader));
}
