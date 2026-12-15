import { AppError, type ProfileLoader } from '@shac/kernel';
import { Hono } from 'hono';
import { z } from 'zod';
import { authenticateWorkerActor, type HonoEnv } from './command-registry.js';
import { executePerimeterLockdown, LockdownBodySchema, readLockdownState } from './physical-lockdown-helpers.js';

const UpsertDeviceSchema = z.object({
  deviceCode: z.string().min(1).max(64),
  name: z.string().min(1).max(120),
  deviceKind: z.enum(['SMART_DOOR_LOCK', 'IP_CAMERA', 'LPR_GATE', 'SMART_LOCKER', 'LAN_SENSOR']).default('SMART_DOOR_LOCK'),
  lockState: z.enum(['LOCKED', 'UNLOCKED']).default('LOCKED'),
  batteryPct: z.number().int().min(0).max(100).optional(),
  ipHost: z.string().max(120).optional(),
  port: z.number().int().positive().max(65535).optional(),
  rtspUrl: z.string().max(260).optional(),
  zone: z.string().max(80).optional(),
});

const GateEventSchema = z.object({
  passId: z.string().min(1).optional(),
  direction: z.enum(['ENTRY', 'EXIT']),
  holderName: z.string().max(120).optional(),
  licensePlate: z.string().max(32).optional(),
  driverId: z.string().max(64).optional(),
  contractorCompany: z.string().max(120).optional(),
  containerSeal: z.string().max(80).optional(),
  cargoManifest: z.string().max(160).optional(),
  hourlyRateMinor: z.number().int().nonnegative().default(200),
  graceMinutes: z.number().int().min(0).max(240).default(0),
});

const LprListSchema = z.object({
  gateCode: z.string().min(1).max(64).default('GATE-MAIN-01'),
  listKind: z.enum(['allowList', 'blockList']),
  action: z.enum(['ADD', 'REMOVE']),
  plate: z.string().min(2).max(24),
  note: z.string().max(120).optional(),
});

const LockerActionSchema = z.object({
  bankCode: z.string().min(1).max(24).default('BLK-A'),
  compartmentCode: z.string().min(1).max(24),
  compartmentSize: z.enum(['SMALL', 'MEDIUM', 'LARGE']).default('MEDIUM'),
  recipientName: z.string().max(120).optional(),
  carrierName: z.string().max(80).optional(),
  trackingNumber: z.string().max(80).optional(),
  pickupPin: z.string().max(16).optional(),
});

const IncidentSchema = z.object({
  deviceId: z.string().max(64).default('GARITA-01'),
  severity: z.enum(['LOW', 'MEDIUM', 'HIGH']).default('MEDIUM'),
  description: z.string().min(1).max(400),
});

export function computeParkingDwellAndFee(
  entryAtSec: number,
  exitAtSec: number,
  hourlyRateMinor: number,
  graceMinutes: number = 15,
): { dwellMinutes: number; dwellFormatted: string; parkingFeeMinor: number } {
  const dwellMinutes = Math.max(0, Math.round((exitAtSec - entryAtSec) / 60));
  const hh = String(Math.floor(dwellMinutes / 60)).padStart(2, '0');
  const mm = String(dwellMinutes % 60).padStart(2, '0');
  if (graceMinutes > 0 && dwellMinutes <= graceMinutes) {
    return { dwellMinutes, dwellFormatted: `${hh}:${mm}`, parkingFeeMinor: 0 };
  }
  const billableHours = Math.max(1, Math.ceil(Math.max(0, dwellMinutes - graceMinutes) / 60));
  return { dwellMinutes, dwellFormatted: `${hh}:${mm}`, parkingFeeMinor: billableHours * hourlyRateMinor };
}

function parseMeta(raw: string | null | undefined): Record<string, unknown> {
  try { return JSON.parse(raw || '{}') as Record<string, unknown>; } catch { return {}; }
}

