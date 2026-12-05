import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { getDefaultRegionalCommerceConfig } from '@shac/kernel';
import { AuthBranchGate, ShacAppShell } from '@shac/ui';
import { describe, expect, it, vi } from 'vitest';
import { MarketProfileProvider, type ActiveMarketProfile } from '../src/lib/marketProfile';
import { createRpcClient } from '../src/lib/rpc';
import { getWmsStrings } from '../src/lib/wmsLocale';
import { buildNavItems, getDefaultCollapsedGroups } from '../src/nav';
import { classifyOrderChannel, computeQuotesKpis } from '../src/lib/b2bMeshHelpers';
import { computeMarginBps, computeVariantSavingsBps } from '../src/lib/catalogHelpers';
import { CatalogSkuInspectorCard } from '../src/views/CatalogSkuInspectorCard';
import { CatalogStructureView } from '../src/views/CatalogStructureView';
import { CatalogView } from '../src/views/CatalogView';
import { CustomFieldsView } from '../src/views/CustomFieldsView';
import { DashboardView, getPresetPrimaryAction } from '../src/views/DashboardView';
import { FleetDispatchPanel } from '../src/views/FleetDispatchPanel';
import { IntegrationsHubView } from '../src/views/IntegrationsHubView';
import { PosCatalogGrid } from '../src/views/PosTipAndHeaderStrip';
import { QuotesView } from '../src/views/QuotesView';
import { formatOrderStatusEs, SalesOrdersView } from '../src/views/SalesOrdersView';
import { WmsPickingWorkbench } from '../src/views/WmsPickingWorkbench';
import { classifyFefoLotStatus, WmsView } from '../src/views/WmsView';

const veProfile: ActiveMarketProfile = {
  tenantId: 'ten-ve',
  editionPreset: 'omni-enterprise',
  activeModules: ['core', 'iam', 'customers', 'catalog', 'pos', 'wms'],
  vocabulary: {
    partySingular: 'Cliente',
    partyPlural: 'Clientes',
    orderSingular: 'Pedido',
    branchSingular: 'Sucursal',
    spaceSingular: 'Espacio',
    caseSingular: 'Expediente',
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

function renderWithProfile(profile: ActiveMarketProfile, node: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client: qc },
      createElement(MarketProfileProvider, { profile, children: node }),
    ),
  );
}

