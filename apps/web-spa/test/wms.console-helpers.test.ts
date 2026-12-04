import { describe, expect, it } from 'vitest';
import {
  buildMultiLinePickingSummary,
  classifyFefoLotStatus,
  computeFleetCapacityMetrics,
  computeWmsFefoKpis,
  parseWmsGs1Scan,
  rankFefoLots,
} from '../src/lib/wmsHelpers';
import { getWmsStrings } from '../src/lib/wmsLocale';

const DAY_MS = 86_400_000;
const NOW_MS = Date.UTC(2026, 10, 30, 12, 0, 0); // 2026-11-30T12:00:00Z

describe('parseWmsGs1Scan', () => {
  it('parses parenthesized GS1-128 with GTIN, lot, expiry and optional serial', () => {
    const res = parseWmsGs1Scan('(01)07501234567893(10)LOT-26-04A(17)261218(21)SER-09');
    expect(res).toEqual({
      raw: '(01)07501234567893(10)LOT-26-04A(17)261218(21)SER-09',
      isGs1: true,
      validCheckDigit: true,
      gtin: '07501234567893',
      lotCode: 'LOT-26-04A',
      expiryDate: '2026-12-18',
      expiryEpochMs: Date.UTC(2026, 11, 18, 23, 59, 59, 999),
      serialNumber: 'SER-09',
    });
  });

  it('parses FNC1 \\x1d-delimited GS1-128 with AIM prefix', () => {
    const res = parseWmsGs1Scan(']C1010750123456789310LOT-FNC1\x1d1726121821SER-77');
    expect(res.isGs1).toBe(true);
    expect(res.validCheckDigit).toBe(true);
    expect(res.gtin).toBe('07501234567893');
    expect(res.lotCode).toBe('LOT-FNC1');
    expect(res.expiryDate).toBe('2026-12-18');
    expect(res.serialNumber).toBe('SER-77');
  });

  it('returns validCheckDigit=false without throwing on invalid Modulo-10 check digit', () => {
    const res = parseWmsGs1Scan('(01)07501234567890(10)LOT-BAD');
    expect(res.isGs1).toBe(true);
    expect(res.validCheckDigit).toBe(false);
    expect(res.gtin).toBe('07501234567890');
    expect(res.lotCode).toBe('LOT-BAD');
    expect(res.expiryDate).toBeNull();
    expect(res.expiryEpochMs).toBeNull();
  });

  it('treats plain SKU barcode as non-GS1 with null parsed fields', () => {
    const res = parseWmsGs1Scan('SKU-CAF-500');
    expect(res).toEqual({
      raw: 'SKU-CAF-500',
      isGs1: false,
      validCheckDigit: false,
      gtin: null,
      lotCode: null,
      expiryDate: null,
      expiryEpochMs: null,
      serialNumber: null,
    });
  });
});

describe('classifyFefoLotStatus (ES/EN backwards compatibility)', () => {
  it('preserves exact 2-3 arg Spanish output when locale is omitted', () => {
    expect(classifyFefoLotStatus(NOW_MS - DAY_MS, 'AVAILABLE', NOW_MS)).toEqual({
      label: 'BLOQUEADO · Vencido',
      tone: 'error',
      selectable: false,
    });
    expect(classifyFefoLotStatus(NOW_MS + 40 * DAY_MS, 'QUARANTINE', NOW_MS)).toEqual({
      label: 'BLOQUEADO · Cuarentena',
      tone: 'error',
      selectable: false,
    });
    expect(classifyFefoLotStatus(NOW_MS + 18 * DAY_MS, 'RELEASED', NOW_MS)).toEqual({
      label: 'FEFO · Vence 18d',
      tone: 'warning',
      selectable: true,
    });
    expect(classifyFefoLotStatus(NOW_MS + 90 * DAY_MS, 'RELEASED', NOW_MS)).toEqual({
      label: 'Vigente',
      tone: 'success',
      selectable: true,
    });
  });

  it('returns English labels when locale is en', () => {
    expect(classifyFefoLotStatus(NOW_MS - DAY_MS, 'RELEASED', NOW_MS, 'en')).toEqual({
      label: 'BLOCKED · Expired',
      tone: 'error',
      selectable: false,
    });
    expect(classifyFefoLotStatus(NOW_MS + 40 * DAY_MS, 'QUARANTINE', NOW_MS, 'en')).toEqual({
      label: 'BLOCKED · Quarantine',
      tone: 'error',
      selectable: false,
    });
    expect(classifyFefoLotStatus(NOW_MS + 18 * DAY_MS, 'RELEASED', NOW_MS, 'en')).toEqual({
      label: 'FEFO · Exp 18d',
      tone: 'warning',
      selectable: true,
    });
    expect(classifyFefoLotStatus(NOW_MS + 90 * DAY_MS, 'RELEASED', NOW_MS, 'en')).toEqual({
      label: 'Valid',
      tone: 'success',
      selectable: true,
    });
  });
});

