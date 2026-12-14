import { AppError, type ProfileLoader } from '@shac/kernel';
import { Hono } from 'hono';
import { z } from 'zod';
import { authenticateWorkerActor, type HonoEnv } from './command-registry.js';

const CsvImportSchema = z.object({
  rows: z.array(
    z.object({
      sku: z.string().min(1).max(64),
      name: z.string().min(1).max(160),
      basePriceMinor: z.number().int().nonnegative(),
      primaryCurrency: z.string().length(3).default('USD'),
    }),
  ).min(1).max(50),
});

const CycleCountSchema = z.object({
  warehouseId: z.string().min(1),
  productId: z.string().min(1),
  measuredValue: z.number().int(),
  normMin: z.number().int().default(0),
  binCode: z.string().max(48).optional(),
  lotCode: z.string().max(64).optional(),
  expectedValue: z.number().int().nonnegative().optional(),
  varianceValueMinor: z.number().int().optional(),
  status: z.string().min(1).default('completed'),
});

const FleetDispatchSchema = z.object({
  vehicleCode: z.string().min(1).max(40),
  licensePlate: z.string().min(1).max(32),
  orderId: z.string().min(1).max(80),
  orderIds: z.array(z.string().min(1).max(80)).max(25).optional(),
  epodRecipientName: z.string().max(120).optional(),
  status: z.string().min(1).default('en_route'),
});

const QuickReturnSchema = z.object({
  orderNumber: z.string().min(1).max(80),
  reason: z.string().min(1).max(240),
  refundMinor: z.number().int().nonnegative(),
  currency: z.string().length(3).default('USD'),
});

