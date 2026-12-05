import { describe, expect, it } from 'vitest';
import {
  classifyOrderChannel,
  computeOrdersChannelStats,
  computeQuotesKpis,
  formatB2bDecisionCopy,
  formatDidCompact,
  resolveFulfillmentStep,
} from '../src/lib/b2bMeshHelpers';

describe('B2B Mesh, Quotes & Orders helpers (Screen #7 TDD)', () => {
  it('computes quote KPIs and BigInt conversion bps without floats', () => {
    const kpis = computeQuotesKpis(
      [
        { grandTotalMinor: 124_000, status: 'confirmed' },
        { grandTotalMinor: 98_000, status: 'fulfilled' },
        { grandTotalMinor: 45_000, status: 'cancelled' },
      ],
      1,
    );
    expect(kpis).toEqual({
      activeCount: 2,
      approvedCount: 2,
      totalQuotedMinor: 267_000,
      conversionRateBps: 5000,
    });
  });

  it('classifies order channels, stats, and 3-step fulfillment progression', () => {
    expect(classifyOrderChannel('b2b_mesh', 'b2b_mesh')).toBe('b2b_mesh');
    expect(classifyOrderChannel('b2b_order', 'wholesale_b2b')).toBe('wholesale_b2b');
    expect(classifyOrderChannel('pos_sale', null)).toBe('pos_sale');

    const stats = computeOrdersChannelStats([
      { orderKind: 'b2b_mesh', channelId: 'b2b_mesh', status: 'confirmed', fulfillmentStatus: 'unfulfilled' },
      { orderKind: 'b2b_order', channelId: 'wholesale_b2b', status: 'fulfilled', fulfillmentStatus: 'fulfilled' },
      { orderKind: 'pos_sale', channelId: null, status: 'completed', fulfillmentStatus: 'fulfilled' },
    ]);
    expect(stats).toEqual({
      posCount: 1,
      b2bCount: 1,
      meshCount: 1,
      fulfilledPctBps: 6667,
    });

    expect(resolveFulfillmentStep('open', 'unfulfilled')).toBe(1);
    expect(resolveFulfillmentStep('confirmed', 'unfulfilled')).toBe(2);
    expect(resolveFulfillmentStep('confirmed', 'fulfilled')).toBe(3);
  });

  it('formats compact DIDs and bilingual reorder decision copy', () => {
    expect(formatDidCompact('did:shac:dist-farma')).toBe('did:shac:dist-farma');
    expect(formatDidCompact('did:shac:super-long-distributor-tenant-node-01')).toBe('did:shac:super-lon…ode-01');
    expect(formatB2bDecisionCopy('BUFFER_FOR_CONSOLIDATION', 24, 'es')).toContain('24h');
    expect(formatB2bDecisionCopy('DISPATCH_IMMEDIATE', 0, 'en')).toContain('Immediate dispatch');
  });
});
