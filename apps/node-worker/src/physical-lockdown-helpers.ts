import { buildNextAuditChainInsert, createD1Client } from '@shac/db-d1';
import { z } from 'zod';

export const LockdownBodySchema = z.object({
  mode: z.enum(['ACTIVATE', 'RELEASE']).default('ACTIVATE'),
  reason: z.string().max(240).optional(),
});

export interface LockdownState {
  isLockdownActive: boolean;
  lockdownActivatedAt: number | null;
  lockdownActivatedBy: string | null;
  lockdownReason: string | null;
}

export async function readLockdownState(
  db: D1Database,
  tenantId: string,
  orgId: string,
): Promise<LockdownState> {
  const row = await db
    .prepare(
      `SELECT occurred_at, description, custom_fields FROM phy_tamper_alerts
       WHERE tenant_id = ?1 AND org_id = ?2 AND alert_kind = 'PERIMETER_LOCKDOWN' AND status = 'OPEN' AND deleted_at IS NULL
       ORDER BY occurred_at DESC LIMIT 1`,
    )
    .bind(tenantId, orgId)
    .first<{ occurred_at: number; description: string; custom_fields: string }>();
  if (!row) {
    return { isLockdownActive: false, lockdownActivatedAt: null, lockdownActivatedBy: null, lockdownReason: null };
  }
  let activatedBy: string | null = null;
  let reason: string | null = row.description || null;
  try {
    const meta = JSON.parse(row.custom_fields || '{}') as { activatedBy?: string; reason?: string };
    if (meta.activatedBy) activatedBy = meta.activatedBy;
    if (meta.reason) reason = meta.reason;
  } catch { /* ignore */ }
  return { isLockdownActive: true, lockdownActivatedAt: row.occurred_at, lockdownActivatedBy: activatedBy, lockdownReason: reason };
}

export async function executePerimeterLockdown(
  env: { DB: D1Database },
  actor: { id: string; tenantId: string; orgId: string; fullName?: string | null },
  mode: 'ACTIVATE' | 'RELEASE',
  reason?: string,
) {
  const nowSec = Math.floor(Date.now() / 1000);
  const cleanReason = reason?.trim() || null;
  const actorLabel = actor.fullName ?? actor.id;
  const current = await readLockdownState(env.DB, actor.tenantId, actor.orgId);

  if (mode === 'RELEASE' && !current.isLockdownActive) {
    return {
      ok: true, mode, isLockdownActive: false, lockedCount: 0, unlockedCount: 0, alreadyNormal: true,
      lockdownActivatedAt: null, lockdownActivatedBy: null, lockdownReason: null,
    };
  }

  const nextLockState = mode === 'ACTIVATE' ? 'LOCKED' : 'UNLOCKED';
  const prevFilter = mode === 'ACTIVATE' ? '' : `AND lock_state = 'LOCKED'`;
  const devRes = await env.DB.prepare(
    `UPDATE phy_devices_and_locks SET lock_state = ?1, updated_at = ?2 WHERE tenant_id = ?3 AND org_id = ?4 ${prevFilter} AND deleted_at IS NULL`,
  ).bind(nextLockState, nowSec, actor.tenantId, actor.orgId).run();
  const affectedCount = devRes.meta?.changes ?? 0;

  const alertId = crypto.randomUUID();
  const desc = mode === 'ACTIVATE'
    ? cleanReason ?? 'Lockdown perimetral activado manualmente'
    : cleanReason ?? 'Lockdown perimetral levantado — operación normal restaurada';
  const metaJson = JSON.stringify({ activatedBy: actorLabel, releasedBy: mode === 'RELEASE' ? actorLabel : null, reason: cleanReason, affectedCount });

  const d1Client = createD1Client(env.DB);
  const audit = await buildNextAuditChainInsert(d1Client, {
    orgId: actor.orgId, streamKey: 'physical_security', actorId: actor.id,
    action: mode === 'ACTIVATE' ? 'physical.lockdown.activate' : 'physical.lockdown.release',
    targetId: `site:${actor.orgId}`, occurredAtMs: nowSec * 1000,
    payload: { tenantId: actor.tenantId, mode, reason: cleanReason, affectedCount },
  });

  const stmts: D1PreparedStatement[] = [
    env.DB.prepare(
      `UPDATE phy_tamper_alerts SET status = 'RESOLVED', acknowledged_by_user_id = ?1, acknowledged_at = ?2, updated_at = ?2
       WHERE tenant_id = ?3 AND org_id = ?4 AND alert_kind = 'PERIMETER_LOCKDOWN' AND status = 'OPEN' AND deleted_at IS NULL`,
    ).bind(actor.id, nowSec, actor.tenantId, actor.orgId),
    env.DB.prepare(
      `INSERT INTO phy_tamper_alerts (id, tenant_id, org_id, device_id, alert_kind, severity, description, occurred_at, status, custom_fields, created_at, updated_at)
       VALUES (?1, ?2, ?3, 'PERIMETER-SITE', ?4, ?5, ?6, ?7, ?8, ?9, ?7, ?7)`,
    ).bind(
      alertId, actor.tenantId, actor.orgId,
      mode === 'ACTIVATE' ? 'PERIMETER_LOCKDOWN' : 'PERIMETER_LOCKDOWN_RELEASED',
      mode === 'ACTIVATE' ? 'HIGH' : 'LOW', desc, nowSec,
      mode === 'ACTIVATE' ? 'OPEN' : 'RESOLVED', metaJson,
    ),
  ];
  await env.DB.batch(stmts);
  if (audit) await d1Client.batch([audit.stmt]);

  return {
    ok: true, mode, isLockdownActive: mode === 'ACTIVATE',
    lockedCount: mode === 'ACTIVATE' ? affectedCount : 0,
    unlockedCount: mode === 'RELEASE' ? affectedCount : 0,
    lockdownActivatedAt: mode === 'ACTIVATE' ? nowSec : null,
    lockdownActivatedBy: mode === 'ACTIVATE' ? actorLabel : null,
    lockdownReason: mode === 'ACTIVATE' ? desc : null,
  };
}