function parseMetaJson(raw: string | null | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** Mounts CSV Bulk Import, Cycle Counts/Variance Approval, Multi-Order Fleet Dispatch, and POS Quick Returns. */
export function createWmsFleetLabelsRoutes(profileLoader: ProfileLoader) {
  return new Hono<HonoEnv>()
    .get('/wms/fleet-and-qc', async (c) => {
      const auth = await authenticateWorkerActor(c.env, c.req.raw.headers, profileLoader, 'wms', 'wms.inventory.read');
      const [ccRes, fleetRes, retRes] = await c.env.DB.batch([
        c.env.DB.prepare(
          `SELECT id, warehouse_id, product_id, lot_id, location_id, measured_value, norm_min, status, custom_fields, created_at
           FROM wms_qc_and_cycle_counts WHERE tenant_id = ?1 AND deleted_at IS NULL
           ORDER BY created_at DESC LIMIT 50`,
        ).bind(auth.actor.tenantId),
        c.env.DB.prepare(
          `SELECT id, vehicle_code, license_plate, order_id, epod_recipient_name, status, created_at
           FROM wms_fleet_and_deliveries WHERE tenant_id = ?1 AND deleted_at IS NULL
           ORDER BY created_at DESC LIMIT 50`,
        ).bind(auth.actor.tenantId),
        c.env.DB.prepare(
          `SELECT id, return_number, original_order_id, refund_currency, refund_amount_minor, physical_status, financial_status, created_at
           FROM com_returns_and_credit_memos WHERE tenant_id = ?1 AND deleted_at IS NULL
           ORDER BY created_at DESC LIMIT 50`,
        ).bind(auth.actor.tenantId),
      ]);
      const cycleCounts = ((ccRes?.results ?? []) as Array<Record<string, unknown>>).map((row) => {
        const cf = parseMetaJson(row.custom_fields as string | null);
        return {
          ...row,
          binCode: (cf.binCode as string | undefined) ?? (row.location_id as string | null) ?? null,
          lotCode: (cf.lotCode as string | undefined) ?? (row.lot_id as string | null) ?? null,
          expectedValue: typeof cf.expectedValue === 'number' ? cf.expectedValue : Number(row.norm_min ?? 0),
          varianceUnits: typeof cf.varianceUnits === 'number' ? cf.varianceUnits : 0,
          varianceValueMinor: typeof cf.varianceValueMinor === 'number' ? cf.varianceValueMinor : 0,
        };
      });
      return c.json({
        cycleCounts,
        fleetTrips: fleetRes?.results ?? [],
        quickReturns: retRes?.results ?? [],
      });
    })
    .post('/wms/catalog-csv-import', async (c) => {
      const auth = await authenticateWorkerActor(c.env, c.req.raw.headers, profileLoader, 'catalog', 'catalog.products.write');
      const parsed = CsvImportSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) throw new AppError('VALIDATION_ERROR', 400, 'Invalid CSV rows', parsed.error.flatten());
      const nowSec = Math.floor(Date.now() / 1000);
      const stmts = parsed.data.rows.map((row) =>
        c.env.DB.prepare(
          `INSERT INTO cat_products
            (id, tenant_id, org_id, sku, name, base_price_minor, standard_price_minor, primary_currency, is_active, created_at, updated_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6, ?7, 1, ?8, ?8)
           ON CONFLICT(tenant_id, sku) DO UPDATE SET
             name = excluded.name, base_price_minor = excluded.base_price_minor, updated_at = excluded.updated_at, deleted_at = NULL`,
        ).bind(crypto.randomUUID(), auth.actor.tenantId, auth.actor.orgId, row.sku.trim(), row.name.trim(), row.basePriceMinor, row.primaryCurrency, nowSec),
      );
      await c.env.DB.batch(stmts);
      return c.json({ ok: true, importedCount: parsed.data.rows.length }, 201);
    })
    .post('/wms/cycle-counts', async (c) => {
      const auth = await authenticateWorkerActor(c.env, c.req.raw.headers, profileLoader, 'wms', 'wms.inventory.write');
      const parsed = CycleCountSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) throw new AppError('VALIDATION_ERROR', 400, 'Invalid cycle count', parsed.error.flatten());
      const d = parsed.data;
      const id = crypto.randomUUID();
      const nowSec = Math.floor(Date.now() / 1000);
      const expectedValue = d.expectedValue ?? d.normMin;
      const varianceUnits = d.measuredValue - expectedValue;
      const varianceValueMinor = d.varianceValueMinor ?? 0;
      const customFields = JSON.stringify({
        binCode: d.binCode ?? null,
        lotCode: d.lotCode ?? null,
        expectedValue,
        varianceUnits,
        varianceValueMinor,
      });
      await c.env.DB.prepare(
        `INSERT INTO wms_qc_and_cycle_counts
          (id, tenant_id, org_id, record_kind, warehouse_id, location_id, product_id, lot_id, measured_value, norm_min, items_variance_json, status, inspector_user_id, custom_fields, created_at, updated_at)
         VALUES (?1, ?2, ?3, 'cycle_count', ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?14)`,
      ).bind(
        id, auth.actor.tenantId, auth.actor.orgId, d.warehouseId, d.binCode ?? null, d.productId, d.lotCode ?? null,
        d.measuredValue, expectedValue, JSON.stringify([{ productId: d.productId, varianceUnits, varianceValueMinor }]),
        d.status, auth.actor.id || 'usr_system', customFields, nowSec,
      ).run();
      return c.json({ id, ...d, expectedValue, varianceUnits, varianceValueMinor }, 201);
    })
    .post('/wms/cycle-counts/:id/approve', async (c) => {
      const auth = await authenticateWorkerActor(c.env, c.req.raw.headers, profileLoader, 'wms', 'wms.inventory.write');
      const id = c.req.param('id').trim();
      const nowSec = Math.floor(Date.now() / 1000);
      const res = await c.env.DB.prepare(
        `UPDATE wms_qc_and_cycle_counts SET status = 'adjusted', updated_at = ?1 WHERE id = ?2 AND tenant_id = ?3 AND deleted_at IS NULL`,
      ).bind(nowSec, id, auth.actor.tenantId).run();
      if ((res.meta?.changes ?? 0) === 0) throw new AppError('NOT_FOUND', 404, 'Cycle count not found');
      return c.json({ ok: true, id, status: 'adjusted' });
    })
    .post('/wms/fleet-dispatch', async (c) => {
      const auth = await authenticateWorkerActor(c.env, c.req.raw.headers, profileLoader, 'wms', 'wms.inventory.write');
      const parsed = FleetDispatchSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) throw new AppError('VALIDATION_ERROR', 400, 'Invalid fleet dispatch', parsed.error.flatten());
      const d = parsed.data;
      const id = crypto.randomUUID();
      const nowSec = Math.floor(Date.now() / 1000);
      const manifestOrderRef = d.orderIds && d.orderIds.length > 0 ? d.orderIds.join(', ') : d.orderId.trim();
      await c.env.DB.prepare(
        `INSERT INTO wms_fleet_and_deliveries
          (id, tenant_id, org_id, record_kind, vehicle_code, license_plate, order_id, epod_recipient_name, status, departed_at, created_at, updated_at)
         VALUES (?1, ?2, ?3, 'delivery_trip', ?4, ?5, ?6, ?7, ?8, ?9, ?9, ?9)`,
      ).bind(id, auth.actor.tenantId, auth.actor.orgId, d.vehicleCode.trim(), d.licensePlate.trim().toUpperCase(), manifestOrderRef, d.epodRecipientName ?? null, d.status, nowSec).run();
      return c.json({ id, ...d, orderId: manifestOrderRef }, 201);
    })
    .post('/pos/returns-quick', async (c) => {
      const auth = await authenticateWorkerActor(c.env, c.req.raw.headers, profileLoader, 'pos', 'pos.sales.write');
      const parsed = QuickReturnSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) throw new AppError('VALIDATION_ERROR', 400, 'Invalid quick return', parsed.error.flatten());
      const d = parsed.data;
      const id = crypto.randomUUID();
      const nowSec = Math.floor(Date.now() / 1000);
      const returnNo = `RET-${String(nowSec).slice(-6)}`;
      await c.env.DB.prepare(
        `INSERT INTO com_returns_and_credit_memos
          (id, tenant_id, org_id, return_number, original_order_id, return_type, physical_status, financial_status, items_json, refund_currency, refund_amount_minor, authorized_by_user_id, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, 'pos_quick', 'received', 'refunded', ?6, ?7, ?8, ?9, ?10, ?10)`,
      ).bind(id, auth.actor.tenantId, auth.actor.orgId, returnNo, d.orderNumber.trim(), JSON.stringify([{ reason: d.reason }]), d.currency, d.refundMinor, auth.actor.id || 'usr_system', nowSec).run();
      return c.json({ id, returnNumber: returnNo, ...d }, 201);
    });
}