describe('rankFefoLots & computeWmsFefoKpis', () => {
  const lots = [
    { lotCode: 'LOT-EXP', availableQty: 12, expiryEpochMs: NOW_MS - 2 * DAY_MS, quarantineStatus: 'RELEASED' },
    { lotCode: 'LOT-LATE', availableQty: 40, expiryEpochMs: NOW_MS + 90 * DAY_MS, quarantineStatus: 'RELEASED' },
    { lotCode: 'LOT-QUAR', availableQty: 15, expiryEpochMs: NOW_MS + 5 * DAY_MS, quarantineStatus: 'QUARANTINE' },
    { lotCode: 'LOT-SOON', availableQty: 25, expiryEpochMs: NOW_MS + 12 * DAY_MS, quarantineStatus: 'RELEASED' },
  ];

  it('assigns fefoRank 1..N only to selectable lots in ascending expiryEpochMs order', () => {
    const ranked = rankFefoLots(lots, NOW_MS, 'es');
    const byCode = Object.fromEntries(ranked.map((r) => [r.lotCode, r]));
    expect(byCode['LOT-SOON']?.fefoRank).toBe(1);
    expect(byCode['LOT-LATE']?.fefoRank).toBe(2);
    expect(byCode['LOT-EXP']?.fefoRank).toBeNull();
    expect(byCode['LOT-QUAR']?.fefoRank).toBeNull();
    expect(ranked.filter((r) => r.fefoRank !== null).map((r) => r.lotCode)).toEqual([
      'LOT-SOON',
      'LOT-LATE',
    ]);
  });

  it('computes activeLots, expiringSoonCount (<=30d & selectable), and blockedCount', () => {
    const kpis = computeWmsFefoKpis(lots, NOW_MS);
    expect(kpis).toEqual({
      totalLots: 4,
      activeLots: 2,
      expiringSoonCount: 1,
      blockedCount: 2,
      totalAvailableUnits: 65,
    });
  });
});

describe('computeFleetCapacityMetrics', () => {
  it('computes integer weight/pallet percentages and formatted kg strings cleanly', () => {
    const ok = computeFleetCapacityMetrics({
      loadWeightGrams: 420_000,
      maxWeightGrams: 1_200_000,
      loadPallets: 2,
      maxPallets: 4,
      vehicleColdChain: true,
      requiresColdChain: true,
    });
    expect(ok).toEqual({
      weightPct: 35,
      palletPct: 50,
      overWeight: false,
      overPallets: false,
      coldChainConflict: false,
      canDispatch: true,
      weightLabel: '420 / 1,200 kg',
      palletsLabel: '2 / 4',
    });

    const overloaded = computeFleetCapacityMetrics({
      loadWeightGrams: 1_500_000,
      maxWeightGrams: 1_200_000,
      loadPallets: 5,
      maxPallets: 4,
      vehicleColdChain: false,
      requiresColdChain: true,
    });
    expect(overloaded.weightPct).toBe(125);
    expect(overloaded.palletPct).toBe(125);
    expect(overloaded.overWeight).toBe(true);
    expect(overloaded.overPallets).toBe(true);
    expect(overloaded.coldChainConflict).toBe(true);
    expect(overloaded.canDispatch).toBe(false);
    expect(overloaded.weightLabel).toBe('1,500 / 1,200 kg');
  });
});

describe('buildMultiLinePickingSummary', () => {
  it('sums demanded, done, pending backorder units and detects hasBackorder', () => {
    expect(
      buildMultiLinePickingSummary([
        { productId: 'p1', demandedUnits: 10, doneUnits: 6 },
        { productId: 'p2', demandedUnits: 5, doneUnits: 5 },
      ]),
    ).toEqual({
      lineCount: 2,
      totalDemandedUnits: 15,
      totalDoneUnits: 11,
      pendingBackorderUnits: 4,
      hasBackorder: true,
      backorderLineCount: 1,
    });

    expect(
      buildMultiLinePickingSummary([{ productId: 'p1', demandedUnits: 8, doneUnits: 8 }]),
    ).toEqual({
      lineCount: 1,
      totalDemandedUnits: 8,
      totalDoneUnits: 8,
      pendingBackorderUnits: 0,
      hasBackorder: false,
      backorderLineCount: 0,
    });
  });
});

describe('getWmsStrings (ES | EN dictionary)', () => {
  it('returns complete ES and EN dictionaries for Stitch 5A, 5B, and 5C', () => {
    const es = getWmsStrings('es');
    const en = getWmsStrings('en');
    expect(es.locale).toBe('es');
    expect(en.locale).toBe('en');
    expect(es.tabs.receive).toBe('1. Recepción GS1');
    expect(es.tabs.balances).toBe('2. Semáforo FEFO');
    expect(es.tabs.picking).toBe('3. Picking & Despacho');
    expect(es.locations.printBinLabelsBtn).toBe('Imprimir Etiquetas de Bins');
    expect(es.fleet.confirmEpodBtn).toBe('Confirmar Entrega e-POD');
    expect(en.fleet.confirmEpodBtn).not.toBe(es.fleet.confirmEpodBtn);
    expect(en.locations.coldChain).not.toBe(es.locations.coldChain);
  });
});
