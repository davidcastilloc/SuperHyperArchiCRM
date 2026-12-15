import type { WorkerEnv } from './command-registry.js';

/** Queries public available stock quantities from BranchInventoryDO or safe D1 aggregate (zero cost columns). */
export async function queryPublicStockByProductIds(
  env: { readonly DB: D1Database; readonly BRANCH_DO?: DurableObjectNamespace },
  tenantId: string,
  orgId: string,
  productIds: readonly string[],
): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  if (productIds.length === 0) return out;
  const wanted = new Set(productIds);
  if (env.BRANCH_DO) {
    try {
      const res = await env.BRANCH_DO.get(env.BRANCH_DO.idFromName(`${tenantId}:${orgId}`)).fetch('https://branch/balances');
      if (res.ok) {
        const data = (await res.json()) as { lots?: Array<{ productId?: string; availableQty?: number; quarantineStatus?: string }> };
        for (const lot of data.lots ?? []) {
          if (lot.productId && wanted.has(lot.productId) && (!lot.quarantineStatus || lot.quarantineStatus === 'RELEASED')) {
            const qty = typeof lot.availableQty === 'number' && Number.isFinite(lot.availableQty) ? Math.max(0, Math.trunc(lot.availableQty)) : 0;
            out[lot.productId] = (out[lot.productId] ?? 0) + qty;
          }
        }
      }
    } catch { /* fallback to safe D1 aggregate */ }
  }
  if (productIds.some((id) => out[id] === undefined)) {
    const rows = await env.DB.prepare(
      `SELECT product_id, COALESCE(SUM(remaining_qty_micros), 0) AS total_micros FROM wms_valuation_and_landed_costs
       WHERE tenant_id = ?1 AND org_id = ?2 AND record_kind = 'valuation_layer' AND deleted_at IS NULL GROUP BY product_id`,
    ).bind(tenantId, orgId).all<{ product_id: string | null; total_micros: number }>();
    for (const r of rows.results ?? []) {
      if (r.product_id && wanted.has(r.product_id) && out[r.product_id] === undefined && Number(r.total_micros ?? 0) > 0) {
        out[r.product_id] = Math.max(1, Math.floor(Number(r.total_micros) / 1_000_000));
      }
    }
  }
  return out;
}

declare global {
  namespace Cloudflare {
    interface Env extends WorkerEnv {}
  }
}
