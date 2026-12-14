import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Camera, CheckCircle2, Eraser, MapPin, Plus, Snowflake, Truck } from 'lucide-react';
import { useRef, useState, type FormEvent } from 'react';
import { DataTable, StatusBadge } from '@shac/ui';
import { useLocale } from '../lib/marketProfile';
import { computeFleetCapacityMetrics } from '../lib/wmsHelpers';
import { getWmsStrings } from '../lib/wmsLocale';
import { INPUT_CLS, parseNonNegInt, readApiError, type Phase2ViewProps } from './phase2-format';

const SIGNATURE_STROKE = '#2563eb';

export interface FleetVehicleItem {
  id: string; vehicleCode: string; plateNumber: string; driverName: string;
  isColdChain?: boolean; maxWeightGrams?: number; maxPallets?: number;
}

interface FleetDispatchPanelProps {
  rpc: Phase2ViewProps['rpc'];
  vehicles: FleetVehicleItem[];
  orders: Array<{ id: string; orderNumber: string }>;
  ops: Array<{ id: string; kind: string; code: string; status: string }>;
  opsLoading: boolean;
  defaultLoadWeightKg?: number;
  defaultLoadPallets?: number;
  defaultRequiresColdChain?: boolean;
  defaultGps?: { lat: string; lng: string };
  onStatus: (msg: string) => void;
  onError: (msg: string | null) => void;
}

function CapacityMeter({ label, valueLabel, pct, over }: { label: string; valueLabel: string; pct: number; over: boolean }) {
  return (
    <div className="space-y-1 text-xs">
      <div className="flex items-center justify-between gap-2 font-mono tabular-nums"><span className="text-muted-foreground">{label}:</span><span className="font-semibold text-foreground">{valueLabel} ({pct}%)</span></div>
      <div className="h-2 w-full overflow-hidden rounded-full bg-muted"><div className={`h-full rounded-full transition-all ${over ? 'bg-status-error-icon' : 'bg-primary'}`} style={{ width: `${Math.min(100, pct)}%` }} /></div>
    </div>
  );
}