describe('UI/UX Freeze Guard (Screens #1, #3, #4, #5, #6A)', () => {
  it('locks #1 AuthBranchGate touch select vertical centering and 0px mobile header collisions in ShacAppShell', () => {
    const authHtml = renderToStaticMarkup(
      createElement(AuthBranchGate, {
        vocabulary: veProfile.vocabulary,
        branches: [{ id: 'org_1', name: 'Casa Matriz', orgPath: '/org_1' }],
        selectedBranchId: 'org_1',
        onSelectBranch: () => {},
        onPinSubmit: () => {},
      }),
    );
    expect(authHtml).toMatch(/id="shac-branch-select"[^>]*py-3 leading-5/);

    const shellHtml = renderToStaticMarkup(
      createElement(
        ShacAppShell,
        {
          profile: veProfile,
          branchName: 'Casa Matriz',
          navItems: buildNavItems(veProfile, 'es'),
          activeHref: '/wms',
          syncState: { status: 'online', pendingMutations: 0 },
          children: createElement('div', null, 'ok'),
        },
      ),
    );
    expect(shellHtml).toContain('hidden sm:inline-flex size-8');
    expect(shellHtml).toContain('hidden sm:inline size-3.5');
    expect(shellHtml).toContain('max-w-20 truncate sm:max-w-28');
  });

  it('locks #3 POS product card single-line pill row without vertical overflow', () => {
    const gridHtml = renderToStaticMarkup(
      createElement(PosCatalogGrid, {
        products: [
          {
            id: 'prod-1',
            sku: '07501234567893',
            name: 'Insulina NPH Frasco 10mL',
            basePriceMinor: 1850,
            taxRateBps: 0,
          },
        ],
        totalCount: 1,
        searchQuery: '',
        stockByProduct: new Map([['prod-1', 77]]),
        baseCurrency: 'USD',
        secondaryCurrency: 'VES',
        isDualCurrency: true,
        isSeniat: true,
        rateMicros: 54_750_000,
        seedPending: false,
        onAddToCart: () => {},
        onSeedDemo: () => {},
        onQuickCreate: () => {},
        seedLabel: 'Cargar',
      }),
    );
    expect(gridHtml).toContain('min-h-28 flex-col items-stretch justify-between overflow-hidden');
    expect(gridHtml).toContain('flex min-w-0 items-center justify-between gap-1');
    expect(gridHtml).toContain('Disp:77');
    expect(gridHtml).toContain('USD 18.50');
    expect(gridHtml).toContain('VES 1012.88');
  });

  it('locks #5 WMS FEFO export, 6-column table fit, Picking UnitStepper aria-labels & 360px e-POD geometry', () => {
    expect(typeof classifyFefoLotStatus).toBe('function');
    const wmsHtml = renderWithProfile(
      veProfile,
      createElement(WmsView, { vocabulary: veProfile.vocabulary, rpc: mockRpc }),
    );
    expect(wmsHtml).toContain('xl:grid-cols-[minmax(0,1fr)_304px]');

    const pickingHtml = renderWithProfile(
      veProfile,
      createElement(WmsPickingWorkbench, {
        rpc: mockRpc,
        products: [{ id: 'p1', sku: 'SKU-1', name: 'Prod' }],
        locations: [{ id: 'l1', code: 'BIN-1', name: 'Bin 1', locationKind: 'bin' }],
        pickings: [],
        pickingsLoading: false,
        lines: [{ key: 'k1', productId: 'p1', productLabel: 'Prod', demandedUnits: 2, doneUnits: 1 }],
        onLinesChange: () => {},
        onStatus: () => {},
      }),
    );
    expect(pickingHtml).toContain('aria-label="Solicitado"');
    expect(pickingHtml).toContain('aria-label="Solicitado -"');
    expect(pickingHtml).toContain('aria-label="Solicitado +"');
    expect(pickingHtml).toContain('aria-label="Despachado"');

    const fleetHtml = renderWithProfile(
      veProfile,
      createElement(FleetDispatchPanel, {
        rpc: mockRpc,
        vehicles: [{ id: 'v1', vehicleCode: 'VAN-01', plateNumber: 'AAA-111', driverName: 'Luis', isColdChain: true, maxWeightGrams: 500_000, maxPallets: 2 }],
        orders: [],
        ops: [],
        opsLoading: false,
        onStatus: () => {},
        onError: () => {},
      }),
    );
    expect(fleetHtml).toContain('py-2.5 text-sm leading-5');
    expect(fleetHtml).toContain('grid w-full min-w-0 grid-cols-2 gap-2 sm:w-auto sm:flex-1');
    expect(getWmsStrings('es').fleet.epodTab.length).toBeLessThanOrEqual(14);
    expect(getWmsStrings('en').fleet.epodTab.length).toBeLessThanOrEqual(14);
  });

  it('locks bilingual ES/EN sidebar navigation, collapsed groups, and Dashboard translation', () => {
    const enNav = buildNavItems(usProfile, 'en');
    expect(enNav.find((i) => i.href === '/catalog')?.label).toBe('Products & Rates');
    expect(enNav.find((i) => i.href === '/app-store')?.group).toBe('PLATFORM');
    expect(enNav.find((i) => i.href === '/wms-locations')?.group).toBe('CATALOG & LOGISTICS');
    expect(getDefaultCollapsedGroups('omni-enterprise').PLATFORM).toBe(true);
    expect(getPresetPrimaryAction({ editionPreset: 'retail-pos', activeModules: ['pos'], vocabulary: usProfile.vocabulary }, 'en').label).toBe('Open POS (F2)');

    const dashEnHtml = renderWithProfile(
      usProfile,
      createElement(DashboardView, { vocabulary: usProfile.vocabulary, rpc: mockRpc, onNavigate: () => {} }),
    );
    expect(dashEnHtml).toContain('Pending Tasks');
    expect(dashEnHtml).toContain('Open Pipeline');
    expect(dashEnHtml).toContain('Operational Activity by Module');
    expect(dashEnHtml).toContain('New Opportunities');
    expect(dashEnHtml).toContain('Customize');
  });

  it('locks #2 Catalog, Variants/Coupons & Custom Fields v_cf_* studio contracts', () => {
    expect(computeMarginBps(1850, 700)).toBe(6216);
    expect(computeVariantSavingsBps(8400, 750, 'Caja x 12')).toBe(667);

    const catHtml = renderWithProfile(
      veProfile,
      createElement(CatalogView, { vocabulary: veProfile.vocabulary, rpc: mockRpc }),
    );
    expect(catHtml).toContain('xl:grid-cols-[minmax(0,1fr)_320px]');
    expect(catHtml).toContain('truncate whitespace-nowrap');
    expect(catHtml).toContain('whitespace-nowrap');

    const inspHtml = renderWithProfile(
      veProfile,
      createElement(CatalogSkuInspectorCard, {
        rpc: mockRpc,
        locale: 'es',
        product: {
          id: 'p1', sku: '07501234567893', gtin: null, name: 'Insulina NPH',
          categoryId: null, trackingMode: 'LOT_EXPIRY', basePriceMinor: 1850,
          costPriceMinor: 700, primaryCurrency: 'USD', taxClass: 'EXEMPT',
          taxRateBps: 0, isActive: true,
        },
        baseCurrency: 'USD',
        secondaryCurrency: 'VES',
        isDualCurrency: true,
        isSeniat: true,
        rateMicros: 54_750_000,
        receivePending: false,
        onEdit: () => {},
        onReceiveStock: () => {},
        onStatus: () => {},
        onError: () => {},
      }),
    );
    expect(inspHtml).toContain('data-slot="barcode-svg"');
    expect(inspHtml).toContain('Cotización Motor 5-Capas');
    expect(inspHtml).toContain('Imprimir Lote');

    const structHtml = renderWithProfile(
      veProfile,
      createElement(CatalogStructureView, { vocabulary: veProfile.vocabulary, rpc: mockRpc }),
    );
    expect(structHtml).toContain('truncate whitespace-nowrap');
    expect(structHtml).toContain('Cupones &amp; Reglas Promocionales');

    const cfHtml = renderWithProfile(
      veProfile,
      createElement(CustomFieldsView, { vocabulary: veProfile.vocabulary, rpc: mockRpc }),
    );
    expect(cfHtml).toContain('Expand-Only DDL');
    expect(cfHtml).toContain("json_extract(custom_fields, &#x27;$.registro_sanitario&#x27;)");
    expect(cfHtml).toContain('whitespace-nowrap');
  });

  it('locks Screen #7 B2B Mesh, Quotes & Sales Orders (7A-7C) frozen contracts', () => {
    expect(classifyOrderChannel('b2b_mesh', 'b2b_mesh')).toBe('b2b_mesh');
    expect(classifyOrderChannel('b2b_order', 'wholesale_b2b')).toBe('wholesale_b2b');
    expect(
      computeQuotesKpis([
        { status: 'confirmed', grandTotalMinor: 1000 },
        { status: 'fulfilled', grandTotalMinor: 2000 },
      ]),
    ).toEqual({
      activeCount: 2,
      approvedCount: 1,
      totalQuotedMinor: 3000,
      conversionRateBps: 5000,
    });
    expect(formatOrderStatusEs('fulfilled')).toBe('Despachada');

    const meshHtml = renderWithProfile(
      veProfile,
      createElement(IntegrationsHubView, { vocabulary: veProfile.vocabulary, rpc: mockRpc }),
    );
    expect(meshHtml).toContain('Malla B2B, Buffer 24h &amp; Conectores');
    expect(meshHtml).toContain('Evaluador de Reorden B2B &amp; Buffer 24h');
    expect(meshHtml).toContain('xl:grid-cols-[minmax(0,1fr)_320px]');

    const quotesHtml = renderWithProfile(
      veProfile,
      createElement(QuotesView, { vocabulary: veProfile.vocabulary, rpc: mockRpc }),
    );
    expect(quotesHtml).toContain('Cotizaciones B2B &amp; Documentos Comerciales');
    expect(quotesHtml).toContain('truncate whitespace-nowrap');
    expect(quotesHtml).toContain('xl:grid-cols-[minmax(0,1fr)_320px]');

    const ordersHtml = renderWithProfile(
      veProfile,
      createElement(SalesOrdersView, { vocabulary: veProfile.vocabulary, rpc: mockRpc, onNavigate: () => {} }),
    );
    expect(ordersHtml).toContain('Órdenes de Venta &amp; Despacho B2B');
    expect(ordersHtml).toContain('Wholesale B2B');
    expect(ordersHtml).toContain('B2B Mesh');
    expect(ordersHtml).toContain('xl:grid-cols-[minmax(0,1fr)_320px]');
  });
});
