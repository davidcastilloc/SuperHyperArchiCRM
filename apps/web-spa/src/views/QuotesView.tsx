import { useMemo, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, ExternalLink, FileText, Plus, Printer } from 'lucide-react';
import { DataTable, EmptyState, KpiCard, PageHeader, StatusBadge, type DataTableColumn } from '@shac/ui';
import { computeQuotesKpis } from '../lib/b2bMeshHelpers';
import { getB2bMeshStrings } from '../lib/b2bMeshLocale';
import { formatBpsPercent } from '../lib/catalogHelpers';
import { useEffectiveCommerce, useLocale, useMarketProfile } from '../lib/marketProfile';
import { QuoteInspectorCard, type QuoteRowItem } from './QuoteInspectorCard';
import {
  defaultRateMicrosForCurrency,
  formatMinorToInput,
  formatMinorUnits,
  INPUT_CLS,
  parseMajorToMinor,
  readApiError,
  SELECT_CLS,
  usdToVesMinor,
  type Phase2ViewProps,
} from './phase2-format';

/** Stitch 7B B2B Quotes, Public Link & Order Conversion Console (/quotes). */
export function QuotesView({ vocabulary, rpc }: Phase2ViewProps) {
  const [locale] = useLocale();
  const s = getB2bMeshStrings(locale).quotes;
  const effective = useEffectiveCommerce();
  const profile = useMarketProfile();
  const queryClient = useQueryClient();

  const isDualCurrency = effective.isDualCurrency;
  const secondaryCurrency = effective.secondaryCurrency ?? 'VES';
  const branchName = profile.branches?.[0]?.name ?? 'Casa Matriz';

  const [partyId, setPartyId] = useState('');
  const [productId, setProductId] = useState('');
  const [qty, setQty] = useState('1');
  const [totalMajor, setTotalMajor] = useState('450.00');
  const [selectedId, setSelectedId] = useState<string | null>(null);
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
      if (!res.ok) return { items: [] as Array<{ id: string; sku: string; name: string; basePriceMinor: number }> };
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
    mutationFn: async () => {
      const res = await rpc.api.pos.quotes.$post({
        json: {
          partyId: partyId || partiesQuery.data?.items[0]?.id,
          totalMinor: Math.max(100, parseMajorToMinor(totalMajor)),
          currency: 'USD',
        },
      });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: (created) => {
      setErrorMsg(null);
      setSelectedId(created.id);
      setFeedback(`Cotización ${created.orderNumber} emitida.`);
      void queryClient.invalidateQueries({ queryKey: ['pos', 'quotes'] });
    },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  const items = (quotesQuery.data?.items ?? []) as QuoteRowItem[];
  const convertedCount = ordersCountQuery.data?.items.length ?? 0;
  const parties = partiesQuery.data?.items ?? [];
  const products = productsQuery.data?.items ?? [];
  const rateMicros = rateQuery.data?.rate?.rateMicros ?? defaultRateMicrosForCurrency(secondaryCurrency);
  const kpis = useMemo(() => computeQuotesKpis(items, convertedCount), [items, convertedCount]);
  const selectedQuote = items.find((q) => q.id === selectedId) ?? items[0] ?? null;

  function recalcFromProduct(nextProdId: string, nextQty: string) {
    setProductId(nextProdId);
    setQty(nextQty);
    const prod = products.find((p) => p.id === nextProdId);
    const qNum = Math.max(1, Number.parseInt(nextQty, 10) || 1);
    if (prod) setTotalMajor(formatMinorToInput(prod.basePriceMinor * qNum));
  }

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
          <a
            href={`/quote/${q.orderNumber}`}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
            className="inline-flex h-7 items-center gap-1 rounded border border-border px-2 text-[11px] font-medium text-primary hover:bg-muted"
          >
            <ExternalLink className="size-3" /><span>{locale === 'en' ? 'Open' : 'Abrir'}</span>
          </a>
        </div>
      ),
    },
  ];

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!createMutation.isPending) createMutation.mutate();
  }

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

      <form onSubmit={handleSubmit} className="grid grid-cols-1 items-end gap-3 rounded-xl border border-border bg-card p-4 shadow-xs md:grid-cols-5">
        <label className="space-y-1 text-xs">
          <span className="font-medium text-muted-foreground">{vocabulary.partySingular}</span>
          <select value={partyId || parties[0]?.id || ''} onChange={(e) => setPartyId(e.target.value)} className={`${SELECT_CLS} w-full`}>
            <option value="">General / Mostrador</option>
            {parties.map((p) => <option key={p.id} value={p.id}>{p.displayName}</option>)}
          </select>
        </label>
        <label className="space-y-1 text-xs">
          <span className="font-medium text-muted-foreground">{locale === 'en' ? 'Base Product' : 'Producto Base'}</span>
          <select value={productId} onChange={(e) => recalcFromProduct(e.target.value, qty)} className={`${SELECT_CLS} w-full`}>
            <option value="">{locale === 'en' ? 'Manual amount' : 'Monto manual'}</option>
            {products.map((p) => <option key={p.id} value={p.id}>{p.sku} · {p.name}</option>)}
          </select>
        </label>
        <label className="space-y-1 text-xs">
          <span className="font-medium text-muted-foreground">{locale === 'en' ? 'Qty' : 'Cantidad'}</span>
          <input type="number" min={1} value={qty} onChange={(e) => recalcFromProduct(productId, e.target.value)} className={`${INPUT_CLS} w-full font-mono tabular-nums`} />
        </label>
        <label className="space-y-1 text-xs">
          <span className="font-medium text-muted-foreground">{locale === 'en' ? 'Amount (USD)' : 'Monto USD ($)'}</span>
          <input value={totalMajor} onChange={(e) => setTotalMajor(e.target.value)} placeholder="450.00" className={`${INPUT_CLS} w-full font-mono tabular-nums`} />
        </label>
        <button type="submit" disabled={createMutation.isPending} className="inline-flex h-9 items-center justify-center gap-1.5 rounded-md bg-primary px-3 text-xs font-semibold text-primary-foreground shadow-xs hover:bg-primary-hover">
          <Plus className="size-3.5" /><span>{s.issueQuote}</span>
        </button>
      </form>

      <div className="grid min-w-0 grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
        <DataTable
          columns={columns}
          data={items}
          getRowId={(q) => q.id}
          loading={quotesQuery.isLoading}
          selectedRowId={selectedQuote?.id ?? null}
          onRowClick={(q) => setSelectedId(q.id)}
          emptyTitle={locale === 'en' ? 'No quotes' : 'Sin cotizaciones'}
          emptyDescription={locale === 'en' ? 'Create a quote to share with your customer.' : 'Crea un presupuesto formal para compartir con tu cliente.'}
        />
        {selectedQuote ? (
          <QuoteInspectorCard
            rpc={rpc}
            locale={locale}
            quote={selectedQuote}
            branchName={branchName}
            isDualCurrency={isDualCurrency}
            secondaryCurrency={secondaryCurrency}
            rateMicros={rateMicros}
            copiedOrder={copiedOrder}
            onCopyLink={copyPublicQuoteLink}
            onConverted={(ordNum) => { setErrorMsg(null); setFeedback(`Convertida a Orden B2B ${ordNum}.`); }}
            onError={setErrorMsg}
          />
        ) : (
          <EmptyState icon={<FileText className="size-7" />} title={locale === 'en' ? 'Select a quote' : 'Selecciona una cotización'} description={locale === 'en' ? 'Issue a quote to inspect PDF & B2B conversion.' : 'Emite una cotización para ver vista previa PDF y convertir.'} />
        )}
      </div>
    </section>
  );
}
