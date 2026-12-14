import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { getDefaultRegionalCommerceConfig } from '@shac/kernel';
import { describe, expect, it, vi } from 'vitest';
import { SOP_CHEAT_SHEETS } from '../src/lib/demoScenarios';
import { MarketProfileProvider, type ActiveMarketProfile } from '../src/lib/marketProfile';
import { createRpcClient } from '../src/lib/rpc';
import { FleetDispatchPanel } from '../src/views/FleetDispatchPanel';
import { LabelsAndFleetView } from '../src/views/LabelsAndFleetView';
import { WmsLocationsView } from '../src/views/WmsLocationsView';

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
  fetchImpl: vi.fn(async () => new Response(JSON.stringify({ items: [] }), { status: 200 })),
});

const sampleLocations = [
  {
    id: 'loc-frio-01',
    warehouseId: 'wh_main',
    code: 'BIN-FRIO-01',
    name: 'Cuarto Frío 4°C',
    locationKind: 'bin',
    isActive: true,
    isColdChain: true,
    targetTempC: 4,
    createdAt: 1700000000,
  },
  {
    id: 'loc-desp-01',
    warehouseId: 'wh_main',
    code: 'BIN-DESP-01',
    name: 'Muelle Despacho',
    locationKind: 'dock',
    isActive: false,
    isColdChain: false,
    targetTempC: null,
    createdAt: 1700000001,
  },
];

const coldVehicle = {
  id: 'veh-cold-01',
  vehicleCode: 'VAN-02',
  plateNumber: 'XYZ-991',
  driverName: 'Carlos Pérez',
  isColdChain: true,
  maxWeightGrams: 1_200_000,
  maxPallets: 4,
};

const dryVehicle = {
  id: 'veh-dry-02',
  vehicleCode: 'TRK-07',
  plateNumber: 'DRY-707',
  driverName: 'Ana Rojas',
  isColdChain: false,
  maxWeightGrams: 500_000,
  maxPallets: 2,
};

const sampleOrders = [{ id: 'ord-198', orderNumber: 'ORD-2026-0198' }];

function renderWithProviders(
  profile: ActiveMarketProfile,
  node: React.ReactElement,
  seed?: (qc: QueryClient) => void,
) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  seed?.(qc);
  return renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client: qc },
      createElement(MarketProfileProvider, { profile, children: node }),
    ),
  );
}

