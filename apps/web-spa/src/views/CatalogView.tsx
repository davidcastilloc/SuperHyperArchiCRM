import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Coins, FileSpreadsheet, Package, Plus } from 'lucide-react';
import { DataTable, EmptyState, FilterBar, KpiCard, PageHeader, StatusBadge } from '@shac/ui';
import { computeCatalogKpis, formatBpsPercent, formatRateMicrosDecimal } from '../lib/catalogHelpers';
import { getCatalogStrings } from '../lib/catalogLocale';
import { useEffectiveCommerce, useLocale, useMarketProfile, useMarketVocabulary } from '../lib/marketProfile';
import {
  CatalogCsvImportPanel,
  CatalogProductFormPanel,
  type CatalogCategoryOption,
  type CatalogProductItem,
} from './CatalogProductFormPanel';
import { CatalogSkuInspectorCard } from './CatalogSkuInspectorCard';
import { buildCatalogTableColumns } from './catalogTableColumns';
import { defaultRateInputForCurrency, INPUT_CLS, parseRateToMicros, readApiError, SELECT_CLS, type Phase2ViewProps } from './phase2-format';

type FilterChipId = 'all' | 'tax_16' | 'tax_8' | 'tax_0' | 'fefo';

/** Stitch 2A Master Catalog, 5-Layer Pricing Quote & Dual-Currency Label Studio. */
export function CatalogView({ rpc }: Phase2ViewProps) {
  const [locale] = useLocale();
  const s = getCatalogStrings(locale).catalog;
  const profile = useMarketProfile();
  const wmsEnabled = profile.activeModules.includes('wms');
  const vocabulary = useMarketVocabulary();
  const effective = useEffectiveCommerce();
  const queryClient = useQueryClient();

  const baseCurrency = effective.currency.baseCurrency;
  const secondaryCurrency = effective.secondaryCurrency ?? baseCurrency;
  const isDualCurrency = effective.isDualCurrency;
  const isSeniat = effective.commerce.localization.fiscalAdapter === 've_seniat_hka';

  const [search, setSearch] = useState('');
  const [chipId, setChipId] = useState<FilterChipId>('all');
  const [catFilter, setCatFilter] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [showCsv, setShowCsv] = useState(false);
  const [editingProduct, setEditingProduct] = useState<CatalogProductItem | null>(null);
  const [rateInput, setRateInput] = useState(() => defaultRateInputForCurrency(secondaryCurrency));
  const [rateDirty, setRateDirty] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const productsQuery = useQuery({
    queryKey: ['catalog', 'products', search],
    queryFn: async () => {
      const trimmed = search.trim();
      const res = await rpc.api.catalog.products.$get({
        query: trimmed ? { limit: '100', search: trimmed } : { limit: '100' },
      });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
  });

  const categoriesQuery = useQuery({
    queryKey: ['catalog', 'categories'],
    queryFn: async () => {
      const res = await rpc.api.catalog.categories.$get();
      if (!res.ok) return { items: [] as CatalogCategoryOption[] };
      return res.json();
    },
    staleTime: 60_000,
  });

  const latestRateQuery = useQuery({
    queryKey: ['catalog', 'rate-latest', baseCurrency, secondaryCurrency],
    queryFn: async () => {
      const res = await rpc.api.catalog.rates.latest.$get({ query: { from: baseCurrency, to: secondaryCurrency } });
      if (!res.ok) return { rate: null };
      return res.json();
    },
    enabled: isDualCurrency,
  });

  const batchesQuery = useQuery({
    queryKey: ['catalog', 'label-batches'],
    queryFn: async () => {
      const res = await rpc.api.catalog.labels.batches.$get();
      if (!res.ok) return { items: [], count30d: 0 };
      return res.json();
    },
  });

  useEffect(() => {
    const serverMicros = latestRateQuery.data?.rate?.rateMicros;
    if (serverMicros && !rateDirty) setRateInput(formatRateMicrosDecimal(serverMicros));
  }, [latestRateQuery.data?.rate?.rateMicros, rateDirty]);

  const rateMutation = useMutation({
    mutationFn: async () => {
      const rateMicros = Math.max(1, parseRateToMicros(rateInput));
      const res = await rpc.api.catalog.rates.$post({
        json: { clientMutationId: crypto.randomUUID(), fromCurrency: baseCurrency, toCurrency: secondaryCurrency, rateMicros, source: isSeniat ? 'BCV' : 'MANUAL' },
      });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: () => {
      setErrorMsg(null);
      setRateDirty(false);
      void queryClient.invalidateQueries({ queryKey: ['catalog'] });
      setFeedback(`Tasa ${baseCurrency} → ${secondaryCurrency} fijada (${rateInput})`);
    },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  const receiveLotMutation = useMutation({
    mutationFn: async (prod: CatalogProductItem) => {
      const res = await rpc.api.branch.inventory['receive-lot'].$post({
        json: { clientMutationId: crypto.randomUUID(), productId: prod.id, lotCode: `LOT-${prod.sku}-${Math.floor(Date.now() / 1000)}`, qty: 10, unitCostMinor: prod.costPriceMinor },
      });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: (_data, vars) => {
      setErrorMsg(null);
      setFeedback(`+10 u recibidas en ${vocabulary.branchSingular} para ${vars.sku}`);
      void queryClient.invalidateQueries({ queryKey: ['branch', 'inventory'] });
    },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  const categories = (categoriesQuery.data?.items ?? []).filter((c) => c.kind === 'product_category');
  const categoryMap = useMemo(() => new Map(categories.map((c) => [c.id, c.name])), [categories]);
  const allProducts = (productsQuery.data?.items ?? []) as CatalogProductItem[];

  const filteredProducts = useMemo(() => {
    return allProducts.filter((p) => {
      if (catFilter && p.categoryId !== catFilter) return false;
      if (chipId === 'tax_16') return p.taxRateBps >= 1500;
      if (chipId === 'tax_8') return p.taxRateBps > 0 && p.taxRateBps < 1500;
      if (chipId === 'tax_0') return p.taxRateBps === 0;
      if (chipId === 'fefo') return p.trackingMode === 'LOT' || p.trackingMode === 'LOT_EXPIRY' || p.trackingMode === 'SERIAL';
      return true;
    });
  }, [allProducts, catFilter, chipId]);

  const rateMicros = isDualCurrency ? parseRateToMicros(rateInput) : 1_000_000;
  const kpis = useMemo(
    () => computeCatalogKpis(allProducts, rateMicros, batchesQuery.data?.count30d ?? 0),
    [allProducts, rateMicros, batchesQuery.data?.count30d],
  );
  const selectedProduct = filteredProducts.find((p) => p.id === selectedId) ?? filteredProducts[0] ?? null;

  const columns = useMemo(
    () => buildCatalogTableColumns({ locale, categoryMap, isDualCurrency, isSeniat, rateMicros, secondaryCurrency }),
    [locale, categoryMap, isDualCurrency, isSeniat, rateMicros, secondaryCurrency],
  );

  return (
    <section className="min-w-0 space-y-4" data-slot="catalog-view">
      <PageHeader
        title={s.title}
        description={s.subtitle}
        onRefresh={() => void productsQuery.refetch()}
        refreshing={productsQuery.isFetching}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {isDualCurrency ? (
              <div className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border bg-card px-2 text-xs shadow-xs">
                <Coins className="size-3.5 text-muted-foreground" />
                <span className="font-medium text-muted-foreground">{s.rateLabel}:</span>
                <input
                  aria-label="Tasa de cambio"
                  type="text"
                  value={rateInput}
                  onChange={(e) => { setRateDirty(true); setRateInput(e.target.value); }}
                  className="w-16 bg-transparent font-mono font-semibold text-foreground outline-none tabular-nums"
                />
                <button
                  type="button"
                  disabled={rateMutation.isPending}
                  onClick={() => rateMutation.mutate()}
                  className="rounded bg-primary/10 px-2 py-1 text-[11px] font-semibold text-primary hover:bg-primary/20 disabled:opacity-50"
                >
                  {s.setRate}
                </button>
              </div>
            ) : null}
            <button type="button" onClick={() => setShowCsv((v) => !v)} className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border bg-background px-3 text-xs font-medium shadow-xs hover:bg-muted">
              <FileSpreadsheet className="size-3.5 text-muted-foreground" /><span>{s.importCsv}</span>
            </button>
            <button
              type="button"
              onClick={() => { setEditingProduct(null); setShowForm((prev) => (editingProduct ? true : !prev)); }}
              className="inline-flex h-9 items-center gap-1.5 rounded-md bg-primary px-3.5 text-xs font-semibold text-primary-foreground shadow-xs hover:bg-primary-hover"
            >
              <Plus className="size-3.5" /><span>{showForm && !editingProduct ? s.closeForm : s.newProduct}</span>
            </button>
          </div>
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard title={s.kpiSkus} value={kpis.totalSkus} comparisonLabel={`${kpis.totalSkus - kpis.fefoTrackedCount} std · ${kpis.fefoTrackedCount} FEFO`} />
        <KpiCard title={s.kpiMargin} value={formatBpsPercent(kpis.avgMarginBps)} headerAction={<StatusBadge label={s.kpiMarginFloor} tone="success" className="shrink-0 whitespace-nowrap" />} />
        <KpiCard title={isDualCurrency ? s.kpiRate : s.kpiBaseCurrency} value={isDualCurrency ? `${formatRateMicrosDecimal(kpis.rateMicros)} ${secondaryCurrency}` : baseCurrency} comparisonLabel={isDualCurrency ? `${baseCurrency} → ${secondaryCurrency}` : effective.regionPack.toUpperCase()} />
        <KpiCard title={s.kpiBatches} value={kpis.labelBatches30d} comparisonLabel={isDualCurrency ? 'Dual-Currency' : baseCurrency} />
      </div>

      {showForm ? (
        <CatalogProductFormPanel
          rpc={rpc} locale={locale} baseCurrency={baseCurrency} isSeniat={isSeniat} categories={categories} editingProduct={editingProduct}
          onClose={() => { setShowForm(false); setEditingProduct(null); }}
          onSaved={(msg, id) => { setErrorMsg(null); setFeedback(msg); setSelectedId(id); setShowForm(false); setEditingProduct(null); }}
        />
      ) : null}

      {showCsv ? (
        <CatalogCsvImportPanel rpc={rpc} locale={locale} onImported={(msg) => { setErrorMsg(null); setFeedback(msg); setShowCsv(false); }} onError={setErrorMsg} />
      ) : null}

      {errorMsg ? <p role="alert" className="rounded-md border border-status-error-border bg-status-error-bg px-3 py-2 text-xs font-medium text-status-error-text">{errorMsg}</p> : null}
      {feedback ? <p className="rounded-md border border-status-info-border bg-status-info-bg px-3 py-2 text-xs font-medium text-status-info-text">{feedback}</p> : null}

      <FilterBar
        searchValue={search}
        onSearchChange={setSearch}
        searchPlaceholder={s.searchPlaceholder}
        activeChipId={chipId}
        onSelectChip={(id) => setChipId(id as FilterChipId)}
        chips={[
          { id: 'all', label: s.filterAll, count: allProducts.length },
          ...(isSeniat ? [{ id: 'tax_16', label: 'IVA 16%' }, { id: 'tax_8', label: 'IVA 8%' }] : [{ id: 'tax_16', label: 'Tax >0%' }]),
          { id: 'tax_0', label: locale === 'en' ? 'Exempt 0%' : 'Exento 0%' },
          { id: 'fefo', label: s.filterFefo, count: kpis.fefoTrackedCount },
        ]}
        trailingItems={
          <select aria-label={s.allCategories} value={catFilter} onChange={(e) => setCatFilter(e.target.value)} className={SELECT_CLS}>
            <option value="">{s.allCategories}</option>
            {categories.map((cat) => <option key={cat.id} value={cat.id}>{cat.name}</option>)}
          </select>
        }
      />

      <div className="grid min-w-0 grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
        <DataTable
          columns={columns} data={filteredProducts} getRowId={(p) => p.id} loading={productsQuery.isLoading}
          selectedRowId={selectedProduct?.id ?? null} onRowClick={(p) => setSelectedId(p.id)}
          emptyTitle={s.emptyTitle} emptyDescription={s.emptyDesc} emptyActionLabel={s.newProduct}
          onEmptyAction={() => { setEditingProduct(null); setShowForm(true); }}
        />
        {selectedProduct ? (
          <CatalogSkuInspectorCard
            rpc={rpc} locale={locale} product={selectedProduct} baseCurrency={baseCurrency} secondaryCurrency={secondaryCurrency}
            isDualCurrency={isDualCurrency} isSeniat={isSeniat} rateMicros={rateMicros} receivePending={receiveLotMutation.isPending}
            onEdit={(p) => { setEditingProduct(p); setShowForm(true); }}
            onReceiveStock={wmsEnabled ? (p) => receiveLotMutation.mutate(p) : undefined}
            onStatus={(msg) => { setErrorMsg(null); setFeedback(msg); }}
            onError={setErrorMsg}
          />
        ) : (
          <EmptyState icon={<Package className="size-7" />} title={s.emptyTitle} description={s.emptyDesc} />
        )}
      </div>
    </section>
  );
}
