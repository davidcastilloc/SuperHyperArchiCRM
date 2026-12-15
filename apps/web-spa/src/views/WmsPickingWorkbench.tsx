import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ArrowRight, CheckCircle2, Minus, Plus, Printer, ScanBarcode, Trash2 } from 'lucide-react';
import { DataTable, SegmentedTabs, StatusBadge, type DataTableColumn } from '@shac/ui';
import { useLocale } from '../lib/marketProfile';
import { findProductByScanCode } from '../lib/usePosScanner';
import { buildMultiLinePickingSummary, parseWmsGs1Scan } from '../lib/wmsHelpers';
import { getWmsStrings } from '../lib/wmsLocale';
import { INPUT_CLS, parseNonNegInt, readApiError, type Phase2ViewProps } from './phase2-format';

export type PickingOperationKind = 'outgoing_ship' | 'internal_transfer' | 'asn_receipt';

export interface PickingDraftLine {
  key: string; productId: string; productLabel: string; lotId?: string | null;
  lotCode?: string | null; binCode?: string | null; fefoRank?: number | null;
  gs1RawBarcode?: string | null; demandedUnits: number; doneUnits: number;
}

export function buildProcessPickingLines(lines: readonly PickingDraftLine[]) {
  return lines.map((line) => ({
    productId: line.productId,
    ...(line.lotId ? { lotId: line.lotId } : {}),
    ...(line.lotCode ? { lotCode: line.lotCode } : {}),
    ...(line.binCode ? { binCode: line.binCode } : {}),
    ...(line.gs1RawBarcode ? { gs1RawBarcode: line.gs1RawBarcode } : {}),
    demandedQtyMicros: Math.max(1, line.demandedUnits) * 1_000_000,
    doneQtyMicros: Math.max(0, line.doneUnits) * 1_000_000,
  }));
}

export interface PickingHistoryRow {
  id: string; pickingNumber: string; operationKind: string;
  sourceLocationId: string; sourceLocationName?: string | null;
  destLocationId: string; destLocationName?: string | null; status: string;
}

export interface WmsPickingWorkbenchProps {
  rpc: Phase2ViewProps['rpc'];
  products: ReadonlyArray<{ id: string; sku: string; name: string; gtin?: string | null; barcode?: string | null }>;
  locations: ReadonlyArray<{ id: string; code: string; name: string; locationKind: string }>;
  lots?: ReadonlyArray<{ id?: string; lotId?: string; productId: string; lotCode: string; binCode?: string | null; fefoRank?: number | null; availableQty: number }>;
  pickings: ReadonlyArray<PickingHistoryRow>;
  pickingsLoading: boolean;
  lines: PickingDraftLine[];
  onLinesChange: (next: PickingDraftLine[]) => void;
  onStatus: (msg: string) => void;
}

function UnitStepper({ label, min, value, onChange }: { label: string; min: number; value: number; onChange: (next: number) => void }) {
  return (
    <div className="flex items-center gap-1.5 text-xs">
      <span className="text-muted-foreground">{label}:</span>
      <button type="button" aria-label={`${label} -`} onClick={() => onChange(Math.max(min, value - 1))} className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-md border border-border hover:bg-muted"><Minus className="size-3.5" /></button>
      <input type="number" aria-label={label} min={min} value={value} onChange={(e) => onChange(Math.max(min, parseNonNegInt(e.target.value, min)))} className={`${INPUT_CLS} min-h-10 w-16 text-center font-mono tabular-nums`} />
      <button type="button" aria-label={`${label} +`} onClick={() => onChange(value + 1)} className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-md border border-border hover:bg-muted"><Plus className="size-3.5" /></button>
    </div>
  );
}

