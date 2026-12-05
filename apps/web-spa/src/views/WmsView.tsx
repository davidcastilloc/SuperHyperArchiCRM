import { useMemo, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, MapPin, PackageCheck, ScanBarcode, Snowflake, Truck } from 'lucide-react';
import { DataTable, KpiCard, PageHeader, SegmentedTabs, StatusBadge, type DataTableColumn } from '@shac/ui';
import { useLocale } from '../lib/marketProfile';
import { findProductByScanCode, useGlobalBarcodeHid } from '../lib/usePosScanner';
import { computeWmsFefoKpis, parseWmsGs1Scan, rankFefoLots, type RankedFefoLot } from '../lib/wmsHelpers';
import { getWmsStrings } from '../lib/wmsLocale';
import { INPUT_CLS, parseMajorToMinor, parseNonNegInt, readApiError, type Phase2ViewProps } from './phase2-format';
import { WmsFefoInspectorCard, type WmsLotItem } from './WmsFefoInspectorCard';
import { WmsPickingWorkbench, type PickingDraftLine } from './WmsPickingWorkbench';

export { classifyFefoLotStatus } from '../lib/wmsHelpers';

type WmsTab = 'receive' | 'balances' | 'picking';
type LotFilter = 'all' | 'fefoSoon' | 'valid' | 'blocked' | 'coldChain';

interface ProductRow {
  id: string;
  sku: string;
  name: string;
  gtin?: string | null;
  barcode?: string | null;
}

interface LocationRow {
  id: string;
  code: string;
  name: string;
  locationKind: string;
  isColdChain?: boolean;
}

function formatUtcDate(epochMs: number | null | undefined): string {
  return epochMs != null && Number.isFinite(epochMs) ? new Date(epochMs).toISOString().slice(0, 10) : '—';
}

