import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { getDefaultRegionalCommerceConfig } from '@shac/kernel';
import { describe, expect, it, vi } from 'vitest';
import { MarketProfileProvider, type ActiveMarketProfile } from '../src/lib/marketProfile';
import { createRpcClient } from '../src/lib/rpc';
import { DEFAULT_BRANCHES, DEFAULT_PROFILE } from '../src/nav';
import { defaultRateInputForCurrency, defaultRateMicrosForCurrency } from '../src/views/phase2-format';
import { QuotesView } from '../src/views/QuotesView';

describe('ADR-119 non-VES currency fallback guard', () => {
  it('returns null default rateMicros for EUR and preserves 54_750_000 for VES', () => {
    expect(defaultRateMicrosForCurrency('EUR')).toBeNull();
    expect(defaultRateMicrosForCurrency('VES')).toBe(54_750_000);
    expect(defaultRateInputForCurrency('EUR')).toBe('1.00');
    expect(defaultRateInputForCurrency('VES')).toBe('54.75');
  });

  it('renders dash (never 547.50) in QuotesView when secondaryCurrency is EUR and no D1 rate exists', () => {
    const eurProfile: ActiveMarketProfile = {
      ...DEFAULT_PROFILE,
      tenantId: 'ten_adr119',
      editionPreset: 'omni-enterprise',
      activeModules: ['core', 'iam', 'customers', 'catalog', 'pos', 'sales'],
      regionPack: 'global',
      currency: {
        baseCurrency: 'USD',
        operatingCurrencies: ['USD', 'EUR'],
        rateSource: 'manual',
        enforceAccountCurrencyMatch: false,
      },
      commerce: getDefaultRegionalCommerceConfig('global'),
      orgId: 'org_1',
      activeOrgId: 'org_1',
      branches: DEFAULT_BRANCHES,
    };
    const mockRpc = createRpcClient('https://edge.shac.local', {
      fetchImpl: vi.fn(async () => new Response(JSON.stringify({ ok: true, items: [] }), { status: 200 })),
    });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qc.setQueryData(['pos', 'quotes'], {
      items: [
        {
          id: 'qt_eur_1',
          orderNumber: 'QT-EUR-01',
          partyName: 'Global Client',
          currency: 'USD',
          grandTotalMinor: 1000,
          status: 'draft',
        },
      ],
    });
    qc.setQueryData(['catalog', 'rate-latest', 'USD', 'EUR'], { rate: null });
    qc.setQueryData(['pos', 'orders', 'quotes-count'], { items: [] });
    qc.setQueryData(['customers', 'parties', 'quotes-select'], { items: [] });
    qc.setQueryData(['catalog', 'products', 'quotes-select'], { items: [] });

    const html = renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(
          MarketProfileProvider,
          { profile: eurProfile, children: createElement(QuotesView, { vocabulary: eurProfile.vocabulary, rpc: mockRpc }) },
        ),
      ),
    );
    expect(html).toContain('QT-EUR-01');
    expect(html).toContain('—');
    expect(html).not.toContain('547.50');
    expect(html).not.toContain('54.75');
  });
});
