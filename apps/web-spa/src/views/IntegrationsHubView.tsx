import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CreditCard, Globe, Mail, Network, Plug, Plus, Send, Truck, Webhook } from 'lucide-react';
import { DataTable, KpiCard, PageHeader, SegmentedTabs, StatusBadge, type DataTableColumn } from '@shac/ui';
import { formatDidCompact } from '../lib/b2bMeshHelpers';
import { getB2bMeshStrings } from '../lib/b2bMeshLocale';
import { useLocale } from '../lib/marketProfile';
import { B2bReorderEvaluatorCard } from './B2bReorderEvaluatorCard';
import { INPUT_CLS, readApiError, SELECT_CLS, type Phase2ViewProps } from './phase2-format';

type ConnectorKind = 'payment_gateway' | 'messaging_channel' | 'carrier_sync' | 'web_research' | 'webhook_endpoint' | 'excel_sync';
type HubTab = 'mesh' | 'connectors';

const PRESET_CATALOG = [
  { kind: 'payment_gateway' as const, label: 'Stripe / Autopay / Tpay', Icon: CreditCard, sample: 'stripe://live-checkout', defaultEvents: 'order.paid,invoice.stamped' },
  { kind: 'messaging_channel' as const, label: 'Resend / SMTP / Gmail / Push', Icon: Mail, sample: 'resend://notifications', defaultEvents: 'notification.sent' },
  { kind: 'carrier_sync' as const, label: 'InPost Carrier & Akeneo PIM', Icon: Truck, sample: 'akeneo://pim-catalog-sync', defaultEvents: 'catalog.synced,shipment.dispatched' },
  { kind: 'web_research' as const, label: 'Web Research (Exa / Tavily)', Icon: Globe, sample: 'tavily://company-enrichment', defaultEvents: 'lead.enriched' },
  { kind: 'webhook_endpoint' as const, label: 'Webhooks HMAC & Excel/CSV', Icon: Webhook, sample: 'https://hooks.empresa.com/shac', defaultEvents: 'order.paid,stock.low' },
];

