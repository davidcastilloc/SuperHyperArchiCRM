import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Printer, ShieldCheck, Wrench } from 'lucide-react';
import { DataTable, PageHeader, StatusBadge, type DataTableColumn } from '@shac/ui';
import { formatClaimStatus, formatPriorityLabel, localizeVocabulary } from '../lib/humanLabels';
import { useLocale, useMarketProfile } from '../lib/marketProfile';
import { ClaimsDetailPanel, parseClaimLinesMeta, type ClaimDetailRecord } from './ClaimsDetailPanel';
import { ClaimsVerticalForm, type WorkshopSubmitExtra } from './ClaimsVerticalForm';
import { formatMinorUnits, INPUT_CLS, parseMajorToMinor, readApiError, type Phase2ViewProps } from './phase2-format';

export function mapClaimStatusToStep(status: string): number {
  const s = status.trim().toUpperCase();
  if (s === 'REQUESTED' || s === 'OPEN' || s === 'REJECTED' || s === 'CANCELLED') return 1;
  if (s === 'APPROVED' || s === 'IN_PROGRESS') return 2;
  if (s === 'RECEIVED') return 3;
  if (s === 'COMPLETED' || s === 'REPLACED' || s === 'CREDITED' || s === 'RESOLVED') return 4;
  return 1;
}

const genCode = (prefix: string) => `${prefix}-${Date.now().toString().slice(-6)}${Math.floor(Math.random() * 9)}`;

