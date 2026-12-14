import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, ClipboardCheck, FileSpreadsheet, Printer, ScanBarcode, Truck, Upload } from 'lucide-react';
import { useMemo, useState, type ChangeEvent } from 'react';
import { AiCopilotBanner, BarcodeSvg, DataTable, EmptyState, KpiCard, PageHeader, SegmentedTabs, StatusBadge } from '@shac/ui';
import { useLocale } from '../lib/marketProfile';
import { getWmsStrings } from '../lib/wmsLocale';
import { FleetDispatchPanel, type FleetVehicleItem } from './FleetDispatchPanel';
import { formatMinorUnits, INPUT_CLS, parseMajorToMinor, readApiError, SELECT_CLS, type Phase2ViewProps } from './phase2-format';

type TabId = 'labels' | 'csv' | 'cycle' | 'fleet';

/** Barcode Label Studio (Checkbox/Copies/FEFO), CSV Importer, Cycle Counts (Expected/Variance/Approve) & Fleet e-POD. */
export function LabelsAndFleetView({ rpc, initialTab = 'labels' }: Phase2ViewProps & { initialTab?: TabId }) {
  const [locale] = useLocale();
  const s = getWmsStrings(locale);
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<TabId>(initialTab);
  const [selectedSkus, setSelectedSkus] = useState<Record<string, boolean>>({});
  const [labelCopies, setLabelCopies] = useState<Record<string, number>>({});
  const [labelMode, setLabelMode] = useState<'retail' | 'fefo'>('retail');
  const [csvText, setCsvText] = useState('SKU-901,Acetaminofén 500mg Caja x10,4.50\nSKU-902,Vitamina C 1000mg,8.25');
  const [csvFileName, setCsvFileName] = useState<string | null>(null);
  const [ccProductId, setCcProductId] = useState('');
  const [ccBinCode, setCcBinCode] = useState('BIN-MAIN');
  const [ccLotCode, setCcLotCode] = useState('');
  const [ccMeasured, setCcMeasured] = useState('25');
  const [aiReply, setAiReply] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const productsQuery = useQuery({
    queryKey: ['catalog', 'products', 'labels-studio'],
    queryFn: async () => { const res = await rpc.api.catalog.products.$get({ query: { limit: '50' } }); if (!res.ok) throw await readApiError(res); return res.json(); },
  });
  const balancesQuery = useQuery({
    queryKey: ['wms', 'balances', 'cycle-expected'],
    queryFn: async () => { const res = await rpc.api.branch.inventory.balances.$get({ query: {} }); return res.ok ? res.json() : { lots: [] }; },
  });
  const locationsQuery = useQuery({
    queryKey: ['wms', 'locations', 'cycle-bins'],
    queryFn: async () => { const res = await rpc.api.wms.locations.$get(); return res.ok ? res.json() : { items: [] }; },
  });
  const vehiclesQuery = useQuery({
    queryKey: ['wms', 'vehicles'],
    queryFn: async () => { const res = await rpc.api.wms.vehicles.$get(); return res.ok ? res.json() : { items: [] as FleetVehicleItem[] }; },
  });
  const ordersQuery = useQuery({
    queryKey: ['pos', 'orders', 'fleet-select'],
    queryFn: async () => { const res = await rpc.api.pos.orders.$get({ query: { limit: '50' } }); return res.ok ? res.json() : { items: [] as Array<{ id: string; orderNumber: string }> }; },
  });
  const opsQuery = useQuery({
    queryKey: ['wms', 'fleet-and-qc'],
    queryFn: async () => { const res = await rpc.api.wms['fleet-and-qc'].$get(); if (!res.ok) throw await readApiError(res); return res.json(); },
  });

  const products = productsQuery.data?.items ?? [];
  const rawLots = (balancesQuery.data as { lots?: Array<{ productId: string; lotCode: string; binCode?: string | null; availableQty: number; expiryEpochMs?: number | null }> } | undefined)?.lots ?? [];
  const bins = (locationsQuery.data?.items ?? []) as Array<{ id: string; code: string; name: string }>;
  const activeCcProd = products.find((p) => p.id === (ccProductId || products[0]?.id)) ?? products[0];
  const expectedSystemQty = useMemo(() => {
    if (!activeCcProd) return 0;
    return rawLots.filter((l) => l.productId === activeCcProd.id && (!ccLotCode || l.lotCode === ccLotCode)).reduce((a, b) => a + b.availableQty, 0);
  }, [rawLots, activeCcProd, ccLotCode]);
  const measuredNum = Number.parseInt(ccMeasured, 10) || 0;
  const varianceUnits = measuredNum - expectedSystemQty;
  const varianceMinor = varianceUnits * (activeCcProd?.basePriceMinor ?? 0);

  const csvMutation = useMutation({
    mutationFn: async () => {
      const rows = csvText.split('\n').map((l) => l.trim()).filter(Boolean).map((line) => {
        const [sku = '', name = '', price = '0'] = line.split(',').map((part) => part.trim());
        return { sku, name, basePriceMinor: parseMajorToMinor(price), primaryCurrency: 'USD' };
      }).filter((r) => r.sku && r.name);
      const res = await rpc.api.wms['catalog-csv-import'].$post({ json: { rows } });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: (d) => { setErrorMsg(null); void queryClient.invalidateQueries({ queryKey: ['catalog'] }); setStatusMsg(locale === 'en' ? `Imported ${d.importedCount} products via CSV.` : `Importados ${d.importedCount} productos por CSV al catálogo.`); },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  const cycleMutation = useMutation({
    mutationFn: async () => {
      const res = await rpc.api.wms['cycle-counts'].$post({
        json: {
          warehouseId: 'wh_main',
          productId: activeCcProd?.sku ?? 'SKU-GENERAL',
          binCode: ccBinCode,
          lotCode: ccLotCode || undefined,
          expectedValue: expectedSystemQty,
          measuredValue: measuredNum,
          normMin: expectedSystemQty,
          varianceValueMinor: varianceMinor,
          status: varianceUnits === 0 ? 'matched' : 'variance_pending',
        },
      });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: () => { setErrorMsg(null); void queryClient.invalidateQueries({ queryKey: ['wms', 'fleet-and-qc'] }); setStatusMsg('Conteo cíclico registrado con cálculo de varianza.'); },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  const approveCycleMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await rpc.api.wms['cycle-counts'][':id'].approve.$post({ param: { id } }, { init: { body: '{}', headers: { 'content-type': 'application/json' } } });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: () => { setErrorMsg(null); void queryClient.invalidateQueries({ queryKey: ['wms', 'fleet-and-qc'] }); setStatusMsg('Ajuste de inventario aprobado en conteo cíclico.'); },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  const aiMutation = useMutation({
    mutationFn: async (prompt: string) => { const res = await rpc.api.automation['ai-chat'].$post({ json: { prompt } }); if (!res.ok) throw await readApiError(res); return res.json(); },
    onSuccess: (d) => { setErrorMsg(null); setAiReply(d.reply); },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  async function handleCsvFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setCsvText((await file.text()).trim());
    setCsvFileName(file.name);
  }

  const vehicles = (vehiclesQuery.data?.items ?? []) as FleetVehicleItem[];
  const orders = ordersQuery.data?.items ?? [];
  const rawCycles = (opsQuery.data?.cycleCounts ?? []) as Array<{ id: string; product_id?: string; binCode?: string | null; lotCode?: string | null; expectedValue?: number; measured_value?: number; varianceUnits?: number; varianceValueMinor?: number; status: string }>;
  const trips = ((opsQuery.data?.fleetTrips ?? []) as Array<{ id?: string; vehicle_code?: string; vehicleId?: string; status?: string }>).map((t, i) => ({
    id: t.id ?? `trip_${i}`, kind: locale === 'en' ? 'e-POD Dispatch' : 'Despacho e-POD', code: t.vehicle_code ?? t.vehicleId ?? '—', status: t.status ?? 'completed',
  }));
  const cyclesOps = rawCycles.map((c, i) => ({ id: c.id ?? `cc_${i}`, kind: locale === 'en' ? 'Cycle Count' : 'Conteo Cíclico', code: c.product_id ?? '—', status: c.status }));
  const ops = [...trips, ...cyclesOps];
  const checkedCount = Object.values(selectedSkus).filter(Boolean).length;

  return (
    <section className="min-w-0 space-y-4">
      <div className="grid min-w-0 grid-cols-2 gap-1 rounded-xl border border-border bg-muted/60 p-1 sm:hidden" role="navigation" aria-label={s.fleet.epodTab}>
        <a href="/wms" className="inline-flex min-h-10 min-w-0 items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-medium text-muted-foreground hover:text-foreground"><ScanBarcode className="size-3.5 shrink-0" /><span className="truncate">{s.fleet.scannerTab}</span></a>
        <button type="button" onClick={() => setTab('fleet')} aria-pressed={tab === 'fleet'} className={`inline-flex min-h-10 min-w-0 items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-semibold transition-colors ${tab === 'fleet' ? 'bg-background text-primary shadow-xs' : 'text-muted-foreground hover:text-foreground'}`}><Truck className="size-3.5 shrink-0" /><span className="truncate">{s.fleet.epodTab}</span></button>
      </div>

      <PageHeader
        title={locale === 'en' ? 'Barcode Labels, CSV, Cycle Counts & Fleet e-POD' : 'Etiquetas Barcode, CSV, Conteos & Flota e-POD'}
        description={locale === 'en' ? 'Thermal CODE128/GS1 labels, bulk CSV import, cycle audits & multi-order e-POD dispatch.' : 'Impresión térmica CODE128/GS1-128, CSV, auditoría física con varianza y despacho multi-orden.'}
        actions={
          <SegmentedTabs activeId={tab} onSelect={(v) => setTab(v as TabId)} tabs={[
            { id: 'labels', label: locale === 'en' ? 'Labels' : 'Etiquetas' },
            { id: 'csv', label: locale === 'en' ? 'Import CSV' : 'Importar CSV' },
            { id: 'cycle', label: locale === 'en' ? 'Cycle Count' : 'Conteo Cíclico' },
            { id: 'fleet', label: s.fleet.epodTab },
          ]} />
        }
      />

      <AiCopilotBanner title={locale === 'en' ? 'Logistics & Fleet Copilot' : 'Copilot Logístico & Flota'} summary={locale === 'en' ? 'Inspect inventory variances, active dispatch routes, or replenishment hints.' : 'Consulta discrepancias de inventario, rutas de despacho pendientes o recomendaciones de reabastecimiento.'} prompts={locale === 'en' ? ['Summarize active e-POD routes', 'Audit cycle counts'] : ['Resume rutas e-POD activas', 'Auditar conteos cíclicos']} loading={aiMutation.isPending} reply={aiReply} onClearReply={() => setAiReply(null)} onRunPrompt={(q) => aiMutation.mutate(q)} />

      {errorMsg ? <div role="alert" className="rounded-lg border border-status-error-border bg-status-error-bg px-3 py-2 text-xs font-medium text-status-error-text">{errorMsg}</div> : null}
      {statusMsg ? <div className="rounded-lg border border-status-success-border bg-status-success-bg px-3 py-2 text-xs font-medium text-status-success-text">{statusMsg}</div> : null}

      {tab === 'labels' ? (
        <div className="min-w-0 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card p-3">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-semibold text-muted-foreground">Formato:</span>
              <button type="button" onClick={() => setLabelMode('retail')} className={`h-8 rounded-md border px-2.5 font-medium ${labelMode === 'retail' ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-background'}`}>Etiqueta Retail PVP</button>
              <button type="button" onClick={() => setLabelMode('fefo')} className={`h-8 rounded-md border px-2.5 font-medium ${labelMode === 'fefo' ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-background'}`}>Lote / FEFO / GS1-128 (CEDI)</button>
            </div>
            <button type="button" onClick={() => window.print()} className="inline-flex h-9 items-center gap-1.5 rounded-md bg-primary px-3.5 text-xs font-semibold text-primary-foreground">
              <Printer className="size-3.5" /><span>Imprimir Etiquetas {checkedCount > 0 ? `(${checkedCount} sel.)` : ''}</span>
            </button>
          </div>
          {products.length === 0 ? <EmptyState icon={<ScanBarcode className="size-8" />} title={locale === 'en' ? 'Empty catalog' : 'Catálogo vacío'} description={locale === 'en' ? 'Add products to print labels.' : 'Agrega productos para generar habladores.'} /> : (
            <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {products.map((p) => {
                const prodLot = rawLots.find((l) => l.productId === p.id);
                return (
                  <div key={p.id} className={`min-w-0 space-y-2 rounded-xl border p-3.5 shadow-xs ${selectedSkus[p.id] ? 'border-primary bg-primary/5' : 'border-border bg-card'}`}>
                    <div className="flex items-start justify-between gap-2">
                      <label className="flex min-w-0 items-center gap-2 text-xs font-semibold">
                        <input type="checkbox" checked={Boolean(selectedSkus[p.id])} onChange={(e) => setSelectedSkus((prev) => ({ ...prev, [p.id]: e.target.checked }))} className="size-4 accent-primary" />
                        <span className="truncate">{p.name}</span>
                      </label>
                      {labelMode === 'retail' ? <span className="shrink-0 font-mono text-sm font-bold text-primary tabular-nums">{formatMinorUnits(p.basePriceMinor, 'USD')}</span> : <span className="shrink-0 font-mono text-[11px] font-semibold text-muted-foreground">{prodLot?.lotCode ?? 'LOT-GEN'}</span>}
                    </div>
                    <BarcodeSvg value={labelMode === 'fefo' ? `(01)${p.sku}(10)${prodLot?.lotCode ?? '001'}` : p.sku} height={40} />
                    <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                      <span className="font-mono">{labelMode === 'fefo' ? `Bin: ${prodLot?.binCode ?? 'MAIN'}` : p.sku}</span>
                      <label className="inline-flex items-center gap-1"><span>Copias:</span><input type="number" min={1} max={50} value={labelCopies[p.id] ?? 1} onChange={(e) => setLabelCopies((prev) => ({ ...prev, [p.id]: Math.max(1, Number(e.target.value) || 1) }))} className="h-6 w-12 rounded border border-input bg-background px-1 text-center font-mono" /></label>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : null}

      {tab === 'csv' ? (
        <div className="min-w-0 space-y-3 rounded-xl border border-border bg-card p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold">{locale === 'en' ? 'Paste CSV rows or upload a .csv file' : 'Pega filas CSV o sube un archivo .csv'}</span>
            <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border border-border bg-background px-2.5 text-xs font-medium hover:bg-muted">
              <Upload className="size-3.5" /><span>{csvFileName ? csvFileName : (locale === 'en' ? 'Upload .csv file' : 'Subir archivo .csv')}</span>
              <input type="file" accept=".csv,text/csv" onChange={(e) => void handleCsvFileChange(e)} className="sr-only" />
            </label>
          </div>
          <label className="block space-y-1 text-xs"><span className="font-medium text-muted-foreground">{locale === 'en' ? 'CSV rows (SKU,Name,PriceUSD)' : 'Filas CSV (SKU,Nombre,PrecioUSD)'}</span><textarea rows={5} value={csvText} onChange={(e) => setCsvText(e.target.value)} className={`${INPUT_CLS} h-auto w-full py-2 font-mono text-xs`} /></label>
          <button type="button" disabled={csvMutation.isPending} onClick={() => csvMutation.mutate()} className="inline-flex h-9 items-center gap-1.5 rounded-md bg-primary px-4 text-xs font-semibold text-primary-foreground"><FileSpreadsheet className="size-3.5" /><span>{csvMutation.isPending ? (locale === 'en' ? 'Importing...' : 'Importando...') : (locale === 'en' ? 'Import CSV' : 'Importar CSV al Catálogo')}</span></button>
        </div>
      ) : null}

      {tab === 'cycle' ? (
        <div className="min-w-0 space-y-4">
          <div className="grid min-w-0 grid-cols-1 items-end gap-3 rounded-xl border border-border bg-card p-4 sm:grid-cols-2 lg:grid-cols-6">
            <label className="space-y-1 text-xs lg:col-span-2"><span className="font-medium text-muted-foreground">SKU / Producto</span><select value={activeCcProd?.id ?? ''} onChange={(e) => setCcProductId(e.target.value)} className={`${SELECT_CLS} w-full`}>{products.map((p) => <option key={p.id} value={p.id}>{p.sku} · {p.name}</option>)}</select></label>
            <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Bin / Lote</span><div className="flex gap-1"><select value={ccBinCode} onChange={(e) => setCcBinCode(e.target.value)} className={`${SELECT_CLS} w-1/2`}><option value="BIN-MAIN">MAIN</option>{bins.map((b) => <option key={b.id} value={b.code}>{b.code}</option>)}</select><input value={ccLotCode} onChange={(e) => setCcLotCode(e.target.value)} placeholder="Lote opc." className={`${INPUT_CLS} w-1/2 font-mono text-xs`} /></div></label>
            <div className="rounded-lg border border-border bg-muted/40 px-2.5 py-1.5 text-xs"><span className="block text-[10px] text-muted-foreground">Esperado Sistema</span><span className="font-mono font-bold tabular-nums">{expectedSystemQty} u</span></div>
            <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Contado Físico (Varianza: {varianceUnits >= 0 ? `+${varianceUnits}` : varianceUnits} · {formatMinorUnits(Math.abs(varianceMinor), 'USD')})</span><input type="number" value={ccMeasured} onChange={(e) => setCcMeasured(e.target.value)} className={`${INPUT_CLS} w-full font-mono tabular-nums`} /></label>
            <button type="button" disabled={cycleMutation.isPending} onClick={() => cycleMutation.mutate()} className="inline-flex h-9 items-center justify-center gap-1.5 rounded-md bg-primary px-3 text-xs font-semibold text-primary-foreground"><ClipboardCheck className="size-3.5" /><span>Registrar Conteo</span></button>
          </div>
          <DataTable
            columns={[
              { id: 'sku', header: 'SKU / Bin', cell: (r) => <span className="font-mono text-xs">{r.product_id ?? '—'} · {r.binCode ?? 'MAIN'}</span> },
              { id: 'exp', header: 'Esperado vs Físico', cell: (r) => <span className="font-mono text-xs tabular-nums">{r.expectedValue ?? 0} → {r.measured_value ?? 0}</span> },
              { id: 'var', header: 'Varianza', cell: (r) => <span className="font-mono text-xs font-semibold tabular-nums">{(r.varianceUnits ?? 0) >= 0 ? `+${r.varianceUnits ?? 0}` : r.varianceUnits} u ({formatMinorUnits(Math.abs(r.varianceValueMinor ?? 0), 'USD')})</span> },
              { id: 'st', header: 'Estado', cell: (r) => <StatusBadge label={r.status} tone={r.status === 'adjusted' || r.status === 'matched' ? 'success' : 'warning'} appearance="dot" /> },
              { id: 'act', header: 'Ajuste', align: 'right', cell: (r) => r.status !== 'adjusted' && r.status !== 'matched' ? <button type="button" onClick={() => approveCycleMutation.mutate(r.id)} className="inline-flex h-7 items-center gap-1 rounded bg-primary px-2 text-[11px] font-medium text-primary-foreground"><Check className="size-3" /><span>Aprobar Ajuste</span></button> : <span className="text-[11px] text-muted-foreground">Cerrado</span> },
            ]}
            data={rawCycles} getRowId={(r) => r.id} emptyTitle="Sin conteos cíclicos"
          />
          <KpiCard title={locale === 'en' ? 'Fleet / Audit Records' : 'Registros Flota / Auditoría'} value={ops.length} />
        </div>
      ) : null}

      {tab === 'fleet' ? <FleetDispatchPanel rpc={rpc} vehicles={vehicles} orders={orders} ops={ops} opsLoading={opsQuery.isLoading} onStatus={setStatusMsg} onError={setErrorMsg} /> : null}
    </section>
  );
}
