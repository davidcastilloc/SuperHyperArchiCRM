import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BatteryCharging, Camera, Car, Lock, LockOpen, LogOut, Plus, QrCode, Radio, Timer } from 'lucide-react';
import { useEffect, useState } from 'react';
import { AiCopilotBanner, DataTable, EmptyState, KpiCard, PageHeader, SegmentedTabs, StatusBadge } from '@shac/ui';
import { calcExitPreview, formatGateTimestamp, HeliosExitPreviewCard, type ExitPreviewData } from './HeliosExitPreviewCard';
import { HeliosLprAndLockersPanel } from './HeliosLprAndLockersPanel';
import { HeliosPassAndLprModal } from './HeliosPassAndLprModal';
import { formatMinorUnits, INPUT_CLS, parseMajorToMinor, parseNonNegInt, readApiError, type Phase2ViewProps } from './phase2-format';

type HeliosTab = 'garita' | 'videowall' | 'lpr' | 'lockers' | 'lan';

/** 56px Touch-First Helios Console: Entry/Exit + Dwell/Fee, Cargo, LPR Allow/Block, Smart Lockers & Condo Bridge. */
export function HeliosSecurityView({ rpc, vocabulary }: Phase2ViewProps) {
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<HeliosTab>('garita');
  const [plateInput, setPlateInput] = useState('');
  const [holderInput, setHolderInput] = useState('');
  const [direction, setDirection] = useState<'ENTRY' | 'EXIT'>('ENTRY');
  const [driverId, setDriverId] = useState('');
  const [contractorCompany, setContractorCompany] = useState('');
  const [containerSeal, setContainerSeal] = useState('');
  const [cargoManifest, setCargoManifest] = useState('');
  const [lprScanPlate, setLprScanPlate] = useState('');
  const [pulseCountdowns, setPulseCountdowns] = useState<Record<string, number>>({});
  const [lockdownConfirmOpen, setLockdownConfirmOpen] = useState(false);
  const [issuedPass, setIssuedPass] = useState<{ visitorName: string; secretPin: string } | null>(null);
  const [deviceModalOpen, setDeviceModalOpen] = useState(false);
  const [validateModalOpen, setValidateModalOpen] = useState(false);
  const [hourlyRateMajor, setHourlyRateMajor] = useState('2.00');
  const [graceMinutesInput, setGraceMinutesInput] = useState('15');
  const [exitPreview, setExitPreview] = useState<ExitPreviewData | null>(null);
  const [aiReply, setAiReply] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const overviewQuery = useQuery({
    queryKey: ['physical', 'overview'],
    queryFn: async () => { const res = await rpc.api.physical.overview.$get(); if (!res.ok) throw await readApiError(res); return res.json(); },
  });

  const deviceMutation = useMutation({
    mutationFn: async (vars: { code: string; name: string; lockState: 'LOCKED' | 'UNLOCKED' }) => {
      const res = await rpc.api.physical.devices['upsert-or-toggle'].$post({ json: { deviceCode: vars.code, name: vars.name, deviceKind: 'SMART_DOOR_LOCK', lockState: vars.lockState } });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: (d) => { setErrorMsg(null); void queryClient.invalidateQueries({ queryKey: ['physical', 'overview'] }); setStatusMsg(`Dispositivo ${d.deviceCode}: ${d.lockState}`); },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  const lockdownMutation = useMutation({
    mutationFn: async (vars: { mode: 'ACTIVATE' | 'RELEASE'; reason?: string }) => {
      const res = await rpc.api.physical.devices.lockdown.$post({}, { init: { body: JSON.stringify(vars), headers: { 'content-type': 'application/json' } } });
      if (!res.ok) throw await readApiError(res);
      return (await res.json()) as { mode: 'ACTIVATE' | 'RELEASE'; lockedCount: number; unlockedCount: number; isLockdownActive: boolean };
    },
    onSuccess: (d) => {
      setErrorMsg(null); setLockdownConfirmOpen(false); setPulseCountdowns({});
      void queryClient.invalidateQueries({ queryKey: ['physical', 'overview'] });
      setStatusMsg(d.mode === 'ACTIVATE' ? `LOCKDOWN PERIMETRAL ACTIVO: ${d.lockedCount} puerta(s) bloqueadas.` : `Lockdown levantado: operación normal restaurada (${d.unlockedCount} puerta(s) liberadas).`);
    },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  const gateEventApi = (rpc.api.physical as unknown as { 'gate-events': { $post: (arg: { json: unknown }) => Promise<Response> } })['gate-events'];
  const passMutation = useMutation({
    mutationFn: async () => {
      const now = Math.floor(Date.now() / 1000);
      const secretPin = crypto.randomUUID().slice(0, 8).toUpperCase();
      const visitorName = holderInput.trim() || 'Visitante Garita';
      const hasCargo = Boolean(driverId || contractorCompany || containerSeal || cargoManifest);
      if (hasCargo || direction === 'EXIT') {
        const res = await gateEventApi.$post({
          json: { direction, holderName: visitorName, licensePlate: plateInput.trim().toUpperCase() || undefined, driverId: driverId.trim() || undefined, contractorCompany: contractorCompany.trim() || undefined, containerSeal: containerSeal.trim() || undefined, cargoManifest: cargoManifest.trim() || undefined },
        });
        if (!res.ok) throw await readApiError(res);
        const ev = (await res.json()) as { secret?: string };
        return { visitorName, secretPin: ev.secret ?? secretPin };
      }
      const res = await rpc.api.physical.passes.issue.$post({
        json: { clientMutationId: crypto.randomUUID(), pinOrQrSecret: secretPin, passKind: 'VISITOR_TEMP', holderName: visitorName, licensePlate: plateInput.trim().toUpperCase() || undefined, validFrom: now, validUntil: now + 86400 },
      });
      if (!res.ok) throw await readApiError(res);
      return { visitorName, secretPin };
    },
    onSuccess: (d) => { setErrorMsg(null); void queryClient.invalidateQueries({ queryKey: ['physical', 'overview'] }); setHolderInput(''); setPlateInput(''); setDriverId(''); setContainerSeal(''); setCargoManifest(''); setIssuedPass(d); },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  const markExitMutation = useMutation({
    mutationFn: async (vars: { passId: string; hourlyRateMinor: number; graceMinutes: number }) => {
      const res = await gateEventApi.$post({ json: { passId: vars.passId, direction: 'EXIT', hourlyRateMinor: vars.hourlyRateMinor, graceMinutes: vars.graceMinutes } });
      if (!res.ok) throw await readApiError(res);
      return (await res.json()) as { dwellMinutes: number; dwellFormatted?: string; parkingFeeMinor: number };
    },
    onSuccess: (d) => { setErrorMsg(null); setExitPreview(null); void queryClient.invalidateQueries({ queryKey: ['physical', 'overview'] }); setStatusMsg(`Salida registrada · Permanencia: ${d.dwellFormatted ?? `${d.dwellMinutes}m`} · Tarifa: ${formatMinorUnits(d.parkingFeeMinor, 'USD')}`); },
    onError: (e: Error) => setErrorMsg(e.message),
  });

  const lprMutation = useMutation({
    mutationFn: async () => {
      const currentDevs = (overviewQuery.data?.devices ?? []) as Array<{ device_code: string; device_kind: string }>;
      const gateCode = currentDevs.find((d) => d.device_kind === 'LPR_GATE')?.device_code ?? 'GATE-MAIN-01';
      if (!currentDevs.some((d) => d.device_code === gateCode)) {
        const regRes = await rpc.api.physical.devices['upsert-or-toggle'].$post({ json: { deviceCode: gateCode, name: 'Portón LPR Principal', deviceKind: 'LPR_GATE', lockState: 'LOCKED' } });
        if (!regRes.ok) throw await readApiError(regRes);
      }
      const res = await rpc.api.physical.lpr.scan.$post({ json: { clientMutationId: crypto.randomUUID(), gateId: gateCode, licensePlate: lprScanPlate.trim().toUpperCase(), confidenceBps: 9850 } });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: (d) => { setErrorMsg(null); setLprScanPlate(''); void queryClient.invalidateQueries({ queryKey: ['physical', 'overview'] }); setStatusMsg(`LPR ${d.licensePlate}: ${d.decision}`); },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  const aiMutation = useMutation({
    mutationFn: async (prompt: string) => { const res = await rpc.api.automation['ai-chat'].$post({ json: { prompt } }); if (!res.ok) throw await readApiError(res); return res.json(); },
    onSuccess: (d) => { setErrorMsg(null); setAiReply(d.reply); },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  function triggerPulse5s(dev: { device_code: string; name: string }) {
    deviceMutation.mutate({ code: dev.device_code, name: dev.name, lockState: 'UNLOCKED' });
    setPulseCountdowns((prev) => ({ ...prev, [dev.device_code]: 5 }));
  }

  useEffect(() => {
    const activeCodes = Object.keys(pulseCountdowns).filter((k) => (pulseCountdowns[k] ?? 0) > 0);
    if (activeCodes.length === 0) return undefined;
    const timer = window.setInterval(() => {
      setPulseCountdowns((prev) => {
        const next: Record<string, number> = {};
        for (const [code, sec] of Object.entries(prev)) {
          if (sec > 1) next[code] = sec - 1;
          else if (sec === 1) deviceMutation.mutate({ code, name: code, lockState: 'LOCKED' });
        }
        return next;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [pulseCountdowns]);

  const dataRec = overviewQuery.data as Record<string, unknown> | undefined;
  const devices = (dataRec?.devices ?? []) as Array<{ id: string; device_code: string; name: string; device_kind: string; battery_pct: number | null; lock_state: string; custom_fields?: string }>;
  const passes = (dataRec?.passes ?? []) as Array<{ id: string; pass_kind: string; holder_name: string; license_plate: string | null; status: string; valid_from?: number; meta?: { direction?: string; entryAt?: number; exitAt?: number; dwellMinutes?: number; dwellFormatted?: string; parkingFeeMinor?: number; containerSeal?: string; cargoManifest?: string } }>;
  function openExitPreviewForPass(p: (typeof passes)[number]) {
    const rateMinor = parseMajorToMinor(hourlyRateMajor);
    const graceMin = parseNonNegInt(graceMinutesInput, 15);
    const entryAt = p.meta?.entryAt ?? p.valid_from ?? Math.floor(Date.now() / 1000);
    setExitPreview(calcExitPreview({ id: p.id, holderName: p.holder_name, licensePlate: p.license_plate, entryAtSec: entryAt }, Math.floor(Date.now() / 1000), rateMinor, graceMin));
  }
  const lprEvents = (dataRec?.lprEvents ?? []) as Array<{ id: string; gate_id: string; license_plate: string; confidence_bps: number; decision: string }>;
  const lprGates = (dataRec?.lprGates ?? []) as Array<{ id: string; gate_code: string; meta?: { allowList?: Array<{ plate: string; note?: string }>; blockList?: Array<{ plate: string; note?: string }> } }>;
  const lockers = (dataRec?.lockers ?? []) as Array<{ id: string; bank_code: string; compartment_code: string; compartment_size?: string; door_state: string; occupancy_status: string }>;
  const lockerReservations = (dataRec?.lockerReservations ?? []) as Array<{ id: string; locker_id: string; carrier_name?: string | null; tracking_number?: string | null; status: string; meta?: { recipientName?: string; pickupPin?: string } }>;
  const clips = (dataRec?.clips ?? []) as Array<{ id: string; camera_device_id: string; clip_kind: string; sha256_hash: string; duration_sec: number; status: string }>;
  const tamperAlerts = (dataRec?.tamperAlerts ?? []) as Array<{ id: string; device_id: string; alert_kind: string; severity: string; description: string }>;
  const condoPasses = (dataRec?.condoPasses ?? []) as Array<{ id: string; unit_id?: string | null; title: string; status: string }>;
  const condoPackages = (dataRec?.condoPackages ?? []) as Array<{ id: string; unit_id?: string | null; title: string; status: string }>;
  const lockdownState = (dataRec?.lockdownState ?? { isLockdownActive: false, lockdownActivatedAt: null, lockdownActivatedBy: null, lockdownReason: null }) as { isLockdownActive: boolean; lockdownActivatedAt: number | null; lockdownActivatedBy: string | null; lockdownReason: string | null };

  return (
    <section className="space-y-4" data-slot="helios-security-view">
      <PageHeader
        title="Helios IoT · Garita, Video Wall & LPR"
        description={`Control de Entrada/Salida, Carga, Pulso 5s, Lockdown, LPR y Smart Lockers en ${vocabulary.branchSingular}.`}
        onRefresh={() => void overviewQuery.refetch()} refreshing={overviewQuery.isFetching}
        actions={
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => setValidateModalOpen(true)} className="inline-flex min-h-11 items-center gap-1.5 rounded-md border border-border bg-background px-3 text-xs font-medium hover:bg-muted"><QrCode className="size-3.5" /><span>Validar QR/PIN</span></button>
            <button type="button" onClick={() => setDeviceModalOpen(true)} className="inline-flex min-h-11 items-center gap-1.5 rounded-md border border-border bg-background px-3 text-xs font-medium hover:bg-muted"><Plus className="size-3.5" /><span>Dispositivo</span></button>
            {lockdownState.isLockdownActive ? (
              <button type="button" disabled={lockdownMutation.isPending} onClick={() => lockdownMutation.mutate({ mode: 'RELEASE' })} className="inline-flex min-h-11 items-center gap-1.5 rounded-md border border-status-success-border bg-status-success-bg px-3.5 text-xs font-semibold text-status-success-text shadow-xs"><LockOpen className="size-3.5" /><span>Levantar Lockdown / Restaurar Normal</span></button>
            ) : (
              <button type="button" disabled={lockdownMutation.isPending} onClick={() => setLockdownConfirmOpen((v) => !v)} className="inline-flex min-h-11 items-center gap-1.5 rounded-md bg-destructive px-3.5 text-xs font-semibold text-destructive-foreground shadow-xs"><Lock className="size-3.5" /><span>Activar Lockdown Perimetral</span></button>
            )}
          </div>
        }
      />

{lockdownState.isLockdownActive ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive bg-destructive/10 px-4 py-3 text-xs text-destructive">
          <div className="space-y-0.5">
            <p className="font-bold tracking-wide">LOCKDOWN PERIMETRAL ACTIVO</p>
            <p className="text-foreground">{lockdownState.lockdownReason ?? 'Todos los accesos perimetrales permanecen bloqueados.'}{lockdownState.lockdownActivatedBy ? ` · Por: ${lockdownState.lockdownActivatedBy}` : ''}{lockdownState.lockdownActivatedAt ? ` · ${formatGateTimestamp(lockdownState.lockdownActivatedAt)}` : ''}</p>
          </div>
          <button type="button" disabled={lockdownMutation.isPending} onClick={() => lockdownMutation.mutate({ mode: 'RELEASE' })} className="inline-flex min-h-9 items-center gap-1.5 rounded-md bg-background px-3 font-semibold text-foreground shadow-xs hover:bg-muted"><LockOpen className="size-3.5" /><span>Levantar Lockdown / Restaurar Normal</span></button>
        </div>
      ) : null}
      {lockdownConfirmOpen && !lockdownState.isLockdownActive ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/40 bg-card px-3.5 py-2.5 text-xs">
          <span className="font-medium text-foreground">¿Confirmar bloqueo perimetral inmediato de todas las puertas elegibles?</span>
          <div className="flex gap-2">
            <button type="button" onClick={() => setLockdownConfirmOpen(false)} className="h-8 rounded border border-border px-2.5">Cancelar</button>
            <button type="button" disabled={lockdownMutation.isPending} onClick={() => lockdownMutation.mutate({ mode: 'ACTIVATE' })} className="h-8 rounded bg-destructive px-3 font-semibold text-destructive-foreground">Confirmar Lockdown</button>
          </div>
        </div>
      ) : null}
      <AiCopilotBanner title="Centinela Helios IA" summary="Correlaciona alertas de tamper, accesos LPR denegados y permanencia vehicular." prompts={['Resumir alertas de tamper y accesos LPR', 'Verificar estado de dispositivos IoT']} onRunPrompt={(p) => aiMutation.mutate(p)} reply={aiReply} onClearReply={() => setAiReply(null)} loading={aiMutation.isPending} />

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <KpiCard title="Dispositivos / Puertas" value={devices.length} /><KpiCard title="Pases Activos" value={passes.length + condoPasses.length} />
        <KpiCard title="Lecturas LPR" value={lprEvents.length} /><KpiCard title="Alertas / Bitácora" value={tamperAlerts.length} />
      </div>

      {errorMsg ? <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">{errorMsg}</div> : null}
      {statusMsg ? <p className="rounded-md border border-status-info-border bg-status-info-bg px-3 py-2 text-xs font-medium text-status-info-text">{statusMsg}</p> : null}

      <SegmentedTabs activeId={tab} onSelect={(id) => setTab(id as HeliosTab)} tabs={[
        { id: 'garita', label: 'Consola Garita', count: devices.length, icon: <Lock className="size-3.5" /> },
        { id: 'videowall', label: 'Video Wall', count: clips.length, icon: <Camera className="size-3.5" /> },
        { id: 'lpr', label: 'Placas LPR', count: lprEvents.length, icon: <Car className="size-3.5" /> },
        { id: 'lockers', label: 'Smart Lockers', count: lockers.length, icon: <QrCode className="size-3.5" /> },
        { id: 'lan', label: 'Red LAN & Bitácora', count: tamperAlerts.length, icon: <Radio className="size-3.5" /> },
      ]} />

      {tab === 'garita' ? (
        <div className="space-y-4">
          <form className="grid grid-cols-1 items-end gap-2.5 rounded-xl border border-border bg-card p-4 sm:grid-cols-4" onSubmit={(e) => {
            e.preventDefault();
            const plate = plateInput.trim().toUpperCase();
            const openMatch = direction === 'EXIT' && plate ? passes.find((p) => p.status !== 'EXITED' && (p.license_plate ?? '').toUpperCase() === plate) : null;
            if (openMatch) { openExitPreviewForPass(openMatch); return; }
            passMutation.mutate();
          }}>
            <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Movimiento</span><select value={direction} onChange={(e) => setDirection(e.target.value as 'ENTRY' | 'EXIT')} className={`${INPUT_CLS} h-11 w-full`}><option value="ENTRY">Entrada</option><option value="EXIT">Salida</option></select></label>
            <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Visitante / Chofer</span><input placeholder="Nombre completo" value={holderInput} onChange={(e) => setHolderInput(e.target.value)} className={`${INPUT_CLS} h-11 w-full`} required /></label>
            <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Placa</span><input placeholder="ABC123" value={plateInput} onChange={(e) => setPlateInput(e.target.value)} className={`${INPUT_CLS} h-11 w-full font-mono uppercase`} /></label>
            <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Cédula Chofer (opc.)</span><input placeholder="V-123456" value={driverId} onChange={(e) => setDriverId(e.target.value)} className={`${INPUT_CLS} h-11 w-full font-mono`} /></label>
            <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Empresa / Contratista</span><input placeholder="Transportes..." value={contractorCompany} onChange={(e) => setContractorCompany(e.target.value)} className={`${INPUT_CLS} w-full`} /></label>
            <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Precinto Contenedor</span><input placeholder="SEAL-0091" value={containerSeal} onChange={(e) => setContainerSeal(e.target.value)} className={`${INPUT_CLS} w-full font-mono`} /></label>
            <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Guía / Manifiesto</span><input placeholder="MANIF-440" value={cargoManifest} onChange={(e) => setCargoManifest(e.target.value)} className={`${INPUT_CLS} w-full font-mono`} /></label>
            <div className="grid grid-cols-2 gap-1.5">
              <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Tarifa/h ($)</span><input value={hourlyRateMajor} onChange={(e) => setHourlyRateMajor(e.target.value)} className={`${INPUT_CLS} h-9 w-full font-mono`} /></label>
              <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Cortesía (m)</span><input type="number" min={0} value={graceMinutesInput} onChange={(e) => setGraceMinutesInput(e.target.value)} className={`${INPUT_CLS} h-9 w-full font-mono`} /></label>
            </div>
            <button type="submit" disabled={passMutation.isPending} className="inline-flex min-h-11 items-center justify-center rounded-md bg-primary px-3 text-xs font-semibold text-primary-foreground sm:col-span-3">Emitir Pase / Registrar</button>
          </form>
          {exitPreview ? <HeliosExitPreviewCard preview={exitPreview} pending={markExitMutation.isPending} onConfirm={() => markExitMutation.mutate({ passId: exitPreview.passId, hourlyRateMinor: exitPreview.hourlyRateMinor, graceMinutes: exitPreview.graceMinutes })} onCancel={() => setExitPreview(null)} /> : null}
          {devices.length === 0 ? <EmptyState title="Sin cerraduras o puertas" description="Registra un dispositivo IoT para controlarlo desde Garita." actionLabel="Registrar Dispositivo" onAction={() => setDeviceModalOpen(true)} /> : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3">
              {devices.map((dev) => {
                const unlocked = dev.lock_state === 'UNLOCKED';
                const secs = pulseCountdowns[dev.device_code] ?? 0;
                return (
                  <div key={dev.id} className="flex flex-col justify-between gap-3 rounded-xl border border-border bg-card p-4 shadow-xs">
                    <div className="flex items-start justify-between"><div><p className="font-mono text-xs text-muted-foreground">{dev.device_code}</p><p className="text-sm font-semibold">{dev.name}</p></div><StatusBadge label={dev.lock_state} tone={unlocked ? 'warning' : 'success'} appearance="dot" /></div>
                    <span className="inline-flex items-center gap-1 font-mono text-xs text-muted-foreground"><BatteryCharging className="size-3.5 text-emerald-500" />{dev.battery_pct ?? 100}%</span>
                    <div className="grid grid-cols-2 gap-2">
                      <button type="button" onClick={() => triggerPulse5s(dev)} className="inline-flex min-h-14 items-center justify-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-semibold text-primary-foreground"><Timer className="size-4" /><span>{secs > 0 ? `Pulso (${secs}s)` : 'Pulso 5s'}</span></button>
                      <button type="button" onClick={() => deviceMutation.mutate({ code: dev.device_code, name: dev.name, lockState: unlocked ? 'LOCKED' : 'UNLOCKED' })} className="inline-flex min-h-14 items-center justify-center gap-1.5 rounded-lg border border-border bg-background px-3 text-xs font-semibold hover:bg-muted">{unlocked ? <Lock className="size-4" /> : <LockOpen className="size-4 text-amber-500" />}<span>{unlocked ? 'Bloquear' : 'Abrir'}</span></button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          <DataTable columns={[
            { id: 'holder', header: 'Titular / Chofer', cell: (p) => <div><p className="font-medium">{p.holder_name}</p>{p.meta?.containerSeal ? <p className="font-mono text-[10px] text-muted-foreground">Precinto: {p.meta.containerSeal}</p> : null}</div> },
            { id: 'dir', header: 'Entrada / Salida · Tarifa', cell: (p) => <span className="font-mono text-xs">{formatGateTimestamp(p.meta?.entryAt ?? p.valid_from)} → {p.meta?.exitAt ? formatGateTimestamp(p.meta.exitAt) : 'Abierto'}{p.meta?.dwellMinutes !== undefined ? ` · ${p.meta.dwellFormatted ?? `${p.meta.dwellMinutes}m`} (${formatMinorUnits(p.meta.parkingFeeMinor ?? 0, 'USD')})` : ''}</span> },
            { id: 'plate', header: 'Placa', cell: (p) => <span className="font-mono text-xs">{p.license_plate ?? '—'}</span> },
            { id: 'st', header: 'Estado', cell: (p) => <StatusBadge label={p.status} tone={p.status === 'EXITED' ? 'neutral' : 'success'} appearance="dot" /> },
            { id: 'act', header: 'Salida', cell: (p) => p.status !== 'EXITED' ? <button type="button" onClick={() => openExitPreviewForPass(p)} className="inline-flex h-8 items-center gap-1 rounded border border-border px-2 text-xs hover:bg-muted"><LogOut className="size-3" /><span>Marcar Salida</span></button> : null },
          ]} data={passes} getRowId={(p) => p.id} emptyTitle="Sin pases emitidos" />
          {condoPasses.length > 0 ? <DataTable columns={[{ id: 'u', header: 'Unidad Condominio', cell: (r) => <span className="font-mono text-xs">{r.unit_id ?? 'Residencia'}</span> }, { id: 't', header: 'Pase QR Condominio (/leases)', cell: (r) => r.title }, { id: 's', header: 'Estado', cell: (r) => <StatusBadge label={r.status} tone="info" /> }]} data={condoPasses} getRowId={(r) => r.id} emptyTitle="Sin pases condominales" /> : null}
        </div>
      ) : null}

      {tab === 'videowall' ? (
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {devices.filter((d) => d.device_kind === 'IP_CAMERA' || d.device_kind === 'LPR_GATE').map((cam) => {
              const m = JSON.parse(cam.custom_fields || '{}') as { ipHost?: string; port?: number; rtspUrl?: string; zone?: string };
              return <div key={cam.id} className="rounded-xl border border-border bg-card p-3.5 text-xs"><p className="font-mono font-semibold">{cam.device_code} · {cam.name}</p><p className="text-muted-foreground">{m.ipHost ? `${m.ipHost}${m.port ? `:${m.port}` : ''}` : 'RTSP local'} {m.zone ? `· ${m.zone}` : ''}</p>{m.rtspUrl ? <p className="truncate font-mono text-[10px] text-primary">{m.rtspUrl}</p> : null}</div>;
            })}
          </div>
          {clips.length === 0 ? <EmptyState title="Video Wall en espera" description="Los clips sellados SHA-256 aparecerán aquí." /> : <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">{clips.map((c) => <div key={c.id} className="rounded-xl border border-border bg-card p-4 shadow-xs"><div className="flex items-center justify-between"><span className="font-mono text-xs font-semibold">{c.camera_device_id} · {c.clip_kind}</span><StatusBadge label={`${c.duration_sec}s · ${c.status}`} tone="info" /></div><p className="mt-2 truncate font-mono text-[10px] text-muted-foreground">SHA-256: {c.sha256_hash}</p></div>)}</div>}
        </div>
      ) : null}

      {tab === 'lpr' || tab === 'lockers' || tab === 'lan' ? <HeliosLprAndLockersPanel rpc={rpc} mode={tab} lprScanPlate={lprScanPlate} onChangeLprScanPlate={setLprScanPlate} onScanLpr={() => lprMutation.mutate()} lprPending={lprMutation.isPending} lprEvents={lprEvents} lprGates={lprGates} lockers={lockers} lockerReservations={lockerReservations} condoPackages={condoPackages} tamperAlerts={tamperAlerts} onStatus={setStatusMsg} onError={setErrorMsg} /> : null}
      <HeliosPassAndLprModal rpc={rpc} branchName={vocabulary.branchSingular} issuedPass={issuedPass} onCloseIssuedPass={() => setIssuedPass(null)} deviceModalOpen={deviceModalOpen} onCloseDeviceModal={() => setDeviceModalOpen(false)} validateModalOpen={validateModalOpen} onCloseValidateModal={() => setValidateModalOpen(false)} onSuccess={(m) => setStatusMsg(m)} />
    </section>
  );
}
