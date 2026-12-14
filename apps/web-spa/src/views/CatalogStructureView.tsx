import { useRef, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FolderTree, Layers, Pencil, Pause, Percent, Play, Plus, Trash2 } from 'lucide-react';
import { DataTable, KpiCard, PageHeader, SegmentedTabs, StatusBadge, type DataTableColumn } from '@shac/ui';
import { computeVariantSavingsBps, formatBpsPercent } from '../lib/catalogHelpers';
import { getCatalogStrings } from '../lib/catalogLocale';
import { useLocale } from '../lib/marketProfile';
import { CatalogPromotionsPanel } from './CatalogPromotionsPanel';
import { formatMinorUnits, INPUT_CLS, parseMajorToMinor, readApiError, SELECT_CLS, type Phase2ViewProps } from './phase2-format';

type TabId = 'categories' | 'variants' | 'promotions';

function formatCategoryKindLabel(kind: string, locale: 'es' | 'en'): string {
  if (kind === 'product_category') return locale === 'en' ? 'Category' : 'Categoría';
  if (kind === 'dictionary') return locale === 'en' ? 'Dictionary' : 'Diccionario';
  if (kind === 'brand') return locale === 'en' ? 'Brand' : 'Marca';
  return kind;
}

/** Stitch 2B Catalog Categories, Multi-Pack UOM Variants & Promotions Studio. */
export function CatalogStructureView({ rpc }: Phase2ViewProps) {
  const [locale] = useLocale();
  const s = getCatalogStrings(locale).structure;
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<TabId>('categories');
  const [promoFormOpen, setPromoFormOpen] = useState(false);
  const [editingCatId, setEditingCatId] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [kind, setKind] = useState<'product_category' | 'dictionary' | 'brand'>('product_category');
  const [productId, setProductId] = useState('');
  const [varSku, setVarSku] = useState('');
  const [varBarcode, setVarBarcode] = useState('');
  const [presName, setPresName] = useState('');
  const [overrideMajor, setOverrideMajor] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const catCodeRef = useRef<HTMLInputElement>(null);
  const varSkuRef = useRef<HTMLInputElement>(null);

  const catsQuery = useQuery({ queryKey: ['catalog', 'categories'], queryFn: async () => { const res = await rpc.api.catalog.categories.$get(); if (!res.ok) throw await readApiError(res); return res.json(); } });
  const varsQuery = useQuery({ queryKey: ['catalog', 'variants'], queryFn: async () => { const res = await rpc.api.catalog.variants.$get(); if (!res.ok) throw await readApiError(res); return res.json(); } });
  const prodsQuery = useQuery({ queryKey: ['catalog', 'products', 'struct-select'], queryFn: async () => { const res = await rpc.api.catalog.products.$get({ query: { limit: '100' } }); if (!res.ok) throw await readApiError(res); return res.json(); } });
  const promosCountQuery = useQuery({ queryKey: ['catalog', 'promotions'], queryFn: async () => { const res = await rpc.api.catalog.promotions.$get(); if (!res.ok) throw await readApiError(res); return res.json(); } });

  const saveCatMutation = useMutation({
    mutationFn: async () => {
      const payload = { kind, code: code.trim(), name: name.trim() };
      const res = editingCatId
        ? await rpc.api.catalog.categories[':id'].$patch({ param: { id: editingCatId } }, { init: { body: JSON.stringify(payload), headers: { 'content-type': 'application/json' } } })
        : await rpc.api.catalog.categories.$post({ json: payload });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: () => { setErrorMsg(null); setEditingCatId(null); setCode(''); setName(''); void queryClient.invalidateQueries({ queryKey: ['catalog', 'categories'] }); },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  const toggleCatMutation = useMutation({
    mutationFn: async ({ id, isActive }: { id: string; isActive: boolean }) => {
      const res = await rpc.api.catalog.categories[':id'].$patch({ param: { id } }, { init: { body: JSON.stringify({ isActive }), headers: { 'content-type': 'application/json' } } });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: () => { setErrorMsg(null); void queryClient.invalidateQueries({ queryKey: ['catalog', 'categories'] }); },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  const deleteCatMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await rpc.api.catalog.categories[':id'].$delete({ param: { id } });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: () => { setErrorMsg(null); if (editingCatId) { setEditingCatId(null); setCode(''); setName(''); } void queryClient.invalidateQueries({ queryKey: ['catalog', 'categories'] }); },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  const addVarMutation = useMutation({
    mutationFn: async () => {
      const targetProd = productId || prodsQuery.data?.items[0]?.id || '';
      const res = await rpc.api.catalog.variants.$post({
        json: { productId: targetProd, sku: varSku.trim(), barcode: varBarcode.trim() || undefined, presentationName: presName.trim() || 'Caja x 12', overridePriceMinor: overrideMajor.trim() ? parseMajorToMinor(overrideMajor) : undefined },
      });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: () => { setErrorMsg(null); setVarSku(''); setVarBarcode(''); setPresName(''); setOverrideMajor(''); void queryClient.invalidateQueries({ queryKey: ['catalog', 'variants'] }); },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  const cats = catsQuery.data?.items ?? [];
  const vars = varsQuery.data?.items ?? [];
  const prods = prodsQuery.data?.items ?? [];
  const promos = promosCountQuery.data?.items ?? [];
  const categoryCount = cats.filter((c) => c.kind === 'product_category').length;
  const dictCount = cats.length - categoryCount;
  const activeCoupons = promos.filter((p) => p.isActive).length;

  const prodById = new Map(prods.map((p) => [p.id, p]));
  type CatRow = (typeof cats)[number];
  type VarRow = (typeof vars)[number];

  const catCols: DataTableColumn<CatRow>[] = [
    { id: 'code', header: locale === 'en' ? 'Code' : 'Código', className: 'px-2.5', cell: (c) => <span className="font-mono text-xs font-medium">{c.code}</span> },
    { id: 'name', header: locale === 'en' ? 'Name' : 'Nombre', className: 'px-2.5', cell: (c) => <span className="text-xs font-semibold">{c.name}</span> },
    { id: 'kind', header: locale === 'en' ? 'Kind' : 'Tipo', className: 'px-2.5', cell: (c) => <StatusBadge label={formatCategoryKindLabel(c.kind, locale)} tone="info" /> },
    { id: 'st', header: locale === 'en' ? 'Status' : 'Estado', className: 'px-2.5', cell: (c) => <StatusBadge label={c.isActive ? s.activeDot : s.pausedDot} tone={c.isActive ? 'success' : 'neutral'} appearance="dot" /> },
    {
      id: 'actions',
      header: locale === 'en' ? 'Actions' : 'Acciones',
      align: 'right',
      className: 'px-2.5',
      cell: (c) => (
        <div className="flex items-center justify-end gap-1">
          <button type="button" onClick={() => { setEditingCatId(c.id); setKind(c.kind as 'product_category' | 'dictionary' | 'brand'); setCode(c.code); setName(c.name); catCodeRef.current?.focus(); }} className="inline-flex h-7 items-center gap-1 rounded border border-border px-2 text-[11px] hover:bg-muted">
            <Pencil className="size-3" /><span>{locale === 'en' ? 'Edit' : 'Editar'}</span>
          </button>
          <button type="button" onClick={() => toggleCatMutation.mutate({ id: c.id, isActive: !c.isActive })} className="inline-flex h-7 items-center gap-1 rounded border border-border px-2 text-[11px] hover:bg-muted">
            {c.isActive ? <Pause className="size-3" /> : <Play className="size-3" />}
            <span>{c.isActive ? (locale === 'en' ? 'Pause' : 'Desactivar') : (locale === 'en' ? 'Activate' : 'Activar')}</span>
          </button>
          <button type="button" onClick={() => deleteCatMutation.mutate(c.id)} className="inline-flex h-7 items-center rounded border border-status-error-border bg-status-error-bg/40 px-2 text-[11px] text-status-error-text hover:bg-status-error-bg" aria-label={locale === 'en' ? 'Delete' : 'Eliminar'}>
            <Trash2 className="size-3" />
          </button>
        </div>
      ),
    },
  ];

  const varCols: DataTableColumn<VarRow>[] = [
    {
      id: 'sku',
      header: locale === 'en' ? 'Variant SKU / EAN' : 'SKU Variante / EAN',
      className: 'px-2.5',
      cell: (v) => (
        <div className="space-y-0.5 font-mono">
          <p className="text-xs font-semibold text-foreground">{v.sku}</p>
          {v.barcode ? <p className="text-[11px] text-muted-foreground">{v.barcode}</p> : null}
        </div>
      ),
    },
    { id: 'pres', header: locale === 'en' ? 'Pack / UOM' : 'Presentación', className: 'px-2.5', cell: (v) => <StatusBadge label={v.presentationName} tone="info" /> },
    { id: 'prod', header: locale === 'en' ? 'Parent Product' : 'Producto Padre', className: 'px-2.5', cell: (v) => <span className="text-xs text-muted-foreground">{prodById.get(v.productId)?.name ?? v.productId}</span> },
    {
      id: 'price',
      header: locale === 'en' ? 'Override Price' : 'Precio Override',
      align: 'right',
      className: 'px-2.5',
      cell: (v) => {
        const parent = prodById.get(v.productId);
        const savingsBps = parent ? computeVariantSavingsBps(v.overridePriceMinor, parent.basePriceMinor, v.presentationName) : null;
        return (
          <div className="space-y-0.5 text-right">
            <p className="font-mono text-xs font-semibold tabular-nums">
              {v.overridePriceMinor !== null ? formatMinorUnits(v.overridePriceMinor, parent?.primaryCurrency ?? 'USD') : 'Base'}
            </p>
            {savingsBps !== null ? <StatusBadge label={`-${formatBpsPercent(savingsBps)} vs Base`} tone="success" /> : null}
          </div>
        );
      },
    },
  ];

  const primaryCtaLabel = tab === 'categories' ? s.newCategory : tab === 'variants' ? s.newVariant : s.newCoupon;

  function handlePrimaryCta() {
    if (tab === 'categories') catCodeRef.current?.focus();
    else if (tab === 'variants') varSkuRef.current?.focus();
    else setPromoFormOpen(true);
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (tab === 'categories' && code.trim() && name.trim()) saveCatMutation.mutate();
    if (tab === 'variants' && varSku.trim()) addVarMutation.mutate();
  }

  return (
    <section className="min-w-0 space-y-4" data-slot="catalog-structure-view">
      <PageHeader
        title={s.title}
        description={s.subtitle}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <SegmentedTabs
              activeId={tab}
              onSelect={(v) => setTab(v as TabId)}
              tabs={[
                { id: 'categories', label: s.tabCategories, count: cats.length, icon: <FolderTree className="hidden size-3.5 sm:inline" /> },
                { id: 'variants', label: s.tabVariants, count: vars.length, icon: <Layers className="hidden size-3.5 sm:inline" /> },
                { id: 'promotions', label: s.tabPromos, count: promos.length, icon: <Percent className="hidden size-3.5 sm:inline" /> },
              ]}
            />
            <button type="button" onClick={handlePrimaryCta} className="inline-flex h-9 items-center gap-1.5 rounded-md bg-primary px-3.5 text-xs font-semibold text-primary-foreground shadow-xs hover:bg-primary-hover">
              <Plus className="size-3.5" /><span>{primaryCtaLabel}</span>
            </button>
          </div>
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard title={s.kpiCats} value={categoryCount} />
        <KpiCard title={s.kpiBrands} value={dictCount} />
        <KpiCard title={s.kpiVariants} value={vars.length} />
        <KpiCard title={s.kpiCoupons} value={activeCoupons} comparisonLabel={s.pricingEngineLabel} />
      </div>

      {errorMsg ? <div role="alert" className="rounded-lg border border-status-error-border bg-status-error-bg px-3 py-2 text-xs text-status-error-text">{errorMsg}</div> : null}

      {tab !== 'promotions' ? (
        <>
          <form onSubmit={handleSubmit} className="grid grid-cols-1 items-end gap-3 rounded-xl border border-border bg-card p-4 shadow-xs md:grid-cols-5">
            {tab === 'categories' ? (
              <>
                <label className="space-y-1 text-xs">
                  <span className="font-medium text-muted-foreground">{locale === 'en' ? 'Kind' : 'Tipo'}</span>
                  <select value={kind} onChange={(e) => setKind(e.target.value as 'product_category' | 'dictionary' | 'brand')} className={`${SELECT_CLS} w-full`}>
                    <option value="product_category">{locale === 'en' ? 'Category' : 'Categoría'}</option>
                    <option value="dictionary">{locale === 'en' ? 'Dictionary' : 'Diccionario'}</option>
                    <option value="brand">{locale === 'en' ? 'Brand' : 'Marca'}</option>
                  </select>
                </label>
                <label className="space-y-1 text-xs">
                  <span className="font-medium text-muted-foreground">{locale === 'en' ? 'Code' : 'Código'}</span>
                  <input ref={catCodeRef} value={code} onChange={(e) => setCode(e.target.value)} placeholder="CAT-BEV" className={`${INPUT_CLS} w-full font-mono text-xs`} />
                </label>
                <label className="space-y-1 text-xs md:col-span-2">
                  <span className="font-medium text-muted-foreground">{locale === 'en' ? 'Name' : 'Nombre'}</span>
                  <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Bebidas & Café" className={`${INPUT_CLS} w-full`} />
                </label>
                <div className="flex items-center gap-1.5">
                  <button type="submit" disabled={saveCatMutation.isPending || !code.trim() || !name.trim()} className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-md bg-primary px-3 text-xs font-semibold text-primary-foreground disabled:opacity-50">
                    <Plus className="size-3.5" /><span>{editingCatId ? (locale === 'en' ? 'Update' : 'Actualizar') : (locale === 'en' ? 'Save' : 'Guardar')}</span>
                  </button>
                  {editingCatId ? (
                    <button type="button" onClick={() => { setEditingCatId(null); setCode(''); setName(''); }} className="h-9 rounded-md border border-border px-2.5 text-xs hover:bg-muted">
                      {locale === 'en' ? 'Cancel' : 'Cancelar'}
                    </button>
                  ) : null}
                </div>
              </>
            ) : (
              <>
                <label className="space-y-1 text-xs">
                  <span className="font-medium text-muted-foreground">{locale === 'en' ? 'Parent Product' : 'Producto Padre'}</span>
                  <select value={productId || prods[0]?.id || ''} onChange={(e) => setProductId(e.target.value)} className={`${SELECT_CLS} w-full`}>
                    {prods.map((p) => <option key={p.id} value={p.id}>{p.sku} · {p.name}</option>)}
                  </select>
                </label>
                <label className="space-y-1 text-xs">
                  <span className="font-medium text-muted-foreground">{locale === 'en' ? 'Variant SKU' : 'SKU Variante'}</span>
                  <input ref={varSkuRef} value={varSku} onChange={(e) => setVarSku(e.target.value)} placeholder="SKU-CAF-CAJA12" className={`${INPUT_CLS} w-full font-mono text-xs`} />
                </label>
                <label className="space-y-1 text-xs">
                  <span className="font-medium text-muted-foreground">{locale === 'en' ? 'Barcode EAN / GTIN' : 'Código EAN / GTIN'}</span>
                  <input value={varBarcode} onChange={(e) => setVarBarcode(e.target.value)} placeholder="7591234500124" className={`${INPUT_CLS} w-full font-mono text-xs`} />
                </label>
                <label className="space-y-1 text-xs">
                  <span className="font-medium text-muted-foreground">{locale === 'en' ? 'Presentation' : 'Presentación'}</span>
                  <input value={presName} onChange={(e) => setPresName(e.target.value)} placeholder="Caja x 12" className={`${INPUT_CLS} w-full`} />
                </label>
                <div className="flex items-end gap-2">
                  <label className="flex-1 space-y-1 text-xs">
                    <span className="font-medium text-muted-foreground">{locale === 'en' ? 'Override (USD)' : 'Precio (USD)'}</span>
                    <input value={overrideMajor} onChange={(e) => setOverrideMajor(e.target.value)} placeholder="84.00" className={`${INPUT_CLS} w-full font-mono tabular-nums`} />
                  </label>
                  <button type="submit" disabled={addVarMutation.isPending || !varSku.trim()} className="h-9 shrink-0 rounded-md bg-primary px-3.5 text-xs font-semibold text-primary-foreground disabled:opacity-50">
                    {locale === 'en' ? 'Create' : 'Crear'}
                  </button>
                </div>
              </>
            )}
          </form>

          <div className="grid min-w-0 grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
            {tab === 'categories' ? (
              <DataTable columns={catCols} data={cats} getRowId={(c) => c.id} loading={catsQuery.isLoading} emptyTitle={locale === 'en' ? 'No categories' : 'Sin categorías'} />
            ) : (
              <DataTable columns={varCols} data={vars} getRowId={(v) => v.id} loading={varsQuery.isLoading} emptyTitle={locale === 'en' ? 'No variants' : 'Sin variantes'} />
            )}
            <CatalogPromotionsPanel rpc={rpc} />
          </div>
        </>
      ) : (
        <CatalogPromotionsPanel rpc={rpc} expanded formOpen={promoFormOpen} onToggleForm={setPromoFormOpen} />
      )}
    </section>
  );
}
