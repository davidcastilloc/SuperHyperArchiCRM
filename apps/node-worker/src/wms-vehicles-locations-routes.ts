import { createD1Client } from '@shac/db-d1';
import {
  AppError,
  authenticateRequest,
  type AuthenticatedActor,
  type ProfileLoader,
  type TenantMarketProfile,
} from '@shac/kernel';
import { Hono } from 'hono';
import { z } from 'zod';
import type { HonoEnv, WorkerEnv } from './command-registry.js';
import { CreateAsnSchema, insertAsn, listAsns, PatchAsnSchema, updateAsn } from './wms-asn-helpers.js';

const WmsLocationSchema = z.object({
  locationCode: z.string().min(1).max(48),
  name: z.string().min(1).max(120),
  locationKind: z
    .enum(['warehouse', 'zone', 'bin', 'dock', 'asn', 'internal', 'vendor', 'customer', 'quarantine'])
    .default('internal'),
  isColdChain: z.boolean().default(false),
  targetTempC: z.number().int().min(-40).max(40).nullable().optional(),
  capacityUnits: z.number().int().min(0).max(1_000_000).nullable().optional(),
});

const PatchWmsLocationSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  isActive: z.boolean().optional(),
  isColdChain: z.boolean().optional(),
  targetTempC: z.number().int().min(-40).max(40).nullable().optional(),
  capacityUnits: z.number().int().min(0).max(1_000_000).nullable().optional(),
});

const WmsVehicleSchema = z.object({
  vehicleCode: z.string().min(1).max(48),
  plateNumber: z.string().min(1).max(24),
  driverName: z.string().max(120).optional(),
  isColdChain: z.boolean().default(false),
  maxWeightGrams: z.number().int().positive().max(100_000_000).default(1_200_000),
  maxPallets: z.number().int().positive().max(100).default(4),
});

type WmsLocationRow = {
  id: string;
  warehouse_id: string | null;
  barcode: string | null;
  complete_name: string;
  location_kind: string;
  is_active: number;
  custom_fields: string | null;
  created_at: number;
};

type WmsVehicleRow = {
  id: string;
  vehicle_code: string | null;
  license_plate: string | null;
  is_refrigerated: number;
  max_weight_grams: number | null;
  max_pallets: number | null;
  epod_recipient_name: string | null;
  status: string;
  created_at: number;
};

