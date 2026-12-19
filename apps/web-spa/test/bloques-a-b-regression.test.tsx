import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { getDefaultRegionalCommerceConfig } from '@shac/kernel';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { normalizeDataset } from '../src/a2ui-lab/live-data-engine';
import { KnowledgeBaseUploader } from '../src/components/ai/KnowledgeBaseUploader';
import { computeQuotesKpis } from '../src/lib/b2bMeshHelpers';
import { MarketProfileProvider, type ActiveMarketProfile } from '../src/lib/marketProfile';
import { createRpcClient } from '../src/lib/rpc';
import { buildNavItems, DEFAULT_PROFILE } from '../src/nav';
import { B2bReorderEvaluatorCard } from '../src/views/B2bReorderEvaluatorCard';
import { FinanceApAndReconPanel } from '../src/views/FinanceApAndReconPanel';
import { FinanceArPanel } from '../src/views/FinanceArPanel';
import { IamOrgsTable } from '../src/views/IamAdminPanels';
import { PosReceiptPanel } from '../src/views/PosReceiptPanel';
import { buildPosTaxChips, PosCatalogGrid } from '../src/views/PosTipAndHeaderStrip';
import { QuotesView } from '../src/views/QuotesView';

const veCommerce = getDefaultRegionalCommerceConfig('ve');
const omniEsProfile: ActiveMarketProfile = {
  ...DEFAULT_PROFILE,
  editionPreset: 'omni-enterprise',
  activeModules: [...DEFAULT_PROFILE.activeModules, 'automation', 'ai_agents', 'finance'],
  regionPack: 've',
  commerce: {
    ...veCommerce,
    localization: { ...veCommerce.localization, allowTaxExemptToggle: true },
  },
};

const mockRpc = createRpcClient('https://edge.shac.local', {
  fetchImpl: vi.fn(async () => new Response(JSON.stringify({ items: [] }), { status: 200 })),
});

