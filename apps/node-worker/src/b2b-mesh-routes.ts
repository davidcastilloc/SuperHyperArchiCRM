import {
  consolidatePendingRestocks,
  evaluateReorderTrigger,
  normalizeGtin,
  type PendingRestockItem,
} from '@shac/federation-sdk';
import { AppError, type ProfileLoader } from '@shac/kernel';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { authenticateWorkerActor, type HonoEnv } from './command-registry.js';

const EnqueueSchema = z.object({
  supplierDid: z.string().trim().min(3).max(120),
  gtin: z.string().trim().min(2).max(64),
  localSku: z.string().trim().max(80).optional(),
  productName: z.string().trim().max(160).optional(),
  requestedQty: z.number().int().positive().max(100_000),
  availableQty: z.number().int().nonnegative(),
  reorderPoint: z.number().int().nonnegative(),
  urgent: z.boolean().default(false),
  consolidateLowStockHours: z.number().int().min(0).max(168).optional(),
});

const DispatchSchema = z.object({
  supplierDid: z.string().trim().min(3).max(120),
  gtin: z.string().trim().min(2).max(64),
  unitPriceMinor: z.number().int().nonnegative().default(1_000),
});

interface SyncJobRow {
  id: string;
  provider_or_url: string;
  record_kind: string;
  field_mapping_json: string;
  status: string;
  created_at: number;
}

interface StoredBufferPayload {
  gtin?: string;
  localSku?: string;
  productName?: string;
  requestedQty?: number;
  availableQty?: number;
  reorderPoint?: number;
  urgent?: boolean;
  windowHours?: number;
  queuedAtMs?: number;
  action?: string;
}

function isDigitGtin(raw: string): boolean {
  const clean = raw.replace(/[\s-]+/g, '');
  return /^\d+$/.test(clean) && (clean.length === 8 || clean.length === 12 || clean.length === 13 || clean.length === 14);
}

function canonicalKey(raw: string): string {
  return isDigitGtin(raw) ? normalizeGtin(raw) : raw.trim().toUpperCase();
}

async function authB2b(c: Context<HonoEnv>, profileLoader: ProfileLoader, mode: 'read' | 'write') {
  try {
    return await authenticateWorkerActor(
      c.env,
      c.req.raw.headers,
      profileLoader,
      'wms',
      mode === 'read' ? 'wms.pickings.read' : 'wms.pickings.write',
    );
  } catch (err) {
    if (err instanceof AppError && err.code === 'FORBIDDEN') {
      return authenticateWorkerActor(
        c.env,
        c.req.raw.headers,
        profileLoader,
        'iam',
        mode === 'read' ? 'iam.orgs.read' : 'iam.orgs.write',
      );
    }
    throw err;
  }
}

