import { useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ClipboardList, Package, ShieldBan, ShieldCheck, Trash2 } from 'lucide-react';
import { DataTable, StatusBadge } from '@shac/ui';
import { INPUT_CLS, readApiError, type Phase2ViewProps } from './phase2-format';

interface LprAndLockersProps {
  rpc: Phase2ViewProps['rpc'];
  mode: 'lpr' | 'lockers' | 'lan';
  lprScanPlate: string;
  onChangeLprScanPlate: (v: string) => void;
  onScanLpr: () => void;
  lprPending: boolean;
  lprEvents: Array<{ id: string; gate_id: string; license_plate: string; confidence_bps: number; decision: string }>;
  lprGates: Array<{ id: string; gate_code: string; meta?: { allowList?: Array<{ plate: string; note?: string }>; blockList?: Array<{ plate: string; note?: string }> } }>;
  lockers: Array<{ id: string; bank_code: string; compartment_code: string; compartment_size?: string; door_state: string; occupancy_status: string }>;
  lockerReservations: Array<{ id: string; locker_id: string; carrier_name?: string | null; tracking_number?: string | null; status: string; meta?: { recipientName?: string; pickupPin?: string } }>;
  condoPackages: Array<{ id: string; unit_id?: string | null; title: string; status: string }>;
  tamperAlerts: Array<{ id: string; device_id: string; alert_kind: string; severity: string; description: string }>;
  onStatus: (msg: string) => void;
  onError: (msg: string | null) => void;
}