/** Stitch 7A B2B Mesh, 24h Consolidation Buffer & Satellite Connectors Hub (/integrations). */
export function IntegrationsHubView({ rpc }: Phase2ViewProps) {
  const [locale] = useLocale();
  const s = getB2bMeshStrings(locale).mesh;
  const queryClient = useQueryClient();

  const [tab, setTab] = useState<HubTab>('mesh');
  const [recordKind, setRecordKind] = useState<ConnectorKind>('payment_gateway');
  const [providerOrUrl, setProviderOrUrl] = useState('');
  const [events, setEvents] = useState('order.paid,invoice.stamped');
  const [selectedPresetLabel, setSelectedPresetLabel] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ tone: 'info' | 'error'; text: string } | null>(null);

  const meshQuery = useQuery({
    queryKey: ['federation', 'b2b-state'],
    queryFn: async () => {
      const res = await rpc.api.federation.b2b.state.$get();
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
  });

  const connQuery = useQuery({
    queryKey: ['system', 'connectors'],
    queryFn: async () => {
      const res = await rpc.api.system.connectors.$get();
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
  });

  const dispatchMutation = useMutation({
    mutationFn: async (batch: { supplierDid: string; gtin: string }) => {
      const res = await rpc.api.federation.b2b['buffer-dispatch'].$post({
        json: { supplierDid: batch.supplierDid, gtin: batch.gtin, unitPriceMinor: 1_000 },
      });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: (d) => {
      setFeedback({ tone: 'info', text: `PO Federada ${d.orderNumber} (${d.totalQty} u) creada en /orders.` });
      void queryClient.invalidateQueries({ queryKey: ['federation', 'b2b-state'] });
      void queryClient.invalidateQueries({ queryKey: ['pos', 'orders'] });
    },
    onError: (err: Error) => setFeedback({ tone: 'error', text: err.message }),
  });

  const addMutation = useMutation({
    mutationFn: async () => {
      const res = await rpc.api.system.connectors.$post({
        json: { recordKind, providerOrUrl: providerOrUrl.trim(), events: events.split(',').map((v) => v.trim()).filter(Boolean) },
      });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: () => {
      setSelectedPresetLabel(null);
      setProviderOrUrl('');
      setFeedback({ tone: 'info', text: 'Conector configurado y activado correctamente.' });
      void queryClient.invalidateQueries({ queryKey: ['system', 'connectors'] });
      void queryClient.invalidateQueries({ queryKey: ['federation', 'b2b-state'] });
    },
    onError: (err: Error) => setFeedback({ tone: 'error', text: err.message }),
  });

  const mesh = meshQuery.data;
  const batches = mesh?.consolidatedBatches ?? [];
  const connItems = connQuery.data?.items ?? [];

  type BatchRow = (typeof batches)[number];
  const batchColumns: DataTableColumn<BatchRow>[] = [
    {
      id: 'did',
      header: s.colSupplier,
      className: 'px-2 whitespace-nowrap',
      cell: (b) => <StatusBadge label={formatDidCompact(b.supplierDid)} tone="info" className="font-mono whitespace-nowrap" />,
    },
    {
      id: 'gtin',
      header: s.colGtin,
      className: 'px-2',
      cell: (b) => (
        <div className="min-w-0 max-w-40 space-y-0.5">
          <p className="truncate font-mono text-xs font-semibold text-foreground">{b.gtin}</p>
          <p className="truncate text-[11px] text-muted-foreground">{b.productName ?? (b.localSkus.join(', ') || 'B2B SKU')}</p>
        </div>
      ),
    },
    {
      id: 'qty',
      header: s.colConsolidated,
      className: 'px-2 whitespace-nowrap',
      cell: (b) => (
        <span className="font-mono text-xs font-medium tabular-nums">
          {b.totalQty} u · {b.itemCount}x
        </span>
      ),
    },
    {
      id: 'action',
      header: s.colWindowAction,
      align: 'right',
      className: 'px-2 whitespace-nowrap',
      cell: (b) => (
        <div className="inline-flex items-center gap-1.5">
          <StatusBadge
            label={b.urgent ? 'Urgente' : `Buffer ${b.windowHours}h`}
            tone={b.urgent ? 'error' : 'info'}
            className="whitespace-nowrap"
          />
          <button
            type="button"
            disabled={dispatchMutation.isPending}
            onClick={() => dispatchMutation.mutate({ supplierDid: b.supplierDid, gtin: b.gtin })}
            className={`inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11px] font-semibold ${
              b.urgent
                ? 'bg-primary text-primary-foreground hover:bg-primary-hover'
                : 'border border-border bg-background hover:bg-muted'
            } disabled:opacity-50`}
          >
            <Send className="size-3" />
            <span>{b.urgent ? s.dispatchNow : s.dispatchPo}</span>
          </button>
        </div>
      ),
    },
  ];

  type ConnRow = (typeof connItems)[number];
  const connColumns: DataTableColumn<ConnRow>[] = [
    { id: 'kind', header: 'Categoría', className: 'px-2.5', cell: (c) => <StatusBadge label={c.recordKind} tone="info" /> },
    { id: 'url', header: 'Proveedor / Endpoint', className: 'px-2.5', cell: (c) => <span className="font-mono text-xs font-medium">{c.providerOrUrl}</span> },
    { id: 'ev', header: 'Eventos Suscritos', className: 'px-2.5', cell: (c) => <span className="font-mono text-[11px] text-muted-foreground">{c.subscribedEventsJson}</span> },
    { id: 'st', header: 'Estado', className: 'px-2.5', cell: (c) => <StatusBadge label={c.status} tone="success" appearance="dot" /> },
  ];

  function handleConnectorSubmit(e: FormEvent) {
    e.preventDefault();
    if (!providerOrUrl.trim() || addMutation.isPending) return;
    addMutation.mutate();
  }

  return (
    <section className="min-w-0 space-y-4" data-slot="integrations-hub-view">
      <PageHeader
        title={s.title}
        description={s.subtitle}
        onRefresh={() => { void meshQuery.refetch(); void connQuery.refetch(); }}
        refreshing={meshQuery.isFetching || connQuery.isFetching}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <SegmentedTabs
              activeId={tab}
              onSelect={(v) => setTab(v as HubTab)}
              tabs={[
                { id: 'mesh', label: s.tabMesh, count: batches.length, icon: <Network className="hidden size-3.5 sm:inline" /> },
                { id: 'connectors', label: s.tabConnectors, count: connItems.length, icon: <Plug className="hidden size-3.5 sm:inline" /> },
              ]}
            />
            <StatusBadge label={mesh?.nodeDid ?? 'did:shac:local'} tone="info" className="hidden font-mono whitespace-nowrap md:inline-flex" />
          </div>
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard title={s.kpiNodes} value={mesh?.peerDidsCount ?? 0} comparisonLabel="Ed25519" />
        <KpiCard title={s.kpiBuffer} value={mesh?.pendingItems.length ?? 0} comparisonLabel={batches.length === 1 ? '1 lote' : `${batches.length} lotes`} />
        <KpiCard title={s.kpiUrgent} value={mesh?.urgentCount ?? 0} comparisonLabel="Stockout = 0" />
        <KpiCard title={s.kpiConnectors} value={connItems.length} comparisonLabel="HMAC / Gateways" />
      </div>

      {feedback ? (
        <p role={feedback.tone === 'error' ? 'alert' : 'status'} className={`rounded-md border px-3 py-2 text-xs font-medium ${feedback.tone === 'error' ? 'border-status-error-border bg-status-error-bg text-status-error-text' : 'border-status-info-border bg-status-info-bg text-status-info-text'}`}>
          {feedback.text}
        </p>
      ) : null}

      {tab === 'mesh' ? (
        <div className="grid min-w-0 grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
          <div className="min-w-0 space-y-3">
            <DataTable
              columns={batchColumns}
              data={batches}
              getRowId={(b) => `${b.supplierDid}::${b.gtin}`}
              loading={meshQuery.isLoading}
              emptyTitle={s.emptyQueue}
              emptyDescription={s.emptyQueueDesc}
            />
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card p-3 shadow-xs">
              <span className="text-xs font-semibold text-foreground">{s.gatewaysTitle}</span>
              <div className="flex flex-wrap gap-1.5">
                {connItems.length === 0 ? (
                  <StatusBadge label="Stripe / Resend / HMAC listos" tone="neutral" appearance="dot" />
                ) : (
                  connItems.slice(0, 4).map((c) => <StatusBadge key={c.id} label={c.providerOrUrl} tone="success" appearance="dot" />)
                )}
              </div>
            </div>
          </div>

          <B2bReorderEvaluatorCard
            rpc={rpc}
            locale={locale}
            defaultWindowHours={mesh?.consolidateLowStockHours ?? 24}
            asnReceipts={mesh?.asnReceipts ?? []}
            onEnqueued={(msg) => setFeedback({ tone: 'info', text: msg })}
            onError={(msg) => setFeedback({ tone: 'error', text: msg })}
          />
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {PRESET_CATALOG.map(({ kind, label, Icon, sample, defaultEvents }) => (
              <button
                key={kind}
                type="button"
                onClick={() => { setRecordKind(kind); setProviderOrUrl(sample); setEvents(defaultEvents); setSelectedPresetLabel(label); setFeedback(null); }}
                className={`flex items-start gap-3 rounded-xl border p-4 text-left shadow-xs transition-colors ${selectedPresetLabel === label ? 'border-primary bg-primary/[0.04]' : 'border-border bg-card hover:bg-muted/35'}`}
              >
                <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-border bg-muted/60"><Icon className="size-4 text-foreground" /></span>
                <div className="min-w-0 space-y-1">
                  <p className="text-xs font-semibold">{label}</p>
                  <p className="truncate font-mono text-[11px] text-muted-foreground">Configurar {sample}</p>
                </div>
              </button>
            ))}
          </div>

          <form onSubmit={handleConnectorSubmit} className="grid grid-cols-1 items-end gap-3 rounded-xl border border-border bg-card p-4 shadow-xs md:grid-cols-4">
            <label className="space-y-1 text-xs">
              <span className="font-medium text-muted-foreground">Categoría del Conector</span>
              <select value={recordKind} onChange={(e) => setRecordKind(e.target.value as ConnectorKind)} className={`${SELECT_CLS} w-full`}>
                <option value="payment_gateway">Pasarela de Pago</option>
                <option value="messaging_channel">Canal Mensajería</option>
                <option value="carrier_sync">Carrier / Akeneo PIM</option>
                <option value="web_research">Web Research (Exa/Tavily)</option>
                <option value="webhook_endpoint">Webhook HMAC</option>
                <option value="excel_sync">Excel / CSV Sync</option>
              </select>
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-medium text-muted-foreground">Endpoint / URI del Proveedor</span>
              <input value={providerOrUrl} onChange={(e) => setProviderOrUrl(e.target.value)} placeholder="https://..." className={`${INPUT_CLS} w-full font-mono text-xs`} />
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-medium text-muted-foreground">Eventos Suscritos (coma)</span>
              <input value={events} onChange={(e) => setEvents(e.target.value)} placeholder="order.paid,invoice.stamped" className={`${INPUT_CLS} w-full font-mono text-xs`} />
            </label>
            <button type="submit" disabled={addMutation.isPending || !providerOrUrl.trim()} className="inline-flex h-9 items-center justify-center gap-1.5 rounded-md bg-primary px-3 text-xs font-semibold text-primary-foreground disabled:opacity-45">
              <Plus className="size-3.5" /><span>{selectedPresetLabel ? 'Confirmar y Conectar' : 'Conectar'}</span>
            </button>
          </form>

          <DataTable columns={connColumns} data={connItems} getRowId={(c) => c.id} loading={connQuery.isLoading} emptyTitle="Sin conectores configurados" />
        </div>
      )}
    </section>
  );
}
