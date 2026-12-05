import { useMemo, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Database, Plus } from 'lucide-react';
import { DataTable, KpiCard, PageHeader, StatusBadge, type DataTableColumn } from '@shac/ui';
import { buildCustomFieldDdlPreview, type CustomFieldEntityType } from '../lib/catalogHelpers';
import { getCatalogStrings } from '../lib/catalogLocale';
import { useLocale } from '../lib/marketProfile';
import { INPUT_CLS, readApiError, SELECT_CLS, type Phase2ViewProps } from './phase2-format';

type FieldDataType = 'text' | 'number' | 'boolean' | 'date' | 'select';
type EntityFilter = 'all' | CustomFieldEntityType;

/** Stitch 2C Custom Fields & Virtual B-Tree Column Studio (v_cf_*). */
export function CustomFieldsView({ rpc }: Phase2ViewProps) {
  const [locale] = useLocale();
  const s = getCatalogStrings(locale).customFields;
  const queryClient = useQueryClient();

  const [filterEntity, setFilterEntity] = useState<EntityFilter>('all');
  const [entityType, setEntityType] = useState<CustomFieldEntityType>('cat_products');
  const [fieldKey, setFieldKey] = useState('registro_sanitario');
  const [label, setLabel] = useState('Registro Sanitario MPPS');
  const [dataType, setDataType] = useState<FieldDataType>('text');
  const [isRequired, setIsRequired] = useState(true);
  const [isIndexed, setIsIndexed] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const fieldsQuery = useQuery({
    queryKey: ['system', 'custom-fields'],
    queryFn: async () => {
      const res = await rpc.api.system['custom-fields'].$get({ query: {} });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
  });

  const createMutation = useMutation({
    mutationFn: async () => {
      const res = await rpc.api.system['custom-fields'].$post({
        json: {
          entityType,
          fieldKey: fieldKey.trim(),
          label: label.trim(),
          dataType,
          isRequired,
          isIndexed,
        },
      });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: (created) => {
      setErrorMsg(null);
      setFeedback(
        created.virtualColumnName
          ? `Campo ${created.fieldKey} guardado · Columna indexada ${created.virtualColumnName}`
          : `Campo ${created.fieldKey} guardado`,
      );
      void queryClient.invalidateQueries({ queryKey: ['system', 'custom-fields'] });
    },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!fieldKey.trim() || !label.trim() || createMutation.isPending) return;
    createMutation.mutate();
  }

  const items = fieldsQuery.data?.items ?? [];
  const filteredItems = useMemo(
    () => (filterEntity === 'all' ? items : items.filter((f) => f.entityType === filterEntity)),
    [filterEntity, items],
  );
  const indexedCount = items.filter((f) => f.isIndexed).length;
  const requiredCount = items.filter((f) => f.isRequired).length;
  const indexedPct = items.length > 0 ? Math.round((indexedCount * 100) / items.length) : 0;
  const countByEntity = {
    cat_products: items.filter((f) => f.entityType === 'cat_products').length,
    crm_parties: items.filter((f) => f.entityType === 'crm_parties').length,
    iam_organizations: items.filter((f) => f.entityType === 'iam_organizations').length,
  };

  const ddlPreview = useMemo(
    () => buildCustomFieldDdlPreview(entityType, fieldKey, isIndexed),
    [entityType, fieldKey, isIndexed],
  );

  type FieldRow = (typeof items)[number];
  const columns: DataTableColumn<FieldRow>[] = [
    {
      id: 'entity',
      header: locale === 'en' ? 'Trunk Table' : 'Tabla Troncal',
      className: 'px-2.5',
      cell: (f) => (
        <span className="inline-block rounded border border-border bg-muted/50 px-1.5 py-0.5 font-mono text-[11px] font-medium">
          {f.entityType}
        </span>
      ),
    },
    {
      id: 'key',
      header: locale === 'en' ? 'Custom Field' : 'Campo',
      className: 'px-2.5',
      sortValue: (f) => f.fieldKey,
      cell: (f) => (
        <div className="min-w-0 space-y-0.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <p className="text-xs font-semibold text-foreground">{f.label}</p>
            {f.isRequired ? <StatusBadge label={s.requiredTag} tone="warning" /> : null}
          </div>
          <p className="font-mono text-[11px] text-muted-foreground">$.{f.fieldKey}</p>
        </div>
      ),
    },
    {
      id: 'type',
      header: locale === 'en' ? 'Type' : 'Tipo',
      className: 'px-2.5',
      cell: (f) => <StatusBadge label={f.dataType} tone="neutral" />,
    },
    {
      id: 'index',
      header: locale === 'en' ? 'B-Tree Index (D1)' : 'Índice B-Tree (D1)',
      className: 'px-2.5',
      cell: (f) =>
        f.isIndexed && f.virtualColumnName ? (
          <StatusBadge label={f.virtualColumnName} tone="success" appearance="dot" />
        ) : (
          <StatusBadge label="JSON puro" tone="neutral" appearance="dot" />
        ),
    },
  ];

  const filterChips: Array<{ id: EntityFilter; label: string; count: number }> = [
    { id: 'all', label: s.filterAll, count: items.length },
    { id: 'cat_products', label: 'cat_products', count: countByEntity.cat_products },
    { id: 'crm_parties', label: 'crm_parties', count: countByEntity.crm_parties },
    { id: 'iam_organizations', label: 'iam_organizations', count: countByEntity.iam_organizations },
  ];

  return (
    <section className="min-w-0 space-y-4" data-slot="custom-fields-view">
      <PageHeader
        title={s.title}
        description={s.subtitle}
        onRefresh={() => void fieldsQuery.refetch()}
        refreshing={fieldsQuery.isFetching}
        actions={<StatusBadge label={s.expandBadge} tone="info" icon={<Database className="size-3" />} />}
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard title={s.kpiDefined} value={items.length} comparisonLabel="JSON Schema" />
        <KpiCard title={s.kpiIndexed} value={`${indexedCount} · ${indexedPct}%`} headerAction={<StatusBadge label="B-Tree" tone="success" className="shrink-0 whitespace-nowrap" />} />
        <KpiCard title={s.kpiRequired} value={requiredCount} comparisonLabel={locale === 'en' ? 'UI Validation' : 'Validación UI'} />
        <KpiCard title={s.kpiTables} value="3 · D1" comparisonLabel="SQLite Edge" />
      </div>

      <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label={s.schemaTitle}>
        {filterChips.map((chip) => {
          const active = filterEntity === chip.id;
          return (
            <button
              key={chip.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setFilterEntity(chip.id)}
              className={`inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors ${
                active
                  ? 'border-primary bg-primary text-primary-foreground shadow-xs'
                  : 'border-border bg-card text-muted-foreground hover:bg-muted hover:text-foreground'
              }`}
            >
              <span>{chip.label}</span>
              <span className="font-mono text-[11px] tabular-nums">({chip.count})</span>
            </button>
          );
        })}
      </div>

      {errorMsg ? <p role="alert" className="rounded-md border border-status-error-border bg-status-error-bg px-3 py-2 text-xs font-medium text-status-error-text">{errorMsg}</p> : null}
      {feedback ? <p className="rounded-md border border-status-info-border bg-status-info-bg px-3 py-2 text-xs font-medium text-status-info-text">{feedback}</p> : null}

      <div className="grid min-w-0 grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
        <DataTable
          columns={columns}
          data={filteredItems}
          getRowId={(f) => f.id}
          loading={fieldsQuery.isLoading}
          selectedRowId={selectedId}
          onRowClick={(f) => {
            setSelectedId(f.id);
            if (f.entityType === 'cat_products' || f.entityType === 'crm_parties' || f.entityType === 'iam_organizations') {
              setEntityType(f.entityType);
            }
            setFieldKey(f.fieldKey);
            setLabel(f.label);
            if (f.dataType === 'text' || f.dataType === 'number' || f.dataType === 'boolean' || f.dataType === 'date' || f.dataType === 'select') {
              setDataType(f.dataType);
            }
            setIsRequired(f.isRequired);
            setIsIndexed(f.isIndexed);
          }}
          emptyTitle={locale === 'en' ? 'No custom fields defined' : 'Sin campos personalizados definidos'}
          emptyDescription={locale === 'en' ? 'Add dynamic attributes to Parties, Products or Branches.' : 'Agrega atributos dinámicos a Clientes, Productos o Sucursales.'}
        />

        <form onSubmit={handleSubmit} data-slot="custom-field-builder" className="min-w-0 space-y-3 rounded-xl border border-border bg-card p-4 shadow-xs">
          <h2 className="text-sm font-semibold text-foreground">{s.builderTitle}</h2>
          <label className="block space-y-1 text-xs">
            <span className="font-medium text-muted-foreground">{locale === 'en' ? 'Trunk Table' : 'Tabla Troncal'}</span>
            <select value={entityType} onChange={(e) => setEntityType(e.target.value as CustomFieldEntityType)} className={`${SELECT_CLS} w-full`}>
              <option value="cat_products">cat_products ({locale === 'en' ? 'Catalog' : 'Catálogo'})</option>
              <option value="crm_parties">crm_parties ({locale === 'en' ? 'Customers' : 'Clientes'})</option>
              <option value="iam_organizations">iam_organizations ({locale === 'en' ? 'Branches' : 'Sucursales'})</option>
            </select>
          </label>
          <label className="block space-y-1 text-xs">
            <span className="font-medium text-muted-foreground">{locale === 'en' ? 'Key (snake_case)' : 'Clave snake_case'}</span>
            <input value={fieldKey} onChange={(e) => setFieldKey(e.target.value)} placeholder="registro_sanitario" className={`${INPUT_CLS} w-full font-mono text-xs`} />
          </label>
          <label className="block space-y-1 text-xs">
            <span className="font-medium text-muted-foreground">{locale === 'en' ? 'Visible Label' : 'Etiqueta visible'}</span>
            <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Registro Sanitario MPPS" className={`${INPUT_CLS} w-full`} />
          </label>
          <label className="block space-y-1 text-xs">
            <span className="font-medium text-muted-foreground">{locale === 'en' ? 'Data Type' : 'Tipo de dato'}</span>
            <select value={dataType} onChange={(e) => setDataType(e.target.value as FieldDataType)} className={`${SELECT_CLS} w-full`}>
              <option value="text">Texto (text)</option>
              <option value="number">Número (number)</option>
              <option value="boolean">Booleano (boolean)</option>
              <option value="date">Fecha (date)</option>
              <option value="select">Selector (select)</option>
            </select>
          </label>
          <div className="space-y-1.5 text-xs text-muted-foreground">
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={isIndexed} onChange={(e) => setIsIndexed(e.target.checked)} />
              <span>{locale === 'en' ? `Generate virtual indexed column (${ddlPreview.columnName})` : `Generar columna virtual indexada (${ddlPreview.columnName})`}</span>
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={isRequired} onChange={(e) => setIsRequired(e.target.checked)} />
              <span>{locale === 'en' ? 'Required on forms' : 'Obligatorio en formularios'}</span>
            </label>
          </div>

          <div className="space-y-1.5 rounded-lg border border-dashed border-input bg-muted/30 p-3">
            <p className="text-[11px] font-semibold text-muted-foreground">{s.previewTitle}</p>
            {dataType === 'boolean' ? (
              <label className="flex items-center gap-2 text-xs font-medium text-foreground">
                <input type="checkbox" readOnly checked />
                <span>{label || 'Campo'} {isRequired ? '*' : ''}</span>
              </label>
            ) : (
              <label className="block space-y-1 text-xs">
                <span className="font-semibold text-foreground">{label || 'Campo'} {isRequired ? '*' : ''}</span>
                <input
                  readOnly
                  type={dataType === 'number' ? 'number' : dataType === 'date' ? 'date' : 'text'}
                  placeholder="Ej. E.F. 38.912/26"
                  className={`${INPUT_CLS} w-full bg-background`}
                />
              </label>
            )}
          </div>

          <div className="space-y-1">
            <p className="text-[11px] font-semibold text-muted-foreground">{s.ddlTitle}</p>
            <pre
              data-slot="custom-field-ddl-preview"
              className="whitespace-pre-wrap break-words rounded-lg bg-slate-900 p-3 font-mono text-[11px] leading-relaxed text-slate-100"
            >
              {ddlPreview.alterSql && ddlPreview.indexSql
                ? `${ddlPreview.alterSql}\n${ddlPreview.indexSql}`
                : ddlPreview.validKey
                  ? '-- JSON puro en columna custom_fields (sin índice B-Tree secundario)'
                  : '-- Clave inválida: usa minúsculas snake_case (ej. registro_sanitario)'}
            </pre>
          </div>

          <button
            type="submit"
            disabled={createMutation.isPending || !ddlPreview.validKey || !label.trim()}
            className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-md bg-primary px-4 text-xs font-semibold text-primary-foreground shadow-xs hover:bg-primary-hover disabled:opacity-50"
          >
            <Plus className="size-3.5" />
            <span>{s.saveField}</span>
          </button>
        </form>
      </div>
    </section>
  );
}
