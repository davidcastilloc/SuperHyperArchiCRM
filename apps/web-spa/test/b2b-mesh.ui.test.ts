import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { getDefaultRegionalCommerceConfig } from '@shac/kernel';
import { describe, expect, it, vi } from 'vitest';
import { LocaleContext, MarketProfileProvider, type ActiveMarketProfile } from '../src/lib/marketProfile';
import type { UiLocale } from '../src/lib/posLocale';
import { createRpcClient } from '../src/lib/rpc';
import { B2bReorderEvaluatorCard } from '../src/views/B2bReorderEvaluatorCard';
import { IntegrationsHubView } from '../src/views/IntegrationsHubView';
import { OrderInspectorCard } from '../src/views/OrderInspectorCard';
import { QuoteInspectorCard } from '../src/views/QuoteInspectorCard';
import { QuotesView } from '../src/views/QuotesView';
import { SalesOrdersView } from '../src/views/SalesOrdersView';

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

const mockRpc = createRpcClient('https://edge.shac.local', {
  fetchImpl: vi.fn(async () => new Response(JSON.stringify({ items: [], consolidatedBatches: [], pendingItems: [], asnReceipts: [] }), { status: 200 })),
});

function renderB2b(locale: UiLocale, node: ReactNode) {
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

describe('Screen #7 B2B Mesh, Quotes & Sales Orders UI SSR', () => {
  it('renders 7A IntegrationsHubView & B2bReorderEvaluatorCard cleanly in ES & EN', () => {
    const htmlEs = renderB2b('es', createElement(IntegrationsHubView, { vocabulary: veProfile.vocabulary, rpc: mockRpc }));
    expect(htmlEs).toContain('Malla B2B, Buffer 24h &amp; Conectores');
    expect(htmlEs).toContain('Evaluador de Reorden B2B &amp; Buffer 24h');
    expect(htmlEs).toContain('En espera de consolidación');

    const evalEn = renderB2b(
      'en',
      createElement(B2bReorderEvaluatorCard, {
        rpc: mockRpc,
        locale: 'en',
        defaultWindowHours: 24,
        asnReceipts: [{ id: 'a1', pickingNumber: 'ASN-1234', status: 'done', createdAt: 1000 }],
        onEnqueued: () => {},
        onError: () => {},
      }),
    );
    expect(evalEn).toContain('Evaluate &amp; Enqueue in 24h Buffer');
    expect(evalEn).toContain('View Received ASN Envelopes (1)');
  });

  it('renders 7B QuotesView & QuoteInspectorCard with SELECT_CLS and B2B conversion button', () => {
    const html = renderB2b('es', createElement(QuotesView, { vocabulary: veProfile.vocabulary, rpc: mockRpc }));
    expect(html).toContain('Cotizaciones B2B &amp; Documentos Comerciales');
    expect(html).toContain('truncate whitespace-nowrap');

    const insp = renderB2b(
      'es',
      createElement(QuoteInspectorCard, {
        rpc: mockRpc,
        locale: 'es',
        quote: { id: 'q1', orderNumber: 'QT-841290', partyName: 'Farmacia Central', currency: 'USD', grandTotalMinor: 124_000, status: 'confirmed' },
        branchName: 'Casa Matriz',
        isDualCurrency: true,
        secondaryCurrency: 'VES',
        rateMicros: 54_750_000,
        copiedOrder: null,
        onCopyLink: () => {},
        onConverted: () => {},
        onError: () => {},
      }),
    );
    expect(insp).toContain('QT-841290');
    expect(insp).toContain('/quote/QT-841290');
    expect(insp).toContain('Convertir a Orden B2B');
  });

  it('renders 7C SalesOrdersView & OrderInspectorCard cleanly in ES & EN', () => {
    const html = renderB2b('es', createElement(SalesOrdersView, { vocabulary: veProfile.vocabulary, rpc: mockRpc, onNavigate: () => {} }));
    expect(html).toContain('Órdenes de Venta &amp; Despacho B2B');
    expect(html).toContain('Wholesale B2B');
    expect(html).toContain('B2B Mesh');

    const insp = renderB2b(
      'es',
      createElement(OrderInspectorCard, {
        rpc: mockRpc,
        locale: 'es',
        order: {
          id: 'o1', orderNumber: 'ORD-B2B-904', orderKind: 'b2b_order', channelId: 'wholesale_b2b',
          registerId: null, partyName: 'Distribuidora Norte', currency: 'USD',
          netSubtotalMinor: 110_000, taxTotalMinor: 17_600, grandTotalMinor: 127_600,
          paidTotalMinor: 127_600, fulfillmentStatus: 'unfulfilled', status: 'confirmed', createdAt: 1000,
        },
        partyFallback: 'Cliente Mostrador',
        statusLabel: 'Confirmada',
        statusTone: 'info',
        onNavigate: () => {},
        onUpdated: () => {},
        onError: () => {},
      }),
    );
    expect(insp).toContain('ORD-B2B-904');
    expect(insp).toContain('Abrir Picking en WMS');
    expect(insp).toContain('Despachar');
    expect(insp).toContain('Venta POS');
  });
});