/** Adaptive cases console: Tech Service Workshop (equipment/PIN/parts/SLA/conversions), Condo Maintenance, Retail Returns. */
export function ClaimsAndServicesView({ vocabulary, rpc }: Phase2ViewProps) {
  const [locale] = useLocale();
  const profile = useMarketProfile();
  const en = locale === 'en';
  const preset = profile.editionPreset;
  const isClinic = preset === 'clinic-practice';
  const isCondo = preset === 'property-condo';

  useEffect(() => {
    if (!isClinic || typeof window === 'undefined') return;
    if (window.location.pathname === '/claims') {
      window.history.replaceState({}, '', '/clinical-ehr');
      window.dispatchEvent(new PopStateEvent('popstate'));
    }
  }, [isClinic]);
  const isRetailDistro = preset === 'retail-pos' || preset === 'distro-wms';
  const locVoc = localizeVocabulary(vocabulary, locale);
  const queryClient = useQueryClient();

  const [tab, setTab] = useState<'claims' | 'workorders'>(isCondo ? 'workorders' : 'claims');
  const [showForm, setShowForm] = useState(false);
  const [selectedClaimId, setSelectedClaimId] = useState<string | null>(null);
  const [partyId, setPartyId] = useState('');
  const [sku, setSku] = useState('');
  const [serialNumber, setSerialNumber] = useState('');
  const [reason, setReason] = useState('');
  const [woSerial, setWoSerial] = useState('');
  const [woDiag, setWoDiag] = useState('');
  const [woLaborMajor, setWoLaborMajor] = useState('0.00');
  const [editingWoId, setEditingWoId] = useState<string | null>(null);
  const [editingWoNotes, setEditingWoNotes] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const listQuery = useQuery({
    queryKey: ['services', 'claims-and-wo'],
    queryFn: async () => { const res = await rpc.api.services.claims.$get({ query: { limit: '50' } }); if (!res.ok) throw await readApiError(res); return res.json(); },
  });
  const partiesQuery = useQuery({
    queryKey: ['customers', 'parties', 'claims-select'],
    queryFn: async () => { const res = await rpc.api.customers.parties.$get({ query: { limit: '50' } }); if (!res.ok) throw await readApiError(res); return res.json(); },
  });
  const productsQuery = useQuery({
    queryKey: ['catalog', 'products', 'wo-parts'],
    enabled: !isCondo && !isRetailDistro,
    queryFn: async () => { const res = await rpc.api.catalog.products.$get({ query: { limit: '50' } }); return res.ok ? res.json() : { items: [] }; },
  });

  const parties = partiesQuery.data?.items ?? [];
  const products = productsQuery.data?.items ?? [];
  const activePartyId = partyId || parties[0]?.id || '';

  const createClaimMutation = useMutation({
    mutationFn: async (extra: { orderRef?: string; qty?: number; disposition?: string }) => {
      const res = await rpc.api.services.rma.$post({
        json: {
          clientMutationId: crypto.randomUUID(), claimNumber: genCode(isRetailDistro ? 'NC' : isCondo ? 'SOL' : 'WTY'),
          partyId: activePartyId, priority: 'HIGH', advanceReplacement: !isCondo && !isRetailDistro,
          ...(extra.disposition ? { returnTrackingNumber: extra.disposition } : {}),
          lines: [{ sku: sku.trim() || 'GENERAL', qty: extra.qty ?? 1, reason: [extra.orderRef ? `Orden: ${extra.orderRef}` : null, reason.trim() || 'Revisión'].filter(Boolean).join(' · '), ...(!isCondo && serialNumber.trim() ? { serialNumber: serialNumber.trim() } : {}) }],
        },
      });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: (created) => { setErrorMsg(null); setShowForm(false); setSku(''); setSerialNumber(''); setReason(''); setSelectedClaimId(created.id); void queryClient.invalidateQueries({ queryKey: ['services', 'claims-and-wo'] }); },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  const createWoMutation = useMutation({
    mutationFn: async (extra: WorkshopSubmitExtra & { overridePartyId?: string; overrideSerial?: string; overrideDiag?: string }) => {
      const diagParts = [
        extra.equipmentType || extra.brandModel ? `[${[extra.equipmentType, extra.brandModel].filter(Boolean).join(' ')}]` : null,
        extra.overrideDiag ?? (woDiag.trim() || 'Revisión taller'),
        extra.accessories ? `Accesorios: ${extra.accessories}` : null,
        extra.assignedStaffName ? `Técnico: ${extra.assignedStaffName}` : null,
        extra.contractor ? `Contratista: ${extra.contractor}` : null,
        extra.checklistSummary ? extra.checklistSummary : null,
      ].filter(Boolean).join(' · ');
      const slaSec = extra.slaDueDate ? Math.floor(Date.parse(extra.slaDueDate) / 1000) : undefined;
      const res = await rpc.api.services['work-orders'].$post({
        json: {
          clientMutationId: crypto.randomUUID(), ticketNumber: genCode(isCondo ? 'MANT' : 'WO'),
          orderKind: isCondo ? 'facility_maintenance' : 'tech_repair', partyId: extra.overridePartyId ?? (activePartyId || undefined),
          category: extra.category ?? (isCondo ? 'MAINTENANCE' : 'WORKSHOP'),
          ...(extra.commonAreaName ? { commonAreaName: extra.commonAreaName } : {}),
          ...(!isCondo && (extra.overrideSerial ?? woSerial.trim()) ? { deviceSerialOrImei: extra.overrideSerial ?? woSerial.trim() } : {}),
          ...(extra.photoRef ? { mediaUrls: [extra.photoRef] } : {}),
          ...(slaSec && Number.isFinite(slaSec) ? { slaDueAt: slaSec } : {}),
          initialDiagnosis: diagParts,
          partsConsumed: extra.spareParts ?? [],
          partsCostMinor: extra.partsCostMinor ?? 0,
          laborCostMinor: parseMajorToMinor(woLaborMajor),
          customFields: {
            ...(extra.accessPin ? { accessPin: extra.accessPin } : {}),
            ...(extra.accessories ? { accessories: extra.accessories } : {}),
            ...(extra.assignedStaffName ? { assignedStaffName: extra.assignedStaffName } : {}),
          },
        },
      });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: (created) => {
      setErrorMsg(null); setShowForm(false); setWoSerial(''); setWoDiag('');
      setFeedback(`Orden ${created.ticketNumber} creada.`); setTab('workorders');
      void queryClient.invalidateQueries({ queryKey: ['services', 'claims-and-wo'] });
    },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  const convertToQuoteMutation = useMutation({
    mutationFn: async (w: WoRow) => {
      const total = Math.max(100, w.laborCostMinor + w.partsCostMinor);
      const res = await rpc.api.pos.quotes.$post({
        json: {
          orderKind: 'quote',
          ...(w.partyId ? { partyId: w.partyId } : {}),
          notes: `Generada desde ${w.ticketNumber}`,
          lines: [{ sku: w.ticketNumber, name: w.initialDiagnosis?.slice(0, 60) || `Servicio ${w.ticketNumber}`, qty: 1, unitPriceMinor: total, taxRateBps: 0 }],
        },
      });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: (d) => { setErrorMsg(null); setFeedback(`Cotización ${d.orderNumber} generada desde orden técnica.`); },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  const transitionMutation = useMutation({
    mutationFn: async (vars: { id: string; nextStatus: 'APPROVED' | 'IN_PROGRESS' | 'RECEIVED' | 'COMPLETED' | 'REJECTED' | 'CANCELLED' }) => {
      const res = await rpc.api.services.claims[':id'].transition.$post({ param: { id: vars.id } }, { init: { body: JSON.stringify({ nextStatus: vars.nextStatus }), headers: { 'content-type': 'application/json' } } });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: () => { setErrorMsg(null); void queryClient.invalidateQueries({ queryKey: ['services', 'claims-and-wo'] }); },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  const notesMutation = useMutation({
    mutationFn: async (vars: { id: string; notes: string; serialNumber?: string }) => {
      const res = await rpc.api.services.claims[':id'].notes.$patch({ param: { id: vars.id } }, { init: { body: JSON.stringify({ notes: vars.notes, ...(vars.serialNumber ? { serialNumber: vars.serialNumber } : {}) }), headers: { 'content-type': 'application/json' } } });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: () => { setErrorMsg(null); setEditingWoId(null); void queryClient.invalidateQueries({ queryKey: ['services', 'claims-and-wo'] }); },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  function handleConvertClaimToWo(claim: ClaimDetailRecord) {
    const meta = parseClaimLinesMeta(claim.linesJson);
    createWoMutation.mutate({
      overridePartyId: claim.partyId,
      overrideSerial: meta.serialNumber ?? undefined,
      overrideDiag: `Conversión ${claim.claimNumber}: ${meta.sku ?? ''} · ${meta.reason ?? 'Revisión técnica'}`,
    });
  }

  const claims = listQuery.data?.claims ?? [];
  const workOrders = listQuery.data?.workOrders ?? [];
  const selectedClaim = claims.find((c) => c.id === selectedClaimId) ?? claims[0] ?? null;
  const activeStep = selectedClaim ? mapClaimStatusToStep(selectedClaim.status) : 1;
  type ClaimRow = (typeof claims)[number];
  type WoRow = (typeof workOrders)[number];

  const claimCols: DataTableColumn<ClaimRow>[] = [
    { id: 'num', header: isRetailDistro ? 'N° Devolución' : isCondo ? 'Solicitud' : en ? 'Warranty RMA' : 'Garantía RMA', sortValue: (c) => c.claimNumber, cell: (c) => <span className="font-mono text-xs font-semibold">{c.claimNumber}</span> },
    { id: 'party', header: locVoc.partySingular, sortValue: (c) => c.partyName ?? '', cell: (c) => <span className="text-xs font-medium">{c.partyName ?? c.partyId}</span> },
    { id: 'pri', header: en ? 'Priority' : 'Prioridad', cell: (c) => <StatusBadge label={formatPriorityLabel(c.priority, locale)} tone={c.priority === 'HIGH' ? 'warning' : 'info'} /> },
    { id: 'st', header: en ? 'Status' : 'Estado', cell: (c) => <StatusBadge label={formatClaimStatus(c.status, locale)} tone={c.status === 'REJECTED' || c.status === 'CANCELLED' ? 'error' : c.status === 'COMPLETED' ? 'success' : 'info'} appearance="dot" /> },
  ];

  const woCols: DataTableColumn<WoRow>[] = [
    { id: 'tkt', header: isCondo ? 'Ticket Predial' : 'Ticket', sortValue: (w) => w.ticketNumber, cell: (w) => <span className="font-mono text-xs font-semibold">{w.ticketNumber}</span> },
    { id: 'cat', header: isCondo ? 'Área / Categoría' : en ? 'Customer' : 'Cliente', cell: (w) => <span className="text-xs">{isCondo ? `${w.commonAreaName ?? 'Área Común'} · ${w.category}` : (w.partyName ?? 'General')}</span> },
    { id: 'diag', header: isCondo ? 'Descripción' : en ? 'Diagnosis' : 'Diagnóstico', cell: (w) => <span className="text-xs text-muted-foreground">{w.initialDiagnosis ?? w.category}</span> },
    { id: 'tot', header: isCondo ? 'Presupuesto' : en ? 'Estimate' : 'Presupuesto', align: 'right', cell: (w) => <span className="font-mono tabular-nums">{formatMinorUnits(w.laborCostMinor + w.partsCostMinor, 'USD')}</span> },
    { id: 'st', header: en ? 'Status' : 'Estado', cell: (w) => <StatusBadge label={formatClaimStatus(w.status, locale)} tone={w.status === 'COMPLETED' ? 'success' : w.status === 'CANCELLED' ? 'error' : 'warning'} appearance="dot" /> },
  ];

  if (isClinic) {
    return (
      <section className="space-y-4 rounded-xl border border-border bg-card p-6 shadow-xs" data-slot="claims-clinic-redirect">
        <PageHeader title="Módulo RMA no aplicable en Clínica" description="En el vertical Clínico los casos médicos se gestionan directamente desde Historia Clínica EHR." />
        <a href="/clinical-ehr" className="inline-flex h-9 items-center rounded-md bg-primary px-4 text-xs font-medium text-primary-foreground">Ir a Historia Clínica EHR</a>
      </section>
    );
  }

  const pageTitle = isCondo ? 'Tickets de Mantenimiento Predial' : isRetailDistro ? 'Devoluciones & Notas de Crédito' : en ? 'Warranty Claims (RMA) & Technical Orders' : 'Reclamos de Garantía (RMA) & Órdenes Técnicas';
  const pageDesc = isCondo ? 'Gestión de averías en unidades, áreas comunes, contratistas y presupuestos de condominio.' : isRetailDistro ? 'Control de devoluciones vinculadas a ticket/orden, reingreso a inventario o merma.' : en ? 'Interactive return tracking stepper and field service work orders.' : 'Stepper interactivo de devoluciones y gestión de taller con repuestos, SLA y ticket de recepción.';

  return (
    <section className="space-y-5" data-slot="claims-services-view">
      <PageHeader
        title={pageTitle} description={pageDesc} onRefresh={() => void listQuery.refetch()} refreshing={listQuery.isFetching}
        actions={
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => setTab('claims')} className={`h-9 rounded-md border px-3 text-xs font-medium ${tab === 'claims' ? 'border-foreground bg-foreground text-background' : 'border-border bg-background hover:bg-muted'}`}><ShieldCheck className="mr-1.5 inline size-3.5" />{isRetailDistro ? `Devoluciones (${claims.length})` : isCondo ? `Solicitudes (${claims.length})` : `RMA (${claims.length})`}</button>
            <button type="button" onClick={() => setTab('workorders')} className={`h-9 rounded-md border px-3 text-xs font-medium ${tab === 'workorders' ? 'border-foreground bg-foreground text-background' : 'border-border bg-background hover:bg-muted'}`}><Wrench className="mr-1.5 inline size-3.5" />{isCondo ? `Tickets Prediales (${workOrders.length})` : `Órdenes (${workOrders.length})`}</button>
            {tab === 'workorders' && !isCondo ? <button type="button" onClick={() => window.print()} className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border bg-background px-3 text-xs font-medium hover:bg-muted"><Printer className="size-3.5" /><span>Imprimir Ticket Recepción</span></button> : null}
            <button type="button" onClick={() => setShowForm((v) => !v)} className="inline-flex h-9 items-center gap-1.5 rounded-md bg-primary px-3.5 text-xs font-medium text-primary-foreground shadow-xs"><Plus className="size-3.5" /><span>{showForm ? 'Cerrar' : tab === 'claims' ? (isRetailDistro ? 'Nueva Devolución' : 'Nuevo Reclamo') : isCondo ? 'Nuevo Ticket Predial' : 'Nueva Orden'}</span></button>
          </div>
        }
      />

      {errorMsg ? <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive">{errorMsg}</div> : null}
      {feedback ? <p className="rounded-lg border border-status-info-border bg-status-info-bg px-3 py-2 text-xs font-medium text-status-info-text">{feedback}</p> : null}

      {showForm ? (
        <ClaimsVerticalForm preset={preset} tab={tab} locale={locale} parties={parties} products={products} activePartyId={activePartyId} onSelectParty={setPartyId} sku={sku} onChangeSku={setSku} serialNumber={serialNumber} onChangeSerialNumber={setSerialNumber} reason={reason} onChangeReason={setReason} woDiag={woDiag} onChangeWoDiag={setWoDiag} woLaborMajor={woLaborMajor} onChangeWoLaborMajor={setWoLaborMajor} woSerial={woSerial} onChangeWoSerial={setWoSerial} pending={createClaimMutation.isPending || createWoMutation.isPending} onSubmitClaim={(extra) => createClaimMutation.mutate(extra)} onSubmitWo={(extra) => createWoMutation.mutate(extra)} />
      ) : null}

      {tab === 'claims' ? (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-5">
          <div className="lg:col-span-3"><DataTable columns={claimCols} data={claims} getRowId={(c) => c.id} loading={listQuery.isLoading} selectedRowId={selectedClaim?.id ?? null} onRowClick={(c) => setSelectedClaimId(c.id)} emptyTitle={isRetailDistro ? 'Sin devoluciones' : isCondo ? 'Sin solicitudes' : 'Sin reclamos de garantía'} emptyDescription="Registra el primer caso para activar el seguimiento." emptyActionLabel={isRetailDistro ? 'Nueva Devolución' : 'Nuevo Caso'} onEmptyAction={() => setShowForm(true)} /></div>
          <ClaimsDetailPanel locale={locale} preset={preset} selectedClaim={selectedClaim} activeStep={activeStep} transitionPending={transitionMutation.isPending} notesPending={notesMutation.isPending} onTransition={(id, nextStatus) => transitionMutation.mutate({ id, nextStatus })} onSaveNotes={async (id, notes, sn) => { await notesMutation.mutateAsync({ id, notes, serialNumber: sn }); }} onConvertToWo={handleConvertClaimToWo} />
        </div>
      ) : (
        <div className="space-y-3">
          {editingWoId ? (
            <div className="flex flex-wrap items-end gap-2 rounded-xl border border-border bg-card p-3">
              <label className="min-w-60 flex-1 space-y-1 text-xs"><span className="font-medium text-muted-foreground">Actualizar diagnóstico / notas</span><input value={editingWoNotes} onChange={(e) => setEditingWoNotes(e.target.value)} className={`${INPUT_CLS} w-full`} /></label>
              <button type="button" disabled={notesMutation.isPending} onClick={() => notesMutation.mutate({ id: editingWoId, notes: editingWoNotes })} className="h-9 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground">Guardar</button>
              <button type="button" onClick={() => setEditingWoId(null)} className="h-9 rounded-md border border-border px-3 text-xs">Cancelar</button>
            </div>
          ) : null}
          <DataTable
            columns={woCols} data={workOrders} getRowId={(w) => w.id} loading={listQuery.isLoading}
            emptyTitle={isCondo ? 'Sin tickets de mantenimiento' : 'Sin órdenes técnicas'} emptyDescription={isCondo ? 'Crea un ticket de plomería, electricidad o áreas comunes.' : 'Crea una orden de servicio o taller técnico.'} emptyActionLabel={isCondo ? 'Nuevo Ticket Predial' : 'Nueva Orden'} onEmptyAction={() => setShowForm(true)}
            rowActions={(w) => [
              { id: 'start', label: 'En Progreso', onSelect: () => transitionMutation.mutate({ id: w.id, nextStatus: 'IN_PROGRESS' }) },
              { id: 'done', label: 'Completar', onSelect: () => transitionMutation.mutate({ id: w.id, nextStatus: 'COMPLETED' }) },
              ...(!isCondo ? [{ id: 'quote', label: 'Convertir a Cotización', onSelect: () => convertToQuoteMutation.mutate(w) }] : []),
              { id: 'notes', label: 'Editar Notas', onSelect: () => { setEditingWoId(w.id); setEditingWoNotes(w.initialDiagnosis ?? ''); } },
              { id: 'cancel', label: 'Cancelar', onSelect: () => transitionMutation.mutate({ id: w.id, nextStatus: 'CANCELLED' }) },
            ]}
          />
        </div>
      )}
    </section>
  );
}
