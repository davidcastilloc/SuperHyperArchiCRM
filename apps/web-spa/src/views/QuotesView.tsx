import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, ExternalLink, FileText, Printer } from 'lucide-react';
import { DataTable, EmptyState, KpiCard, PageHeader, SegmentedTabs, StatusBadge, type DataTableColumn } from '@shac/ui';
import { computeQuotesKpis } from '../lib/b2bMeshHelpers';
import { getB2bMeshStrings } from '../lib/b2bMeshLocale';
import { formatBpsPercent } from '../lib/catalogHelpers';
import { useEffectiveCommerce, useLocale, useMarketProfile } from '../lib/marketProfile';
import { MultiLineDocumentBuilder } from './MultiLineDocumentBuilder';
import { QuoteInspectorCard, type QuoteRowItem } from './QuoteInspectorCard';
import { defaultRateMicrosForCurrency, formatMinorUnits, readApiError, usdToVesMinor, type Phase2ViewProps } from './phase2-format';

/** Stitch 7B B2B Quotes, Multi-line Builder, Public Link & Order Conversion Console (/quotes). */
export function QuotesView({ vocabulary, rpc }: Phase2ViewProps) {
  const [locale] = useLocale();
  const s = getB2bMeshStrings(locale).quotes;
  const effective = useEffectiveCommerce();
  const profile = useMarketProfile();
  const queryClient = useQueryClient();

  const isDualCurrency = effective.isDualCurrency;
  const secondaryCurrency = effective.secondaryCurrency ?? 'VES';
  const branchName = profile.branches?.[0]?.name ?? 'Casa Matriz';

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [tabFilter, setTabFilter] = useState<'all' | 'quotes' | 'b2b'>('all');
  const [copiedOrder, setCopiedOrder] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const quotesQuery = useQuery({
    queryKey: ['pos', 'quotes'],
    queryFn: async () => {
      const res = await rpc.api.pos.orders.$get({ query: { orderKind: 'quote', limit: '50' } });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
  });

  const ordersCountQuery = useQuery({
    queryKey: ['pos', 'orders', 'b2b-converted-count'],
    queryFn: async () => {
      const res = await rpc.api.pos.orders.$get({ query: { orderKind: 'b2b_order', limit: '50' } });
      if (!res.ok) return { items: [] };
      return res.json();
    },
  });

  const partiesQuery = useQuery({
    queryKey: ['customers', 'parties', 'quotes-select'],
    queryFn: async () => {
      const res = await rpc.api.customers.parties.$get({ query: { limit: '50' } });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
  });

  const productsQuery = useQuery({
    queryKey: ['catalog', 'products', 'quotes-select'],
    queryFn: async () => {
      const res = await rpc.api.catalog.products.$get({ query: { limit: '50' } });
      if (!res.ok) return { items: [] };
      return res.json();
    },
  });

  const rateQuery = useQuery({
    queryKey: ['catalog', 'rate-latest', 'USD', secondaryCurrency],
    queryFn: async () => {
      const res = await rpc.api.catalog.rates.latest.$get({ query: { from: 'USD', to: secondaryCurrency } });
      if (!res.ok) return { rate: null };
      return res.json();
    },
    enabled: isDualCurrency,
  });

  const createMutation = useMutation({
    mutationFn: async (doc: { partyId?: string; lines: Array<{ productId?: string; sku: string; name: string; qty: number; unitPriceMinor: number; taxRateBps: number }>; notes?: string; validUntil?: string }) => {
      const res = await rpc.api.pos.quotes.$post({
        json: {
          partyId: doc.partyId,
          lines: doc.lines,
          notes: doc.notes,
          validUntil: doc.validUntil,
          currency: 'USD',
        },
      });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: (created) => {
      setErrorMsg(null);
      setSelectedId(created.id);
      setFeedback(`Cotización ${created.orderNumber} emitida (${created.lineCount ?? 1} líneas).`);
      void queryClient.invalidateQueries({ queryKey: ['pos', 'quotes'] });
    },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  const items = (quotesQuery.data?.items ?? []) as QuoteRowItem[];
  const b2bOrders = (ordersCountQuery.data?.items ?? []) as QuoteRowItem[];
  const parties = partiesQuery.data?.items ?? [];
  const products = productsQuery.data?.items ?? [];
  const rateMicros = rateQuery.data?.rate?.rateMicros ?? defaultRateMicrosForCurrency(secondaryCurrency);
  const kpis = useMemo(() => computeQuotesKpis(items, b2bOrders.length), [items, b2bOrders.length]);
  const visibleQuotes = useMemo(() => {
    if (tabFilter === 'quotes') return items;
    if (tabFilter === 'b2b') return b2bOrders;
    return [...items, ...b2bOrders];
  }, [tabFilter, items, b2bOrders]);
  const selectedQuote = visibleQuotes.find((q) => q.id === selectedId) ?? visibleQuotes[0] ?? null;

  function copyPublicQuoteLink(orderNumber: string) {
    const url = `${window.location.origin}/quote/${orderNumber}`;
    void navigator.clipboard?.writeText(url);
    setCopiedOrder(orderNumber);
    setTimeout(() => setCopiedOrder(null), 2000);
  }

  const columns: DataTableColumn<QuoteRowItem>[] = [
    { id: 'num', header: locale === 'en' ? 'Quote' : 'Cotización', className: 'px-2 whitespace-nowrap', cell: (q) => <span className="font-mono text-xs font-semibold">{q.orderNumber}</span> },
    { id: 'party', header: vocabulary.partySingular, className: 'px-2', cell: (q) => <span className="block max-w-36 truncate text-xs font-medium">{q.partyName ?? 'General'}</span> },
    {
      id: 'total',
      header: locale === 'en' ? 'Amount' : 'Monto',
      align: 'right',
      className: 'px-2 whitespace-nowrap',
      cell: (q) => (
        <div className="space-y-0.5 text-right font-mono tabular-nums">
          <p className="text-xs font-semibold">{formatMinorUnits(q.grandTotalMinor, q.currency)}</p>
          {isDualCurrency && q.currency === 'USD' ? (
            <p className="text-[11px] text-muted-foreground">{rateMicros !== null ? formatMinorUnits(usdToVesMinor(q.grandTotalMinor, rateMicros), secondaryCurrency) : '—'}</p>
          ) : null}
        </div>
      ),
    },
    {
      id: 'st',
      header: locale === 'en' ? 'Status' : 'Estado',
      className: 'px-2 whitespace-nowrap',
      cell: (q) => (
        <StatusBadge
          className="whitespace-nowrap"
          label={q.status === 'fulfilled' ? 'Aprobada' : q.status === 'cancelled' ? 'Rechazada' : 'Vigente'}
          tone={q.status === 'cancelled' ? 'error' : q.status === 'fulfilled' ? 'success' : 'info'}
          appearance="dot"
        />
      ),
    },
    {
      id: 'link',
      header: locale === 'en' ? 'Link' : 'Enlace',
      className: 'px-2 whitespace-nowrap',
      cell: (q) => (
        <div className="flex items-center gap-1.5">
          <button type="button" onClick={(e) => { e.stopPropagation(); copyPublicQuoteLink(q.orderNumber); }} className="inline-flex h-7 items-center gap-1 rounded border border-border px-2 text-[11px] font-medium hover:bg-muted">
            <Copy className="size-3" /><span>{copiedOrder === q.orderNumber ? s.copied : (locale === 'en' ? 'Copy' : 'Copiar')}</span>
          </button>
          <a href={`/quote/${q.orderNumber}`} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()} className="inline-flex h-7 items-center gap-1 rounded border border-border px-2 text-[11px] font-medium text-primary hover:bg-muted">
            <ExternalLink className="size-3" /><span>{locale === 'en' ? 'Open' : 'Abrir'}</span>
          </a>
        </div>
      ),
    },
  ];

  return (
    <section className="min-w-0 space-y-4" data-slot="quotes-view">
      <PageHeader
        title={s.title}
        description={s.subtitle}
        onRefresh={() => void quotesQuery.refetch()}
        refreshing={quotesQuery.isFetching}
        actions={
          <button type="button" onClick={() => window.print()} className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border bg-background px-3 text-xs font-medium shadow-xs hover:bg-muted">
            <Printer className="size-3.5 text-muted-foreground" /><span>{s.printPdf}</span>
          </button>
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard title={s.kpiActive} value={kpis.activeCount} comparisonLabel="B2B" />
        <KpiCard title={s.kpiAmount} value={formatMinorUnits(kpis.totalQuotedMinor, 'USD')} />
        <KpiCard title={s.kpiConversion} value={formatBpsPercent(kpis.conversionRateBps)} comparisonLabel={`${kpis.approvedCount} B2B`} />
        <KpiCard title={s.kpiApproved} value={kpis.approvedCount} />
      </div>

      {errorMsg ? <p role="alert" className="rounded-md border border-status-error-border bg-status-error-bg px-3 py-2 text-xs text-status-error-text">{errorMsg}</p> : null}
      {feedback ? <p className="rounded-md border border-status-info-border bg-status-info-bg px-3 py-2 text-xs font-medium text-status-info-text">{feedback}</p> : null}

      <MultiLineDocumentBuilder
        locale={locale}
        parties={parties}
        products={products}
        partyLabel={vocabulary.partySingular}
        submitLabel={s.issueQuote}
        pending={createMutation.isPending}
        onSubmitDocument={(doc) => createMutation.mutate(doc)}
      />

      <div className="space-y-3">
        <SegmentedTabs
          activeId={tabFilter}
          onSelect={(id) => setTabFilter(id as 'all' | 'quotes' | 'b2b')}
          tabs={[
            { id: 'all', label: locale === 'en' ? 'All' : 'Todas', count: items.length + b2bOrders.length },
            { id: 'quotes', label: locale === 'en' ? 'Quotes' : 'Cotizaciones', count: items.length },
            { id: 'b2b', label: locale === 'en' ? 'B2B Approved' : 'Aprobadas B2B', count: b2bOrders.length },
          ]}
        />
        <div className="grid min-w-0 grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
          <DataTable
            columns={columns} data={visibleQuotes} getRowId={(q) => q.id} loading={quotesQuery.isLoading || ordersCountQuery.isLoading}
            selectedRowId={selectedQuote?.id ?? null} onRowClick={(q) => setSelectedId(q.id)}
            emptyTitle={locale === 'en' ? 'No quotes' : 'Sin cotizaciones'}
            emptyDescription={locale === 'en' ? 'Create a quote to share with your customer.' : 'Crea un presupuesto formal para compartir con tu cliente.'}
          />
          {selectedQuote ? (
            <QuoteInspectorCard
              rpc={rpc} locale={locale} quote={selectedQuote} branchName={branchName}
              isDualCurrency={isDualCurrency} secondaryCurrency={secondaryCurrency} rateMicros={rateMicros}
              copiedOrder={copiedOrder} onCopyLink={copyPublicQuoteLink}
              onConverted={(ordNum) => { setErrorMsg(null); setFeedback(`Convertida a Orden B2B ${ordNum}.`); }}
              onError={setErrorMsg}
            />
          ) : (
            <EmptyState icon={<FileText className="size-7" />} title={locale === 'en' ? 'Select a quote' : 'Selecciona una cotización'} description={locale === 'en' ? 'Issue a quote to inspect PDF & B2B conversion.' : 'Emite una cotización para ver vista previa PDF y convertir.'} />
          )}
        </div>
      </div>
    </section>
  );
}