/** Mounts Helios Physical Security Console: Devices/Locks, Gate Entry/Exit+Cargo, LPR Lists, Smart Lockers, Shift Log & Condo Bridge. */
export function createPhysicalHeliosRoutes(profileLoader: ProfileLoader) {
  return new Hono<HonoEnv>()
    .get('/physical/overview', async (c) => {
      const auth = await authenticateWorkerActor(c.env, c.req.raw.headers, profileLoader, 'physical', 'physical.passes.read');
      const tid = auth.actor.tenantId;
      const [devRes, passRes, lprRes, lockerRes, clipRes, tamperRes, gateRes, resvRes, condoRes] = await c.env.DB.batch([
        c.env.DB.prepare(`SELECT id, device_code, name, device_kind, battery_pct, lock_state, watchdog_status, custom_fields, last_heartbeat_at FROM phy_devices_and_locks WHERE tenant_id = ?1 AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT 40`).bind(tid),
        c.env.DB.prepare(`SELECT id, pass_kind, holder_name, license_plate, status, valid_from, valid_until, custom_fields FROM phy_access_passes WHERE tenant_id = ?1 AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 40`).bind(tid),
        c.env.DB.prepare(`SELECT id, gate_id, license_plate, confidence_bps, decision, occurred_at FROM phy_lpr_plate_events WHERE tenant_id = ?1 AND deleted_at IS NULL ORDER BY occurred_at DESC LIMIT 40`).bind(tid),
        c.env.DB.prepare(`SELECT id, bank_code, compartment_code, compartment_size, door_state, occupancy_status, custom_fields FROM phy_smart_lockers WHERE tenant_id = ?1 AND deleted_at IS NULL ORDER BY bank_code, compartment_code LIMIT 40`).bind(tid),
        c.env.DB.prepare(`SELECT id, camera_device_id, clip_kind, r2_key, sha256_hash, duration_sec, recorded_at, status FROM phy_media_clips WHERE tenant_id = ?1 AND deleted_at IS NULL ORDER BY recorded_at DESC LIMIT 24`).bind(tid),
        c.env.DB.prepare(`SELECT id, device_id, alert_kind, severity, description, status, occurred_at FROM phy_tamper_alerts WHERE tenant_id = ?1 AND deleted_at IS NULL ORDER BY occurred_at DESC LIMIT 40`).bind(tid),
        c.env.DB.prepare(`SELECT id, gate_code, name, custom_fields FROM phy_lpr_gates WHERE tenant_id = ?1 AND deleted_at IS NULL LIMIT 20`).bind(tid),
        c.env.DB.prepare(`SELECT id, locker_id, carrier_name, tracking_number, status, custom_fields FROM phy_locker_reservations WHERE tenant_id = ?1 AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 40`).bind(tid),
        c.env.DB.prepare(`SELECT id, item_kind, unit_id, title, body_or_details_json, status, created_at FROM condo_community_hub WHERE tenant_id = ?1 AND item_kind IN ('visitor_pass', 'package_delivery') AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 40`).bind(tid),
      ]);
      const lprGates = ((gateRes?.results ?? []) as Array<Record<string, unknown>>).map((g) => ({ ...g, meta: parseMeta(g.custom_fields as string) }));
      const lockdownState = await readLockdownState(c.env.DB, tid, auth.actor.orgId);
      const condoItems = (condoRes?.results ?? []) as Array<Record<string, unknown>>;
      return c.json({
        devices: devRes?.results ?? [],
        passes: ((passRes?.results ?? []) as Array<Record<string, unknown>>).map((p) => ({ ...p, meta: parseMeta(p.custom_fields as string) })),
        lprEvents: lprRes?.results ?? [],
        lprGates,
        lockers: lockerRes?.results ?? [],
        lockerReservations: ((resvRes?.results ?? []) as Array<Record<string, unknown>>).map((r) => ({ ...r, meta: parseMeta(r.custom_fields as string) })),
        clips: clipRes?.results ?? [],
        tamperAlerts: tamperRes?.results ?? [],
        condoPasses: condoItems.filter((i) => i.item_kind === 'visitor_pass'),
        condoPackages: condoItems.filter((i) => i.item_kind === 'package_delivery'),
        lockdownState,
      });
    })
    .post('/physical/devices/upsert-or-toggle', async (c) => {
      const auth = await authenticateWorkerActor(c.env, c.req.raw.headers, profileLoader, 'physical', 'physical.passes.write');
      const parsed = UpsertDeviceSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) throw new AppError('VALIDATION_ERROR', 400, 'Invalid device input', parsed.error.flatten());
      const d = parsed.data;
      const id = crypto.randomUUID();
      const nowSec = Math.floor(Date.now() / 1000);
      const deviceCode = d.deviceCode.trim().toUpperCase();
      const deviceName = d.name.trim();
      const devMeta = JSON.stringify({ ipHost: d.ipHost ?? '', port: d.port ?? null, rtspUrl: d.rtspUrl ?? '', zone: d.zone ?? '' });
      const statements = [
        c.env.DB.prepare(
          `INSERT INTO phy_devices_and_locks
            (id, tenant_id, org_id, device_code, name, device_kind, battery_pct, lock_state, last_heartbeat_at, watchdog_status, is_active, custom_fields, created_at, updated_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, COALESCE(?7, 100), ?8, ?9, 'ONLINE', 1, ?10, ?9, ?9)
           ON CONFLICT(tenant_id, device_code) DO UPDATE SET
             lock_state = excluded.lock_state, battery_pct = COALESCE(?7, phy_devices_and_locks.battery_pct, 100),
             custom_fields = CASE WHEN ?10 != '{}' THEN ?10 ELSE phy_devices_and_locks.custom_fields END,
             last_heartbeat_at = excluded.last_heartbeat_at, updated_at = excluded.updated_at`,
        ).bind(id, auth.actor.tenantId, auth.actor.orgId, deviceCode, deviceName, d.deviceKind, d.batteryPct ?? null, d.lockState, nowSec, devMeta),
      ];
      if (d.deviceKind === 'LPR_GATE') {
        statements.push(
          c.env.DB.prepare(
            `INSERT INTO phy_lpr_gates (id, tenant_id, org_id, gate_code, name, lane_direction, whitelist_mode, notify_channel, is_active, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, 'ENTRY', 'STRICT', 'whatsapp', 1, ?6, ?6)
             ON CONFLICT(tenant_id, gate_code) DO UPDATE SET name = excluded.name, is_active = 1, updated_at = excluded.updated_at`,
          ).bind(id, auth.actor.tenantId, auth.actor.orgId, deviceCode, deviceName, nowSec),
        );
      }
      await c.env.DB.batch(statements);
      return c.json({ ok: true, id, ...d }, 201);
    })
    .post('/physical/devices/lockdown', async (c) => {
      const auth = await authenticateWorkerActor(c.env, c.req.raw.headers, profileLoader, 'physical', 'physical.passes.write');
      const parsed = LockdownBodySchema.safeParse(await c.req.json().catch(() => ({})));
      if (!parsed.success) throw new AppError('VALIDATION_ERROR', 400, 'Invalid lockdown payload', parsed.error.flatten());
      const res = await executePerimeterLockdown(c.env, auth.actor, parsed.data.mode, parsed.data.reason);
      return c.json(res, 200);
    })
    .post('/physical/gate-events', async (c) => {
      const auth = await authenticateWorkerActor(c.env, c.req.raw.headers, profileLoader, 'physical', 'physical.passes.write');
      const parsed = GateEventSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) throw new AppError('VALIDATION_ERROR', 400, 'Invalid gate event', parsed.error.flatten());
      const d = parsed.data;
      const nowSec = Math.floor(Date.now() / 1000);
      const cleanPlate = d.licensePlate?.trim().toUpperCase() || null;
      let targetPassId = d.passId ?? null;
      if (!targetPassId && d.direction === 'EXIT' && cleanPlate) {
        const openHit = await c.env.DB.prepare(
          `SELECT id FROM phy_access_passes WHERE tenant_id = ?1 AND status != 'EXITED' AND deleted_at IS NULL AND UPPER(license_plate) = ?2 ORDER BY created_at DESC LIMIT 1`,
        ).bind(auth.actor.tenantId, cleanPlate).first<{ id: string }>();
        targetPassId = openHit?.id ?? null;
      }
      if (targetPassId) {
        const existing = await c.env.DB.prepare(`SELECT custom_fields, created_at FROM phy_access_passes WHERE id = ?1 AND tenant_id = ?2`).bind(targetPassId, auth.actor.tenantId).first<{ custom_fields: string; created_at: number }>();
        const prev = parseMeta(existing?.custom_fields);
        const entryAt = (prev.entryAt as number | undefined) ?? existing?.created_at ?? nowSec;
        const feeCalc = d.direction === 'EXIT'
          ? computeParkingDwellAndFee(entryAt, nowSec, d.hourlyRateMinor, d.graceMinutes)
          : { dwellMinutes: 0, dwellFormatted: '00:00', parkingFeeMinor: 0 };
        const nextMeta = JSON.stringify({
          ...prev, direction: d.direction, entryAt,
          ...(d.direction === 'EXIT' ? { exitAt: nowSec, ...feeCalc, hourlyRateMinor: d.hourlyRateMinor, graceMinutes: d.graceMinutes } : {}),
        });
        await c.env.DB.prepare(`UPDATE phy_access_passes SET custom_fields = ?1, status = ?2, updated_at = ?3 WHERE id = ?4 AND tenant_id = ?5`)
          .bind(nextMeta, d.direction === 'EXIT' ? 'EXITED' : 'ACTIVE', nowSec, targetPassId, auth.actor.tenantId).run();
        return c.json({ ok: true, passId: targetPassId, direction: d.direction, entryAt, exitAt: d.direction === 'EXIT' ? nowSec : undefined, ...feeCalc, hourlyRateMinor: d.hourlyRateMinor, graceMinutes: d.graceMinutes }, 200);
      }
      const id = crypto.randomUUID();
      const secret = id.slice(0, 8).toUpperCase();
      const meta = JSON.stringify({
        direction: d.direction, entryAt: nowSec, driverId: d.driverId ?? '',
        contractorCompany: d.contractorCompany ?? '', containerSeal: d.containerSeal ?? '', cargoManifest: d.cargoManifest ?? '',
      });
      await c.env.DB.prepare(
        `INSERT INTO phy_access_passes (id, tenant_id, org_id, pass_kind, holder_name, license_plate, pin_or_qr_hash, valid_from, valid_until, status, custom_fields, created_at, updated_at)
         VALUES (?1, ?2, ?3, 'GATE_LOG', ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?7, ?7)`,
      ).bind(id, auth.actor.tenantId, auth.actor.orgId, d.holderName?.trim() || 'Vehículo Garita', d.licensePlate?.trim().toUpperCase() || null, secret, nowSec, nowSec + 86400, d.direction === 'EXIT' ? 'EXITED' : 'ACTIVE', meta).run();
      return c.json({ ok: true, id, secret, direction: d.direction }, 201);
    })
    .post('/physical/lpr/lists', async (c) => {
      const auth = await authenticateWorkerActor(c.env, c.req.raw.headers, profileLoader, 'physical', 'physical.passes.write');
      const parsed = LprListSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) throw new AppError('VALIDATION_ERROR', 400, 'Invalid LPR list input', parsed.error.flatten());
      const d = parsed.data;
      const nowSec = Math.floor(Date.now() / 1000);
      const plate = d.plate.trim().toUpperCase();
      const row = await c.env.DB.prepare(`SELECT id, custom_fields FROM phy_lpr_gates WHERE tenant_id = ?1 AND gate_code = ?2`).bind(auth.actor.tenantId, d.gateCode).first<{ id: string; custom_fields: string }>();
      const meta = parseMeta(row?.custom_fields);
      const current = Array.isArray(meta[d.listKind]) ? (meta[d.listKind] as Array<{ plate: string; note?: string }>) : [];
      const nextList = d.action === 'ADD' ? [...current.filter((x) => x.plate !== plate), { plate, ...(d.note ? { note: d.note } : {}) }] : current.filter((x) => x.plate !== plate);
      const nextMeta = JSON.stringify({ ...meta, [d.listKind]: nextList });
      if (row) {
        await c.env.DB.prepare(`UPDATE phy_lpr_gates SET custom_fields = ?1, updated_at = ?2 WHERE id = ?3`).bind(nextMeta, nowSec, row.id).run();
      } else {
        await c.env.DB.prepare(`INSERT INTO phy_lpr_gates (id, tenant_id, org_id, gate_code, name, custom_fields, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, 'Portón LPR Principal', ?5, ?6, ?6)`)
          .bind(crypto.randomUUID(), auth.actor.tenantId, auth.actor.orgId, d.gateCode, nextMeta, nowSec).run();
      }
      return c.json({ ok: true, gateCode: d.gateCode, listKind: d.listKind, items: nextList }, 200);
    })
    .post('/physical/lockers', async (c) => {
      const auth = await authenticateWorkerActor(c.env, c.req.raw.headers, profileLoader, 'physical', 'physical.passes.write');
      const parsed = LockerActionSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) throw new AppError('VALIDATION_ERROR', 400, 'Invalid locker payload', parsed.error.flatten());
      const d = parsed.data;
      const nowSec = Math.floor(Date.now() / 1000);
      const bank = d.bankCode.trim().toUpperCase();
      const comp = d.compartmentCode.trim().toUpperCase();
      const occ = d.recipientName || d.trackingNumber ? 'OCCUPIED' : 'AVAILABLE';
      const lockerId = crypto.randomUUID();
      await c.env.DB.prepare(
        `INSERT INTO phy_smart_lockers (id, tenant_id, org_id, bank_code, compartment_code, compartment_size, occupancy_status, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8)
         ON CONFLICT(tenant_id, bank_code, compartment_code) DO UPDATE SET occupancy_status = excluded.occupancy_status, updated_at = excluded.updated_at`,
      ).bind(lockerId, auth.actor.tenantId, auth.actor.orgId, bank, comp, d.compartmentSize, occ, nowSec).run();
      const pin = d.pickupPin?.trim() || String(nowSec).slice(-6);
      if (occ === 'OCCUPIED') {
        await c.env.DB.prepare(
          `INSERT INTO phy_locker_reservations (id, tenant_id, org_id, locker_id, carrier_name, tracking_number, pickup_qr_or_pin_hash, reserved_from, expires_at, status, custom_fields, created_at, updated_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 'RESERVED', ?10, ?8, ?8)`,
        ).bind(crypto.randomUUID(), auth.actor.tenantId, auth.actor.orgId, `${bank}-${comp}`, d.carrierName ?? 'Courier', d.trackingNumber ?? '', pin, nowSec, nowSec + 172800, JSON.stringify({ recipientName: d.recipientName ?? '', pickupPin: pin })).run();
      }
      return c.json({ ok: true, locker: `${bank}-${comp}`, occupancyStatus: occ, pickupPin: pin }, 201);
    })
    .post('/physical/incidents', async (c) => {
      const auth = await authenticateWorkerActor(c.env, c.req.raw.headers, profileLoader, 'physical', 'physical.passes.write');
      const parsed = IncidentSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) throw new AppError('VALIDATION_ERROR', 400, 'Invalid incident input', parsed.error.flatten());
      const d = parsed.data;
      const id = crypto.randomUUID();
      const nowSec = Math.floor(Date.now() / 1000);
      await c.env.DB.prepare(
        `INSERT INTO phy_tamper_alerts (id, tenant_id, org_id, device_id, alert_kind, severity, description, occurred_at, status, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, 'SHIFT_INCIDENT', ?5, ?6, ?7, 'OPEN', ?7, ?7)`,
      ).bind(id, auth.actor.tenantId, auth.actor.orgId, d.deviceId, d.severity, d.description.trim(), nowSec).run();
      return c.json({ ok: true, id, alertKind: 'SHIFT_INCIDENT' }, 201);
    });
}