/** Mounts /api/federation/b2b/state, buffer-enqueue & buffer-dispatch without extra SQL tables. */
export function createB2bMeshRoutes(profileLoader: ProfileLoader) {
  return new Hono<HonoEnv>()
    .get('/b2b/state', async (c) => {
      const { actor, profile } = await authB2b(c, profileLoader, 'read');
      const [jobsRes, asnRes, connCountRow] = await c.env.DB.batch([
        c.env.DB.prepare(
          `SELECT id, provider_or_url, record_kind, field_mapping_json, status, created_at
           FROM int_webhooks_and_sync_jobs
           WHERE tenant_id = ?1 AND record_kind = 'b2b_buffer_item' AND deleted_at IS NULL
             AND status IN ('BUFFERED', 'URGENT')
           ORDER BY created_at DESC LIMIT 100`,
        ).bind(actor.tenantId),
        c.env.DB.prepare(
          `SELECT id, picking_number, status, custom_fields, created_at
           FROM wms_pickings
           WHERE tenant_id = ?1 AND operation_kind = 'asn_receipt' AND deleted_at IS NULL
           ORDER BY created_at DESC LIMIT 20`,
        ).bind(actor.tenantId),
        c.env.DB.prepare(
          `SELECT COUNT(*) AS cnt FROM int_webhooks_and_sync_jobs
           WHERE tenant_id = ?1 AND record_kind != 'b2b_buffer_item' AND deleted_at IS NULL AND status = 'ACTIVE'`,
        ).bind(actor.tenantId),
      ]);

      const rawJobs = (jobsRes?.results ?? []) as SyncJobRow[];
      const digitItems: PendingRestockItem[] = [];
      const fallbackMeta = new Map<string, { urgent: boolean; windowHours: number; productName?: string }>();
      let urgentCount = 0;

      const pendingItems = rawJobs.map((row) => {
        let p: StoredBufferPayload = {};
        try {
          p = JSON.parse(row.field_mapping_json || '{}') as StoredBufferPayload;
        } catch {
          p = {};
        }
        const gtin = p.gtin ?? '00000000';
        const requestedQty = typeof p.requestedQty === 'number' && p.requestedQty > 0 ? p.requestedQty : 1;
        const queuedAtMs = typeof p.queuedAtMs === 'number' ? p.queuedAtMs : row.created_at * 1000;
        const urgent = row.status === 'URGENT' || Boolean(p.urgent);
        if (urgent) urgentCount += 1;
        const key = `${row.provider_or_url}::${canonicalKey(gtin)}`;
        const prev = fallbackMeta.get(key);
        fallbackMeta.set(key, {
          urgent: Boolean(prev?.urgent || urgent),
          windowHours: p.windowHours ?? profile.federation.consolidateLowStockHours,
          productName: p.productName ?? prev?.productName,
        });
        if (isDigitGtin(gtin)) {
          digitItems.push({
            supplierDid: row.provider_or_url,
            gtin,
            requestedQty,
            queuedAtMs,
            localSku: p.localSku,
            branchId: actor.orgId,
          });
        }
        return {
          id: row.id,
          supplierDid: row.provider_or_url,
          gtin,
          localSku: p.localSku ?? null,
          productName: p.productName ?? null,
          requestedQty,
          status: row.status,
          urgent,
          queuedAtMs,
        };
      });

      const windowMs = Math.max(1, profile.federation.consolidateLowStockHours) * 3_600_000;
      const sdkBatches = digitItems.length > 0 ? consolidatePendingRestocks(digitItems, windowMs) : [];
      const nonDigitBatches = pendingItems
        .filter((i) => !isDigitGtin(i.gtin))
        .map((i) => ({
          supplierDid: i.supplierDid,
          gtin: i.gtin,
          totalQty: i.requestedQty,
          itemCount: 1,
          earliestQueuedAtMs: i.queuedAtMs,
          latestQueuedAtMs: i.queuedAtMs,
          localSkus: i.localSku ? [i.localSku] : [],
          branchIds: [actor.orgId],
        }));

      const consolidatedBatches = [...sdkBatches, ...nonDigitBatches].map((b) => {
        const meta = fallbackMeta.get(`${b.supplierDid}::${canonicalKey(b.gtin)}`);
        return {
          ...b,
          urgent: meta?.urgent ?? false,
          windowHours: meta?.windowHours ?? profile.federation.consolidateLowStockHours,
          productName: meta?.productName ?? null,
        };
      });

      const peerDidsCount = new Set(rawJobs.map((r) => r.provider_or_url)).size;
      const activeConnectorsCount = Number((connCountRow?.results?.[0] as { cnt?: number } | undefined)?.cnt ?? 0);
      const asnReceipts = ((asnRes?.results ?? []) as Array<{ id: string; picking_number: string; status: string; created_at: number }>).map(
        (r) => ({ id: r.id, pickingNumber: r.picking_number, status: r.status, createdAt: r.created_at }),
      );

      return c.json({
        nodeDid: `did:shac:${profile.tenantId}`,
        consolidateLowStockHours: profile.federation.consolidateLowStockHours,
        pendingItems,
        consolidatedBatches,
        urgentCount,
        peerDidsCount,
        activeConnectorsCount,
        asnReceipts,
      });
    })
    .post('/b2b/buffer-enqueue', async (c) => {
      const { actor, profile } = await authB2b(c, profileLoader, 'write');
      const parsed = EnqueueSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) throw new AppError('VALIDATION_ERROR', 400, 'Invalid B2B buffer enqueue payload', parsed.error.flatten());
      const d = parsed.data;
      const windowHours = d.consolidateLowStockHours ?? profile.federation.consolidateLowStockHours;
      const decision = evaluateReorderTrigger({
        availableQty: d.availableQty,
        reorderPoint: d.reorderPoint,
        urgent: d.urgent,
        consolidateLowStockHours: windowHours,
      });
      if (decision.action === 'NONE') {
        return c.json({ id: null, decision, status: 'SKIPPED' }, 200);
      }
      const id = crypto.randomUUID();
      const nowSec = Math.floor(Date.now() / 1000);
      const status = decision.action === 'DISPATCH_IMMEDIATE' ? 'URGENT' : 'BUFFERED';
      const mappingJson = JSON.stringify({
        gtin: d.gtin,
        localSku: d.localSku ?? null,
        productName: d.productName ?? null,
        requestedQty: d.requestedQty,
        availableQty: d.availableQty,
        reorderPoint: d.reorderPoint,
        urgent: d.urgent,
        windowHours,
        action: decision.action,
        queuedAtMs: Date.now(),
      });
      await c.env.DB.prepare(
        `INSERT INTO int_webhooks_and_sync_jobs
          (id, tenant_id, org_id, record_kind, provider_or_url, subscribed_events_json, field_mapping_json, status, created_at, updated_at)
         VALUES (?1, ?2, ?3, 'b2b_buffer_item', ?4, '["b2b.buffer.enqueued"]', ?5, ?6, ?7, ?7)`,
      ).bind(id, actor.tenantId, actor.orgId, d.supplierDid, mappingJson, status, nowSec).run();
      return c.json({ id, decision, status }, 201);
    })
    .post('/b2b/buffer-dispatch', async (c) => {
      const { actor } = await authB2b(c, profileLoader, 'write');
      const parsed = DispatchSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) throw new AppError('VALIDATION_ERROR', 400, 'Invalid B2B dispatch payload', parsed.error.flatten());
      const d = parsed.data;
      const targetKey = canonicalKey(d.gtin);

      const rowsRes = await c.env.DB.prepare(
        `SELECT id, field_mapping_json FROM int_webhooks_and_sync_jobs
         WHERE tenant_id = ?1 AND record_kind = 'b2b_buffer_item' AND provider_or_url = ?2
           AND deleted_at IS NULL AND status IN ('BUFFERED', 'URGENT')`,
      ).bind(actor.tenantId, d.supplierDid).all<{ id: string; field_mapping_json: string }>();

      const matched = (rowsRes.results ?? []).filter((r) => {
        try {
          const p = JSON.parse(r.field_mapping_json || '{}') as StoredBufferPayload;
          return canonicalKey(p.gtin ?? '') === targetKey;
        } catch {
          return false;
        }
      });
      if (matched.length === 0) throw new AppError('NOT_FOUND', 404, 'No buffered B2B items matched supplierDid and GTIN');

      let totalQty = 0;
      for (const r of matched) {
        const p = JSON.parse(r.field_mapping_json || '{}') as StoredBufferPayload;
        totalQty += typeof p.requestedQty === 'number' && p.requestedQty > 0 ? p.requestedQty : 1;
      }
      const totalMinor = Number(BigInt(totalQty) * BigInt(d.unitPriceMinor));
      const nowSec = Math.floor(Date.now() / 1000);
      const orderId = crypto.randomUUID();
      const orderNumber = `ORD-MESH-${String(nowSec).slice(-4)}${orderId.slice(0, 3).toUpperCase()}`;

      await c.env.DB.batch([
        c.env.DB.prepare(
          `INSERT INTO com_orders
            (id, tenant_id, org_id, order_number, order_kind, channel_id, currency, subtotal_exempt_minor, grand_total_minor, status, fulfillment_status, payment_status, custom_fields, created_at, updated_at)
           VALUES (?1, ?2, ?3, ?4, 'b2b_mesh', 'b2b_mesh', 'USD', ?5, ?5, 'confirmed', 'unfulfilled', 'unpaid', ?6, ?7, ?7)`,
        ).bind(orderId, actor.tenantId, actor.orgId, orderNumber, totalMinor, JSON.stringify({ supplierDid: d.supplierDid, gtin: d.gtin, totalQty }), nowSec),
        ...matched.map((m) =>
          c.env.DB.prepare(
            `UPDATE int_webhooks_and_sync_jobs SET status = 'DISPATCHED', updated_at = ?1 WHERE tenant_id = ?2 AND id = ?3`,
          ).bind(nowSec, actor.tenantId, m.id),
        ),
      ]);

      return c.json({ orderId, orderNumber, totalQty, dispatchedRows: matched.length }, 201);
    });
}