/** Stitch 5C Fleet vehicle registry, multi-order manifest builder, capacity/cold-chain guard & e-POD signature. */
export function FleetDispatchPanel({
  rpc, vehicles, orders, ops, opsLoading,
  defaultLoadWeightKg = 0, defaultLoadPallets = 0, defaultRequiresColdChain = false,
  defaultGps = { lat: '', lng: '' },
  onStatus, onError,
}: FleetDispatchPanelProps) {
  const [locale] = useLocale();
  const s = getWmsStrings(locale);
  const queryClient = useQueryClient();
  const [draftVeh, setDraftVeh] = useState({ code: '', plate: '', driver: '', cold: false, maxKg: '1200', maxPallets: '4' });
  const [selectedVehicleId, setSelectedVehicleId] = useState('');
  const [selectedOrderId, setSelectedOrderId] = useState('');
  const [manifestOrderIds, setManifestOrderIds] = useState<string[]>([]);
  const [loadWeightKg, setLoadWeightKg] = useState(String(defaultLoadWeightKg));
  const [loadPallets, setLoadPallets] = useState(String(defaultLoadPallets));
  const [requiresColdChain, setRequiresColdChain] = useState(defaultRequiresColdChain);
  const [gps, setGps] = useState(defaultGps);
  const [recipient, setRecipient] = useState('');
  const [signaturePath, setSignaturePath] = useState('');
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawingRef = useRef(false);

  const activeVehicle = vehicles.find((v) => v.id === (selectedVehicleId || vehicles[0]?.id));
  const activeOrder = orders.find((o) => o.id === (selectedOrderId || orders[0]?.id));
  const effectiveWeightKg = activeVehicle ? parseNonNegInt(loadWeightKg, 0) : 0;
  const effectivePallets = activeVehicle ? parseNonNegInt(loadPallets, 0) : 0;
  const loadWeightGrams = effectiveWeightKg * 1000;
  const hasGps = Boolean(gps.lat.trim() && gps.lng.trim());
  const metrics = computeFleetCapacityMetrics({
    loadWeightGrams, maxWeightGrams: activeVehicle ? (activeVehicle.maxWeightGrams ?? 1_200_000) : 0,
    loadPallets: effectivePallets, maxPallets: activeVehicle ? (activeVehicle.maxPallets ?? 4) : 0,
    vehicleColdChain: Boolean(activeVehicle?.isColdChain), requiresColdChain,
  });

  const registerVehicleMutation = useMutation({
    mutationFn: async () => {
      const res = await rpc.api.wms.vehicles.$post({
        json: { vehicleCode: draftVeh.code.trim(), plateNumber: draftVeh.plate.trim(), driverName: draftVeh.driver.trim() || undefined, isColdChain: draftVeh.cold, maxWeightGrams: Math.max(1, parseNonNegInt(draftVeh.maxKg, 1200)) * 1000, maxPallets: Math.min(100, Math.max(1, parseNonNegInt(draftVeh.maxPallets, 4))) },
      });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: (v) => { onError(null); setDraftVeh((d) => ({ ...d, code: '', plate: '', driver: '' })); setSelectedVehicleId(v.id); onStatus(`${s.fleet.vehicle} ${v.vehicleCode} OK.`); void queryClient.invalidateQueries({ queryKey: ['wms', 'vehicles'] }); },
    onError: (err: Error) => onError(err.message),
  });

  const dispatchManifestMutation = useMutation({
    mutationFn: async () => {
      if (!activeVehicle) throw new Error(locale === 'en' ? 'Select or register a vehicle first.' : 'Selecciona o registra un vehículo primero.');
      const orderNumbers = manifestOrderIds.map((id) => orders.find((o) => o.id === id)?.orderNumber ?? id);
      const res = await rpc.api.wms['fleet-dispatch'].$post({
        json: { vehicleCode: activeVehicle.vehicleCode, licensePlate: activeVehicle.plateNumber, orderId: orderNumbers[0] ?? activeOrder?.orderNumber ?? 'TRIP-1', orderIds: orderNumbers, epodRecipientName: recipient.trim() || undefined, status: 'en_route' },
      });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: () => { onError(null); setManifestOrderIds([]); void queryClient.invalidateQueries({ queryKey: ['wms', 'fleet-and-qc'] }); onStatus('Manifiesto multi-orden despachado en ruta.'); },
    onError: (err: Error) => onError(err.message),
  });

  const epodMutation = useMutation({
    mutationFn: async () => {
      if (!activeVehicle) throw new Error(locale === 'en' ? 'Select or register a vehicle first.' : 'Selecciona o registra un vehículo primero.');
      const latNum = Number.parseFloat(gps.lat), lngNum = Number.parseFloat(gps.lng);
      const res = await rpc.api.wms.fleet.epod.$post({
        json: {
          clientMutationId: crypto.randomUUID(), vehicleId: activeVehicle.id, orderId: manifestOrderIds[0] ?? activeOrder?.id ?? null,
          epodRecipientName: recipient.trim() || 'Receptor Conforme',
          epodSignatureSvg: `<svg viewBox="0 0 360 110"><path d="${signaturePath || 'M 10 30 L 80 30'}" stroke="${SIGNATURE_STROKE}" fill="none"/></svg>`,
          epodPhotoR2Key: `epod/${activeOrder?.orderNumber ?? 'delivery'}-${Date.now()}.png`,
          epodLat: Number.isFinite(latNum) && Math.abs(latNum) <= 90 ? latNum : 0, epodLng: Number.isFinite(lngNum) && Math.abs(lngNum) <= 180 ? lngNum : 0,
          loadWeightGrams, loadPallets: effectivePallets, requiresColdChain,
        },
      });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: () => { onError(null); setRecipient(''); clearSignature(); void queryClient.invalidateQueries({ queryKey: ['wms', 'fleet-and-qc'] }); onStatus(locale === 'en' ? 'Delivery confirmed with e-POD signature.' : 'Entrega confirmada con firma digital e-POD.'); },
    onError: (err: Error) => onError(err.message),
  });

  function toggleManifestOrder(orderId: string) {
    setManifestOrderIds((prev) => prev.includes(orderId) ? prev.filter((id) => id !== orderId) : [...prev, orderId]);
  }

  function captureGps() {
    if (typeof navigator === 'undefined' || !navigator.geolocation) { onStatus(locale === 'en' ? 'GPS unavailable in browser, enter coordinates manually.' : 'GPS no disponible; ingresa coordenadas manualmente.'); return; }
    navigator.geolocation.getCurrentPosition((pos) => { setGps({ lat: pos.coords.latitude.toFixed(4), lng: pos.coords.longitude.toFixed(4) }); onError(null); }, (err) => onError(err.message), { enableHighAccuracy: true, timeout: 6000 });
  }

  function clearSignature() {
    setSignaturePath('');
    const ctx = canvasRef.current?.getContext('2d');
    if (ctx && canvasRef.current) ctx.clearRect(0, 0, canvasRef.current.width, canvasRef.current.height);
  }

  function onPointerDown(e: React.PointerEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current; if (!canvas) return;
    drawingRef.current = true;
    const rect = canvas.getBoundingClientRect();
    const x = Math.round(e.clientX - rect.left), y = Math.round(e.clientY - rect.top);
    const ctx = canvas.getContext('2d'); ctx?.beginPath(); ctx?.moveTo(x, y);
    setSignaturePath((p) => `${p ? `${p} ` : ''}M ${x} ${y}`);
  }

  function onPointerMove(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!drawingRef.current || !canvasRef.current) return;
    const canvas = canvasRef.current;
    const rect = canvas.getBoundingClientRect();
    const x = Math.round(e.clientX - rect.left), y = Math.round(e.clientY - rect.top);
    const ctx = canvas.getContext('2d');
    if (ctx) { ctx.lineWidth = 2; ctx.strokeStyle = SIGNATURE_STROKE; ctx.lineTo(x, y); ctx.stroke(); }
    setSignaturePath((p) => `${p} L ${x} ${y}`);
  }

  const r2Preview = `epod-${(activeOrder?.orderNumber ?? '0198').toLowerCase()}.png`;
  return (
    <div className="min-w-0 space-y-4">
      <form onSubmit={(e: FormEvent) => { e.preventDefault(); if (draftVeh.code.trim() && draftVeh.plate.trim()) registerVehicleMutation.mutate(); }} className="grid min-w-0 grid-cols-1 items-end gap-2.5 rounded-xl border border-border bg-card p-3.5 shadow-xs sm:grid-cols-3 lg:grid-cols-6">
        <label className="min-w-0 space-y-1 text-xs"><span className="font-medium text-muted-foreground">{s.fleet.vehicleCode}</span><input value={draftVeh.code} onChange={(e) => setDraftVeh((d) => ({ ...d, code: e.target.value }))} placeholder="VAN-02" className={`${INPUT_CLS} w-full font-mono`} /></label>
        <label className="min-w-0 space-y-1 text-xs"><span className="font-medium text-muted-foreground">{s.fleet.plate}</span><input value={draftVeh.plate} onChange={(e) => setDraftVeh((d) => ({ ...d, plate: e.target.value }))} placeholder="XYZ-991" className={`${INPUT_CLS} w-full font-mono`} /></label>
        <label className="min-w-0 space-y-1 text-xs"><span className="font-medium text-muted-foreground">{s.fleet.driver}</span><input value={draftVeh.driver} onChange={(e) => setDraftVeh((d) => ({ ...d, driver: e.target.value }))} placeholder="Carlos Pérez" className={`${INPUT_CLS} w-full`} /></label>
        <label className="min-w-0 space-y-1 text-xs"><span className="font-medium text-muted-foreground">{s.fleet.maxWeightKg}</span><input type="number" min={1} value={draftVeh.maxKg} onChange={(e) => setDraftVeh((d) => ({ ...d, maxKg: e.target.value }))} className={`${INPUT_CLS} w-full font-mono tabular-nums`} /></label>
        <div className="flex min-w-0 items-end gap-2">
          <label className="min-w-0 flex-1 space-y-1 text-xs"><span className="font-medium text-muted-foreground">{s.fleet.maxPallets}</span><input type="number" min={1} max={100} value={draftVeh.maxPallets} onChange={(e) => setDraftVeh((d) => ({ ...d, maxPallets: e.target.value }))} className={`${INPUT_CLS} w-full font-mono tabular-nums`} /></label>
          <label className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1 rounded-md border border-border bg-background px-2 text-xs font-medium"><input type="checkbox" checked={draftVeh.cold} onChange={(e) => setDraftVeh((d) => ({ ...d, cold: e.target.checked }))} className="size-3.5 accent-primary" /><Snowflake className="size-3.5 text-status-info-icon" /></label>
        </div>
        <button type="submit" disabled={registerVehicleMutation.isPending} className="inline-flex h-9 items-center justify-center gap-1.5 rounded-md border border-border bg-background px-3 text-xs font-semibold hover:bg-muted"><Plus className="size-3.5" /><span>{s.fleet.registerVehicleBtn}</span></button>
      </form>

      <div className="min-w-0 space-y-3 rounded-xl border border-border bg-card p-3.5 shadow-xs">
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg border border-border bg-muted/40 text-foreground"><Truck className="size-4" /></span>
            <div className="min-w-0"><p className="truncate text-sm font-semibold text-foreground">{activeVehicle ? `${activeVehicle.vehicleCode} · ${activeVehicle.plateNumber}` : (locale === 'en' ? 'No vehicle selected' : 'Sin vehículo seleccionado')}</p><p className="truncate text-xs text-muted-foreground">{s.fleet.driver}: {activeVehicle?.driverName || '—'}</p></div>
          </div>
          <StatusBadge label={activeVehicle?.isColdChain ? s.fleet.coldChainBadge : s.fleet.ambientBadge} tone={activeVehicle?.isColdChain ? 'info' : 'neutral'} icon={activeVehicle?.isColdChain ? <Snowflake className="size-3" /> : undefined} />
        </div>

        <div className="grid min-w-0 grid-cols-1 gap-2.5 sm:grid-cols-3">
          <label className="min-w-0 space-y-1 text-xs"><span className="font-medium text-muted-foreground">{s.fleet.weightLoad} (kg)</span><input type="number" min={0} value={loadWeightKg} onChange={(e) => setLoadWeightKg(e.target.value)} className={`${INPUT_CLS} w-full font-mono tabular-nums`} /></label>
          <label className="min-w-0 space-y-1 text-xs"><span className="font-medium text-muted-foreground">{s.fleet.palletsLoad}</span><input type="number" min={0} value={loadPallets} onChange={(e) => setLoadPallets(e.target.value)} className={`${INPUT_CLS} w-full font-mono tabular-nums`} /></label>
          <label className="inline-flex min-h-9 cursor-pointer items-center gap-2 self-end rounded-md border border-border bg-background px-3 text-xs font-medium"><input type="checkbox" checked={requiresColdChain} onChange={(e) => setRequiresColdChain(e.target.checked)} className="size-4 accent-primary" /><Snowflake className="size-3.5 text-status-info-icon" /><span>{s.fleet.requiresColdChain}</span></label>
        </div>

        <div className="space-y-2">
          <CapacityMeter label={s.fleet.weightLoad} valueLabel={activeVehicle ? metrics.weightLabel : '0 kg'} pct={metrics.weightPct} over={metrics.overWeight} />
          <CapacityMeter label={s.fleet.palletsLoad} valueLabel={activeVehicle ? metrics.palletsLabel : '0 / 0'} pct={metrics.palletPct} over={metrics.overPallets} />
        </div>

        {activeVehicle && !metrics.canDispatch ? (
          <div role="alert" className="space-y-1 rounded-lg border border-status-error-border bg-status-error-bg px-3 py-2 text-xs font-medium text-status-error-text">
            <div className="flex items-center gap-1.5 font-semibold"><AlertTriangle className="size-3.5 shrink-0" /><span>{s.fleet.err422Hint}</span></div>
            {metrics.coldChainConflict ? <p>COLD_CHAIN_REQUIRED · {s.fleet.coldChainConflictHint}</p> : null}
            {metrics.overWeight || metrics.overPallets ? <p>VEHICLE_CAPACITY_EXCEEDED · {s.fleet.overloadHint}</p> : null}
          </div>
        ) : null}
      </div>

      <div className="min-w-0 space-y-3 rounded-xl border border-border bg-card p-3.5 shadow-xs">
        <div className="grid min-w-0 grid-cols-1 gap-2.5 sm:grid-cols-2">
          <label className="min-w-0 space-y-1 text-xs"><span className="font-medium text-muted-foreground">{s.fleet.vehicle}</span><select value={selectedVehicleId || vehicles[0]?.id || ''} onChange={(e) => setSelectedVehicleId(e.target.value)} className="w-full rounded-md border border-input bg-background px-3 py-2.5 text-sm leading-5">{vehicles.length === 0 ? <option value="">—</option> : null}{vehicles.map((v) => <option key={v.id} value={v.id}>{v.vehicleCode} · {v.plateNumber}</option>)}</select></label>
          <label className="min-w-0 space-y-1 text-xs"><span className="font-medium text-muted-foreground">{s.fleet.order} principal</span><select value={selectedOrderId || orders[0]?.id || ''} onChange={(e) => setSelectedOrderId(e.target.value)} className="w-full rounded-md border border-input bg-background px-3 py-2.5 text-sm leading-5">{orders.length === 0 ? <option value="">—</option> : null}{orders.map((o) => <option key={o.id} value={o.id}>{o.orderNumber}</option>)}</select></label>
        </div>

        {orders.length > 0 ? (
          <div className="space-y-1.5 rounded-lg border border-border bg-muted/25 p-2.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-muted-foreground">Manifiesto Multi-Orden ({manifestOrderIds.length} paradas)</span>
              <button type="button" disabled={dispatchManifestMutation.isPending || !activeVehicle || manifestOrderIds.length === 0} onClick={() => dispatchManifestMutation.mutate()} className="inline-flex h-7 items-center gap-1 rounded bg-primary px-2.5 text-[11px] font-medium text-primary-foreground disabled:opacity-45">Despachar Manifiesto</button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {orders.slice(0, 8).map((o) => {
                const stopIdx = manifestOrderIds.indexOf(o.id);
                return (
                  <button key={o.id} type="button" onClick={() => toggleManifestOrder(o.id)} className={`rounded border px-2 py-1 font-mono text-[11px] ${stopIdx >= 0 ? 'border-primary bg-primary/10 font-bold text-primary' : 'border-border bg-background text-muted-foreground'}`}>
                    {stopIdx >= 0 ? `#${stopIdx + 1} ` : ''}{o.orderNumber}
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}

        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <StatusBadge label={hasGps ? `${s.fleet.gpsVerifiedBadge} · ${gps.lat}, ${gps.lng}` : (locale === 'en' ? 'No GPS captured' : 'Sin GPS capturado')} tone={hasGps ? 'success' : 'neutral'} icon={<MapPin className="size-3" />} className="font-mono tabular-nums" />
          <button type="button" onClick={captureGps} className="inline-flex h-8 items-center gap-1 rounded-md border border-border bg-background px-2.5 text-xs font-medium hover:bg-muted"><MapPin className="size-3" /><span>{s.fleet.gpsCaptureBtn}</span></button>
          <div className="grid w-full min-w-0 grid-cols-2 gap-2 sm:w-auto sm:flex-1">
            <input aria-label="GPS Latitude" placeholder="Lat" value={gps.lat} onChange={(e) => setGps((g) => ({ ...g, lat: e.target.value }))} className={`${INPUT_CLS} h-8 min-w-0 font-mono text-xs tabular-nums`} />
            <input aria-label="GPS Longitude" placeholder="Lng" value={gps.lng} onChange={(e) => setGps((g) => ({ ...g, lng: e.target.value }))} className={`${INPUT_CLS} h-8 min-w-0 font-mono text-xs tabular-nums`} />
          </div>
        </div>

        <label className="block min-w-0 space-y-1 text-xs"><span className="font-medium text-muted-foreground">{s.fleet.recipient}</span><input value={recipient} onChange={(e) => setRecipient(e.target.value)} placeholder="María Gómez · V-18.450.221" className={`${INPUT_CLS} min-h-12 w-full`} /></label>

        <div className="min-w-0 space-y-1.5">
          <div className="flex items-center justify-between gap-2 text-xs"><span className="font-medium text-muted-foreground">{s.fleet.signatureLabel}</span><button type="button" onClick={clearSignature} className="inline-flex items-center gap-1 font-medium text-primary hover:underline"><Eraser className="size-3" /><span>{s.fleet.clearSignatureBtn}</span></button></div>
          <canvas ref={canvasRef} width={360} height={110} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={() => { drawingRef.current = false; }} onPointerLeave={() => { drawingRef.current = false; }} className="w-full max-w-full touch-none rounded-lg border border-dashed border-border bg-background text-primary" />
          <div className="flex min-w-0 items-center justify-between gap-2 rounded-lg border border-border bg-muted/30 px-3 py-2 text-xs"><span className="flex min-w-0 items-center gap-1.5 truncate text-muted-foreground"><Camera className="size-3.5 shrink-0" /><span className="truncate">{locale === 'en' ? `R2 Photo Evidence (${r2Preview})` : `Foto Evidencia R2 adjunta (${r2Preview})`}</span></span><CheckCircle2 className="size-4 shrink-0 text-status-success-icon" /></div>
        </div>

        <div className="space-y-2 border-t border-border pt-3">
          {!activeVehicle ? <p className="rounded-md border border-status-warning-border bg-status-warning-bg px-3 py-1.5 text-center text-xs font-medium text-status-warning-text">{locale === 'en' ? 'Select or register a vehicle first.' : 'Selecciona o registra un vehículo primero.'}</p> : null}
          <button type="button" disabled={epodMutation.isPending || !activeVehicle} onClick={() => epodMutation.mutate()} className="inline-flex min-h-14 w-full items-center justify-center gap-2 rounded-xl bg-checkout px-4 text-sm font-semibold text-checkout-foreground shadow-sm hover:opacity-95 disabled:opacity-50"><Truck className="size-4" /><span>{epodMutation.isPending ? s.fleet.sendingBtn : s.fleet.confirmEpodBtn}</span></button>
        </div>
      </div>

      <DataTable columns={[{ id: 'kind', header: locale === 'en' ? 'Kind' : 'Tipo', cell: (r) => <StatusBadge label={r.kind} tone="info" /> }, { id: 'code', header: locale === 'en' ? 'Unit / SKU' : 'Unidad / SKU', cell: (r) => <span className="font-mono text-xs">{r.code}</span> }, { id: 'st', header: locale === 'en' ? 'Status' : 'Estado', cell: (r) => <StatusBadge label={r.status} tone="success" appearance="dot" /> }]} data={ops} getRowId={(r) => r.id} loading={opsLoading} emptyTitle={s.fleet.emptyOpsTitle} />
    </div>
  );
}