describe('Task 5: Stitch 5B Locations, 5C Fleet e-POD & WMS SOP Cheat Sheet', () => {
  it('renders WmsLocationsView Stitch 5B cards, BarcodeSvg, cold-chain, filter pills & toggles in ES and EN', () => {
    const esHtml = renderWithProviders(
      veProfile,
      createElement(WmsLocationsView, { vocabulary: veProfile.vocabulary, rpc: mockRpc }),
      (qc) => {
        qc.setQueryData(['wms', 'locations'], { items: sampleLocations });
      },
    );

    expect(esHtml).toContain('Imprimir Etiquetas de Bins');
    expect(esHtml).toContain('href="/wms"');
    expect(esHtml).toContain('BIN-FRIO-01');
    expect(esHtml).toContain('BIN-DESP-01');
    expect(esHtml).toContain('data-slot="barcode-svg"');
    expect(esHtml).toContain('Cadena de Frío · 4°C');
    expect(esHtml).toContain('Operativa');
    expect(esHtml).toContain('Bloqueada');
    expect(esHtml).toContain('Bloquear');
    expect(esHtml).toContain('Activar');
    expect(esHtml).toContain('Todos');
    expect(esHtml).toContain('Almacén');
    expect(esHtml).toContain('Estante / Bin');
    expect(esHtml).toContain('Muelle');
    expect(esHtml).toContain('Frío');
    expect(esHtml).toContain('value="quarantine"');
    expect(esHtml).toContain('targetTempC');
    expect(esHtml).toContain('Temp (°C)');

    const enHtml = renderWithProviders(
      usProfile,
      createElement(WmsLocationsView, { vocabulary: usProfile.vocabulary, rpc: mockRpc }),
      (qc) => {
        qc.setQueryData(['wms', 'locations'], { items: sampleLocations });
      },
    );
    expect(enHtml).toContain('Print Bin Labels');
    expect(enHtml).toContain('Cold Chain · 4°C');
    expect(enHtml).toContain('Operational');
    expect(enHtml).toContain('Blocked');
    expect(enHtml).toContain('Rack / Bin');

    const emptyHtml = renderWithProviders(
      veProfile,
      createElement(WmsLocationsView, { vocabulary: veProfile.vocabulary, rpc: mockRpc }),
      (qc) => {
        qc.setQueryData(['wms', 'locations'], { items: [] });
      },
    );
    expect(emptyHtml).toContain('Crear Bin Recepción + Despacho');
  });

  it('renders FleetDispatchPanel Stitch 5C capacity bars, cold-chain/422 guards, GPS, signature & e-POD CTA in ES and EN', () => {
    const esOkHtml = renderWithProviders(
      veProfile,
      createElement(FleetDispatchPanel, {
        rpc: mockRpc,
        vehicles: [coldVehicle],
        orders: sampleOrders,
        ops: [],
        opsLoading: false,
        defaultLoadWeightKg: 420,
        defaultLoadPallets: 2,
        defaultGps: { lat: '10.4806', lng: '-66.9036' },
        onStatus: noop,
        onError: noop,
      }),
    );

    expect(esOkHtml).toContain('VAN-02');
    expect(esOkHtml).toContain('XYZ-991');
    expect(esOkHtml).toContain('Carlos Pérez');
    expect(esOkHtml).toContain('420 / 1,200 kg');
    expect(esOkHtml).toContain('35%');
    expect(esOkHtml).toContain('2 / 4');
    expect(esOkHtml).toContain('50%');
    expect(esOkHtml).toContain('tabular-nums');
    expect(esOkHtml).toContain('Frío 4°C');
    expect(esOkHtml).toContain('10.4806');
    expect(esOkHtml).toContain('-66.9036');
    expect(esOkHtml).toContain('Capturar GPS');
    expect(esOkHtml).toContain('<canvas');
    expect(esOkHtml).toContain('Limpiar trazo');
    expect(esOkHtml).toContain('min-h-14');
    expect(esOkHtml).toContain('bg-checkout');
    expect(esOkHtml).toContain('Confirmar Entrega e-POD');

    const enMismatchHtml = renderWithProviders(
      usProfile,
      createElement(FleetDispatchPanel, {
        rpc: mockRpc,
        vehicles: [dryVehicle],
        orders: sampleOrders,
        ops: [],
        opsLoading: false,
        defaultLoadWeightKg: 650,
        defaultLoadPallets: 4,
        defaultRequiresColdChain: true,
        onStatus: noop,
        onError: noop,
      }),
    );

    expect(enMismatchHtml).toContain('role="alert"');
    expect(enMismatchHtml).toContain('COLD_CHAIN_REQUIRED');
    expect(enMismatchHtml).toContain('VEHICLE_CAPACITY_EXCEEDED');
    expect(enMismatchHtml).toContain('422');
    expect(enMismatchHtml).toContain('Capture GPS');
    expect(enMismatchHtml).toContain('Confirm e-POD Delivery');
  });

  it('renders LabelsAndFleetView Stitch 5C mobile handheld switcher in ES and EN', () => {
    const esHtml = renderWithProviders(
      veProfile,
      createElement(LabelsAndFleetView, { vocabulary: veProfile.vocabulary, rpc: mockRpc }),
    );
    expect(esHtml).toContain('href="/wms"');
    expect(esHtml).toContain('Escáner FEFO');
    expect(esHtml).toContain('Flota e-POD');
    expect(esHtml).toContain('sm:hidden');
    expect(esHtml).toContain('min-w-0');

    const enHtml = renderWithProviders(
      usProfile,
      createElement(LabelsAndFleetView, { vocabulary: usProfile.vocabulary, rpc: mockRpc }),
    );
    expect(enHtml).toContain('FEFO Scanner');
    expect(enHtml).toContain('Fleet e-POD');
  });

  it('maps snake_case fleet-and-qc rows in LabelsAndFleetView and shows clean defaults when vehicles list is empty', () => {
    const fleetHtml = renderWithProviders(
      veProfile,
      createElement(LabelsAndFleetView, {
        vocabulary: veProfile.vocabulary,
        rpc: mockRpc,
        initialTab: 'fleet',
      }),
      (qc) => {
        qc.setQueryData(['wms', 'vehicles'], { items: [coldVehicle] });
        qc.setQueryData(['wms', 'fleet-and-qc'], {
          fleetTrips: [{ id: 'trip-1', vehicle_code: 'VAN-88', status: 'delivered' }],
          cycleCounts: [{ id: 'cc-1', product_id: 'SKU-777', status: 'completed' }],
        });
      },
    );
    expect(fleetHtml).toContain('VAN-88');
    expect(fleetHtml).toContain('SKU-777');
    expect(fleetHtml).not.toContain('disabled=""');

    const emptyVehHtml = renderWithProviders(
      veProfile,
      createElement(FleetDispatchPanel, {
        rpc: mockRpc,
        vehicles: [],
        orders: [],
        ops: [],
        opsLoading: false,
        onStatus: noop,
        onError: noop,
      }),
    );
    expect(emptyVehHtml).toContain('disabled=""');
    expect(emptyVehHtml).toContain('Selecciona o registra un vehículo primero');
    expect(emptyVehHtml).toContain('Sin GPS capturado');
    expect(emptyVehHtml).toContain('0 kg');
    expect(emptyVehHtml).not.toContain('10.4806');
    expect(emptyVehHtml).not.toContain('420 / 1,200 kg');

    const enEmptyVehHtml = renderWithProviders(
      usProfile,
      createElement(FleetDispatchPanel, {
        rpc: mockRpc,
        vehicles: [],
        orders: [],
        ops: [],
        opsLoading: false,
        onStatus: noop,
        onError: noop,
      }),
    );
    expect(enEmptyVehHtml).toContain('disabled=""');
    expect(enEmptyVehHtml).toContain('Select or register a vehicle first');
    expect(enEmptyVehHtml).toContain('No GPS captured');
  });

  it('documents GS1-128, FEFO quarantine/transfer, Code128 bins, backorder picking & 360px e-POD in SOP_CHEAT_SHEETS sop-wms', () => {
    const sopWms = SOP_CHEAT_SHEETS.find((s) => s.id === 'sop-wms');
    expect(sopWms).toBeDefined();
    const combined = [
      sopWms!.title,
      ...sopWms!.shortcuts.map((s) => `${s.keys} ${s.action}`),
      ...sopWms!.checklist,
    ].join(' ');
    expect(combined).toContain('GS1-128');
    expect(combined).toContain('FEFO');
    expect(combined).toContain('transfer-lot');
    expect(combined).toContain('quarantine-lot');
    expect(combined).toContain('Code128');
    expect(combined).toContain('Backorder');
    expect(combined).toContain('360px');
    expect(combined).toContain('e-POD');
  });
});
