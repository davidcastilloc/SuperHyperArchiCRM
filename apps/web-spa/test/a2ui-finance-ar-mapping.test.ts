import { describe, expect, it } from 'vitest';
import { countLiveDatasetRecords, normalizeDataset } from '../src/a2ui-lab/live-data-engine';

describe('P2-2 finance.ar column & live dataset record count mapping', () => {
  it('maps real backend arInvoices snake_case fields and aligns Datos en Vivo count 1-to-1', () => {
    const raw = {
      arInvoices: [
        {
          id: 'ar_1',
          invoice_no: 'FAC-1001',
          customerName: 'David Castillo',
          balance_due_minor: 24000,
          total_minor: 24000,
          currency: 'USD',
          status: 'OPEN',
        },
      ],
      apBills: [],
      accounts: [],
    };

    const normalized = normalizeDataset('finance.ar', raw);

    expect(normalized.items).toHaveLength(1);
    expect(normalized.items[0]?.invoiceNumber).toBe('FAC-1001');
    expect(normalized.items[0]?.partyName).toBe('David Castillo');
    expect(normalized.items[0]?.amountMinor).toBe(24000);
    expect(normalized.items[0]?.status).toBe('OPEN');
    expect(normalized.metrics.arCount).toBe(1);
    expect(normalized.metrics.arTotalMajor).toBe('$240.00');
    expect(countLiveDatasetRecords('finance.ar', raw)).toBe(1);
  });

  it('counts records accurately for non-items payloads in Datos en Vivo', () => {
    expect(countLiveDatasetRecords('wms.balances', { lots: [{ id: '1' }, { id: '2' }] })).toBe(2);
    expect(countLiveDatasetRecords('hospitality.units', { units: [{ id: 'u1' }] })).toBe(1);
    expect(countLiveDatasetRecords('hospitality.bookings', { bookings: [{ id: 'b1' }, { id: 'b2' }] })).toBe(2);
    expect(countLiveDatasetRecords('physical.passes', { passes: [{ id: 'p1' }] })).toBe(1);
    expect(countLiveDatasetRecords('physical.devices', { devices: [{ id: 'd1' }, { id: 'd2' }, { id: 'd3' }] })).toBe(3);
  });
});
