import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ClipboardCheck, FileSpreadsheet, Printer, ScanBarcode, Truck, Upload } from 'lucide-react';
import { useState, type ChangeEvent } from 'react';
import { AiCopilotBanner, BarcodeSvg, EmptyState, KpiCard, PageHeader, SegmentedTabs } from '@shac/ui';
import { useLocale } from '../lib/marketProfile';
import { getWmsStrings } from '../lib/wmsLocale';
import { FleetDispatchPanel, type FleetVehicleItem } from './FleetDispatchPanel';
import { formatMinorUnits, INPUT_CLS, parseMajorToMinor, readApiError, type Phase2ViewProps } from './phase2-format';

type TabId = 'labels' | 'csv' | 'cycle' | 'fleet';

/** Barcode Label Studio, CSV Bulk Importer, Cycle Counts, Vehicle Registry & Canvas e-POD. */
export function LabelsAndFleetView({ rpc, initialTab = 'labels' }: Phase2ViewProps & { initialTab?: TabId }) {
  const [locale] = useLocale();
  const s = getWmsStrings(locale);
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<TabId>(initialTab);
  const [csvText, setCsvText] = useState('SKU-901,Acetaminofén 500mg Caja x10,4.50\nSKU-902,Vitamina C 1000mg,8.25');
  const [csvFileName, setCsvFileName] = useState<string | null>(null);
  const [ccProduct, setCcProduct] = useState('');
  const [ccMeasured, setCcMeasured] = useState('25');
  const [aiReply, setAiReply] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const productsQuery = useQuery({
    queryKey: ['catalog', 'products', 'labels-studio'],
    queryFn: async () => {
      const res = await rpc.api.catalog.products.$get({ query: { limit: '50' } });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
  });

  const vehiclesQuery = useQuery({
    queryKey: ['wms', 'vehicles'],
    queryFn: async () => {
      const res = await rpc.api.wms.vehicles.$get();
      if (!res.ok) return { items: [] as FleetVehicleItem[] };
      return res.json();
    },
  });

  const ordersQuery = useQuery({
    queryKey: ['pos', 'orders', 'fleet-select'],
    queryFn: async () => {
      const res = await rpc.api.pos.orders.$get({ query: { limit: '50' } });
      if (!res.ok) return { items: [] as Array<{ id: string; orderNumber: string }> };
      return res.json();
    },
  });

  const opsQuery = useQuery({
    queryKey: ['wms', 'fleet-and-qc'],
    queryFn: async () => {
      const res = await rpc.api.wms['fleet-and-qc'].$get();
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
  });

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
    onSuccess: (d) => {
      setErrorMsg(null);
      void queryClient.invalidateQueries({ queryKey: ['catalog'] });
      setStatusMsg(locale === 'en' ? `Imported ${d.importedCount} products via CSV.` : `Importados ${d.importedCount} productos por CSV al catálogo.`);
    },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  const cycleMutation = useMutation({
    mutationFn: async () => {
      const res = await rpc.api.wms['cycle-counts'].$post({
        json: { warehouseId: 'wh_main', productId: ccProduct.trim() || 'SKU-GENERAL', measuredValue: Number(ccMeasured) || 0, normMin: 10, status: 'completed' },
      });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: () => {
      setErrorMsg(null);
      void queryClient.invalidateQueries({ queryKey: ['wms', 'fleet-and-qc'] });
      setStatusMsg(locale === 'en' ? 'Cycle count recorded in WMS.' : 'Conteo cíclico registrado en WMS.');
    },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  const aiMutation = useMutation({
    mutationFn: async (prompt: string) => {
      const res = await rpc.api.automation['ai-chat'].$post({ json: { prompt } });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: (d) => { setErrorMsg(null); setAiReply(d.reply); },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  async function handleCsvFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setCsvText(text.trim());
    setCsvFileName(file.name);
  }

  const products = productsQuery.data?.items ?? [];
  const vehicles = (vehiclesQuery.data?.items ?? []) as FleetVehicleItem[];
  const orders = ordersQuery.data?.items ?? [];
  const trips = ((opsQuery.data?.fleetTrips ?? []) as Array<{ id?: string; vehicle_code?: string; vehicleId?: string; status?: string }>).map((t, i) => ({
    id: t.id ?? `trip_${i}`,
    kind: locale === 'en' ? 'e-POD Dispatch' : 'Despacho e-POD',
    code: t.vehicle_code ?? t.vehicleId ?? '—',
    status: t.status ?? 'completed',
  }));
  const cycles = ((opsQuery.data?.cycleCounts ?? []) as Array<{ id?: string; product_id?: string; productId?: string; status?: string }>).map((c, i) => ({
    id: c.id ?? `cc_${i}`,
    kind: locale === 'en' ? 'Cycle Count' : 'Conteo Cíclico',
    code: c.product_id ?? c.productId ?? '—',
    status: c.status ?? 'completed',
  }));
  const ops = [...trips, ...cycles];

  return (
    <section className="min-w-0 space-y-4">
      <div className="grid min-w-0 grid-cols-2 gap-1 rounded-xl border border-border bg-muted/60 p-1 sm:hidden" role="navigation" aria-label={s.fleet.epodTab}>
        <a
          href="/wms"
          className="inline-flex min-h-10 min-w-0 items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-medium text-muted-foreground hover:text-foreground"
        >
          <ScanBarcode className="size-3.5 shrink-0" />
          <span className="truncate">{s.fleet.scannerTab}</span>
        </a>
        <button
          type="button"
          onClick={() => setTab('fleet')}
          aria-pressed={tab === 'fleet'}
          className={`inline-flex min-h-10 min-w-0 items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-semibold transition-colors ${
            tab === 'fleet' ? 'bg-background text-primary shadow-xs' : 'text-muted-foreground hover:text-foreground'
          }`}
        >
          <Truck className="size-3.5 shrink-0" />
          <span className="truncate">{s.fleet.epodTab}</span>
        </button>
      </div>

      <PageHeader
        title={locale === 'en' ? 'Barcode Labels, CSV, Cycle Counts & Fleet e-POD' : 'Etiquetas Barcode, CSV, Conteos & Flota e-POD'}
        description={locale === 'en' ? 'Thermal CODE128 labels, bulk CSV import, cycle audits & mobile e-POD dispatch.' : 'Impresión térmica CODE128, importación masiva CSV, auditoría física y firma e-POD.'}
        actions={
          <SegmentedTabs
            activeId={tab}
            onSelect={(v) => setTab(v as TabId)}
            tabs={[
              { id: 'labels', label: locale === 'en' ? 'Labels' : 'Etiquetas' },
              { id: 'csv', label: locale === 'en' ? 'Import CSV' : 'Importar CSV' },
              { id: 'cycle', label: locale === 'en' ? 'Cycle Count' : 'Conteo Cíclico' },
              { id: 'fleet', label: s.fleet.epodTab },
            ]}
          />
        }
      />

      <AiCopilotBanner
        title={locale === 'en' ? 'Logistics & Fleet Copilot' : 'Copilot Logístico & Flota'}
        summary={locale === 'en' ? 'Inspect inventory variances, active dispatch routes, or replenishment hints.' : 'Consulta discrepancias de inventario, rutas de despacho pendientes o recomendaciones de reabastecimiento.'}
        prompts={locale === 'en' ? ['Summarize active e-POD routes', 'Audit cycle counts'] : ['Resume rutas e-POD activas', 'Auditar conteos cíclicos']}
        loading={aiMutation.isPending}
        reply={aiReply}
        onClearReply={() => setAiReply(null)}
        onRunPrompt={(q) => aiMutation.mutate(q)}
      />

      {errorMsg ? <div role="alert" className="rounded-lg border border-status-error-border bg-status-error-bg px-3 py-2 text-xs font-medium text-status-error-text">{errorMsg}</div> : null}
      {statusMsg ? <div className="rounded-lg border border-status-success-border bg-status-success-bg px-3 py-2 text-xs font-medium text-status-success-text">{statusMsg}</div> : null}

      {tab === 'labels' ? (
        <div className="min-w-0 space-y-3">
          <div className="flex justify-end">
            <button type="button" onClick={() => window.print()} className="inline-flex h-9 items-center gap-1.5 rounded-md bg-primary px-3.5 text-xs font-semibold text-primary-foreground">
              <Printer className="size-3.5" /><span>{locale === 'en' ? 'Print Labels' : 'Imprimir Etiquetas'}</span>
            </button>
          </div>
          {products.length === 0 ? <EmptyState icon={<ScanBarcode className="size-8" />} title={locale === 'en' ? 'Empty catalog' : 'Catálogo vacío'} description={locale === 'en' ? 'Add products to print labels.' : 'Agrega productos para generar habladores.'} /> : (
            <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {products.map((p) => (
                <div key={p.id} className="min-w-0 space-y-2 rounded-xl border border-border bg-card p-3.5 shadow-xs">
                  <div className="flex items-start justify-between gap-2">
                    <p className="min-w-0 truncate text-sm font-semibold leading-tight">{p.name}</p>
                    <span className="shrink-0 font-mono text-sm font-bold text-primary tabular-nums">{formatMinorUnits(p.basePriceMinor, 'USD')}</span>
                  </div>
                  <BarcodeSvg value={p.sku} height={42} />
                </div>
              ))}
            </div>
          )}
        </div>
      ) : null}

      {tab === 'csv' ? (
        <div className="min-w-0 space-y-3 rounded-xl border border-border bg-card p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold">{locale === 'en' ? 'Paste CSV rows or upload a .csv file' : 'Pega filas CSV o sube un archivo .csv'}</span>
            <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border border-border bg-background px-2.5 text-xs font-medium hover:bg-muted">
              <Upload className="size-3.5" />
              <span>{csvFileName ? csvFileName : (locale === 'en' ? 'Upload .csv file' : 'Subir archivo .csv')}</span>
              <input type="file" accept=".csv,text/csv" onChange={(e) => void handleCsvFileChange(e)} className="sr-only" />
            </label>
          </div>
          <label className="block space-y-1 text-xs">
            <span className="font-medium text-muted-foreground">{locale === 'en' ? 'CSV rows (SKU,Name,PriceUSD)' : 'Filas CSV (SKU,Nombre,PrecioUSD)'}</span>
            <textarea rows={5} value={csvText} onChange={(e) => setCsvText(e.target.value)} className={`${INPUT_CLS} h-auto w-full py-2 font-mono text-xs`} />
          </label>
          <button type="button" disabled={csvMutation.isPending} onClick={() => csvMutation.mutate()} className="inline-flex h-9 items-center gap-1.5 rounded-md bg-primary px-4 text-xs font-semibold text-primary-foreground">
            <FileSpreadsheet className="size-3.5" /><span>{csvMutation.isPending ? (locale === 'en' ? 'Importing...' : 'Importando...') : (locale === 'en' ? 'Import CSV' : 'Importar CSV al Catálogo')}</span>
          </button>
        </div>
      ) : null}

      {tab === 'cycle' ? (
        <div className="min-w-0 space-y-4">
          <div className="grid min-w-0 grid-cols-1 items-end gap-3 rounded-xl border border-border bg-card p-4 sm:grid-cols-3">
            <label className="min-w-0 space-y-1 text-xs">
              <span className="font-medium text-muted-foreground">{locale === 'en' ? 'SKU / Product' : 'SKU / Producto'}</span>
              <input value={ccProduct} onChange={(e) => setCcProduct(e.target.value)} placeholder="SKU" className={`${INPUT_CLS} w-full font-mono`} />
            </label>
            <label className="min-w-0 space-y-1 text-xs">
              <span className="font-medium text-muted-foreground">{locale === 'en' ? 'Measured Physical Qty' : 'Cantidad Física Contada'}</span>
              <input type="number" value={ccMeasured} onChange={(e) => setCcMeasured(e.target.value)} className={`${INPUT_CLS} w-full font-mono tabular-nums`} />
            </label>
            <button type="button" disabled={cycleMutation.isPending} onClick={() => cycleMutation.mutate()} className="inline-flex h-9 items-center justify-center gap-1.5 rounded-md bg-primary px-4 text-xs font-semibold text-primary-foreground">
              <ClipboardCheck className="size-3.5" /><span>{locale === 'en' ? 'Record Count' : 'Registrar Conteo'}</span>
            </button>
          </div>
          <KpiCard title={locale === 'en' ? 'Fleet / Audit Records' : 'Registros Flota / Auditoría'} value={ops.length} />
        </div>
      ) : null}

      {tab === 'fleet' ? (
        <FleetDispatchPanel
          rpc={rpc}
          vehicles={vehicles}
          orders={orders}
          ops={ops}
          opsLoading={opsQuery.isLoading}
          onStatus={setStatusMsg}
          onError={setErrorMsg}
        />
      ) : null}
    </section>
  );
}
