import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, CheckCircle2, Copy, CreditCard, FileText, Mail, Pencil, Plus, ShieldCheck } from 'lucide-react';
import { DataTable, FilterBar, KpiCard, PageHeader, StatusBadge, type DataTableColumn } from '@shac/ui';
import { useMarketProfile } from '../lib/marketProfile';
import { CrmDealsAndConflictsPanel, type CrmPanelTab } from './CrmDealsAndConflictsPanel';
import {
  PARTY_ROLE_OPTIONS, ROLE_LABELS_ES, PartyUpsertForm,
  type PartyFormInitialValues, type PartyFormPayload, type PartyRoleOption,
} from './PartyUpsertForm';
import { formatMinorToInput, formatMinorUnits, parseMajorToMinor, readApiError, type Phase2ViewProps } from './phase2-format';

function defaultRoleForPreset(presetId: string): PartyRoleOption {
  if (presetId === 'clinic-practice') return 'patient';
  if (presetId === 'hospitality-pms') return 'guest';
  if (presetId === 'property-condo') return 'tenant_resident';
  if (presetId === 'legal-psa') return 'legal_client';
  return 'customer';
}

/** Open Mercato DS v3 CRM Workbench: KPI strip, 360° Company Header, FilterBar, CustomFields & DataTable. */
export function PartiesView({ vocabulary, rpc }: Phase2ViewProps) {
  const profile = useMarketProfile();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [activeRoleChip, setActiveRoleChip] = useState<string>('all');
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [editingValues, setEditingValues] = useState<PartyFormInitialValues | null>(null);
  const [selectedPartyId, setSelectedPartyId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<CrmPanelTab>('deals');
  const [copiedId, setCopiedId] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const listQuery = useQuery({
    queryKey: ['customers', 'parties', search, activeRoleChip],
    queryFn: async () => {
      const trimmed = search.trim();
      const res = await rpc.api.customers.parties.$get({
        query: {
          limit: '50',
          ...(trimmed ? { search: trimmed } : {}),
          ...(activeRoleChip !== 'all' ? { role: activeRoleChip as PartyRoleOption } : {}),
        },
      });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
  });

  const dealsSummaryQuery = useQuery({
    queryKey: ['customers', 'deals', 'kpi-strip'],
    queryFn: async () => {
      const res = await rpc.api.customers.deals.$get({ query: { limit: '1' } });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
  });

  const upsertMutation = useMutation({
    mutationFn: async (payload: PartyFormPayload) => {
      const res = await rpc.api.customers.parties.$post({
        json: {
          clientMutationId: crypto.randomUUID(),
          ...(payload.id ? { id: payload.id } : {}),
          rolesMask: [payload.role],
          displayName: payload.displayName,
          taxIdNumber: payload.taxIdNumber,
          ...(payload.primaryEmail !== undefined ? { primaryEmail: payload.primaryEmail } : {}),
          creditLimitMinor: parseMajorToMinor(payload.creditLimitMajor),
          customFields: payload.customFields,
        },
      });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: (created) => {
      setShowCreateForm(false);
      setEditingValues(null);
      setSelectedPartyId(created.id);
      setFeedback(`${vocabulary.partySingular} "${created.displayName}" guardado`);
      void queryClient.invalidateQueries({ queryKey: ['customers', 'parties'] });
    },
    onError: (err) => setFeedback(err.message),
  });

  const items = listQuery.data?.items ?? [];
  type PartyRow = (typeof items)[number];
  const selectedParty = items.find((p) => p.id === selectedPartyId) ?? items[0] ?? null;
  const totalCreditMinor = items.reduce((acc, p) => acc + p.creditLimitMinor, 0);
  const summary = dealsSummaryQuery.data?.summary;

  const blankInitial = useMemo<PartyFormInitialValues>(() => ({
    displayName: '',
    role: defaultRoleForPreset(profile.editionPreset),
    taxIdNumber: '',
    primaryEmail: '',
    creditLimitMajor: '0.00',
    customFields: {},
  }), [profile.editionPreset]);

  function startEditParty(p: PartyRow) {
    const firstRole = p.rolesMask.find((r): r is PartyRoleOption => (PARTY_ROLE_OPTIONS as readonly string[]).includes(r)) ?? 'customer';
    setEditingValues({
      id: p.id,
      displayName: p.displayName,
      role: firstRole,
      taxIdNumber: p.taxIdNumber ?? '',
      primaryEmail: p.primaryEmail ?? '',
      creditLimitMajor: formatMinorToInput(p.creditLimitMinor),
      customFields: (p.customFields ?? {}) as Record<string, string | number | boolean>,
    });
    setShowCreateForm(true);
  }

  const columns: DataTableColumn<PartyRow>[] = [
    {
      id: 'name',
      header: vocabulary.partySingular,
      sortValue: (p) => p.displayName,
      cell: (p) => (
        <div className="space-y-0.5">
          <p className="font-medium text-foreground">{p.displayName}</p>
          <p className="font-mono text-xs text-muted-foreground">
            {p.taxIdNumber ?? 'Sin ID fiscal'}
            {p.primaryEmail ? ` · ${p.primaryEmail}` : ''}
          </p>
        </div>
      ),
    },
    {
      id: 'roles',
      header: 'Estado & Roles',
      cell: (p) => (
        <div className="flex flex-wrap items-center gap-1.5">
          <StatusBadge label="Activo" tone="success" appearance="dot" />
          {p.rolesMask.map((r) => (
            <StatusBadge key={r} label={r} tone="neutral" appearance="pill" />
          ))}
        </div>
      ),
    },
    {
      id: 'credit',
      header: 'Crédito',
      align: 'right',
      sortValue: (p) => p.creditLimitMinor,
      cell: (p) => (
        <span className="font-mono font-medium tabular-nums">
          {formatMinorUnits(p.creditLimitMinor, p.preferredCurrency)}
        </span>
      ),
    },
  ];

  return (
    <section className="space-y-5" data-slot="parties-view">
      <PageHeader
        title={vocabulary.partyPlural}
        description={`Directorio 360°, oportunidades comerciales, relaciones y verificación de conflictos en ${vocabulary.branchSingular}.`}
        onRefresh={() => void listQuery.refetch()}
        refreshing={listQuery.isFetching}
        actions={
          <button
            type="button"
            onClick={() => { setEditingValues(null); setShowCreateForm((prev) => !prev); }}
            className="inline-flex h-9 items-center gap-1.5 rounded-md bg-primary px-3.5 text-xs font-medium text-primary-foreground shadow-xs transition-colors hover:bg-primary-hover"
          >
            <Plus className="size-3.5" />
            <span>{showCreateForm ? 'Cerrar formulario' : `Crear ${vocabulary.partySingular}`}</span>
          </button>
        }
      />

      {selectedParty ? (
        <div className="flex flex-wrap items-start justify-between gap-4 rounded-xl border border-border bg-card p-5 shadow-xs">
          <div className="flex items-start gap-4">
            <div className="flex size-12 shrink-0 items-center justify-center rounded-full border border-border bg-muted/60 text-muted-foreground">
              <Building2 className="size-5" />
            </div>
            <div className="space-y-2">
              <div>
                <h2 className="text-lg font-semibold tracking-tight">{selectedParty.displayName}</h2>
                <div className="mt-0.5 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-1">
                    <FileText className="size-3.5" />
                    <span className="font-mono">{selectedParty.taxIdNumber ?? 'Sin RIF registrado'}</span>
                  </span>
                  {selectedParty.primaryEmail ? (
                    <span className="inline-flex items-center gap-1">
                      <Mail className="size-3.5" />
                      <span>{selectedParty.primaryEmail}</span>
                    </span>
                  ) : null}
                  <span className="inline-flex items-center gap-1">
                    <CreditCard className="size-3.5" />
                    <span>Límite {formatMinorUnits(selectedParty.creditLimitMinor, selectedParty.preferredCurrency)}</span>
                  </span>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <StatusBadge label="Activo" tone="success" icon={<CheckCircle2 className="size-3" />} />
                <button
                  type="button"
                  onClick={() => { void navigator.clipboard?.writeText(selectedParty.id); setCopiedId(true); setTimeout(() => setCopiedId(false), 1500); }}
                  className="inline-flex items-center gap-1 rounded border border-border px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground hover:bg-muted"
                >
                  <Copy className="size-2.5" /><span>{copiedId ? 'Copiado' : selectedParty.id.slice(0, 8)}</span>
                </button>
                {selectedParty.rolesMask.map((r) => (
                  <StatusBadge key={r} label={ROLE_LABELS_ES[r as PartyRoleOption] ?? r} tone="info" />
                ))}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => startEditParty(selectedParty)}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-background px-2.5 text-xs font-medium text-muted-foreground shadow-xs transition-colors hover:bg-muted hover:text-foreground"
            >
              <Pencil className="size-3.5" />
              <span>Editar</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('conflicts')}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-background px-2.5 text-xs font-medium text-muted-foreground shadow-xs transition-colors hover:bg-muted hover:text-foreground"
            >
              <ShieldCheck className="size-3.5" />
              <span>Auditar Conflictos</span>
            </button>
          </div>
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard title={`${vocabulary.partyPlural} Activos`} value={listQuery.data?.total ?? items.length} loading={listQuery.isLoading} />
        <KpiCard title="Pipeline Abierto" value={formatMinorUnits(summary?.openValueMinor ?? 0, 'USD')} loading={dealsSummaryQuery.isLoading} />
        <KpiCard title="Valor Ponderado" value={formatMinorUnits(summary?.weightedValueMinor ?? 0, 'USD')} loading={dealsSummaryQuery.isLoading} />
        <KpiCard title="Crédito Asignado" value={formatMinorUnits(totalCreditMinor, 'USD')} loading={listQuery.isLoading} />
      </div>

      {showCreateForm ? (
        <PartyUpsertForm
          rpc={rpc}
          vocabularyPartySingular={vocabulary.partySingular}
          initialValues={editingValues ?? blankInitial}
          isPending={upsertMutation.isPending}
          onSubmitPayload={(payload) => upsertMutation.mutate(payload)}
          onCancelEdit={() => { setEditingValues(null); setShowCreateForm(false); }}
        />
      ) : null}

      {feedback ? <p className="rounded-md border border-status-info-border bg-status-info-bg px-3 py-2 text-xs font-medium text-status-info-text">{feedback}</p> : null}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-5">
        <div className="space-y-3 lg:col-span-3">
          <FilterBar
            searchValue={search} onSearchChange={setSearch}
            searchPlaceholder={`Buscar ${vocabulary.partySingular.toLowerCase()} por nombre o RIF...`}
            activeChipId={activeRoleChip} onSelectChip={setActiveRoleChip}
            chips={[{ id: 'all', label: 'Todos' }, ...PARTY_ROLE_OPTIONS.map((r) => ({ id: r, label: ROLE_LABELS_ES[r] }))]}
          />
          <DataTable
            columns={columns} data={items} getRowId={(p) => p.id} loading={listQuery.isLoading}
            selectedRowId={selectedParty?.id ?? null} onRowClick={(p) => setSelectedPartyId(p.id)}
            emptyTitle={`Sin ${vocabulary.partyPlural.toLowerCase()}`} emptyDescription="Crea el primer registro o ajusta los filtros de búsqueda."
            emptyActionLabel={`Crear ${vocabulary.partySingular}`} onEmptyAction={() => { setEditingValues(null); setShowCreateForm(true); }}
            rowActions={(p) => [
              { id: 'edit', label: 'Editar contacto', onSelect: () => startEditParty(p) },
              { id: 'deals', label: 'Nueva Oportunidad', onSelect: () => { setSelectedPartyId(p.id); setActiveTab('deals'); } },
              { id: 'links', label: 'Vincular Relación', onSelect: () => { setSelectedPartyId(p.id); setActiveTab('links'); } },
              { id: 'conflict', label: 'Verificar Conflicto', onSelect: () => { setSelectedPartyId(p.id); setActiveTab('conflicts'); } },
            ]}
          />
        </div>
        <div className="lg:col-span-2">
          <CrmDealsAndConflictsPanel vocabulary={vocabulary} rpc={rpc} selectedParty={selectedParty} parties={items} activeTab={activeTab} onTabChange={setActiveTab} />
        </div>
      </div>
    </section>
  );
}
