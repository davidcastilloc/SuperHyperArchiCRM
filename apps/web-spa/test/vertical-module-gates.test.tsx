import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { getDefaultRegionalCommerceConfig, type EditionPresetId } from '@shac/kernel';
import { describe, expect, it, vi } from 'vitest';
import { EDITION_PRESETS } from '../../../editions/presets/src/presets-catalog';
import { getCatalogStrings } from '../src/lib/catalogLocale';
import { MarketProfileProvider, type ActiveMarketProfile } from '../src/lib/marketProfile';
import { createRpcClient } from '../src/lib/rpc';
import { CatalogSkuInspectorCard } from '../src/views/CatalogSkuInspectorCard';
import { CatalogView } from '../src/views/CatalogView';
import { PosView } from '../src/views/PosView';

function profileFor(presetId: EditionPresetId): ActiveMarketProfile {
  const def = EDITION_PRESETS[presetId];
  return {
    tenantId: `ten-${presetId}`,
    editionPreset: def.id,
    activeModules: [...def.activeModules],
    vocabulary: def.vocabulary,
    regionPack: 'global',
    currency: { baseCurrency: 'USD', operatingCurrencies: ['USD'], rateSource: 'manual', enforceAccountCurrencyMatch: false },
    commerce: getDefaultRegionalCommerceConfig('global'),
  };
}

function renderFor(presetId: EditionPresetId, node: ReturnType<typeof createElement>, qc?: QueryClient) {
  const client = qc ?? new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderToStaticMarkup(
    createElement(QueryClientProvider, { client }, createElement(MarketProfileProvider, { profile: profileFor(presetId), children: node })),
  );
}

describe('@shac/web-spa vertical WMS module gates', () => {
  const sampleProduct = {
    id: 'prod-1', sku: 'SKU-100', gtin: null, name: 'Consulta / Servicio',
    categoryId: null, trackingMode: 'NONE' as const, basePriceMinor: 5000,
    costPriceMinor: 1500, primaryCurrency: 'USD', taxClass: 'EXEMPT' as const,
    taxRateBps: 0, isActive: true,
  };

  it('renders Receive Stock button in CatalogSkuInspectorCard only when onReceiveStock is provided', () => {
    const rpc = createRpcClient('https://edge.shac.local', {
      fetchImpl: vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(JSON.stringify({ items: [] }), { status: 200 })),
    });
    const label = getCatalogStrings('es').catalog.receiveFefo;
    const withoutWms = renderFor('hospitality-pms', createElement(CatalogSkuInspectorCard, {
      rpc, locale: 'es', product: sampleProduct, baseCurrency: 'USD', secondaryCurrency: 'USD',
      isDualCurrency: false, isSeniat: false, rateMicros: 1_000_000, receivePending: false,
      onEdit: () => {}, onStatus: () => {}, onError: () => {},
    }));
    expect(withoutWms).not.toContain(label);

    const withWms = renderFor('retail-pos', createElement(CatalogSkuInspectorCard, {
      rpc, locale: 'es', product: sampleProduct, baseCurrency: 'USD', secondaryCurrency: 'USD',
      isDualCurrency: false, isSeniat: false, rateMicros: 1_000_000, receivePending: false,
      onEdit: () => {}, onReceiveStock: () => {}, onStatus: () => {}, onError: () => {},
    }));
    expect(withWms).toContain(label);
  });

  it('mounts CatalogView safely without wms on hospitality-pms and clinic-practice', () => {
    const rpc = createRpcClient('https://edge.shac.local', {
      fetchImpl: vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(JSON.stringify({ items: [] }), { status: 200 })),
    });
    for (const preset of ['hospitality-pms', 'clinic-practice', 'retail-pos'] as EditionPresetId[]) {
      const html = renderFor(preset, createElement(CatalogView, { vocabulary: EDITION_PRESETS[preset].vocabulary, rpc }));
      expect(html).toContain(getCatalogStrings('en').catalog.newProduct);
    }
  });

  it('configures POS balancesQuery as disabled when wms module is missing (hospitality-pms)', () => {
    const fetchSpy = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(JSON.stringify({ items: [], lots: [], accounts: [] }), { status: 200 }));
    const rpc = createRpcClient('https://edge.shac.local', { fetchImpl: fetchSpy });

    const pmsQc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const pmsSpy = vi.spyOn(pmsQc, 'defaultQueryOptions');
    const pmsHtml = renderFor('hospitality-pms', createElement(PosView, { vocabulary: EDITION_PRESETS['hospitality-pms'].vocabulary, rpc }), pmsQc);
    expect(pmsHtml).toContain('Reserva');
    expect(fetchSpy.mock.calls.some(([url]) => String(url).includes('/api/branch/inventory/balances'))).toBe(false);
    const pmsCall = pmsSpy.mock.calls.find(([opts]) => Array.isArray(opts.queryKey) && opts.queryKey.join(':') === 'wms:balances:pos');
    expect(pmsCall?.[0].enabled).toBe(false);

    const retailQc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const retailSpy = vi.spyOn(retailQc, 'defaultQueryOptions');
    renderFor('retail-pos', createElement(PosView, { vocabulary: EDITION_PRESETS['retail-pos'].vocabulary, rpc }), retailQc);
    const retailCall = retailSpy.mock.calls.find(([opts]) => Array.isArray(opts.queryKey) && opts.queryKey.join(':') === 'wms:balances:pos');
    expect(retailCall?.[0].enabled).toBe(true);
  });
});
