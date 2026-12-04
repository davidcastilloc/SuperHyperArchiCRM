import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { getDefaultRegionalCommerceConfig } from '@shac/kernel';
import { describe, expect, it, vi } from 'vitest';
import { MarketProfileProvider, type ActiveMarketProfile } from '../src/lib/marketProfile';
import { createRpcClient } from '../src/lib/rpc';
import { rankFefoLots } from '../src/lib/wmsHelpers';
import { WmsFefoInspectorCard, type WmsLotItem } from '../src/views/WmsFefoInspectorCard';
import {
  buildProcessPickingLines,
  WmsPickingWorkbench,
  type PickingDraftLine,
} from '../src/views/WmsPickingWorkbench';
import { classifyFefoLotStatus, WmsView } from '../src/views/WmsView';

const noop = () => {};

const veProfile: ActiveMarketProfile = {
  tenantId: 'ten-ve',
  editionPreset: 'distro-wms',
  activeModules: ['core', 'iam', 'catalog', 'pos', 'wms'],
  vocabulary: {
    partySingular: 'Cliente',
    partyPlural: 'Clientes',
    orderSingular: 'Pedido',
    branchSingular: 'Casa Matriz',
    spaceSingular: 'Almacén',
    caseSingular: 'Reclamo',
  },
  regionPack: 've',
  currency: {
    baseCurrency: 'USD',
    operatingCurrencies: ['USD', 'VES'],
    rateSource: 'bcv',
    enforceAccountCurrencyMatch: true,
  },
  commerce: getDefaultRegionalCommerceConfig('ve'),
};

const usProfile: ActiveMarketProfile = {
  ...veProfile,
  tenantId: 'ten-us',
  regionPack: 'us',
  commerce: getDefaultRegionalCommerceConfig('us'),
};

const mockRpc = createRpcClient('https://edge.shac.local', {
  fetchImpl: vi.fn(async () => new Response(JSON.stringify({ items: [], lots: [] }), { status: 200 })),
});

const NOW_MS = Date.UTC(2026, 11, 4, 12, 0, 0);
const DAY_MS = 86_400_000;

const sampleLots: WmsLotItem[] = [
  {
    lotId: 'lot_01',
    lotCode: 'LOT-26-04A',
    productId: 'prod_caf',
    binCode: 'BIN-A1-02',
    availableQty: 18,
    unitCostMinor: 450,
    expiryEpochMs: NOW_MS + 14 * DAY_MS,
    quarantineStatus: 'RELEASED',
  },
  {
    lotId: 'lot_02',
    lotCode: 'LOT-26-01Q',
    productId: 'prod_ace',
    binCode: 'BIN-CUAR-01',
    availableQty: 24,
    unitCostMinor: 310,
    expiryEpochMs: NOW_MS + 120 * DAY_MS,
    quarantineStatus: 'QUARANTINE',
  },
];

const sampleLocations = [
  { id: 'loc_a1', code: 'BIN-A1-02', name: 'Pasillo A Rack 2', locationKind: 'bin', isColdChain: false },
  { id: 'loc_frio', code: 'BIN-FRIO-01', name: 'Cuarto Frío 4°C', locationKind: 'bin', isColdChain: true },
  { id: 'loc_desp', code: 'BIN-DESP-01', name: 'Muelle Despacho', locationKind: 'dock', isColdChain: false },
];

const sampleProducts = [
  { id: 'prod_caf', sku: 'SKU-CAF-500', name: 'Café Gourmet 500g', gtin: '07501234567893', barcode: null },
  { id: 'prod_ace', sku: 'SKU-ACE-500', name: 'Acetaminofén 500mg', gtin: null, barcode: null },
];

function wrapProviders(profile: ActiveMarketProfile, node: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return createElement(
    QueryClientProvider,
    { client: qc },
    createElement(MarketProfileProvider, { profile, children: node }),
  );
}