/** Stitch 5B Double-Entry Multi-Line Picking Workbench + B2B Order FEFO Auto-Suggest + Packing Slip Print. */
export function WmsPickingWorkbench({
  rpc, products, locations, lots = [], pickings, pickingsLoading, lines, onLinesChange, onStatus,
}: WmsPickingWorkbenchProps) {
  const [locale] = useLocale();
  const s = getWmsStrings(locale);
  const queryClient = useQueryClient();
  const [operationKind, setOperationKind] = useState<PickingOperationKind>('outgoing_ship');
  const [sourceLocationId, setSourceLocationId] = useState('');
  const [destLocationId, setDestLocationId] = useState('');
  const [selectedOrderId, setSelectedOrderId] = useState('');
  const [addProductId, setAddProductId] = useState('');
  const [scanInput, setScanInput] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const b2bOrdersQuery = useQuery({
    queryKey: ['pos', 'orders', 'picking-open'],
    queryFn: async () => {
      const res = await rpc.api.pos.orders.$get({ query: { orderKind: 'b2b_order', limit: '30' } });
      return res.ok ? res.json() : { items: [] };
    },
  });

  const openOrders = (b2bOrdersQuery.data?.items ?? []).filter((o) => o.fulfillmentStatus !== 'fulfilled' && o.status !== 'cancelled');
  const selectedOrder = openOrders.find((o) => o.id === selectedOrderId) ?? null;
  const srcId = sourceLocationId || locations[0]?.id || 'loc_bin_main';
  const dstId = destLocationId || locations[1]?.id || locations[0]?.id || 'loc_customer';
  const srcLabel = locations.find((l) => l.id === srcId)?.code ?? srcId;
  const dstLabel = locations.find((l) => l.id === dstId)?.code ?? dstId;
  const selectedAddProductId = addProductId || products[0]?.id || '';
  const summary = buildMultiLinePickingSummary(lines);

  async function loadB2bOrderToPicking(orderId: string) {
    setSelectedOrderId(orderId);
    if (!orderId) return;
    const res = await rpc.api.pos.orders[':id'].lines.$get({ param: { id: orderId } });
    if (!res.ok) return;
    const data = await res.json();
    const orderLines = (data.lines ?? []) as Array<{ productId: string; sku: string; name: string; qty: number }>;
    const mapped: PickingDraftLine[] = orderLines.map((ol, i) => {
      const fefoLot = lots.find((l) => l.productId === ol.productId && l.availableQty > 0);
      return {
        key: `${ol.productId}:${i}:${Date.now()}`,
        productId: ol.productId,
        productLabel: `${ol.name} · ${ol.sku}`,
        lotId: fefoLot?.lotId ?? fefoLot?.id ?? null,
        lotCode: fefoLot?.lotCode ?? null,
        binCode: fefoLot?.binCode ?? null,
        fefoRank: fefoLot?.fefoRank ?? null,
        demandedUnits: ol.qty,
        doneUnits: ol.qty,
      };
    });
    if (mapped.length > 0) {
      onLinesChange(mapped);
      onStatus(`Cargadas ${mapped.length} líneas de orden B2B con sugerencia FEFO.`);
    }
  }

  const processMutation = useMutation({
    mutationFn: async () => {
      if (lines.length === 0) throw new Error(locale === 'en' ? 'Add at least 1 picking line.' : 'Agrega al menos 1 línea.');
      const res = await rpc.api.wms.pickings.process.$post({
        json: { clientMutationId: crypto.randomUUID(), operationKind, sourceLocationId: srcId, destLocationId: dstId, lines: buildProcessPickingLines(lines) },
      });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: (data) => {
      setErrorMsg(null);
      onLinesChange([]);
      void queryClient.invalidateQueries({ queryKey: ['wms', 'pickings'] });
      void queryClient.invalidateQueries({ queryKey: ['wms', 'balances'] });
      onStatus(data.backorderPicking ? `Picking ${data.pickingNumber} → Backorder: ${data.backorderPicking.pickingNumber}` : `Picking ${data.pickingNumber} (${data.status})`);
    },
    onError: (err) => setErrorMsg(err instanceof Error ? err.message : String(err)),
  });

  function addLineForProduct(prodId: string, lotCode?: string | null, gs1Raw?: string | null) {
    const prod = products.find((p) => p.id === prodId);
    if (!prod) return;
    const fefoLot = !lotCode ? lots.find((l) => l.productId === prod.id && l.availableQty > 0) : null;
    const resolvedLot = lotCode ?? fefoLot?.lotCode ?? null;
    const sourceLoc = locations.find((l) => l.id === srcId);
    const derivedBin = fefoLot?.binCode ?? (sourceLoc?.locationKind === 'bin' ? sourceLoc.code : null);
    const idx = lines.findIndex((l) => l.productId === prod.id && l.lotCode === resolvedLot && (l.binCode ?? null) === derivedBin);
    if (idx >= 0) { onLinesChange(lines.map((l, i) => (i === idx ? { ...l, doneUnits: l.doneUnits + 1 } : l))); return; }
    onLinesChange([...lines, { key: `${prod.id}:${resolvedLot ?? 'auto'}:${Date.now()}`, productId: prod.id, productLabel: `${prod.name} · ${prod.sku}`, lotId: fefoLot?.lotId ?? fefoLot?.id ?? null, lotCode: resolvedLot, binCode: derivedBin, fefoRank: fefoLot?.fefoRank ?? null, gs1RawBarcode: gs1Raw ?? null, demandedUnits: 1, doneUnits: 1 }]);
  }

  function handleInlineScan(e: FormEvent) {
    e.preventDefault();
    const raw = scanInput.trim();
    if (!raw) return;
    const gs1 = parseWmsGs1Scan(raw);
    const byLot = lines.findIndex((l) => l.lotCode && l.lotCode.toLowerCase() === (gs1.lotCode ?? raw).toLowerCase());
    if (byLot >= 0) { onLinesChange(lines.map((l, i) => (i === byLot ? { ...l, doneUnits: l.doneUnits + 1, gs1RawBarcode: gs1.isGs1 ? raw : l.gs1RawBarcode } : l))); setScanInput(''); return; }
    const scannable = products.map((p) => ({ ...p, basePriceMinor: 0 }));
    const prod = (gs1.gtin ? findProductByScanCode(scannable, gs1.gtin) : null) ?? findProductByScanCode(scannable, raw);
    if (prod) { addLineForProduct(prod.id, gs1.lotCode, gs1.isGs1 ? raw : null); setScanInput(''); setErrorMsg(null); }
    else setErrorMsg(locale === 'en' ? `No SKU/lot matched "${raw}"` : `Sin coincidencia para "${raw}"`);
  }

  const updateLine = (key: string, patch: Partial<PickingDraftLine>) => onLinesChange(lines.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  const pickingCols: DataTableColumn<PickingHistoryRow>[] = [
    { id: 'num', header: 'Picking', cell: (p) => <span className="block max-w-28 break-all font-mono text-[11px] font-semibold">{p.pickingNumber}</span> },
    { id: 'route', header: `${s.picking.source} / ${s.picking.dest}`, cell: (p) => <span className="inline-flex flex-wrap items-center gap-1 font-mono text-[11px]">{p.sourceLocationName ?? p.sourceLocationId} <ArrowRight className="size-3 shrink-0" /> {p.destLocationName ?? p.destLocationId}</span> },
    { id: 'st', header: s.locations.status, cell: (p) => <StatusBadge label={p.status} tone={p.status === 'done' ? 'success' : 'warning'} appearance="dot" /> },
  ];

  return (
    <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.08fr)_minmax(0,1fr)]" data-slot="wms-picking-workbench">
      <div className="min-w-0 space-y-3 rounded-xl border border-border bg-card p-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-foreground">{s.picking.title}</h2>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => window.print()} className="inline-flex h-8 items-center gap-1 rounded-md border border-border bg-background px-2.5 text-xs font-medium hover:bg-muted">
              <Printer className="size-3.5" /><span>Imprimir Picking List / Packing Slip</span>
            </button>
          </div>
        </div>

        <SegmentedTabs activeId={operationKind} onSelect={(id) => setOperationKind(id as PickingOperationKind)} tabs={[{ id: 'outgoing_ship', label: s.picking.outgoingShip }, { id: 'internal_transfer', label: s.picking.internalTransfer }, { id: 'asn_receipt', label: s.picking.incomingReceipt }]} />

        {operationKind === 'outgoing_ship' ? (
          <label className="block space-y-1 text-xs">
            <span className="font-medium text-muted-foreground">Orden B2B vinculada (sugerencia FEFO)</span>
            <select value={selectedOrderId} onChange={(e) => void loadB2bOrderToPicking(e.target.value)} className={`${INPUT_CLS} min-h-10 w-full`}>
              <option value="">{openOrders.length === 0 ? 'Sin órdenes B2B abiertas (Despacho manual)' : 'Seleccionar orden B2B para despacho...'}</option>
              {openOrders.map((o) => <option key={o.id} value={o.id}>{o.orderNumber} · {o.partyName ?? 'Cliente B2B'}</option>)}
            </select>
          </label>
        ) : null}

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">{s.picking.source}</span><select value={srcId} onChange={(e) => setSourceLocationId(e.target.value)} className={`${INPUT_CLS} min-h-10 w-full`}>{locations.length === 0 ? <option value="loc_bin_main">loc_bin_main</option> : null}{locations.map((loc) => <option key={loc.id} value={loc.id}>{loc.code} · {loc.name}</option>)}</select></label>
          <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">{s.picking.dest}</span><select value={dstId} onChange={(e) => setDestLocationId(e.target.value)} className={`${INPUT_CLS} min-h-10 w-full`}>{locations.length === 0 ? <option value="loc_customer">loc_customer</option> : null}{locations.map((loc) => <option key={loc.id} value={loc.id}>{loc.code} · {loc.name}</option>)}</select></label>
        </div>

        <div data-slot="picking-packing-slip-header" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2 font-mono text-xs">
          <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">{srcLabel} <ArrowRight className="size-3.5 text-primary" /> {dstLabel}{selectedOrder ? ` · Packing Slip ${selectedOrder.orderNumber}` : ''}</span>
          <span className="text-[11px] text-muted-foreground tabular-nums">{summary.lineCount} {locale === 'en' ? 'lines' : 'líneas'} · {summary.totalDoneUnits}/{summary.totalDemandedUnits} u</span>
        </div>

        <form onSubmit={handleInlineScan} className="flex gap-2">
          <div className="relative min-w-0 flex-1"><ScanBarcode className="pointer-events-none absolute top-3 left-3 size-4 text-primary" /><input value={scanInput} onChange={(e) => setScanInput(e.target.value)} placeholder={s.scanner.placeholder} className={`${INPUT_CLS} min-h-10 w-full min-w-0 pl-9 font-mono text-xs`} /></div>
          <button type="submit" className="inline-flex min-h-10 shrink-0 items-center rounded-md border border-border bg-background px-3 text-xs font-medium hover:bg-muted">{s.scanner.scanBtn}</button>
        </form>

        <div className="flex flex-wrap gap-2">
          <select value={selectedAddProductId} onChange={(e) => setAddProductId(e.target.value)} className={`${INPUT_CLS} min-h-10 min-w-0 w-full flex-1 text-xs sm:w-auto`}>{products.map((p) => <option key={p.id} value={p.id}>{p.sku} · {p.name}</option>)}</select>
          <button type="button" disabled={!selectedAddProductId} onClick={() => addLineForProduct(selectedAddProductId)} className="inline-flex min-h-10 shrink-0 items-center gap-1 rounded-md border border-border bg-background px-3 text-xs font-semibold hover:bg-muted disabled:opacity-45"><Plus className="size-3.5" /><span>{s.picking.addLineBtn}</span></button>
        </div>

        {errorMsg ? <div role="alert" className="rounded-lg border border-status-error-border bg-status-error-bg px-3 py-2 text-xs font-medium text-status-error-text">{errorMsg}</div> : null}

        <div className="space-y-2">
          {lines.map((line) => {
            const pending = Math.max(0, line.demandedUnits - line.doneUnits);
            return (
              <div key={line.key} className="space-y-2 rounded-lg border border-border bg-background p-3">
                <div className="flex items-start justify-between gap-2">
                  <p className="min-w-0 truncate text-xs font-semibold text-foreground">{line.productLabel}{line.lotCode ? <span className="font-mono text-muted-foreground"> · {line.lotCode}</span> : null}{line.binCode ? <span className="font-mono text-muted-foreground"> · {line.binCode}</span> : null}{line.fefoRank ? <span className="ml-1 font-mono text-status-warning-text">(FEFO #{line.fefoRank})</span> : null}</p>
                  <button type="button" aria-label={s.picking.removeLineBtn} onClick={() => onLinesChange(lines.filter((x) => x.key !== line.key))} className="text-muted-foreground hover:text-destructive"><Trash2 className="size-3.5" /></button>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <UnitStepper label={s.picking.demanded} min={1} value={line.demandedUnits} onChange={(v) => updateLine(line.key, { demandedUnits: v })} />
                  <UnitStepper label={s.picking.done} min={0} value={line.doneUnits} onChange={(v) => updateLine(line.key, { doneUnits: v })} />
                  <span className={`font-mono text-xs font-medium tabular-nums ${pending > 0 ? 'text-status-warning-text' : 'text-status-success-text'}`}>{pending > 0 ? `${pending} ${locale === 'en' ? 'left' : 'pend.'}` : 'OK'}</span>
                </div>
              </div>
            );
          })}
        </div>

        {summary.hasBackorder ? (
          <div className="flex items-start gap-2 rounded-lg border border-status-warning-border bg-status-warning-bg px-3 py-2.5 text-xs font-medium text-status-warning-text tabular-nums">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" /><span>Entrega parcial: Backorder automático por {summary.pendingBackorderUnits} u pendientes.</span>
          </div>
        ) : null}

        <button type="button" disabled={processMutation.isPending || lines.length === 0} onClick={() => processMutation.mutate()} className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-checkout px-4 text-sm font-semibold text-checkout-foreground shadow-xs hover:opacity-95 disabled:opacity-45"><CheckCircle2 className="size-4" /><span>{processMutation.isPending ? s.picking.processingBtn : s.picking.processBtn}</span></button>
      </div>

      <div className="min-w-0"><DataTable columns={pickingCols} data={[...pickings]} getRowId={(p) => p.id} loading={pickingsLoading} emptyTitle={s.picking.emptyTitle} /></div>
    </div>
  );
}
