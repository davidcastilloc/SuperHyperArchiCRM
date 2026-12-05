import type { UiLocale } from './posLocale';

export type OrderChannelBucket = 'b2b_mesh' | 'wholesale_b2b' | 'pos_sale';

export interface QuoteKpiInput {
  grandTotalMinor: number;
  status: string;
}

export interface QuotesKpis {
  activeCount: number;
  approvedCount: number;
  totalQuotedMinor: number;
  conversionRateBps: number;
}

export interface OrderStatsInput {
  orderKind: string;
  channelId: string | null;
  status: string;
  fulfillmentStatus: string;
}

export interface OrdersChannelStats {
  posCount: number;
  b2bCount: number;
  meshCount: number;
  fulfilledPctBps: number;
}

/** Computes active quote totals and conversion bps via pure BigInt math (no floats). */
export function computeQuotesKpis(
  quotes: readonly QuoteKpiInput[],
  convertedOrdersCount = 0,
): QuotesKpis {
  let activeCount = 0;
  let approvedQuotes = 0;
  let totalMinorBig = 0n;
  for (const q of quotes) {
    if (q.status !== 'cancelled') activeCount += 1;
    if (q.status === 'fulfilled') approvedQuotes += 1;
    totalMinorBig += BigInt(Math.max(0, Math.trunc(q.grandTotalMinor)));
  }
  const approvedCount = approvedQuotes + Math.max(0, Math.trunc(convertedOrdersCount));
  const denom = quotes.length + Math.max(0, Math.trunc(convertedOrdersCount));
  const conversionRateBps =
    denom > 0 ? Number((BigInt(approvedCount) * 10_000n + BigInt(denom) / 2n) / BigInt(denom)) : 0;

  return {
    activeCount,
    approvedCount,
    totalQuotedMinor: Number(totalMinorBig),
    conversionRateBps,
  };
}

/** Classifies an order into its primary sales channel bucket. */
export function classifyOrderChannel(orderKind: string, channelId: string | null): OrderChannelBucket {
  if (orderKind === 'b2b_mesh' || channelId === 'b2b_mesh') return 'b2b_mesh';
  if (orderKind === 'b2b_order' || orderKind === 'quote' || channelId === 'wholesale_b2b') {
    return 'wholesale_b2b';
  }
  return 'pos_sale';
}

/** Computes per-channel order counts and integer fulfillment rate bps. */
export function computeOrdersChannelStats(orders: readonly OrderStatsInput[]): OrdersChannelStats {
  let posCount = 0;
  let b2bCount = 0;
  let meshCount = 0;
  let fulfilled = 0;

  for (const o of orders) {
    const ch = classifyOrderChannel(o.orderKind, o.channelId);
    if (ch === 'b2b_mesh') meshCount += 1;
    else if (ch === 'wholesale_b2b') b2bCount += 1;
    else posCount += 1;

    if (
      o.fulfillmentStatus === 'fulfilled' ||
      o.status === 'fulfilled' ||
      o.status === 'completed' ||
      o.status === 'settled'
    ) {
      fulfilled += 1;
    }
  }

  const total = orders.length;
  const fulfilledPctBps =
    total > 0 ? Number((BigInt(fulfilled) * 10_000n + BigInt(total) / 2n) / BigInt(total)) : 0;

  return { posCount, b2bCount, meshCount, fulfilledPctBps };
}

/** Resolves 1..3 progress step for order fulfillment inspection. */
export function resolveFulfillmentStep(status: string, fulfillmentStatus: string): 1 | 2 | 3 {
  if (
    fulfillmentStatus === 'fulfilled' ||
    status === 'fulfilled' ||
    status === 'completed' ||
    status === 'settled'
  ) {
    return 3;
  }
  if (status === 'confirmed' || status === 'paid') return 2;
  return 1;
}

/** Truncates oversized decentralized identifiers neatly while keeping short did:shac handles intact. */
export function formatDidCompact(did: string): string {
  const clean = did.trim();
  if (clean.length <= 28) return clean;
  return `${clean.slice(0, 18)}…${clean.slice(-6)}`;
}

/** Returns bilingual description copy for B2B reorder buffer decisions. */
export function formatB2bDecisionCopy(
  action: string,
  windowHours: number | undefined,
  locale: UiLocale,
): string {
  const en = locale === 'en';
  if (action === 'DISPATCH_IMMEDIATE') {
    return en
      ? 'Immediate dispatch triggered (critical stockout / 0h buffer).'
      : 'Despacho inmediato activado (stockout crítico / bypass 24h).';
  }
  if (action === 'BUFFER_FOR_CONSOLIDATION') {
    const hrs = windowHours ?? 24;
    return en
      ? `Grouped in ${hrs}h consolidation window to optimize B2B freight.`
      : `Agrupado en ventana de ${hrs}h para consolidar flete B2B.`;
  }
  return en ? 'Stock is above reorder point; no PO queued.' : 'Stock sobre punto de reorden; sin PO en cola.';
}
