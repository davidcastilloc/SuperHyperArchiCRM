import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, ShieldCheck, Wrench } from 'lucide-react';
import { DataTable, PageHeader, StatusBadge, type DataTableColumn } from '@shac/ui';
import { formatClaimStatus, formatPriorityLabel, localizeVocabulary } from '../lib/humanLabels';
import { useLocale } from '../lib/marketProfile';
import { ClaimsDetailPanel } from './ClaimsDetailPanel';
import { formatMinorUnits, INPUT_CLS, parseMajorToMinor, readApiError, type Phase2ViewProps } from './phase2-format';

export function mapClaimStatusToStep(status: string): number {
  const s = status.trim().toUpperCase();
  if (s === 'REQUESTED' || s === 'OPEN' || s === 'REJECTED' || s === 'CANCELLED') return 1;
  if (s === 'APPROVED' || s === 'IN_PROGRESS') return 2;
  if (s === 'RECEIVED') return 3;
  if (s === 'COMPLETED' || s === 'REPLACED' || s === 'CREDITED' || s === 'RESOLVED') return 4;
  return 1;
}

/** Open Mercato DS v3 Warranty Claims (live stepper) & Field Work Orders view. */
export function ClaimsAndServicesView({ vocabulary, rpc }: Phase2ViewProps) {
  const [locale] = useLocale();
  const en = locale === 'en';
  const locVoc = localizeVocabulary(vocabulary, locale);
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<'claims' | 'workorders'>('claims');
  const [showForm, setShowForm] = useState(false);
  const [selectedClaimId, setSelectedClaimId] = useState<string | null>(null);
  const [partyId, setPartyId] = useState('');
  const [claimNum, setClaimNum] = useState('WTY-000002');
  const [sku, setSku] = useState('EQP-ESP-2G');
  const [serialNumber, setSerialNumber] = useState('');
  const [reason, setReason] = useState('Fuga en cabezal de grupo');
  const [woTicket, setWoTicket] = useState('WO-2026-101');
  const [woSerial, setWoSerial] = useState('');
  const [woDiag, setWoDiag] = useState('Mantenimiento preventivo y calibración');
  const [woLaborMajor, setWoLaborMajor] = useState('45.00');
  const [editingWoId, setEditingWoId] = useState<string | null>(null);
  const [editingWoNotes, setEditingWoNotes] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const listQuery = useQuery({
    queryKey: ['services', 'claims-and-wo'],
    queryFn: async () => {
      const res = await rpc.api.services.claims.$get({ query: { limit: '50' } });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
  });

  const partiesQuery = useQuery({
    queryKey: ['customers', 'parties', 'claims-select'],
    queryFn: async () => {
      const res = await rpc.api.customers.parties.$get({ query: { limit: '50' } });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
  });

  const parties = partiesQuery.data?.items ?? [];
  const activePartyId = partyId || parties[0]?.id || '';

  const createClaimMutation = useMutation({
    mutationFn: async () => {
      const res = await rpc.api.services.rma.$post({
        json: {
          clientMutationId: crypto.randomUUID(),
          claimNumber: claimNum.trim(),
          partyId: activePartyId,
          priority: 'HIGH',
          advanceReplacement: true,
          lines: [{ sku: sku.trim(), qty: 1, reason: reason.trim(), ...(serialNumber.trim() ? { serialNumber: serialNumber.trim() } : {}) }],
        },
      });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: (created) => {
      setErrorMsg(null); setShowForm(false); setSerialNumber(''); setSelectedClaimId(created.id);
      void queryClient.invalidateQueries({ queryKey: ['services', 'claims-and-wo'] });
    },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  const createWoMutation = useMutation({
    mutationFn: async () => {
      const res = await rpc.api.services['work-orders'].$post({
        json: {
          clientMutationId: crypto.randomUUID(),
          ticketNumber: woTicket.trim(),
          partyId: activePartyId || undefined,
          category: 'MAINTENANCE',
          deviceSerialOrImei: woSerial.trim() || undefined,
          initialDiagnosis: woDiag.trim(),
          laborCostMinor: parseMajorToMinor(woLaborMajor),
        },
      });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: () => {
      setErrorMsg(null); setShowForm(false); setWoSerial('');
      void queryClient.invalidateQueries({ queryKey: ['services', 'claims-and-wo'] });
    },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  const transitionMutation = useMutation({
    mutationFn: async (vars: { id: string; nextStatus: 'APPROVED' | 'IN_PROGRESS' | 'RECEIVED' | 'COMPLETED' | 'REJECTED' | 'CANCELLED' }) => {
      const res = await rpc.api.services.claims[':id'].transition.$post(
        { param: { id: vars.id } },
        { init: { body: JSON.stringify({ nextStatus: vars.nextStatus }), headers: { 'content-type': 'application/json' } } },
      );
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: () => { setErrorMsg(null); void queryClient.invalidateQueries({ queryKey: ['services', 'claims-and-wo'] }); },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  const notesMutation = useMutation({
    mutationFn: async (vars: { id: string; notes: string; serialNumber?: string }) => {
      const res = await rpc.api.services.claims[':id'].notes.$patch(
        { param: { id: vars.id } },
        { init: { body: JSON.stringify({ notes: vars.notes, ...(vars.serialNumber ? { serialNumber: vars.serialNumber } : {}) }), headers: { 'content-type': 'application/json' } } },
      );
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: () => { setErrorMsg(null); setEditingWoId(null); void queryClient.invalidateQueries({ queryKey: ['services', 'claims-and-wo'] }); },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  const claims = listQuery.data?.claims ?? [];
  const workOrders = listQuery.data?.workOrders ?? [];
  const selectedClaim = claims.find((c) => c.id === selectedClaimId) ?? claims[0] ?? null;
  const activeStep = selectedClaim ? mapClaimStatusToStep(selectedClaim.status) : 1;

  type ClaimRow = (typeof claims)[number];
  type WoRow = (typeof workOrders)[number];

  const statusTone = (status: string) => {
    const s = status.toUpperCase();
    if (s === 'REJECTED' || s === 'CANCELLED') return 'error' as const;
    return mapClaimStatusToStep(status) === 4 ? ('success' as const) : ('info' as const);
  };

  const claimCols: DataTableColumn<ClaimRow>[] = [
    { id: 'num', header: en ? 'Warranty / RMA' : 'Garantía / RMA', sortValue: (c) => c.claimNumber, cell: (c) => <span className="font-mono text-xs font-medium">{c.claimNumber}</span> },
    { id: 'party', header: locVoc.partySingular, cell: (c) => <span className="font-medium">{c.partyName ?? c.partyId}</span> },
    { id: 'prio', header: en ? 'Priority' : 'Prioridad', cell: (c) => <StatusBadge label={formatPriorityLabel(c.priority, locale)} tone={c.priority === 'URGENT' || c.priority === 'HIGH' ? 'warning' : 'neutral'} /> },
    { id: 'status', header: en ? 'Status' : 'Estado', cell: (c) => <StatusBadge label={formatClaimStatus(c.status, locale)} tone={statusTone(c.status)} appearance="dot" /> },
  ];

  const woCols: DataTableColumn<WoRow>[] = [
    {
      id: 'ticket', header: en ? 'Work Order' : 'Orden Técnica', sortValue: (w) => w.ticketNumber,
      cell: (w) => <div><span className="font-mono text-xs font-medium">{w.ticketNumber}</span>{w.deviceSerialOrImei ? <p className="font-mono text-[11px] text-muted-foreground">{w.deviceSerialOrImei}</p> : null}</div>,
    },
    { id: 'diag', header: en ? 'Diagnosis' : 'Diagnóstico', cell: (w) => <span className="text-xs">{w.initialDiagnosis ?? w.category}</span> },
    { id: 'party', header: locVoc.partySingular, cell: (w) => <span className="text-xs">{w.partyName ?? 'General'}</span> },
    { id: 'cost', header: en ? 'Labor' : 'Mano de Obra', align: 'right', cell: (w) => <span className="font-mono tabular-nums">{formatMinorUnits(w.laborCostMinor, 'USD')}</span> },
    { id: 'status', header: en ? 'Status' : 'Estado', cell: (w) => <StatusBadge label={formatClaimStatus(w.status, locale)} tone={w.status === 'COMPLETED' ? 'success' : w.status === 'REJECTED' || w.status === 'CANCELLED' ? 'error' : 'warning'} appearance="dot" /> },
  ];

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (tab === 'claims') createClaimMutation.mutate();
    else createWoMutation.mutate();
  }

  return (
    <section className="space-y-5" data-slot="claims-services-view">
      <PageHeader
        title={en ? 'Warranty Claims (RMA) & Work Orders' : 'Reclamos de Garantía (RMA) & Órdenes Técnicas'}
        description={en ? 'Step-by-step tracking of warranties, advance replacements and field technical service.' : 'Seguimiento paso a paso de garantías, reemplazos anticipados y servicio técnico.'}
        onRefresh={() => void listQuery.refetch()}
        refreshing={listQuery.isFetching}
        actions={
          <button type="button" onClick={() => setShowForm((prev) => !prev)} className="inline-flex h-9 items-center gap-1.5 rounded-md bg-primary px-3.5 text-xs font-medium text-primary-foreground shadow-xs">
            <Plus className="size-3.5" />
            <span>{showForm ? (en ? 'Close' : 'Cerrar') : tab === 'claims' ? (en ? 'New Claim' : 'Nuevo Reclamo') : (en ? 'New Work Order' : 'Nueva Orden Técnica')}</span>
          </button>
        }
      />

      {errorMsg ? <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">{errorMsg}</div> : null}

      <div className="flex gap-4 border-b border-border">
        <button type="button" onClick={() => setTab('claims')} className={`inline-flex items-center gap-1.5 border-b-2 pb-2.5 text-xs font-medium ${tab === 'claims' ? 'border-foreground text-foreground' : 'border-transparent text-muted-foreground'}`}>
          <ShieldCheck className="size-3.5" /><span>{en ? `Warranties & RMA (${claims.length})` : `Garantías & RMA (${claims.length})`}</span>
        </button>
        <button type="button" onClick={() => setTab('workorders')} className={`inline-flex items-center gap-1.5 border-b-2 pb-2.5 text-xs font-medium ${tab === 'workorders' ? 'border-foreground text-foreground' : 'border-transparent text-muted-foreground'}`}>
          <Wrench className="size-3.5" /><span>{en ? `Work Orders (${workOrders.length})` : `Órdenes de Trabajo (${workOrders.length})`}</span>
        </button>
      </div>

      {showForm ? (
        <form onSubmit={handleSubmit} className="grid grid-cols-1 items-end gap-3 rounded-xl border border-border bg-card p-4 shadow-xs md:grid-cols-5">
          <label className="space-y-1 text-xs">
            <span className="font-medium text-muted-foreground">{locVoc.partySingular}</span>
            <select value={activePartyId} onChange={(e) => setPartyId(e.target.value)} className={`${INPUT_CLS} w-full`}>
              {parties.map((p) => <option key={p.id} value={p.id}>{p.displayName}</option>)}
            </select>
          </label>
          {tab === 'claims' ? (
            <>
              <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">{en ? 'Claim #' : 'N° Reclamo'}</span><input value={claimNum} onChange={(e) => setClaimNum(e.target.value)} className={`${INPUT_CLS} w-full font-mono text-xs`} /></label>
              <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">SKU</span><input value={sku} onChange={(e) => setSku(e.target.value)} className={`${INPUT_CLS} w-full font-mono text-xs`} /></label>
              <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Serial / IMEI</span><input value={serialNumber} onChange={(e) => setSerialNumber(e.target.value)} placeholder="SN-001" className={`${INPUT_CLS} w-full font-mono text-xs`} /></label>
              <div className="flex items-end gap-2">
                <label className="flex-1 space-y-1 text-xs"><span className="font-medium text-muted-foreground">{en ? 'Reason' : 'Motivo'}</span><input value={reason} onChange={(e) => setReason(e.target.value)} className={`${INPUT_CLS} w-full`} /></label>
                <button type="submit" disabled={!activePartyId || createClaimMutation.isPending} className="h-9 shrink-0 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground">{en ? 'Save' : 'Guardar'}</button>
              </div>
            </>
          ) : (
            <>
              <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">{en ? 'Order Ticket' : 'Ticket Orden'}</span><input value={woTicket} onChange={(e) => setWoTicket(e.target.value)} className={`${INPUT_CLS} w-full font-mono text-xs`} /></label>
              <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">Serial / IMEI</span><input value={woSerial} onChange={(e) => setWoSerial(e.target.value)} placeholder="SN-100" className={`${INPUT_CLS} w-full font-mono text-xs`} /></label>
              <label className="space-y-1 text-xs"><span className="font-medium text-muted-foreground">{en ? 'Initial Diagnosis' : 'Diagnóstico Inicial'}</span><input value={woDiag} onChange={(e) => setWoDiag(e.target.value)} className={`${INPUT_CLS} w-full`} /></label>
              <div className="flex items-end gap-2">
                <label className="flex-1 space-y-1 text-xs"><span className="font-medium text-muted-foreground">{en ? 'Labor (USD)' : 'Mano de Obra (USD)'}</span><input value={woLaborMajor} onChange={(e) => setWoLaborMajor(e.target.value)} className={`${INPUT_CLS} w-full font-mono tabular-nums`} /></label>
                <button type="submit" disabled={createWoMutation.isPending} className="h-9 shrink-0 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground">{en ? 'Save' : 'Guardar'}</button>
              </div>
            </>
          )}
        </form>
      ) : null}

      {tab === 'claims' ? (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-5">
          <div className="lg:col-span-3">
            <DataTable
              columns={claimCols} data={claims} getRowId={(c) => c.id} loading={listQuery.isLoading}
              selectedRowId={selectedClaim?.id ?? null} onRowClick={(c) => setSelectedClaimId(c.id)}
              emptyTitle={en ? 'No warranty claims' : 'Sin reclamos de garantía'}
              emptyDescription={en ? 'Register the first RMA to activate live tracking.' : 'Registra el primer RMA para activar la línea de tiempo de seguimiento.'}
              emptyActionLabel={en ? 'New Claim' : 'Nuevo Reclamo'} onEmptyAction={() => setShowForm(true)}
            />
          </div>
          <ClaimsDetailPanel
            locale={locale}
            selectedClaim={selectedClaim}
            activeStep={activeStep}
            transitionPending={transitionMutation.isPending}
            notesPending={notesMutation.isPending}
            onTransition={(id, nextStatus) => transitionMutation.mutate({ id, nextStatus })}
            onSaveNotes={async (id, notes, sn) => { await notesMutation.mutateAsync({ id, notes, serialNumber: sn }); }}
          />
        </div>
      ) : (
        <div className="space-y-3">
          {editingWoId ? (
            <div className="flex flex-wrap items-end gap-2 rounded-xl border border-border bg-card p-3">
              <label className="min-w-60 flex-1 space-y-1 text-xs">
                <span className="font-medium text-muted-foreground">{en ? 'Update diagnosis / notes' : 'Actualizar diagnóstico / notas'}</span>
                <input value={editingWoNotes} onChange={(e) => setEditingWoNotes(e.target.value)} className={`${INPUT_CLS} w-full`} />
              </label>
              <button type="button" disabled={notesMutation.isPending} onClick={() => notesMutation.mutate({ id: editingWoId, notes: editingWoNotes })} className="h-9 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground">{en ? 'Save Notes' : 'Guardar'}</button>
              <button type="button" onClick={() => setEditingWoId(null)} className="h-9 rounded-md border border-border px-3 text-xs">{en ? 'Cancel' : 'Cancelar'}</button>
            </div>
          ) : null}
          <DataTable
            columns={woCols} data={workOrders} getRowId={(w) => w.id} loading={listQuery.isLoading}
            emptyTitle={en ? 'No work orders' : 'Sin órdenes técnicas'}
            emptyDescription={en ? 'Create a repair or preventive maintenance order.' : 'Crea una orden de servicio o mantenimiento preventivo.'}
            emptyActionLabel={en ? 'New Work Order' : 'Nueva Orden Técnica'} onEmptyAction={() => setShowForm(true)}
            rowActions={(w) => [
              { id: 'start', label: en ? 'In Progress' : 'En Progreso', onSelect: () => transitionMutation.mutate({ id: w.id, nextStatus: 'IN_PROGRESS' }) },
              { id: 'done', label: en ? 'Complete Order' : 'Completar Orden', onSelect: () => transitionMutation.mutate({ id: w.id, nextStatus: 'COMPLETED' }) },
              { id: 'notes', label: en ? 'Edit Diagnosis' : 'Editar Notas', onSelect: () => { setEditingWoId(w.id); setEditingWoNotes(w.initialDiagnosis ?? ''); } },
              { id: 'cancel', label: en ? 'Cancel Order' : 'Cancelar Orden', onSelect: () => transitionMutation.mutate({ id: w.id, nextStatus: 'CANCELLED' }) },
            ]}
          />
        </div>
      )}
    </section>
  );
}
