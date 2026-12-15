import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { getDefaultRegionalCommerceConfig } from '@shac/kernel';
import { describe, expect, it, vi } from 'vitest';
import { LocaleContext, MarketProfileProvider, type ActiveMarketProfile } from '../src/lib/marketProfile';
import { findZeroStockLines, invalidatePartyQueries, PARTIES_PICKER_QUERY_KEY, POS_CUSTOMER_PICKER_STALE_TIME } from '../src/lib/posStockGuard';
import { createRpcClient } from '../src/lib/rpc';
import { PosCustomerPickerModal } from '../src/views/PosCustomerPickerModal';
import { PosReceiptPanel } from '../src/views/PosReceiptPanel';
import { PosZeroStockConfirmModal } from '../src/views/PosZeroStockConfirmModal';

const posCommerce = getDefaultRegionalCommerceConfig('us');

const posProfile: ActiveMarketProfile = {
  tenantId: 'ten_pos',
  editionPreset: 'retail-pos',
  activeModules: ['core', 'iam', 'customers', 'catalog', 'pos', 'wms'],
  vocabulary: {
    partySingular: 'Cliente', partyPlural: 'Clientes', orderSingular: 'Ticket',
    branchSingular: 'Sucursal', spaceSingular: 'Caja', caseSingular: 'Reclamo',
  },
  regionPack: 'global',
  currency: { baseCurrency: 'USD', operatingCurrencies: ['USD'], rateSource: 'manual', enforceAccountCurrencyMatch: false },
  commerce: posCommerce,
};

const mockRpc = createRpcClient('https://edge.shac.local', {
  fetchImpl: vi.fn(async () => new Response(JSON.stringify({ items: [] }), { status: 200 })),
});

describe('POS Customer Cache Invalidation & Zero-Stock Guard UI', () => {
  it('invalidates POS customer picker query without reload and configures fresh fetch', () => {
    expect(POS_CUSTOMER_PICKER_STALE_TIME).toBe(0);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qc.setQueryData([PARTIES_PICKER_QUERY_KEY[0], PARTIES_PICKER_QUERY_KEY[1], 'pos-cart-picker', ''], {
      items: [{ id: 'p_new', displayName: '[QA-WRITE] Paciente POS', taxIdType: 'VAT', taxIdNumber: 'N/A', primaryEmail: 'qa-write-paciente@example.com' }],
    });
    invalidatePartyQueries(qc);
    const state = qc.getQueryState([PARTIES_PICKER_QUERY_KEY[0], PARTIES_PICKER_QUERY_KEY[1], 'pos-cart-picker', '']);
    expect(state?.isInvalidated).toBe(true);

    const html = renderToStaticMarkup(
      createElement(QueryClientProvider, {
        client: qc,
        children: createElement(PosCustomerPickerModal, {
          open: true,
          onClose: () => {},
          rpc: mockRpc,
          locale: 'es',
          localization: posCommerce.localization,
          selectedCustomer: { displayName: 'Walk-in Customer', taxIdType: 'VAT', taxIdNumber: 'ANONYMOUS' },
          onSelectCustomer: () => {},
        }),
      }),
    );
    expect(html).toContain('[QA-WRITE] Paciente POS');
  });

  it('flags zero-stock lines in cart and renders confirmation dialog when WMS is active', () => {
    const cart = [{ productId: 'prod_arroz', sku: 'SKU-ARROZ-1K', name: 'Arroz Blanco 1kg', unitPriceMinor: 125, qty: 1, taxRateBps: 0 }];
    const stock = new Map<string, number>([['prod_arroz', 0]]);
    const flagged = findZeroStockLines(cart, stock, true);
    expect(flagged).toHaveLength(1);
    expect(findZeroStockLines(cart, stock, false)).toHaveLength(0);

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const receiptHtml = renderToStaticMarkup(
      createElement(QueryClientProvider, {
        client: qc,
        children: createElement(MarketProfileProvider, {
          profile: posProfile,
          children: createElement(LocaleContext.Provider, {
            value: ['es', () => {}],
            children: createElement(PosReceiptPanel, {
              cart, cartTotalMinor: 125, cartTotalVesMinor: 0, rateMicros: 1_000_000,
              submitting: false, paymentProcessed: false, hasLastReceipt: false,
              stockByProduct: stock, wmsActive: true,
              usdInput: '0.00', vesInput: '0.00', onUsdChange: () => {}, onVesChange: () => {}, onFillRestante: () => {},
              onUpdateQty: () => {}, onOpenLineQty: () => {}, onRemoveLine: () => {},
              onClearCart: () => {}, onOpenTender: () => {}, onSubmit: (e) => e.preventDefault(),
            }),
          }),
        }),
      }),
    );
    expect(receiptHtml).toContain('Sin stock (0 u)');

    const modalHtml = renderToStaticMarkup(
      createElement(PosZeroStockConfirmModal, {
        open: true,
        locale: 'es',
        flaggedLines: flagged,
        onCancel: () => {},
        onConfirmOverdraft: () => {},
      }),
    );
    expect(modalHtml).toContain('SKU-ARROZ-1K');
    expect(modalHtml).toContain('0 u');
    expect(modalHtml).toContain('Permitir venta en descubierto');
  });
});
