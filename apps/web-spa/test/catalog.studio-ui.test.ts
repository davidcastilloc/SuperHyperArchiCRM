import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { getDefaultRegionalCommerceConfig } from '@shac/kernel';
import { describe, expect, it, vi } from 'vitest';
import { MarketProfileProvider, LocaleContext, type ActiveMarketProfile } from '../src/lib/marketProfile';
import { createRpcClient } from '../src/lib/rpc';
import type { UiLocale } from '../src/lib/posLocale';
import { CatalogSkuInspectorCard } from '../src/views/CatalogSkuInspectorCard';
import { CatalogStructureView } from '../src/views/CatalogStructureView';
import { CatalogView } from '../src/views/CatalogView';
import { CustomFieldsView } from '../src/views/CustomFieldsView';
import { PromotionsView } from '../src/views/PromotionsView';

const veProfile: ActiveMarketProfile = {
  tenantId: 'ten-ve',
  editionPreset: 'omni-enterprise',
  activeModules: ['core', 'iam', 'catalog', 'pos', 'wms'],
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

const mockRpc = createRpcClient('https://edge.shac.local', {
  fetchImpl: vi.fn(async () => new Response(JSON.stringify({ items: [], count30d: 0 }), { status: 200 })),
});

function renderStudio(locale: UiLocale, node: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client: qc },
      createElement(
        MarketProfileProvider,
        {
          profile: veProfile,
          children: createElement(LocaleContext.Provider, { value: [locale, () => {}], children: node }),
        },
      ),
    ),
  );
}

describe('Screen #2 Catalog, Labels & Custom Fields Studio UI SSR', () => {
  it('renders 2A CatalogView KPIs, FX pill and Bilingual ES/EN titles cleanly', () => {
    const htmlEs = renderStudio('es', createElement(CatalogView, { vocabulary: veProfile.vocabulary, rpc: mockRpc }));
    expect(htmlEs).toContain('Productos y Tarifas');
    expect(htmlEs).toContain('SKUs Activos');
    expect(htmlEs).toContain('Margen Promedio');
    expect(htmlEs).toContain('Tasa BCV Vigente');
    expect(htmlEs).toContain('Lotes Etiquetas (30d)');
    expect(htmlEs).toContain('truncate whitespace-nowrap');
    expect(htmlEs).toContain('leading-5');

    const htmlEn = renderStudio('en', createElement(CatalogView, { vocabulary: veProfile.vocabulary, rpc: mockRpc }));
    expect(htmlEn).toContain('Products &amp; Rates');
    expect(htmlEn).toContain('Active SKUs');
    expect(htmlEn).toContain('Label Batches (30d)');
  });

  it('renders 2A CatalogSkuInspectorCard with 5-layer quote, Omnibus 30d and Code128 SVG preview', () => {
    const html = renderStudio(
      'es',
      createElement(CatalogSkuInspectorCard, {
        rpc: mockRpc,
        locale: 'es',
        product: {
          id: 'prod-1',
          sku: '07501234567893',
          gtin: '07501234567893',
          name: 'Insulina NPH Frasco 10mL',
          categoryId: null,
          trackingMode: 'LOT_EXPIRY',
          basePriceMinor: 1850,
          costPriceMinor: 700,
          primaryCurrency: 'USD',
          taxClass: 'EXEMPT',
          taxRateBps: 0,
          isActive: true,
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
    expect(html).toContain('Cotización Motor 5-Capas');
    expect(html).toContain('Omnibus 30d');
    expect(html).toContain('Hablador');
    expect(html).toContain('28×18');
    expect(html).toContain('QR');
    expect(html).toContain('data-slot="barcode-svg"');
    expect(html).toContain('USD 18.50');
    expect(html).toContain('VES 1012.88');
    expect(html).toContain('Imprimir Lote');
  });

  it('renders 2B CatalogStructureView and PromotionsView with SegmentedTabs and coupons split', () => {
    const structHtml = renderStudio('es', createElement(CatalogStructureView, { vocabulary: veProfile.vocabulary, rpc: mockRpc }));
    expect(structHtml).toContain('Categorías, Variantes &amp; Promociones');
    expect(structHtml).toContain('Variantes');
    expect(structHtml).toContain('Cupones &amp; Reglas Promocionales');
    expect(structHtml).toContain('truncate whitespace-nowrap');

    const promoHtml = renderStudio('en', createElement(PromotionsView, { vocabulary: veProfile.vocabulary, rpc: mockRpc }));
    expect(promoHtml).toContain('Promotions &amp; Coupons');
    expect(promoHtml).toContain('Active Coupons');
  });

  it('renders 2C CustomFieldsView with compact schema table, live CustomFieldsSection preview and exact D1 DDL', () => {
    const html = renderStudio('es', createElement(CustomFieldsView, { vocabulary: veProfile.vocabulary, rpc: mockRpc }));
    expect(html).toContain('Expand-Only DDL');
    expect(html).toContain('Vista Previa en Formulario (CustomFieldsSection)');
    expect(html).toContain('ALTER TABLE cat_products ADD COLUMN v_cf_registro_sanitario TEXT GENERATED ALWAYS AS (json_extract(custom_fields, &#x27;$.registro_sanitario&#x27;)) VIRTUAL;');
    expect(html).toContain('CREATE INDEX IF NOT EXISTS idx_cat_products_v_cf_registro_sanitario ON cat_products (tenant_id, v_cf_registro_sanitario);');
    expect(html).toContain('truncate whitespace-nowrap');
  });
});