/** Helios sub-panels: LPR Allow/Block Lists CRUD, Smart Lockers + Condo Packages bridge, & Shift Incident Log. */
export function HeliosLprAndLockersPanel({
  rpc, mode, lprScanPlate, onChangeLprScanPlate, onScanLpr, lprPending,
  lprEvents, lprGates, lockers, lockerReservations, condoPackages, tamperAlerts, onStatus, onError,
}: LprAndLockersProps) {
  const qc = useQueryClient();
  const [listPlate, setListPlate] = useState('');
  const [listKind, setListKind] = useState<'allowList' | 'blockList'>('allowList');
  const [listNote, setListNote] = useState('');
  const [bankCode, setBankCode] = useState('BLK-A');
  const [compCode, setCompCode] = useState('L01');
  const [compSize, setCompSize] = useState<'SMALL' | 'MEDIUM' | 'LARGE'>('MEDIUM');
  const [recipientName, setRecipientName] = useState('');
  const [carrierName, setCarrierName] = useState('');
  const [trackingNo, setTrackingNo] = useState('');
  const [pickupPin, setPickupPin] = useState('');
  const [incidentDesc, setIncidentDesc] = useState('');
  const [incidentSev, setIncidentSev] = useState<'LOW' | 'MEDIUM' | 'HIGH'>('MEDIUM');

  const physicalExtra = rpc.api.physical as unknown as {
    lpr: { lists: { $post: (arg: { json: unknown }) => Promise<Response> } };
    lockers: { $post: (arg: { json: unknown }) => Promise<Response> };
    incidents: { $post: (arg: { json: unknown }) => Promise<Response> };
  };

  const listMutation = useMutation({
    mutationFn: async (vars: { listKind: 'allowList' | 'blockList'; action: 'ADD' | 'REMOVE'; plate: string; note?: string }) => {
      const res = await physicalExtra.lpr.lists.$post({ json: { gateCode: lprGates[0]?.gate_code ?? 'GATE-MAIN-01', ...vars } });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: (_d, vars) => { onError(null); setListPlate(''); setListNote(''); void qc.invalidateQueries({ queryKey: ['physical', 'overview'] }); onStatus(`Placa ${vars.plate} ${vars.action === 'ADD' ? 'agregada a' : 'removida de'} ${vars.listKind === 'allowList' ? 'Lista Blanca' : 'Lista Negra'}.`); },
    onError: (e: Error) => onError(e.message),
  });

  const lockerMutation = useMutation({
    mutationFn: async () => {
      const res = await physicalExtra.lockers.$post({ json: { bankCode, compartmentCode: compCode, compartmentSize: compSize, recipientName: recipientName.trim() || undefined, carrierName: carrierName.trim() || undefined, trackingNumber: trackingNo.trim() || undefined, pickupPin: pickupPin.trim() || undefined } });
      if (!res.ok) throw await readApiError(res);
      return (await res.json()) as { locker: string; pickupPin: string };
    },
    onSuccess: (d) => { onError(null); setRecipientName(''); setTrackingNo(''); setPickupPin(''); void qc.invalidateQueries({ queryKey: ['physical', 'overview'] }); onStatus(`Smart Locker ${d.locker} actualizado · PIN retiro: ${d.pickupPin}`); },
    onError: (e: Error) => onError(e.message),
  });

  const incidentMutation = useMutation({
    mutationFn: async () => {
      const res = await physicalExtra.incidents.$post({ json: { deviceId: 'GARITA-01', severity: incidentSev, description: incidentDesc.trim() } });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: () => { onError(null); setIncidentDesc(''); void qc.invalidateQueries({ queryKey: ['physical', 'overview'] }); onStatus('Novedad registrada en Bitácora de Turno.'); },
    onError: (e: Error) => onError(e.message),
  });

  if (mode === 'lpr') {
    const allowItems = lprGates.flatMap((g) => (g.meta?.allowList ?? []).map((x) => ({ ...x, listKind: 'allowList' as const })));
    const blockItems = lprGates.flatMap((g) => (g.meta?.blockList ?? []).map((x) => ({ ...x, listKind: 'blockList' as const })));
    return (
      <div className="space-y-4">
        <form className="flex flex-wrap items-end gap-2.5 rounded-xl border border-border bg-card p-4" onSubmit={(e) => { e.preventDefault(); if (lprScanPlate.trim()) onScanLpr(); }}>
          <label className="min-w-48 flex-1 space-y-1 text-xs"><span className="font-medium text-muted-foreground">Verificar Placa Manualmente</span><input placeholder="Ej. AB123CD" value={lprScanPlate} onChange={(e) => onChangeLprScanPlate(e.target.value)} className={`${INPUT_CLS} h-11 w-full font-mono uppercase`} required /></label>
          <button type="submit" disabled={lprPending} className="inline-flex min-h-11 items-center rounded-md bg-primary px-4 text-xs font-semibold text-primary-foreground">Escanear LPR</button>
        </form>
        <form className="grid grid-cols-1 items-end gap-2 rounded-xl border border-border bg-card p-4 sm:grid-cols-4" onSubmit={(e: FormEvent) => { e.preventDefault(); if (listPlate.trim()) listMutation.mutate({ listKind, action: 'ADD', plate: listPlate.trim().toUpperCase(), note: listNote.trim() }); }}>
          <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Lista LPR</span>
            <select value={listKind} onChange={(e) => setListKind(e.target.value as 'allowList' | 'blockList')} className={`${INPUT_CLS} w-full`}><option value="allowList">Lista Blanca (Autorizadas)</option><option value="blockList">Lista Negra (Bloqueadas)</option></select>
          </label>
          <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Placa</span><input placeholder="XYZ789" value={listPlate} onChange={(e) => setListPlate(e.target.value)} className={`${INPUT_CLS} w-full font-mono uppercase`} required /></label>
          <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Motivo / Flota</span><input placeholder="Camión autorizado / Alerta" value={listNote} onChange={(e) => setListNote(e.target.value)} className={`${INPUT_CLS} w-full`} /></label>
          <button type="submit" className="inline-flex min-h-11 items-center justify-center rounded-md border border-border bg-background px-3 text-xs font-semibold hover:bg-muted">Guardar en Lista</button>
        </form>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div className="rounded-xl border border-border bg-card p-3"><p className="mb-2 flex items-center gap-1.5 text-xs font-semibold"><ShieldCheck className="size-4 text-emerald-600" /><span>Lista Blanca ({allowItems.length})</span></p>{allowItems.map((it) => <div key={it.plate} className="flex items-center justify-between border-t py-1.5 text-xs"><span className="font-mono font-semibold">{it.plate} <span className="font-sans font-normal text-muted-foreground">{it.note}</span></span><button type="button" onClick={() => listMutation.mutate({ listKind: 'allowList', action: 'REMOVE', plate: it.plate })} className="text-destructive"><Trash2 className="size-3.5" /></button></div>)}</div>
          <div className="rounded-xl border border-border bg-card p-3"><p className="mb-2 flex items-center gap-1.5 text-xs font-semibold"><ShieldBan className="size-4 text-destructive" /><span>Lista Negra ({blockItems.length})</span></p>{blockItems.map((it) => <div key={it.plate} className="flex items-center justify-between border-t py-1.5 text-xs"><span className="font-mono font-semibold">{it.plate} <span className="font-sans font-normal text-muted-foreground">{it.note}</span></span><button type="button" onClick={() => listMutation.mutate({ listKind: 'blockList', action: 'REMOVE', plate: it.plate })} className="text-destructive"><Trash2 className="size-3.5" /></button></div>)}</div>
        </div>
        <DataTable columns={[{ id: 'plate', header: 'Placa', cell: (r) => <span className="font-mono font-semibold">{r.license_plate}</span> }, { id: 'gate', header: 'Portón', cell: (r) => <span className="font-mono text-xs">{r.gate_id}</span> }, { id: 'conf', header: 'Confianza', cell: (r) => <span className="font-mono tabular-nums">{(r.confidence_bps / 100).toFixed(1)}%</span> }, { id: 'dec', header: 'Decisión', cell: (r) => <StatusBadge label={r.decision} tone={r.decision === 'GRANTED' || r.decision === 'ALLOWED' ? 'success' : 'error'} /> }]} data={lprEvents} getRowId={(r) => r.id} emptyTitle="Sin lecturas LPR registradas" />
      </div>
    );
  }

  if (mode === 'lockers') {
    return (
      <div className="space-y-4">
        <form onSubmit={(e) => { e.preventDefault(); lockerMutation.mutate(); }} className="grid grid-cols-1 items-end gap-2 rounded-xl border border-border bg-card p-4 sm:grid-cols-6">
          <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Banco / Casillero</span><div className="flex gap-1"><input value={bankCode} onChange={(e) => setBankCode(e.target.value)} className={`${INPUT_CLS} w-1/2 font-mono`} /><input value={compCode} onChange={(e) => setCompCode(e.target.value)} className={`${INPUT_CLS} w-1/2 font-mono`} /></div></label>
          <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Tamaño</span><select value={compSize} onChange={(e) => setCompSize(e.target.value as typeof compSize)} className={`${INPUT_CLS} w-full`}><option value="SMALL">Chico</option><option value="MEDIUM">Mediano</option><option value="LARGE">Grande</option></select></label>
          <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Destinatario</span><input placeholder="Residente / Empleado" value={recipientName} onChange={(e) => setRecipientName(e.target.value)} className={`${INPUT_CLS} w-full`} /></label>
          <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Courier / Guía</span><div className="flex gap-1"><input placeholder="DHL" value={carrierName} onChange={(e) => setCarrierName(e.target.value)} className={`${INPUT_CLS} w-1/2`} /><input placeholder="TRK-123" value={trackingNo} onChange={(e) => setTrackingNo(e.target.value)} className={`${INPUT_CLS} w-1/2 font-mono`} /></div></label>
          <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">PIN Retiro</span><input placeholder="Auto" value={pickupPin} onChange={(e) => setPickupPin(e.target.value)} className={`${INPUT_CLS} w-full font-mono`} /></label>
          <button type="submit" className="inline-flex min-h-11 items-center justify-center rounded-md bg-primary px-3 text-xs font-semibold text-primary-foreground">Crear / Asignar</button>
        </form>
        <DataTable columns={[{ id: 'bank', header: 'Casillero', cell: (r) => <span className="font-mono text-xs">{r.bank_code}-{r.compartment_code}</span> }, { id: 'sz', header: 'Tamaño', cell: (r) => r.compartment_size ?? 'MEDIUM' }, { id: 'door', header: 'Puerta', cell: (r) => <StatusBadge label={r.door_state} tone="info" /> }, { id: 'occ', header: 'Ocupación', cell: (r) => <StatusBadge label={r.occupancy_status} tone={r.occupancy_status === 'AVAILABLE' ? 'success' : 'warning'} /> }]} data={lockers} getRowId={(r) => r.id} emptyTitle="Sin compartimentos Smart Locker" />
        <DataTable columns={[{ id: 'loc', header: 'Locker', cell: (r) => <span className="font-mono text-xs">{r.locker_id}</span> }, { id: 'car', header: 'Courier / Guía', cell: (r) => `${r.carrier_name ?? '—'} · ${r.tracking_number ?? '—'}` }, { id: 'pin', header: 'PIN Retiro', cell: (r) => <span className="font-mono font-bold text-primary">{r.meta?.pickupPin ?? '—'}</span> }, { id: 'st', header: 'Estado', cell: (r) => <StatusBadge label={r.status} tone="info" /> }]} data={lockerReservations} getRowId={(r) => r.id} emptyTitle="Sin paquetes en Smart Lockers" />
        {condoPackages.length > 0 ? <DataTable columns={[{ id: 'u', header: 'Unidad Condominio', cell: (r) => <span className="font-mono text-xs">{r.unit_id ?? 'Conserjería'}</span> }, { id: 't', header: 'Paquete Sincronizado (/leases)', cell: (r) => <span className="inline-flex items-center gap-1"><Package className="size-3.5 text-primary" />{r.title}</span> }, { id: 's', header: 'Estado', cell: (r) => <StatusBadge label={r.status} tone="info" /> }]} data={condoPackages} getRowId={(r) => r.id} emptyTitle="Sin paquetería condominal" /> : null}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <form onSubmit={(e) => { e.preventDefault(); if (incidentDesc.trim()) incidentMutation.mutate(); }} className="flex flex-wrap items-end gap-2 rounded-xl border border-border bg-card p-4">
        <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Severidad</span><select value={incidentSev} onChange={(e) => setIncidentSev(e.target.value as typeof incidentSev)} className={INPUT_CLS}><option value="LOW">Novedad Baja</option><option value="MEDIUM">Incidente Medio</option><option value="HIGH">Alerta Alta</option></select></label>
        <label className="min-w-64 flex-1 space-y-1 text-xs"><span className="font-medium text-muted-foreground">Bitácora de Novedades de Turno</span><input placeholder="Relevo de guardia, inspección de portón o novedad..." value={incidentDesc} onChange={(e) => setIncidentDesc(e.target.value)} className={`${INPUT_CLS} w-full`} required /></label>
        <button type="submit" className="inline-flex min-h-11 items-center gap-1.5 rounded-md bg-primary px-4 text-xs font-semibold text-primary-foreground"><ClipboardList className="size-3.5" /><span>Registrar Novedad</span></button>
      </form>
      <DataTable columns={[{ id: 'dev', header: 'Origen / Punto', cell: (r) => <span className="font-mono text-xs">{r.device_id}</span> }, { id: 'kind', header: 'Tipo', cell: (r) => r.alert_kind }, { id: 'desc', header: 'Detalle / Novedad', cell: (r) => r.description }, { id: 'sev', header: 'Severidad', cell: (r) => <StatusBadge label={r.severity} tone={r.severity === 'HIGH' ? 'error' : 'warning'} /> }]} data={tamperAlerts} getRowId={(r) => r.id} emptyTitle="Red LAN saludable · 0 alertas o novedades" />
    </div>
  );
}