describe('Task 4: Stitch 5A FEFO Console, Lot Inspector & Double-Entry Picking Workbench', () => {
  it('preserves classifyFefoLotStatus export in WmsView.tsx', () => {
    expect(classifyFefoLotStatus(NOW_MS + 10 * DAY_MS, 'RELEASED', NOW_MS)).toEqual({
      label: 'FEFO · Vence 10d',
      tone: 'warning',
      selectable: true,
    });
  });

  it('renders WmsFefoInspectorCard empty state and selected lot details with BarcodeSvg and actions', () => {
    const emptyHtml = renderToStaticMarkup(
      wrapProviders(
        veProfile,
        createElement(WmsFefoInspectorCard, {
          lot: null,
          locations: sampleLocations,
          rpc: mockRpc,
          onDispatchLot: noop,
          onStatus: noop,
        }),
      ),
    );
    expect(emptyHtml).toContain('Inspector de Lote');

    const ranked = rankFefoLots(sampleLots, NOW_MS, 'es');
    const selectedHtml = renderToStaticMarkup(
      wrapProviders(
        veProfile,
        createElement(WmsFefoInspectorCard, {
          lot: ranked[0]!,
          productName: 'Café Gourmet 500g',
          productSku: 'SKU-CAF-500',
          locations: sampleLocations,
          rpc: mockRpc,
          onDispatchLot: noop,
          onStatus: noop,
        }),
      ),
    );
    expect(selectedHtml).toContain('LOT-26-04A');
    expect(selectedHtml).toContain('FEFO #1');
    expect(selectedHtml).toContain('BIN-A1-02');
    expect(selectedHtml).toContain('USD 4.50');
    expect(selectedHtml).toContain('data-slot="barcode-svg"');
    expect(selectedHtml).toContain('Usar en Picking');
    expect(selectedHtml).toContain('Transferir de Bin');
    expect(selectedHtml).toContain('Enviar a Cuarentena');

    const quarRanked = rankFefoLots(sampleLots, NOW_MS, 'en');
    const quarHtml = renderToStaticMarkup(
      wrapProviders(
        usProfile,
        createElement(WmsFefoInspectorCard, {
          lot: quarRanked[1]!,
          productName: 'Acetaminofén 500mg',
          locations: sampleLocations,
          rpc: mockRpc,
          onDispatchLot: noop,
          onStatus: noop,
        }),
      ),
    );
    expect(quarHtml).toContain('Use in Picking');
    expect(quarHtml).toContain('Release Lot');
  });

  it('renders WmsPickingWorkbench with binCode, min-w-0 360px classes, EN copy, and buildProcessPickingLines', () => {
    const lines: PickingDraftLine[] = [
      {
        key: 'line_1',
        productId: 'prod_caf',
        productLabel: 'Café Gourmet 500g',
        lotId: 'lot_01',
        lotCode: 'LOT-26-04A',
        binCode: 'BIN-A1-02',
        fefoRank: 1,
        demandedUnits: 10,
        doneUnits: 6,
      },
      {
        key: 'line_2',
        productId: 'prod_ace',
        productLabel: 'Acetaminofén 500mg',
        demandedUnits: 5,
        doneUnits: 5,
      },
    ];
    expect(buildProcessPickingLines(lines)).toEqual([
      {
        productId: 'prod_caf',
        lotId: 'lot_01',
        lotCode: 'LOT-26-04A',
        binCode: 'BIN-A1-02',
        demandedQtyMicros: 10_000_000,
        doneQtyMicros: 6_000_000,
      },
      {
        productId: 'prod_ace',
        demandedQtyMicros: 5_000_000,
        doneQtyMicros: 5_000_000,
      },
    ]);

    const html = renderToStaticMarkup(
      wrapProviders(
        veProfile,
        createElement(WmsPickingWorkbench, {
          rpc: mockRpc,
          products: sampleProducts,
          locations: sampleLocations,
          pickings: [],
          pickingsLoading: false,
          lines,
          onLinesChange: noop,
          onStatus: noop,
        }),
      ),
    );
    expect(html).toContain('Salida Despacho');
    expect(html).toContain('Transferencia');
    expect(html).toContain('Recepción ASN');
    expect(html).toContain('BIN-A1-02');
    expect(html).toContain('min-w-0');
    expect(html).toContain('flex-wrap');
    expect(html).toContain('bg-status-warning-bg');
    expect(html).toContain('4 u');
    expect(html).toContain('bg-checkout');
    expect(html).toContain('min-h-11');
    expect(html).toContain('min-h-10');

    const enHtml = renderToStaticMarkup(
      wrapProviders(
        usProfile,
        createElement(WmsPickingWorkbench, {
          rpc: mockRpc,
          products: sampleProducts,
          locations: sampleLocations,
          pickings: [],
          pickingsLoading: false,
          lines,
          onLinesChange: noop,
          onStatus: noop,
        }),
      ),
    );
    expect(enHtml).toContain('2 lines');
    expect(enHtml).toContain('4 left');
  });

  it('renders WmsView Stitch 5A console in ES and EN without RouterProvider', () => {
    const esHtml = renderToStaticMarkup(
      wrapProviders(veProfile, createElement(WmsView, { vocabulary: veProfile.vocabulary, rpc: mockRpc })),
    );
    expect(esHtml).toContain('1. Recepción GS1');
    expect(esHtml).toContain('2. Semáforo FEFO');
    expect(esHtml).toContain('3. Picking &amp; Despacho');
    expect(esHtml).toContain('/wms-locations');
    expect(esHtml).toContain('/labels-fleet');
    expect(esHtml).toContain('Cadena de Frío');
    expect(esHtml).toContain('Inspector de Lote');
    expect(esHtml).toContain('min-w-0 flex-1 bg-transparent');

    const enHtml = renderToStaticMarkup(
      wrapProviders(usProfile, createElement(WmsView, { vocabulary: usProfile.vocabulary, rpc: mockRpc })),
    );
    expect(enHtml).toContain('1. GS1 Receiving');
    expect(enHtml).toContain('2. FEFO Traffic Light');
    expect(enHtml).toContain('Lot Inspector');
  });
});
