import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, CheckCircle2, Copy, CreditCard, FileText, Mail, Pencil, Plus, ShieldCheck } from 'lucide-react';
import { DataTable, FilterBar, KpiCard, PageHeader, StatusBadge, type DataTableColumn } from '@shac/ui';
import { formatPartyRole, localizeVocabulary } from '../lib/humanLabels';
import { useLocale, useMarketProfile } from '../lib/marketProfile';
import { invalidatePartyQueries } from '../lib/posStockGuard';
import { getAllowedPartyRoles, supportsConflictsAudit, supportsDealsPanel } from '../lib/verticalProfiles';
import { CrmDealsAndConflictsPanel, type CrmPanelTab } from './CrmDealsAndConflictsPanel';
import {
  PARTY_ROLE_OPTIONS, PartyUpsertForm,
  type PartyFormInitialValues, type PartyFormPayload, type PartyRoleOption,
} from './PartyUpsertForm';
import { formatMinorToInput, formatMinorUnits, parseMajorToMinor, readApiError, type Phase2ViewProps } from './phase2-format';

function defaultRoleForPreset(presetId: string): PartyRoleOption {
  if (presetId === 'clinic-practice') return 'patient';
  if (presetId === 'hospitality-pms') return 'guest';
  if (presetId === 'property-condo') return 'tenant_resident';
  if (presetId === 'legal-psa') return 'legal_client';
  if (presetId === 'industrial-gate') return 'carrier';
  return 'customer';
}