describe('Bloque A & B TDD Regressions', () => {
  it('A2: keeps /quotes KPIs isolated from b2b_order rows when 0 quotes exist', () => {
    const kpis = computeQuotesKpis([], 2);
    expect(kpis.activeCount).toBe(0);
    expect(kpis.totalQuotedMinor).toBe(0);
    expect(kpis.approvedCount).toBe(2);
  });

  it('A3: exposes /automation in omni-enterprise nav matching "auto" search', () => {
    const items = buildNavItems(omniEsProfile, 'es');
    const autoItem = items.find((i) => i.href === '/automation');
    expect(autoItem).toBeDefined();
    expect(autoItem?.label.toLowerCase()).toContain('auto');
  });

  it('B1-B5: renders Spanish UI labels cleanly without raw English/enum constants', () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrap = (node: React.ReactNode) =>
      renderToStaticMarkup(
        <QueryClientProvider client={qc}>
          <MarketProfileProvider profile={omniEsProfile}>{node}</MarketProfileProvider>
        </QueryClientProvider>,
      );

    const posGridHtml = wrap(
      <PosCatalogGrid
        products={[{ id: 'p1', sku: 'SKU-CAF-500', name: 'Café 500g', basePriceMinor: 500, taxRateBps: 0 }]}
        stockByProduct={new Map([['p1', 20]])}
        totalCount={1}
        searchQuery=""
        seedPending={false}
        seedLabel="Demo"
        isSeniat={false}
        isDualCurrency={false}
        baseCurrency="USD"
        secondaryCurrency={null}
        rateMicros={1_000_000}
        onAddToCart={vi.fn()}
        onSeedDemo={vi.fn()}
        onQuickCreate={vi.fn()}
      />,
    );
    expect(posGridHtml).toContain('EXENTO');
    expect(posGridHtml).not.toContain('EXEMPT');
    expect(posGridHtml).toContain('SKU-CAF-500');

    const receiptHtml = wrap(
      <PosReceiptPanel
        cart={[]}
        cartTotalMinor={0}
        cartTotalVesMinor={0}
        usdInput="0"
        vesInput="0"
        onUsdChange={vi.fn()}
        onVesChange={vi.fn()}
        onUpdateQty={vi.fn()}
        isTaxExempt={false}
        onToggleTaxExempt={vi.fn()}
        onSelectCustomerClick={vi.fn()}
        onClearCart={vi.fn()}
        onFillRestante={vi.fn()}
        onSubmit={vi.fn()}
        submitting={false}
      />,
    );
    expect(receiptHtml).toContain('Exonerado: NO');

    const apHtml = wrap(
      <FinanceApAndReconPanel
        tab="ap"
        rpc={mockRpc}
        accounts={[]}
        journalEntries={[]}
        apBills={[
          {
            id: 'ap1',
            bill_or_expense_no: 'AP-01',
            vendorName: 'Prov 1',
            category: 'OPERATING',
            total_minor: 1000,
            balance_due_minor: 1000,
            currency: 'USD',
            status: 'OPEN',
          },
        ]}
        reconciliations={[]}
        finAccounts={[]}
        parties={[]}
        onFeedback={vi.fn()}
        onError={vi.fn()}
      />,
    );
    expect(apHtml).toContain('Operativo');
    expect(apHtml).toContain('Abierto');
    expect(apHtml).toContain('whitespace-nowrap');
    expect(apHtml).toContain('min-w-36');

    const iamHtml = wrap(
      <IamOrgsTable
        locale="es"
        orgs={[{ id: 'org1', name: 'Principal', treePath: '/org1', orgKind: 'company' }]}
        loading={false}
        editingOrgId={null}
        editOrgName=""
        onEditNameChange={vi.fn()}
        onStartEdit={vi.fn()}
        onSaveEdit={vi.fn()}
        onCancelEdit={vi.fn()}
        onDeleteOrg={vi.fn()}
        busy={false}
      />,
    );
    expect(iamHtml).toContain('Ruta jerárquica');
    expect(iamHtml).toContain('Empresa');

    const b2bHtml = wrap(
      <B2bReorderEvaluatorCard
        rpc={mockRpc}
        locale="es"
        defaultWindowHours={24}
        asnReceipts={[]}
        onEnqueued={vi.fn()}
        onError={vi.fn()}
      />,
    );
    expect(b2bHtml).toContain('En espera de consolidación');

    const chips = buildPosTaxChips([], [{ taxRateBps: 800 }, { taxRateBps: 1600 }], false, 'es');
    expect(chips.map((c) => c.label)).toEqual(['IVA 8%', 'IVA 16%']);

    const arHtml = wrap(
      <FinanceArPanel
        rpc={mockRpc}
        arInvoices={[
          {
            id: 'ar1',
            invoice_no: 'AR-01',
            party_id: 'p1',
            customerName: 'Cliente 1',
            source: 'customer_invoice',
            aging_bucket: '0-30',
            age_days: 5,
            total_minor: 5000,
            paid_minor: 0,
            balance_due_minor: 5000,
            currency: 'USD',
            status: 'OPEN',
          },
        ]}
        agingSummary={undefined}
        parties={[]}
        onFeedback={vi.fn()}
        onError={vi.fn()}
      />,
    );
    expect(arHtml).toContain('Abierto');
    expect(arHtml).not.toContain('>OPEN<');

    const kbHtml = wrap(<KnowledgeBaseUploader rpc={mockRpc} tenantId="t1" orgId="o1" initialDocs={[]} />);
    expect(kbHtml).not.toContain('(isPublic)');
    expect(kbHtml).toContain('Políticas');

    const ordDs = normalizeDataset('pos.orders', {
      items: [
        { id: '1', partyId: 'p1', grandTotalMinor: 100 },
        { id: '2', partyId: null, grandTotalMinor: 200 },
        { id: '3', partyId: 'p1', grandTotalMinor: 300 },
      ],
    });
    expect(ordDs.metrics.uniquePartiesCount).toBe(1);

    qc.setQueryData(['pos', 'quotes'], { items: [] });
    qc.setQueryData(['pos', 'orders', 'b2b-converted-count'], {
      items: [
        { id: 'b1', orderNumber: 'B2B-001', orderKind: 'b2b_order', status: 'fulfilled', grandTotalMinor: 34925, currency: 'USD', createdAt: '2026-12-18T00:00:00Z' },
        { id: 'b2', orderNumber: 'B2B-002', orderKind: 'b2b_order', status: 'fulfilled', grandTotalMinor: 10000, currency: 'USD', createdAt: '2026-12-18T00:00:00Z' },
      ],
    });
    const quotesHtml = wrap(<QuotesView vocabulary={omniEsProfile.vocabulary} rpc={mockRpc} />);
    expect(quotesHtml).toContain('B2B-001');
    expect(quotesHtml).toContain('B2B-002');
    expect(quotesHtml).not.toContain('Sin cotizaciones');
  });
});
