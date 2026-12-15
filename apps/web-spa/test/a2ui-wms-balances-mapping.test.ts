import { describe, expect, it } from 'vitest';
import { normalizeDataset } from '../src/a2ui-lab/live-data-engine';

describe('P2-1 wms.balances column & KPI mapping', () => {
  it('maps real backend lot fields (productId->SKU, availableQty, expiryEpochMs) and sums totalUnits identically to POS stock', () => {
    const expiryMs = Date.UTC(2027, 4, 15);
    const raw = {
      lots: [
        { id: 'lot_1', lotCode: 'LOT-CAF-01', productId: 'prod_caf', availableQty: 40, expiryEpochMs: expiryMs },
        { id: 'lot_2', lotCode: 'LOT-ARR-02', productId: 'prod_arr', availableQty: 130, expiryEpochMs: null },
      ],
      productSkuById: {
        prod_caf: 'SKU-CAF-500',
        prod_arr: 'SKU-ARR-1K',
      },
    };

    const normalized = normalizeDataset('wms.balances', raw);

    expect(normalized.items).toHaveLength(2);
    expect(normalized.items[0]?.sku).toBe('SKU-CAF-500');
    expect(normalized.items[0]?.lotCode).toBe('LOT-CAF-01');
    expect(normalized.items[0]?.availableUnits).toBe(40);
    expect(normalized.items[0]?.expiryDate).toBe('2027-05-15');
    expect(normalized.items[1]?.sku).toBe('SKU-ARR-1K');
    expect(normalized.items[1]?.availableUnits).toBe(130);
    expect(normalized.metrics.totalUnits).toBe(170);
    expect(normalized.metrics.totalLots).toBe(2);
  });

  it('supports direct sku / qtyAvailable / expiresAt variants when present', () => {
    const normalized = normalizeDataset('wms.balances', {
      lots: [
        { id: 'l3', productSku: 'SKU-ACE-1L', lotNumber: 'LOT-X', qtyAvailable: 25, expiresAt: '2027-08-01' },
      ],
    });
    expect(normalized.items[0]?.sku).toBe('SKU-ACE-1L');
    expect(normalized.items[0]?.lotCode).toBe('LOT-X');
    expect(normalized.items[0]?.availableUnits).toBe(25);
    expect(normalized.items[0]?.expiryDate).toBe('2027-08-01');
    expect(normalized.metrics.totalUnits).toBe(25);
  });
});