/** Open Mercato DS v3 CRM Workbench filtered strictly by active vertical roles & modules. */
export function PartiesView({ vocabulary, rpc }: Phase2ViewProps) {
  const profile = useMarketProfile();
  const [locale] = useLocale();
  const en = locale === 'en';
  const locVoc = localizeVocabulary(vocabulary, locale);
  const queryClient = useQueryClient();

  const allowedRoles = getAllowedPartyRoles(profile.editionPreset);
  const allowDeals = supportsDealsPanel(profile.editionPreset);
  const allowConflicts = supportsConflictsAudit(profile.editionPreset);

  const [search, setSearch] = useState('');
  const [activeRoleChip, setActiveRoleChip] = useState<string>('all');
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [editingValues, setEditingValues] = useState<PartyFormInitialValues | null>(null);
  const [selectedPartyId, setSelectedPartyId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<CrmPanelTab>(allowDeals ? 'deals' : 'links');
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
    enabled: allowDeals,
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
          ...(payload.id ? { id: payload.id } : { rejectOnDuplicate: true }),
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
      setFeedback(`${locVoc.partySingular} "${created.displayName}" ${en ? 'saved' : 'guardado'}`);
      invalidatePartyQueries(queryClient);
    },
    onError: (err) => setFeedback(err.message),
  });

  const items = listQuery.data?.items ?? [];
  type PartyRow = (typeof items)[number];
  const selectedParty = items.find((p) => p.id === selectedPartyId) ?? items[0] ?? null;
  const totalCreditMinor = items.reduce((acc, p) => acc + p.creditLimitMinor, 0);
  const withEmailCount = items.filter((p) => Boolean(p.primaryEmail)).length;
  const withDocCount = items.filter((p) => Boolean(p.taxIdNumber)).length;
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
      header: locVoc.partySingular,
      sortValue: (p) => p.displayName,
      cell: (p) => (
        <div className="space-y-0.5">
          <p className="font-medium text-foreground">{p.displayName}</p>
          <p className="font-mono text-xs text-muted-foreground">
            {p.taxIdNumber ?? (en ? 'No Tax ID' : 'Sin ID fiscal')}
            {p.primaryEmail ? ` · ${p.primaryEmail}` : ''}
          </p>
        </div>
      ),
    },
    {
      id: 'roles',
      header: en ? 'Status & Roles' : 'Estado & Roles',
      cell: (p) => (
        <div className="flex flex-wrap items-center gap-1.5">
          <StatusBadge label={en ? 'Active' : 'Activo'} tone="success" appearance="dot" />
          {p.rolesMask.map((r) => (
            <StatusBadge key={r} label={formatPartyRole(r, locale)} tone="neutral" appearance="pill" />
          ))}
        </div>
      ),
    },
    {
      id: 'credit',
      header: en ? 'Credit' : 'Crédito',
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
        title={locVoc.partyPlural}
        description={
          en
            ? `360° directory and relationships in ${locVoc.branchSingular}.`
            : `Directorio 360° y relaciones de ${locVoc.partyPlural.toLowerCase()} en ${locVoc.branchSingular}.`
        }
        onRefresh={() => void listQuery.refetch()}
        refreshing={listQuery.isFetching}
        actions={
          <button
            type="button"
            onClick={() => { setEditingValues(null); setShowCreateForm((prev) => !prev); }}
            className="inline-flex h-9 items-center gap-1.5 rounded-md bg-primary px-3.5 text-xs font-medium text-primary-foreground shadow-xs transition-colors hover:bg-primary-hover"
          >
            <Plus className="size-3.5" />
            <span>{showCreateForm ? (en ? 'Close form' : 'Cerrar formulario') : en ? `Create ${locVoc.partySingular}` : `Crear ${locVoc.partySingular}`}</span>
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
                    <span className="font-mono">{selectedParty.taxIdNumber ?? (en ? 'No Tax ID' : 'Sin ID registrado')}</span>
                  </span>
                  {selectedParty.primaryEmail ? (
                    <span className="inline-flex items-center gap-1">
                      <Mail className="size-3.5" />
                      <span>{selectedParty.primaryEmail}</span>
                    </span>
                  ) : null}
                  <span className="inline-flex items-center gap-1">
                    <CreditCard className="size-3.5" />
                    <span>{en ? 'Limit' : 'Límite'} {formatMinorUnits(selectedParty.creditLimitMinor, selectedParty.preferredCurrency)}</span>
                  </span>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <StatusBadge label={en ? 'Active' : 'Activo'} tone="success" icon={<CheckCircle2 className="size-3" />} />
                <button
                  type="button"
                  onClick={() => { void navigator.clipboard?.writeText(selectedParty.id); setCopiedId(true); setTimeout(() => setCopiedId(false), 1500); }}
                  className="inline-flex items-center gap-1 rounded border border-border px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground hover:bg-muted"
                >
                  <Copy className="size-2.5" /><span>{copiedId ? (en ? 'Copied' : 'Copiado') : selectedParty.id.slice(0, 8)}</span>
                </button>
                {selectedParty.rolesMask.map((r) => (
                  <StatusBadge key={r} label={formatPartyRole(r, locale)} tone="info" />
                ))}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => startEditParty(selectedParty)} className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-background px-2.5 text-xs font-medium text-muted-foreground shadow-xs transition-colors hover:bg-muted hover:text-foreground">
              <Pencil className="size-3.5" /><span>{en ? 'Edit' : 'Editar'}</span>
            </button>
            {allowConflicts ? (
              <button type="button" onClick={() => setActiveTab('conflicts')} className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-background px-2.5 text-xs font-medium text-muted-foreground shadow-xs transition-colors hover:bg-muted hover:text-foreground">
                <ShieldCheck className="size-3.5" /><span>{en ? 'Audit Conflicts' : 'Auditar Conflictos'}</span>
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard title={en ? `Active ${locVoc.partyPlural}` : `${locVoc.partyPlural} Activos`} value={listQuery.data?.total ?? items.length} loading={listQuery.isLoading} />
        {allowDeals ? (
          <>
            <KpiCard title={en ? 'Open Pipeline' : 'Pipeline Abierto'} value={formatMinorUnits(summary?.openValueMinor ?? 0, 'USD')} loading={dealsSummaryQuery.isLoading} />
            <KpiCard title={en ? 'Weighted Value' : 'Valor Ponderado'} value={formatMinorUnits(summary?.weightedValueMinor ?? 0, 'USD')} loading={dealsSummaryQuery.isLoading} />
          </>
        ) : (
          <>
            <KpiCard title={en ? 'With Verified ID' : 'Con Documento ID'} value={withDocCount} loading={listQuery.isLoading} />
            <KpiCard title={en ? 'With Email' : 'Con Correo'} value={withEmailCount} loading={listQuery.isLoading} />
          </>
        )}
        <KpiCard title={en ? 'Assigned Credit' : 'Crédito Asignado'} value={formatMinorUnits(totalCreditMinor, 'USD')} loading={listQuery.isLoading} />
      </div>

      {showCreateForm ? (
        <PartyUpsertForm
          rpc={rpc}
          vocabularyPartySingular={locVoc.partySingular}
          initialValues={editingValues ?? blankInitial}
          allowedRoles={allowedRoles}
          existingEmails={items.filter((p) => Boolean(p.primaryEmail)).map((p) => ({ id: p.id, email: p.primaryEmail!, displayName: p.displayName }))}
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
            searchPlaceholder={en ? `Search ${locVoc.partySingular.toLowerCase()} by name or Tax ID...` : `Buscar ${locVoc.partySingular.toLowerCase()} por nombre o ID...`}
            activeChipId={activeRoleChip} onSelectChip={setActiveRoleChip}
            chips={[{ id: 'all', label: en ? 'All' : 'Todos' }, ...allowedRoles.map((r) => ({ id: r, label: formatPartyRole(r, locale) }))]}
          />
          <DataTable
            columns={columns} data={items} getRowId={(p) => p.id} loading={listQuery.isLoading}
            selectedRowId={selectedParty?.id ?? null} onRowClick={(p) => setSelectedPartyId(p.id)}
            emptyTitle={en ? `No ${locVoc.partyPlural.toLowerCase()}` : `Sin ${locVoc.partyPlural.toLowerCase()}`}
            emptyDescription={en ? 'Create the first record or adjust search filters.' : 'Crea el primer registro o ajusta los filtros de búsqueda.'}
            emptyActionLabel={en ? `Create ${locVoc.partySingular}` : `Crear ${locVoc.partySingular}`}
            onEmptyAction={() => { setEditingValues(null); setShowCreateForm(true); }}
            rowActions={(p) => [
              { id: 'edit', label: en ? 'Edit contact' : 'Editar contacto', onSelect: () => startEditParty(p) },
              ...(allowDeals ? [{ id: 'deals', label: en ? 'New Deal' : 'Nueva Oportunidad', onSelect: () => { setSelectedPartyId(p.id); setActiveTab('deals'); } }] : []),
              { id: 'links', label: en ? 'Link Relation' : 'Vincular Relación', onSelect: () => { setSelectedPartyId(p.id); setActiveTab('links'); } },
              ...(allowConflicts ? [{ id: 'conflict', label: en ? 'Check Conflict' : 'Verificar Conflicto', onSelect: () => { setSelectedPartyId(p.id); setActiveTab('conflicts'); } }] : []),
            ]}
          />
        </div>
        <div className="lg:col-span-2">
          <CrmDealsAndConflictsPanel
            vocabulary={locVoc}
            rpc={rpc}
            selectedParty={selectedParty}
            parties={items}
            activeTab={activeTab}
            onTabChange={setActiveTab}
            allowDeals={allowDeals}
            allowConflicts={allowConflicts}
          />
        </div>
      </div>
    </section>
  );
}
