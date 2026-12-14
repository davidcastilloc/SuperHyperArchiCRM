import { AppError } from '@shac/kernel';
import { z } from 'zod';
import type { WorkerEnv } from './command-registry.js';

type WorkerDb = WorkerEnv['DB'];

export const AsnItemSchema = z.object({
  sku: z.string().min(1).max(64),
  name: z.string().min(1).max(160).default('SKU'),
  expectedQty: z.number().int().nonnegative(),
  receivedQty: z.number().int().nonnegative().default(0),
});

export const CreateAsnSchema = z.object({
  asnCode: z.string().min(1).max(48),
  supplierName: z.string().min(1).max(140),
  blOrAwb: z.string().min(1).max(80),
  etaDate: z.string().max(32).optional(),
  asnStatus: z.enum(['in_transit', 'arrived', 'received']).default('in_transit'),
  expectedItems: z.array(AsnItemSchema).default([]),
});

export const PatchAsnSchema = z.object({
  asnStatus: z.enum(['in_transit', 'arrived', 'received']).optional(),
  etaDate: z.string().max(32).optional(),
  blOrAwb: z.string().min(1).max(80).optional(),
  expectedItems: z.array(AsnItemSchema).optional(),
});

interface AsnRow {
  id: string;
  warehouse_id: string | null;
  barcode: string | null;
  complete_name: string;
  custom_fields: string | null;
  created_at: number;
}

function parseJsonObj(raw: string | null | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function formatAsnRow(r: AsnRow) {
  const cf = parseJsonObj(r.custom_fields);
  const items = Array.isArray(cf.expectedItems) ? cf.expectedItems : [];
  return {
    id: r.id,
    asnCode: r.barcode ?? r.id.slice(0, 8),
    supplierName: typeof cf.supplierName === 'string' ? cf.supplierName : r.complete_name,
    blOrAwb: typeof cf.blOrAwb === 'string' ? cf.blOrAwb : '—',
    etaDate: typeof cf.etaDate === 'string' ? cf.etaDate : '',
    asnStatus: cf.asnStatus === 'arrived' || cf.asnStatus === 'received' ? cf.asnStatus : 'in_transit',
    expectedItems: items,
    createdAt: r.created_at,
  };
}

export async function listAsns(db: WorkerDb, tenantId: string) {
  const res = await db.prepare(
    `SELECT id, warehouse_id, barcode, complete_name, custom_fields, created_at
     FROM wms_locations WHERE tenant_id = ?1 AND location_kind = 'asn' AND deleted_at IS NULL
     ORDER BY created_at DESC LIMIT 100`,
  ).bind(tenantId).all<AsnRow>();
  return (res.results ?? []).map(formatAsnRow);
}

export async function insertAsn(db: WorkerDb, tenantId: string, orgId: string, d: z.infer<typeof CreateAsnSchema>) {
  const nowSec = Math.floor(Date.now() / 1000);
  const whRow = await db.prepare(
    `SELECT id FROM wms_warehouses_and_zones WHERE tenant_id = ?1 AND org_id = ?2 AND deleted_at IS NULL LIMIT 1`,
  ).bind(tenantId, orgId).first<{ id: string }>();
  let warehouseId = whRow?.id;
  if (!warehouseId) {
    warehouseId = `wh_${crypto.randomUUID().slice(0, 8)}`;
    await db.prepare(
      `INSERT INTO wms_warehouses_and_zones (id, tenant_id, org_id, code, name, is_primary, is_active, created_at, updated_at)
       VALUES (?1, ?2, ?3, 'WH-MAIN', 'Bodega Principal', 1, 1, ?4, ?4)`,
    ).bind(warehouseId, tenantId, orgId, nowSec).run();
  }
  const id = crypto.randomUUID();
  const customFields = JSON.stringify({
    supplierName: d.supplierName.trim(),
    blOrAwb: d.blOrAwb.trim(),
    etaDate: d.etaDate?.trim() ?? '',
    asnStatus: d.asnStatus,
    expectedItems: d.expectedItems,
  });
  await db.prepare(
    `INSERT INTO wms_locations
      (id, tenant_id, org_id, warehouse_id, complete_name, barcode, location_kind, is_active, custom_fields, created_at, updated_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'asn', 1, ?7, ?8, ?8)`,
  ).bind(id, tenantId, orgId, warehouseId, `${d.supplierName.trim()} (${d.blOrAwb.trim()})`, d.asnCode.trim().toUpperCase(), customFields, nowSec).run();
  return formatAsnRow({
    id, warehouse_id: warehouseId, barcode: d.asnCode.trim().toUpperCase(),
    complete_name: `${d.supplierName.trim()} (${d.blOrAwb.trim()})`, custom_fields: customFields, created_at: nowSec,
  });
}

export async function updateAsn(db: WorkerDb, tenantId: string, id: string, d: z.infer<typeof PatchAsnSchema>) {
  const ex = await db.prepare(
    `SELECT id, warehouse_id, barcode, complete_name, custom_fields, created_at
     FROM wms_locations WHERE id = ?1 AND tenant_id = ?2 AND location_kind = 'asn' AND deleted_at IS NULL LIMIT 1`,
  ).bind(id, tenantId).first<AsnRow>();
  if (!ex) throw new AppError('ASN_NOT_FOUND', 404, `ASN ${id} not found`);
  const merged = parseJsonObj(ex.custom_fields);
  if (d.asnStatus !== undefined) merged.asnStatus = d.asnStatus;
  if (d.etaDate !== undefined) merged.etaDate = d.etaDate;
  if (d.blOrAwb !== undefined) merged.blOrAwb = d.blOrAwb;
  if (d.expectedItems !== undefined) merged.expectedItems = d.expectedItems;
  const cfJson = JSON.stringify(merged);
  const nowSec = Math.floor(Date.now() / 1000);
  await db.prepare(
    `UPDATE wms_locations SET custom_fields = ?1, version = version + 1, updated_at = ?2 WHERE id = ?3 AND tenant_id = ?4`,
  ).bind(cfJson, nowSec, id, tenantId).run();
  return formatAsnRow({ ...ex, custom_fields: cfJson });
}
