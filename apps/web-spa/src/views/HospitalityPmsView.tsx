import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BedDouble, CheckCircle2, Plus, Receipt, Sparkles } from 'lucide-react';
import { AiCopilotBanner, DataTable, EmptyState, KpiCard, PageHeader, SegmentedTabs, StatusBadge } from '@shac/ui';
import { HospitalityTapeChart } from './HospitalityTapeChart';
import { formatMinorUnits, INPUT_CLS, readApiError, type Phase2ViewProps } from './phase2-format';
import { SpaceBookingAndFolioModal } from './SpaceBookingAndFolioModal';

type HospTab = 'rack' | 'housekeeping' | 'bookings' | 'folios';

function resolveInitialHospTab(): HospTab {
  if (typeof window === 'undefined') return 'rack';
  const param = new URLSearchParams(window.location.search).get('tab');
  return param === 'housekeeping' || param === 'bookings' || param === 'folios' ? param : 'rack';
}

function roomTone(status: string): 'success' | 'warning' | 'error' | 'info' {
  if (status === 'AVAILABLE' || status === 'CLEAN' || status === 'INSPECTED') return 'success';
  if (status === 'DIRTY' || status === 'MAINTENANCE') return 'error';
  return 'info';
}

/** Hospitality PMS: Tape Chart, Capacity/OTA Bookings, Interactive Housekeeping & Folios. */
export function HospitalityPmsView({ rpc, vocabulary }: Phase2ViewProps) {
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<HospTab>(resolveInitialHospTab);
  const [modalMode, setModalMode] = useState<'unit' | 'booking' | 'folio' | null>(null);
  const [activeFolio, setActiveFolio] = useState<{ id: string; folio_number: string; balance_minor: number; currency: string; booking_id?: string | null } | null>(null);
  const [hkUnitId, setHkUnitId] = useState('');
  const [hkStaff, setHkStaff] = useState('');
  const [aiReply, setAiReply] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    const sync = () => { const next = resolveInitialHospTab(); if (next !== 'rack') setTab(next); };
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, []);

  const overviewQuery = useQuery({
    queryKey: ['hospitality', 'overview'],
    queryFn: async () => { const res = await rpc.api.hospitality.overview.$get(); if (!res.ok) throw await readApiError(res); return res.json(); },
  });
  const rackQuery = useQuery({
    queryKey: ['spaces', 'rack'],
    queryFn: async () => { const res = await rpc.api.spaces.rack.$get({ query: {} }); return res.ok ? res.json() : null; },
  });
  const partiesQuery = useQuery({
    queryKey: ['customers', 'parties', 'hosp-select'],
    queryFn: async () => { const res = await rpc.api.customers.parties.$get({ query: { limit: '50' } }); return res.ok ? res.json() : { items: [] as Array<{ id: string; displayName: string }> }; },
  });

  const hkMutation = useMutation({
    mutationFn: async (vars: { unitId: string; targetUnitStatus: 'CLEAN' | 'DIRTY' | 'INSPECTED' | 'MAINTENANCE'; assignedStaff?: string }) => {
      const res = await rpc.api.hospitality.housekeeping.$post({
        json: { unitId: vars.unitId, taskKind: 'TURNOVER', targetUnitStatus: vars.targetUnitStatus, priority: 'HIGH', ...(vars.assignedStaff ? { assignedStaff: vars.assignedStaff } : {}) },
      });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: (d) => { setErrorMsg(null); setHkStaff(''); void queryClient.invalidateQueries({ queryKey: ['hospitality', 'overview'] }); setStatusMsg(`Habitación actualizada a ${d.targetUnitStatus}.`); },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  const transitionMutation = useMutation({
    mutationFn: async (vars: { bookingId: string; action: 'CHECK_IN' | 'CHECK_OUT' }) => {
      const res = await rpc.api.spaces.bookings.transition.$post({ json: { clientMutationId: crypto.randomUUID(), bookingId: vars.bookingId, action: vars.action } });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: (_d, vars) => { setErrorMsg(null); void queryClient.invalidateQueries({ queryKey: ['hospitality', 'overview'] }); void queryClient.invalidateQueries({ queryKey: ['spaces', 'rack'] }); setStatusMsg(`Reserva actualizada (${vars.action}).`); },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  const aiMutation = useMutation({
    mutationFn: async (prompt: string) => { const res = await rpc.api.automation['ai-chat'].$post({ json: { prompt } }); if (!res.ok) throw await readApiError(res); return res.json(); },
    onSuccess: (d) => { setErrorMsg(null); setAiReply(d.reply); },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  const units = (overviewQuery.data?.units ?? []) as Array<{ id: string; unit_number: string; floor_label: string | null; current_status: string; monthly_rent_minor: number; meta?: { maxAdults?: number; maxChildren?: number; bedType?: string } }>;
  const housekeeping = (overviewQuery.data?.housekeeping ?? []) as Array<{ id: string; unit_id: string; unitNumber?: string | null; task_kind: string; priority: string; status: string; assignedStaff?: string | null }>;
  const bookings = (overviewQuery.data?.bookings ?? []) as Array<{ id: string; confirmation_code: string; guestName?: string | null; unitNumber?: string | null; unit_id: string | null; source_channel?: string; adults_count?: number; scheduled_start: number; scheduled_end?: number; total_minor: number; status: string }>;
  const folios = (overviewQuery.data?.folios ?? []) as Array<{ id: string; folio_number: string; booking_id?: string | null; guestName?: string | null; unitNumber?: string | null; currency: string; total_minor: number; balance_minor: number; status: string }>;
  const parties = partiesQuery.data?.items ?? [];
  const kpis = (rackQuery.data as { kpis?: { occupancyPct?: number; adrMinor?: number; revparMinor?: number } } | null)?.kpis;

  return (
    <section className="space-y-5" data-slot="hospitality-pms-view">
      <PageHeader
        title={`Hotelería PMS · Rack & ${vocabulary.spaceSingular}`}
        description="Tape Chart visual, ocupación/ADR/RevPAR, housekeeping, reservas OTA check-in/out y folios."
        onRefresh={() => { void overviewQuery.refetch(); void rackQuery.refetch(); }}
        refreshing={overviewQuery.isFetching}
        actions={
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => setModalMode('unit')} className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border bg-background px-3 text-xs font-medium hover:bg-muted"><Plus className="size-3.5" /><span>Nueva Habitación</span></button>
            <button type="button" onClick={() => setModalMode('booking')} className="inline-flex h-9 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground"><CheckCircle2 className="size-3.5" /><span>Quick Check-In</span></button>
          </div>
        }
      />

      <AiCopilotBanner title="Copiloto Hotelero IA" summary="Sugiere prioridad de limpieza por check-ins entrantes y optimiza tarifas por ocupación." prompts={['Priorizar habitaciones pendientes de limpieza', 'Resumir folios con saldo abierto']} onRunPrompt={(p) => aiMutation.mutate(p)} reply={aiReply} onClearReply={() => setAiReply(null)} loading={aiMutation.isPending} />

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <KpiCard title="Habitaciones" value={units.length} />
        <KpiCard title="Ocupación" value={`${kpis?.occupancyPct ?? 0}%`} />
        <KpiCard title="ADR Promedio" value={formatMinorUnits(kpis?.adrMinor ?? 0, 'USD')} />
        <KpiCard title="RevPAR" value={formatMinorUnits(kpis?.revparMinor ?? 0, 'USD')} />
      </div>

      {errorMsg ? <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">{errorMsg}</div> : null}
      {statusMsg ? <p className="rounded-md border border-status-info-border bg-status-info-bg px-3 py-2 text-xs font-medium text-status-info-text">{statusMsg}</p> : null}

      <SegmentedTabs
        activeId={tab} onSelect={(id) => setTab(id as HospTab)}
        tabs={[
          { id: 'rack', label: 'Rack Visual', count: units.length, icon: <BedDouble className="size-3.5" /> },
          { id: 'housekeeping', label: 'Housekeeping', count: housekeeping.length, icon: <Sparkles className="size-3.5" /> },
          { id: 'bookings', label: 'Reservas', count: bookings.length, icon: <CheckCircle2 className="size-3.5" /> },
          { id: 'folios', label: 'Folios', count: folios.length, icon: <Receipt className="size-3.5" /> },
        ]}
      />

      {tab === 'rack' ? (
        units.length === 0 ? <EmptyState icon={<BedDouble className="size-7" />} title="Rack de Habitaciones vacío" description="Registra las primeras habitaciones para activar Tape Chart, check-in y housekeeping." /> : (
          <div className="space-y-4">
            <HospitalityTapeChart units={units} bookings={bookings} onQuickReserve={() => setModalMode('booking')} />
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
              {units.map((u) => (
                <div key={u.id} className="flex flex-col justify-between rounded-xl border border-border bg-card p-3.5 shadow-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-mono text-sm font-semibold">{u.unit_number}</p>
                      <p className="text-[11px] text-muted-foreground">{u.meta?.bedType ?? u.floor_label ?? 'Planta Principal'}</p>
                    </div>
                    <StatusBadge label={u.current_status} tone={roomTone(u.current_status)} appearance="dot" />
                  </div>
                  <div className="mt-3 flex flex-wrap gap-1">
                    <button type="button" onClick={() => hkMutation.mutate({ unitId: u.id, targetUnitStatus: 'CLEAN' })} className="flex-1 rounded border border-border bg-background py-1 text-[11px] font-medium hover:bg-muted">Limpia</button>
                    <button type="button" onClick={() => hkMutation.mutate({ unitId: u.id, targetUnitStatus: 'INSPECTED' })} className="flex-1 rounded border border-border bg-background py-1 text-[11px] font-medium hover:bg-muted">Inspec.</button>
                    <button type="button" onClick={() => hkMutation.mutate({ unitId: u.id, targetUnitStatus: 'DIRTY' })} className="flex-1 rounded border border-border bg-background py-1 text-[11px] font-medium hover:bg-muted">Sucia</button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )
      ) : null}

      {tab === 'housekeeping' ? (
        <div className="space-y-3">
          {units.length > 0 ? (
            <div className="flex flex-wrap items-end gap-2 rounded-xl border border-border bg-card p-3 text-xs">
              <label className="space-y-1"><span className="font-medium text-muted-foreground">Habitación</span><select value={hkUnitId || units[0]?.id || ''} onChange={(e) => setHkUnitId(e.target.value)} className={`${INPUT_CLS} h-8`}>{units.map((u) => <option key={u.id} value={u.id}>{u.unit_number} ({u.current_status})</option>)}</select></label>
              <label className="min-w-44 flex-1 space-y-1"><span className="font-medium text-muted-foreground">Camarera asignada</span><input value={hkStaff} onChange={(e) => setHkStaff(e.target.value)} placeholder="Nombre camarera" className={`${INPUT_CLS} h-8 w-full`} /></label>
              {(['DIRTY', 'CLEAN', 'INSPECTED', 'MAINTENANCE'] as const).map((st) => (
                <button key={st} type="button" onClick={() => hkMutation.mutate({ unitId: hkUnitId || units[0]!.id, targetUnitStatus: st, assignedStaff: hkStaff })} className="h-8 rounded border border-border px-2.5 font-medium hover:bg-muted">{st}</button>
              ))}
            </div>
          ) : null}
          <DataTable
            columns={[
              { id: 'unit', header: 'Habitación', cell: (r) => <span className="font-mono text-xs font-medium">{r.unitNumber ?? r.unit_id}</span> },
              { id: 'kind', header: 'Tarea & Camarera', cell: (r) => <span>{r.task_kind}{r.assignedStaff ? ` · ${r.assignedStaff}` : ''}</span> },
              { id: 'pri', header: 'Prioridad', cell: (r) => <StatusBadge label={r.priority} tone={r.priority === 'HIGH' ? 'warning' : 'info'} /> },
              { id: 'st', header: 'Estado', cell: (r) => <StatusBadge label={r.status} tone={r.status === 'PENDING' ? 'warning' : 'success'} appearance="dot" /> },
            ]}
            data={housekeeping} getRowId={(r) => r.id} emptyTitle="Sin tareas de housekeeping"
            rowActions={(r) => [
              { id: 'clean', label: 'Marcar Limpia', onSelect: () => hkMutation.mutate({ unitId: r.unit_id, targetUnitStatus: 'CLEAN' }) },
              { id: 'insp', label: 'Marcar Inspeccionada', onSelect: () => hkMutation.mutate({ unitId: r.unit_id, targetUnitStatus: 'INSPECTED' }) },
            ]}
          />
        </div>
      ) : null}

      {tab === 'bookings' ? (
        <DataTable
          columns={[
            { id: 'code', header: 'Confirmación / Canal', cell: (r) => <div><span className="font-mono text-xs font-semibold">{r.confirmation_code}</span><span className="ml-1.5 text-[11px] text-muted-foreground">{r.source_channel ?? 'DIRECT'}</span></div> },
            { id: 'guest', header: vocabulary.partySingular, cell: (r) => <span className="text-xs font-medium">{r.guestName ?? 'Huésped'}</span> },
            { id: 'unit', header: 'Habitación', cell: (r) => r.unitNumber ?? r.unit_id ?? 'Sin asignar' },
            { id: 'tot', header: 'Total', align: 'right', cell: (r) => <span className="font-mono tabular-nums">{formatMinorUnits(r.total_minor, 'USD')}</span> },
            { id: 'st', header: 'Estado', cell: (r) => <StatusBadge label={r.status} tone={r.status === 'checked_in' ? 'success' : 'info'} /> },
          ]}
          data={bookings} getRowId={(r) => r.id} emptyTitle="Sin reservas activas" emptyActionLabel="Nueva Reserva" onEmptyAction={() => setModalMode('booking')}
          rowActions={(r) => [
            { id: 'ci', label: 'Check-In', onSelect: () => transitionMutation.mutate({ bookingId: r.id, action: 'CHECK_IN' }) },
            { id: 'co', label: 'Check-Out', onSelect: () => transitionMutation.mutate({ bookingId: r.id, action: 'CHECK_OUT' }) },
          ]}
        />
      ) : null}

      {tab === 'folios' ? (
        <DataTable
          columns={[
            { id: 'no', header: 'Folio', cell: (r) => <span className="font-mono text-xs">{r.folio_number}</span> },
            { id: 'guest', header: vocabulary.partySingular, cell: (r) => <span className="text-xs font-medium">{r.guestName ?? 'Huésped'}</span> },
            { id: 'tot', header: 'Total', align: 'right', cell: (r) => <span className="font-mono tabular-nums">{formatMinorUnits(r.total_minor, r.currency)}</span> },
            { id: 'bal', header: 'Saldo', align: 'right', cell: (r) => <span className="font-mono font-semibold tabular-nums">{formatMinorUnits(r.balance_minor, r.currency)}</span> },
            { id: 'st', header: 'Estado', cell: (r) => <StatusBadge label={r.status} tone={r.status === 'CLOSED' ? 'success' : 'warning'} /> },
          ]}
          data={folios} getRowId={(r) => r.id} emptyTitle="Sin folios abiertos"
          rowActions={(r) => [{ id: 'open', label: 'Cargar / Liquidar Folio', onSelect: () => { setActiveFolio(r); setModalMode('folio'); } }]}
        />
      ) : null}

      <SpaceBookingAndFolioModal rpc={rpc} mode={modalMode} onClose={() => setModalMode(null)} units={units} parties={parties} activeFolio={activeFolio} onSuccess={(m) => setStatusMsg(m)} />
    </section>
  );
}