/** Stitch 5A Consola WMS & Semáforo FEFO + Recepción GS1-128 + Picking Doble Partida. */
export function WmsView({ vocabulary, rpc }: Phase2ViewProps) {
  const [locale] = useLocale();
  const s = getWmsStrings(locale);
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<WmsTab>('balances');
  const [lotFilter, setLotFilter] = useState<LotFilter>('all');
  const [scanText, setScanText] = useState('');
  const [scanFilter, setScanFilter] = useState('');
  const [selectedLotKey, setSelectedLotKey] = useState<string | null>(null);
  const [binCode, setBinCode] = useState('');
  const [productId, setProductId] = useState('');
  const [lotCode, setLotCode] = useState('LOT-MAIN-01');
  const [receiveQty, setReceiveQty] = useState('20');
  const [unitCostMajor, setUnitCostMajor] = useState('7.00');
  const [expiryDate, setExpiryDate] = useState('');
  const [gs1Barcode, setGs1Barcode] = useState('');
  const [pickingLines, setPickingLines] = useState<PickingDraftLine[]>([]);
  const [feedback, setFeedback] = useState<{ tone: 'info' | 'warning'; text: string } | null>(null);

  const productsQuery = useQuery({
    queryKey: ['catalog', 'products', 'wms-select'],
    queryFn: async () => {
      const res = await rpc.api.catalog.products.$get({ query: { limit: '100' } });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
  });

  const locationsQuery = useQuery({
    queryKey: ['wms', 'locations', 'wms-select'],
    queryFn: async () => {
      const res = await rpc.api.wms.locations.$get();
      if (!res.ok) return { items: [] as LocationRow[] };
      return res.json();
    },
  });

  const balancesQuery = useQuery({
    queryKey: ['wms', 'balances'],
    queryFn: async () => {
      const res = await rpc.api.branch.inventory.balances.$get({ query: {} });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
  });

  const pickingsQuery = useQuery({
    queryKey: ['wms', 'pickings'],
    queryFn: async () => {
      const res = await rpc.api.wms.pickings.$get({ query: { limit: '50' } });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
  });

  const products = (productsQuery.data?.items ?? []) as ProductRow[];
  const locations = (locationsQuery.data?.items ?? []) as LocationRow[];
  const pickings = pickingsQuery.data?.items ?? [];
  const activeProductId = productId || products[0]?.id || '';
  const productById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const coldBins = useMemo(() => new Set(locations.filter((l) => l.isColdChain).map((l) => l.code)), [locations]);

  const rawLots = ((balancesQuery.data as { lots?: WmsLotItem[] } | undefined)?.lots ?? []);
  const rankedLots = useMemo(() => rankFefoLots(rawLots, Date.now(), locale), [rawLots, locale]);
  const kpis = useMemo(() => computeWmsFefoKpis(rawLots), [rawLots]);

  function handleBarcodeScan(rawCode: string) {
    const code = rawCode.trim();
    if (!code) {
      setScanFilter('');
      return;
    }
    const gs1 = parseWmsGs1Scan(code);
    const matchedProd = (gs1.gtin ? findProductByScanCode(products.map((p) => ({ ...p, basePriceMinor: 0 })), gs1.gtin) : null)
      ?? findProductByScanCode(products.map((p) => ({ ...p, basePriceMinor: 0 })), code);
    if (matchedProd) setProductId(matchedProd.id);
    if (gs1.isGs1) {
      setGs1Barcode(code);
      if (gs1.lotCode) setLotCode(gs1.lotCode);
      if (gs1.expiryDate) setExpiryDate(gs1.expiryDate);
      setScanFilter(gs1.lotCode ?? gs1.gtin ?? '');
      setFeedback(
        gs1.validCheckDigit
          ? { tone: 'info', text: `${s.scanner.gs1ParsedBadge}: ${gs1.lotCode ?? gs1.gtin ?? code}` }
          : { tone: 'warning', text: s.scanner.invalidCheckDigit },
      );
    } else {
      setScanFilter(code);
      setFeedback({ tone: 'info', text: matchedProd ? `${matchedProd.sku} · ${matchedProd.name}` : code });
    }
    const target = rankedLots.find(
      (l) => l.lotCode.toLowerCase() === (gs1.lotCode ?? code).toLowerCase() || (l.binCode ?? '').toLowerCase() === code.toLowerCase(),
    );
    if (target) setSelectedLotKey(`${target.lotId ?? target.id ?? target.lotCode}:${target.binCode ?? 'MAIN'}`);
  }

  useGlobalBarcodeHid(handleBarcodeScan);

  const receiveLotMutation = useMutation({
    mutationFn: async () => {
      const expiryEpochMs = expiryDate ? new Date(`${expiryDate}T23:59:59Z`).getTime() : undefined;
      const res = await rpc.api.branch.inventory['receive-lot'].$post({
        json: {
          clientMutationId: crypto.randomUUID(),
          productId: activeProductId,
          binCode: binCode || undefined,
          lotCode: lotCode.trim() || `LOT-${Date.now()}`,
          qty: Math.max(1, parseNonNegInt(receiveQty, 1)),
          unitCostMinor: parseMajorToMinor(unitCostMajor),
          ...(expiryEpochMs && Number.isFinite(expiryEpochMs) ? { expiryEpochMs } : {}),
        },
      });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: () => {
      setFeedback({ tone: 'info', text: `${lotCode} (${receiveQty}u) · ${vocabulary.branchSingular}` });
      void queryClient.invalidateQueries({ queryKey: ['wms', 'balances'] });
    },
    onError: (err) => setFeedback({ tone: 'warning', text: err.message }),
  });

  const filteredLots = useMemo(() => {
    const q = scanFilter.trim().toLowerCase();
    return rankedLots.filter((lot) => {
      if (lotFilter === 'fefoSoon' && !(lot.status.selectable && lot.status.tone === 'warning')) return false;
      if (lotFilter === 'valid' && !(lot.status.selectable && lot.status.tone === 'success')) return false;
      if (lotFilter === 'blocked' && lot.status.selectable) return false;
      if (lotFilter === 'coldChain' && !coldBins.has(lot.binCode ?? '')) return false;
      if (!q) return true;
      const prod = productById.get(lot.productId);
      return (
        lot.lotCode.toLowerCase().includes(q) ||
        (lot.binCode ?? '').toLowerCase().includes(q) ||
        (prod?.sku ?? '').toLowerCase().includes(q) ||
        (prod?.name ?? '').toLowerCase().includes(q)
      );
    });
  }, [rankedLots, lotFilter, scanFilter, coldBins, productById]);

  const getLotKey = (l: RankedFefoLot<WmsLotItem>) => `${l.lotId ?? l.id ?? l.lotCode}:${l.binCode ?? 'MAIN'}`;
  const selectedLot = filteredLots.find((l) => getLotKey(l) === selectedLotKey) ?? filteredLots[0] ?? null;

  function handleDispatchLot(lot: RankedFefoLot<WmsLotItem>) {
    const prod = productById.get(lot.productId);
    const label = prod ? `${prod.name} · ${prod.sku}` : lot.productId;
    setPickingLines((prev) => {
      const idx = prev.findIndex((x) => x.lotCode === lot.lotCode && x.productId === lot.productId && (x.binCode ?? null) === (lot.binCode ?? null));
      if (idx >= 0) return prev;
      return [...prev, { key: `${lot.productId}:${lot.lotCode}:${lot.binCode ?? 'MAIN'}:${Date.now()}`, productId: lot.productId, productLabel: label, lotId: lot.lotId ?? lot.id ?? null, lotCode: lot.lotCode, binCode: lot.binCode ?? null, fefoRank: lot.fefoRank, demandedUnits: 1, doneUnits: 1 }];
    });
    setTab('picking');
  }

  const lotCols: DataTableColumn<RankedFefoLot<WmsLotItem>>[] = [
    { id: 'rank', header: s.table.rank, className: 'px-2.5', cell: (l) => <span className={`font-mono text-xs font-semibold tabular-nums ${l.fefoRank ? 'text-status-warning-text' : 'text-muted-foreground/60'}`}>{l.fefoRank ? `#${l.fefoRank}` : '—'}</span> },
    {
      id: 'product',
      header: s.table.product,
      className: 'px-2.5',
      cell: (l) => {
        const p = productById.get(l.productId);
        return <div className="min-w-0 max-w-32"><p className="truncate text-xs font-medium text-foreground">{p?.name ?? l.productId}</p><p className="truncate font-mono text-[11px] text-muted-foreground">{p?.sku ?? l.productId}</p></div>;
      },
    },
    {
      id: 'lot',
      header: `${s.table.lot} / ${s.table.bin}`,
      className: 'px-2.5',
      cell: (l) => (
        <div className="min-w-0">
          <p className="whitespace-nowrap font-mono text-xs font-semibold text-foreground">{l.lotCode}</p>
          <p className="inline-flex items-center gap-1 whitespace-nowrap font-mono text-[11px] text-muted-foreground">{coldBins.has(l.binCode ?? '') ? <Snowflake className="size-3 shrink-0 text-primary" /> : null}{l.binCode ?? 'MAIN'}</p>
        </div>
      ),
    },
    { id: 'qty', header: s.table.available, align: 'right', className: 'px-2.5', cell: (l) => <span className="whitespace-nowrap font-mono text-xs font-semibold tabular-nums">{l.availableQty} u</span> },
    { id: 'exp', header: s.table.expiry, className: 'px-2.5', cell: (l) => <span className="whitespace-nowrap font-mono text-xs tabular-nums">{formatUtcDate(l.expiryEpochMs)}</span> },
    { id: 'fefo', header: s.table.status, className: 'px-2.5', cell: (l) => <StatusBadge label={l.status.label} tone={l.status.tone} /> },
  ];

  const pendingPickings = pickings.filter((p) => p.status !== 'done' && p.status !== 'cancelled').length;
  const topologyLabel = locale === 'en' ? 'Topology & Bins' : 'Topología & Bins';
  const filterOptions: Array<{ id: LotFilter; label: string }> = [
    { id: 'all', label: s.filters.all },
    { id: 'fefoSoon', label: s.filters.fefoSoon },
    { id: 'valid', label: s.filters.valid },
    { id: 'blocked', label: s.filters.blocked },
    { id: 'coldChain', label: s.filters.coldChain },
  ];

  return (
    <section className="space-y-4" data-slot="wms-view">
      <div className="flex items-center gap-2 rounded-lg border border-border bg-muted/40 p-1 sm:hidden" data-slot="wms-handheld-switcher">
        <span className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-md bg-primary px-2.5 py-2 text-xs font-semibold text-primary-foreground">
          <ScanBarcode className="size-3.5" /><span>{s.fleet.scannerTab}</span>
        </span>
        <a href="/labels-fleet" className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-md px-2.5 py-2 text-xs font-medium text-muted-foreground hover:text-foreground">
          <Truck className="size-3.5" /><span>{s.fleet.epodTab}</span>
        </a>
      </div>

      <PageHeader
        title={s.header.title}
        description={`${s.header.subtitle} · ${vocabulary.branchSingular}`}
        onRefresh={() => { void balancesQuery.refetch(); void pickingsQuery.refetch(); }}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <SegmentedTabs
              activeId={tab}
              onSelect={(v) => setTab(v as WmsTab)}
              tabs={[
                { id: 'receive', label: s.tabs.receive },
                { id: 'balances', label: s.tabs.balances },
                { id: 'picking', label: s.tabs.picking },
              ]}
            />
            <a href="/wms-locations" className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border bg-background px-3 text-xs font-medium text-foreground shadow-xs hover:bg-muted">
              <MapPin className="size-3.5 text-primary" /><span>{topologyLabel}</span>
            </a>
          </div>
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard title={s.kpis.activeLots} value={kpis.activeLots} comparisonLabel={`${products.length} SKUs · ${kpis.totalAvailableUnits} u`} />
        <KpiCard title={s.kpis.expiringSoon} value={kpis.expiringSoonCount} comparisonLabel={s.filters.fefoSoon} />
        <KpiCard title={s.kpis.blockedLots} value={kpis.blockedCount} comparisonLabel={s.filters.blocked} />
        <KpiCard title="Pickings" value={pendingPickings} comparisonLabel={`${pickings.length} total`} />
      </div>

      <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
        <form onSubmit={(e: FormEvent) => { e.preventDefault(); handleBarcodeScan(scanText); }} className="flex min-w-0 flex-1 items-center gap-2 rounded-xl border-2 border-primary/40 bg-card px-3 py-1.5 shadow-xs">
          <ScanBarcode className="size-4 shrink-0 text-primary" />
          <input value={scanText} onChange={(e) => { setScanText(e.target.value); if (!e.target.value.trim()) setScanFilter(''); }} placeholder={s.scanner.placeholder} className="h-9 min-w-0 flex-1 bg-transparent font-mono text-xs text-foreground outline-none" />
          <span className="hidden rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] font-semibold text-muted-foreground sm:inline">HID READY</span>
          <button type="submit" className="inline-flex h-8 shrink-0 items-center rounded-md bg-primary px-3 text-xs font-semibold text-primary-foreground">{s.scanner.scanBtn}</button>
        </form>
        <div className="flex flex-wrap items-center gap-1.5">
          {filterOptions.map((opt) => (
            <button key={opt.id} type="button" onClick={() => setLotFilter(opt.id)} className={`inline-flex h-8 items-center rounded-md border px-2.5 text-xs font-medium transition-colors ${lotFilter === opt.id ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card text-muted-foreground hover:text-foreground'}`}>
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {feedback ? (
        <p role={feedback.tone === 'warning' ? 'alert' : 'status'} className={`flex items-center gap-2 rounded-md border px-3 py-2 text-xs font-medium ${feedback.tone === 'warning' ? 'border-status-warning-border bg-status-warning-bg text-status-warning-text' : 'border-status-info-border bg-status-info-bg text-status-info-text'}`}>
          {feedback.tone === 'warning' ? <AlertTriangle className="size-3.5 shrink-0" /> : null}<span>{feedback.text}</span>
        </p>
      ) : null}

      {tab === 'balances' ? (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_304px]">
          <div className="min-w-0"><DataTable columns={lotCols} data={filteredLots} getRowId={getLotKey} selectedRowId={selectedLot ? getLotKey(selectedLot) : null} onRowClick={(l) => setSelectedLotKey(getLotKey(l))} loading={balancesQuery.isLoading} emptyTitle={s.table.emptyTitle} /></div>
          <WmsFefoInspectorCard lot={selectedLot} productName={selectedLot ? productById.get(selectedLot.productId)?.name : undefined} productSku={selectedLot ? productById.get(selectedLot.productId)?.sku : undefined} locations={locations} rpc={rpc} onDispatchLot={handleDispatchLot} onStatus={(msg) => setFeedback({ tone: 'info', text: msg })} />
        </div>
      ) : null}

      {tab === 'receive' ? (
        <form onSubmit={(e: FormEvent) => { e.preventDefault(); receiveLotMutation.mutate(); }} className="space-y-3 rounded-xl border border-border bg-card p-4 shadow-xs">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">{s.receive.product}</span><select value={activeProductId} onChange={(e) => setProductId(e.target.value)} className="w-full rounded-md border border-input bg-background px-3 py-2.5 text-sm leading-5">{products.map((p) => <option key={p.id} value={p.id}>{p.sku} · {p.name}</option>)}</select></label>
            <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">{s.receive.bin}</span><select value={binCode} onChange={(e) => setBinCode(e.target.value)} className="w-full rounded-md border border-input bg-background px-3 py-2.5 text-sm leading-5"><option value="">{s.receive.defaultBin}</option>{locations.map((loc) => <option key={loc.id} value={loc.code}>{loc.code} · {loc.name}</option>)}</select></label>
            <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">{s.receive.lotCode}</span><input value={lotCode} onChange={(e) => setLotCode(e.target.value)} className={`${INPUT_CLS} h-11 w-full font-mono`} /></label>
            <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">{s.receive.qty}</span><input type="number" min={1} value={receiveQty} onChange={(e) => setReceiveQty(e.target.value)} className={`${INPUT_CLS} h-11 w-full font-mono tabular-nums`} /></label>
            <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">{s.receive.unitCost}</span><input value={unitCostMajor} onChange={(e) => setUnitCostMajor(e.target.value)} className={`${INPUT_CLS} h-11 w-full font-mono tabular-nums`} /></label>
            <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">{s.receive.expiryDate}</span><input type="date" value={expiryDate} onChange={(e) => setExpiryDate(e.target.value)} className={`${INPUT_CLS} h-11 w-full font-mono`} /></label>
          </div>
          {gs1Barcode ? <p className="rounded border border-border bg-muted/40 px-2.5 py-1.5 font-mono text-[11px] text-muted-foreground">GS1: {gs1Barcode}</p> : null}
          <button type="submit" disabled={receiveLotMutation.isPending || !activeProductId} className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground"><PackageCheck className="size-4" /><span>{receiveLotMutation.isPending ? s.receive.submittingBtn : s.receive.submitBtn}</span></button>
        </form>
      ) : null}

      {tab === 'picking' ? (
        <WmsPickingWorkbench rpc={rpc} products={products} locations={locations} pickings={pickings} pickingsLoading={pickingsQuery.isLoading} lines={pickingLines} onLinesChange={setPickingLines} onStatus={(msg) => setFeedback({ tone: 'info', text: msg })} />
      ) : null}
    </section>
  );
}