function parseCustomFields(raw: string | null | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function formatLocationRow(l: WmsLocationRow) {
  const cf = parseCustomFields(l.custom_fields);
  return {
    id: l.id,
    warehouseId: l.warehouse_id ?? 'wh_main',
    code: l.barcode ?? l.id.slice(0, 8),
    name: l.complete_name,
    locationKind: l.location_kind,
    isActive: Boolean(l.is_active),
    isColdChain: cf.isColdChain === true,
    targetTempC: typeof cf.targetTempC === 'number' && Number.isInteger(cf.targetTempC) ? cf.targetTempC : null,
    capacityUnits: typeof cf.capacityUnits === 'number' && Number.isInteger(cf.capacityUnits) ? cf.capacityUnits : null,
    createdAt: l.created_at,
  };
}

export async function authenticateAnyModule(
  env: WorkerEnv, rawHeaders: Headers, profileLoader: ProfileLoader, allowedModules: readonly string[], requiredPermission: string,
): Promise<{ profile: TenantMarketProfile; actor: AuthenticatedActor }> {
  const profile = await profileLoader.load(env.CONFIG_KV);
  if (!allowedModules.some((m) => profile.activeModules.includes(m))) {
    throw new AppError('MODULE_NOT_ENABLED', 403, `None of modules [${allowedModules.join(', ')}] enabled in active market profile`);
  }
  const jwk = env.JWT_PUBLIC_KEY_JWK ? (JSON.parse(env.JWT_PUBLIC_KEY_JWK) as JsonWebKey) : { kty: 'OKP' };
  const actor = await authenticateRequest(rawHeaders, env.SESSION_KV, jwk);
  const perms = actor.perms;
  const parts = requiredPermission.split('.');
  const allowed = perms.includes('*') || perms.includes(requiredPermission)
    || parts.some((_, idx) => idx > 0 && perms.includes(`${parts.slice(0, idx).join('.')}.*`));
  if (!allowed) throw new AppError('FORBIDDEN', 403, `Missing required permission: ${requiredPermission}`);
  return { profile, actor };
}

export function createD1ContextFromAuth(env: WorkerEnv, profile: TenantMarketProfile, actor: AuthenticatedActor, requestId: string) {
  return { db: createD1Client(env.DB), tenantId: actor.tenantId, orgId: actor.orgId, orgPath: actor.orgPath, actor, profile, requestId, now: new Date() };
}

/** Mounts wms_locations, ASNs, and wms_fleet_and_deliveries (vehicles) endpoints. */
export function createWmsVehiclesLocationsRoutes(profileLoader: ProfileLoader) {
  return new Hono<HonoEnv>()
    .get('/wms/locations', async (c) => {
      const auth = await authenticateAnyModule(c.env, c.req.raw.headers, profileLoader, ['wms', 'catalog', 'pos'], 'wms.pickings.read');
      const res = await c.env.DB.prepare(
        `SELECT id, warehouse_id, barcode, complete_name, location_kind, is_active, custom_fields, created_at
         FROM wms_locations WHERE tenant_id = ?1 AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 100`,
      ).bind(auth.actor.tenantId).all<WmsLocationRow>();
      return c.json({ items: (res.results ?? []).map(formatLocationRow) });
    })
    .post('/wms/locations', async (c) => {
      const auth = await authenticateAnyModule(c.env, c.req.raw.headers, profileLoader, ['wms', 'catalog'], 'wms.pickings.write');
      const parsed = WmsLocationSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) throw new AppError('VALIDATION_ERROR', 400, 'Invalid WMS location', parsed.error.flatten());
      const d = parsed.data;
      const nowSec = Math.floor(Date.now() / 1000);
      const whRow = await c.env.DB.prepare(
        `SELECT id FROM wms_warehouses_and_zones WHERE tenant_id = ?1 AND org_id = ?2 AND deleted_at IS NULL LIMIT 1`,
      ).bind(auth.actor.tenantId, auth.actor.orgId).first<{ id: string }>();
      let warehouseId = whRow?.id;
      if (!warehouseId) {
        warehouseId = `wh_${crypto.randomUUID().slice(0, 8)}`;
        await c.env.DB.prepare(
          `INSERT INTO wms_warehouses_and_zones (id, tenant_id, org_id, code, name, is_primary, is_active, created_at, updated_at)
           VALUES (?1, ?2, ?3, 'WH-MAIN', 'Bodega Principal', 1, 1, ?4, ?4)`,
        ).bind(warehouseId, auth.actor.tenantId, auth.actor.orgId, nowSec).run();
      }
      const id = crypto.randomUUID();
      const customFields = JSON.stringify({
        isColdChain: d.isColdChain,
        ...(d.targetTempC !== undefined ? { targetTempC: d.targetTempC } : {}),
        ...(d.capacityUnits !== undefined ? { capacityUnits: d.capacityUnits } : {}),
      });
      await c.env.DB.prepare(
        `INSERT INTO wms_locations
          (id, tenant_id, org_id, warehouse_id, complete_name, barcode, location_kind, is_active, custom_fields, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 1, ?8, ?9, ?9)`,
      ).bind(id, auth.actor.tenantId, auth.actor.orgId, warehouseId, d.name.trim(), d.locationCode.trim(), d.locationKind, customFields, nowSec).run();
      return c.json({ id, warehouseId, ...d, targetTempC: d.targetTempC ?? null, capacityUnits: d.capacityUnits ?? null, isActive: true }, 201);
    })
    .patch('/wms/locations/:id', async (c) => {
      const auth = await authenticateAnyModule(c.env, c.req.raw.headers, profileLoader, ['wms', 'catalog'], 'wms.pickings.write');
      const parsed = PatchWmsLocationSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) throw new AppError('VALIDATION_ERROR', 400, 'Invalid WMS location update', parsed.error.flatten());
      const id = c.req.param('id');
      const existing = await c.env.DB.prepare(
        `SELECT id, warehouse_id, barcode, complete_name, location_kind, is_active, custom_fields, created_at
         FROM wms_locations WHERE id = ?1 AND tenant_id = ?2 AND deleted_at IS NULL LIMIT 1`,
      ).bind(id, auth.actor.tenantId).first<WmsLocationRow>();
      if (!existing) throw new AppError('LOCATION_NOT_FOUND', 404, `WMS location ${id} not found`);
      const d = parsed.data;
      const merged = parseCustomFields(existing.custom_fields);
      if (d.isColdChain !== undefined) merged.isColdChain = d.isColdChain;
      if (d.targetTempC !== undefined) merged.targetTempC = d.targetTempC;
      if (d.capacityUnits !== undefined) merged.capacityUnits = d.capacityUnits;
      const nextName = d.name ?? existing.complete_name;
      const nextIsActive = d.isActive !== undefined ? (d.isActive ? 1 : 0) : existing.is_active;
      const customFields = JSON.stringify(merged);
      const nowSec = Math.floor(Date.now() / 1000);
      await c.env.DB.prepare(
        `UPDATE wms_locations SET complete_name = ?1, is_active = ?2, custom_fields = ?3, version = version + 1, updated_at = ?4
         WHERE id = ?5 AND tenant_id = ?6 AND deleted_at IS NULL`,
      ).bind(nextName, nextIsActive, customFields, nowSec, id, auth.actor.tenantId).run();
      return c.json(formatLocationRow({ ...existing, complete_name: nextName, is_active: nextIsActive, custom_fields: customFields }));
    })
    .get('/wms/asns', async (c) => {
      const auth = await authenticateAnyModule(c.env, c.req.raw.headers, profileLoader, ['wms', 'catalog'], 'wms.pickings.read');
      return c.json({ items: await listAsns(c.env.DB, auth.actor.tenantId) });
    })
    .post('/wms/asns', async (c) => {
      const auth = await authenticateAnyModule(c.env, c.req.raw.headers, profileLoader, ['wms'], 'wms.pickings.write');
      const parsed = CreateAsnSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) throw new AppError('VALIDATION_ERROR', 400, 'Invalid ASN payload', parsed.error.flatten());
      return c.json(await insertAsn(c.env.DB, auth.actor.tenantId, auth.actor.orgId, parsed.data), 201);
    })
    .patch('/wms/asns/:id', async (c) => {
      const auth = await authenticateAnyModule(c.env, c.req.raw.headers, profileLoader, ['wms'], 'wms.pickings.write');
      const parsed = PatchAsnSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) throw new AppError('VALIDATION_ERROR', 400, 'Invalid ASN update', parsed.error.flatten());
      return c.json(await updateAsn(c.env.DB, auth.actor.tenantId, c.req.param('id'), parsed.data));
    })
    .get('/wms/vehicles', async (c) => {
      const auth = await authenticateAnyModule(c.env, c.req.raw.headers, profileLoader, ['wms', 'catalog'], 'wms.pickings.read');
      const res = await c.env.DB.prepare(
        `SELECT id, vehicle_code, license_plate, is_refrigerated, max_weight_grams, max_pallets, epod_recipient_name, status, created_at
         FROM wms_fleet_and_deliveries WHERE tenant_id = ?1 AND record_kind = 'vehicle' AND deleted_at IS NULL
         ORDER BY created_at DESC LIMIT 100`,
      ).bind(auth.actor.tenantId).all<WmsVehicleRow>();
      return c.json({
        items: (res.results ?? []).map((v) => ({
          id: v.id, vehicleCode: v.vehicle_code ?? v.id, plateNumber: v.license_plate ?? '',
          driverName: v.epod_recipient_name ?? '', isColdChain: Boolean(v.is_refrigerated),
          maxWeightGrams: v.max_weight_grams ?? 1_200_000, maxPallets: v.max_pallets ?? 4,
          status: v.status, createdAt: v.created_at,
        })),
      });
    })
    .post('/wms/vehicles', async (c) => {
      const auth = await authenticateAnyModule(c.env, c.req.raw.headers, profileLoader, ['wms'], 'wms.pickings.write');
      const parsed = WmsVehicleSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) throw new AppError('VALIDATION_ERROR', 400, 'Invalid vehicle payload', parsed.error.flatten());
      const d = parsed.data;
      const id = crypto.randomUUID();
      const nowSec = Math.floor(Date.now() / 1000);
      const vehicleCode = d.vehicleCode.trim().toUpperCase();
      const plateNumber = d.plateNumber.trim().toUpperCase();
      const driverName = d.driverName?.trim() ?? '';
      await c.env.DB.prepare(
        `INSERT INTO wms_fleet_and_deliveries
          (id, tenant_id, org_id, record_kind, vehicle_code, license_plate, is_refrigerated, max_weight_grams, max_pallets, epod_recipient_name, status, created_at, updated_at)
         VALUES (?1, ?2, ?3, 'vehicle', ?4, ?5, ?6, ?7, ?8, ?9, 'available', ?10, ?10)`,
      ).bind(id, auth.actor.tenantId, auth.actor.orgId, vehicleCode, plateNumber, d.isColdChain ? 1 : 0, d.maxWeightGrams, d.maxPallets, driverName || null, nowSec).run();
      return c.json({ id, vehicleCode, plateNumber, driverName, isColdChain: d.isColdChain, maxWeightGrams: d.maxWeightGrams, maxPallets: d.maxPallets, status: 'available' }, 201);
    });
}
