import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Plus, ReceiptText } from 'lucide-react';
import {
  DataTable, downloadCsvFile, FilterBar, KpiCard, PageHeader, SavedViewsBar, StatusBadge, type DataTableColumn,
} from '@shac/ui';
import { classifyOrderChannel, computeOrdersChannelStats, type OrderChannelBucket } from '../lib/b2bMeshHelpers';
import { getB2bMeshStrings } from '../lib/b2bMeshLocale';
import { formatBpsPercent } from '../lib/catalogHelpers';
import { useLocale, useMarketProfile } from '../lib/marketProfile';
import { MultiLineDocumentBuilder } from './MultiLineDocumentBuilder';
import { OrderInspectorCard, type SalesOrderRowItem } from './OrderInspectorCard';
import { formatMinorUnits, readApiError, type Phase2ViewProps } from './phase2-format';

interface SalesOrdersViewProps extends Phase2ViewProps {
  onNavigate: (href: string) => void;
}

export function formatOrderStatusEs(status: string, fulfillment?: string): string {
  if (status === 'cancelled') return 'Cancelada';
  if (fulfillment === 'fulfilled' || status === 'fulfilled' || status === 'completed' || status === 'settled') return 'Despachada';
  if (status === 'confirmed' || status === 'paid') return 'Confirmada';
  return 'Pendiente';
}

function formatOrderDate(epochSec: number): string {
  try {
    return new Date(epochSec * 1000).toLocaleString('es', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  } catch {
    return '—';
  }
}

function resolveOrderBadge(status: string, fulfillment: string): {
  label: string; tone: 'success' | 'warning' | 'info' | 'error'; confirmed?: boolean;
} {
  const label = formatOrderStatusEs(status, fulfillment);
  if (label === 'Cancelada') return { label, tone: 'error' };
  if (label === 'Despachada') return { label, tone: 'success' };
  if (label === 'Confirmada') return { label, tone: 'info', confirmed: true };
  return { label, tone: 'warning' };
}

/** Stitch 7C Sales & B2B Dispatch Orders Console (/orders) adapted per vertical. */
export function SalesOrdersView({ vocabulary, rpc, onNavigate }: SalesOrdersViewProps) {
  const [locale] = useLocale();
  const profile = useMarketProfile();
  const s = getB2bMeshStrings(locale).orders;
  const queryClient = useQueryClient();
  const isRetailOrTech = profile.editionPreset === 'retail-pos' || profile.editionPreset === 'tech-service';

  const [search, setSearch] = useState('');
  const [activeView, setActiveView] = useState('all');
  const [channelChip, setChannelChip] = useState<'all' | OrderChannelBucket>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const ordersQuery = useQuery({
    queryKey: ['pos', 'orders', search],
    queryFn: async () => {
      const trimmed = search.trim();
      const res = await rpc.api.pos.orders.$get({ query: trimmed ? { limit: '100', search: trimmed } : { limit: '100' } });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
  });

  const partiesQuery = useQuery({
    queryKey: ['customers', 'parties', 'orders-select'],
    enabled: showCreate,
    queryFn: async () => {
      const res = await rpc.api.customers.parties.$get({ query: { limit: '50' } });
      return res.ok ? res.json() : { items: [] };
    },
  });

  const productsQuery = useQuery({
    queryKey: ['catalog', 'products', 'orders-select'],
    enabled: showCreate,
    queryFn: async () => {
      const res = await rpc.api.catalog.products.$get({ query: { limit: '50' } });
      return res.ok ? res.json() : { items: [] };
    },
  });

  const createOrderMutation = useMutation({
    mutationFn: async (doc: { partyId?: string; lines: Array<{ productId?: string; sku: string; name: string; qty: number; unitPriceMinor: number; taxRateBps: number }>; notes?: string; paymentTerms?: string }) => {
      const res = await rpc.api.pos.quotes.$post({
        json: {
          partyId: doc.partyId,
          lines: doc.lines,
          notes: doc.notes,
          paymentTerms: doc.paymentTerms,
          currency: 'USD',
          orderKind: 'b2b_order',
          channelId: isRetailOrTech ? 'pos_backoffice' : 'wholesale_b2b',
        },
      });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: (created) => {
      setErrorMsg(null);
      setSelectedId(created.id);
      setFeedback(`Orden ${created.orderNumber} creada.`);
      setShowCreate(false);
      void queryClient.invalidateQueries({ queryKey: ['pos', 'orders'] });
    },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  const allItems = (ordersQuery.data?.items ?? []) as SalesOrderRowItem[];
  const summary = ordersQuery.data?.summary;
  const stats = useMemo(() => computeOrdersChannelStats(allItems), [allItems]);

  const visibleItems = useMemo(() => {
    return allItems.filter((o) => {
      if (activeView === 'fulfilled' && o.fulfillmentStatus !== 'fulfilled' && o.status !== 'completed' && o.status !== 'settled' && o.status !== 'fulfilled') {
        return false;
      }
      if (activeView === 'pending' && (o.fulfillmentStatus === 'fulfilled' || o.status === 'completed' || o.status === 'settled' || o.status === 'fulfilled')) {
        return false;
      }
      if (activeView === 'pos' && o.orderKind !== 'pos_sale') return false;
      if (channelChip !== 'all' && classifyOrderChannel(o.orderKind, o.channelId) !== channelChip) return false;
      return true;
    });
  }, [allItems, activeView, channelChip]);

  const selectedOrder = visibleItems.find((o) => o.id === selectedId) ?? visibleItems[0] ?? null;

  const columns: DataTableColumn<SalesOrderRowItem>[] = [
    {
      id: 'order',
      header: `${vocabulary.orderSingular} & ${locale === 'en' ? 'Status' : 'Estado'}`,
      className: 'px-2 whitespace-nowrap',
      sortValue: (o) => o.orderNumber,
      cell: (o) => {
        const b = resolveOrderBadge(o.status, o.fulfillmentStatus);
        return (
          <div className="space-y-0.5">
            <p className="font-mono text-xs font-semibold text-foreground">{o.orderNumber}</p>
            <StatusBadge label={b.label} tone={b.tone} appearance="dot" icon={b.confirmed ? <CheckCircle2 className="size-3 text-muted-foreground" /> : undefined} />
          </div>
        );
      },
    },
    {
      id: 'customer',
      header: `${vocabulary.partySingular} & ${locale === 'en' ? 'Channel' : 'Canal'}`,
      className: 'px-2',
      sortValue: (o) => o.partyName ?? 'Mostrador',
      cell: (o) => {
        const ch = classifyOrderChannel(o.orderKind, o.channelId);
        const chText = ch === 'b2b_mesh' ? 'B2B Mesh' : ch === 'wholesale_b2b' ? 'Wholesale B2B' : 'POS Sucursal';
        return (
          <div className="min-w-0 max-w-36 space-y-0.5">
            <p className="truncate text-xs font-medium text-foreground">{o.partyName ?? `${vocabulary.partySingular} Mostrador`}</p>
            <p className="truncate font-mono text-[11px] text-primary">{chText}</p>
          </div>
        );
      },
    },
    {
      id: 'net',
      header: locale === 'en' ? 'Net' : 'Neto',
      align: 'right',
      className: 'px-2 whitespace-nowrap',
      sortValue: (o) => o.netSubtotalMinor,
      cell: (o) => <span className="font-mono text-xs tabular-nums">{formatMinorUnits(o.netSubtotalMinor, o.currency)}</span>,
    },
    {
      id: 'gross',
      header: locale === 'en' ? 'Gross Total' : 'Total Bruto',
      align: 'right',
      className: 'px-2 whitespace-nowrap',
      sortValue: (o) => o.grandTotalMinor,
      cell: (o) => <span className="font-mono text-xs font-semibold tabular-nums">{formatMinorUnits(o.grandTotalMinor, o.currency)}</span>,
    },
    {
      id: 'date',
      header: locale === 'en' ? 'Date' : 'Fecha',
      className: 'px-2 whitespace-nowrap',
      sortValue: (o) => o.createdAt,
      cell: (o) => <span className="text-[11px] text-muted-foreground tabular-nums">{formatOrderDate(o.createdAt)}</span>,
    },
  ];

  function handleExportCsv() {
    downloadCsvFile(
      'sales-orders.csv',
      ['Order', 'Customer', 'Channel', 'Status', 'Currency', 'NetMinor', 'GrossMinor'],
      visibleItems.map((o) => [o.orderNumber, o.partyName ?? 'Mostrador', o.channelId ?? o.orderKind, formatOrderStatusEs(o.status, o.fulfillmentStatus), o.currency, o.netSubtotalMinor, o.grandTotalMinor]),
    );
  }

  const pageTitle = isRetailOrTech ? (locale === 'en' ? 'Sales & Tickets' : 'Ventas & Tickets') : s.title;
  const pageSubtitle = isRetailOrTech ? 'Historial de tickets POS, facturas y despachos en sucursal.' : s.subtitle;
  const createBtnLabel = isRetailOrTech ? (locale === 'en' ? 'New Sale / Order' : 'Nueva Venta / Orden') : s.newB2b;

  return (
    <section className="min-w-0 space-y-4" data-slot="sales-orders-view">
      <PageHeader
        title={pageTitle}
        description={pageSubtitle}
        onRefresh={() => void ordersQuery.refetch()}
        refreshing={ordersQuery.isFetching}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <SavedViewsBar
              views={[
                { id: 'all', label: 'Todas' },
                { id: 'fulfilled', label: 'Despachadas' },
                { id: 'pending', label: 'Pendientes' },
                { id: 'pos', label: 'Mostrador POS' },
              ]}
              activeViewId={activeView}
              onSelectView={setActiveView}
              onExport={handleExportCsv}
            />
            <button type="button" onClick={() => setShowCreate((v) => !v)} className="inline-flex h-9 items-center gap-1.5 rounded-md bg-primary px-3.5 text-xs font-semibold text-primary-foreground shadow-xs hover:bg-primary-hover">
              <Plus className="size-3.5" /><span>{showCreate ? 'Cerrar' : createBtnLabel}</span>
            </button>
          </div>
        }
      />

      {errorMsg ? <p role="alert" className="rounded-md border border-status-error-border bg-status-error-bg px-3 py-2 text-xs text-status-error-text">{errorMsg}</p> : null}
      {feedback ? <p className="rounded-md border border-status-info-border bg-status-info-bg px-3 py-2 text-xs font-medium text-status-info-text">{feedback}</p> : null}

      {showCreate ? (
        <MultiLineDocumentBuilder
          locale={locale}
          parties={partiesQuery.data?.items ?? []}
          products={productsQuery.data?.items ?? []}
          partyLabel={vocabulary.partySingular}
          submitLabel={isRetailOrTech ? 'Emitir Venta / Orden' : 'Crear Orden B2B'}
          showPaymentTerms
          pending={createOrderMutation.isPending}
          onSubmitDocument={(doc) => createOrderMutation.mutate(doc)}
        />
      ) : null}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard title={s.kpiDocs} value={summary?.totalCount ?? allItems.length} comparisonLabel={`${stats.posCount} POS · ${stats.b2bCount + stats.meshCount} B2B`} loading={ordersQuery.isLoading} />
        <KpiCard title={s.kpiGross} value={formatMinorUnits(summary?.grossRevenueMinor ?? 0, 'USD')} loading={ordersQuery.isLoading} />
        <KpiCard title={s.kpiFulfilled} value={summary?.fulfilledCount ?? 0} comparisonLabel={formatBpsPercent(stats.fulfilledPctBps)} loading={ordersQuery.isLoading} />
        <KpiCard title={s.kpiPending} value={summary?.pendingCount ?? 0} comparisonLabel="En WMS" loading={ordersQuery.isLoading} />
      </div>

      <FilterBar
        searchValue={search}
        onSearchChange={setSearch}
        searchPlaceholder="Buscar por número de orden..."
        activeChipId={channelChip}
        onSelectChip={(id) => setChannelChip(id as 'all' | OrderChannelBucket)}
        chips={[
          { id: 'all', label: s.allChannels, count: allItems.length },
          { id: 'wholesale_b2b', label: 'Wholesale B2B', count: stats.b2bCount },
          { id: 'pos_sale', label: 'POS Sucursal', count: stats.posCount },
          { id: 'b2b_mesh', label: 'B2B Mesh', count: stats.meshCount },
        ]}
      />

      <div className="grid min-w-0 grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
        <DataTable
          columns={columns} data={visibleItems} getRowId={(o) => o.id} loading={ordersQuery.isLoading}
          selectedRowId={selectedOrder?.id ?? null} onRowClick={(o) => setSelectedId(o.id)}
          emptyTitle="Sin órdenes registradas" emptyDescription="Crea una orden o emite la primera venta desde POS."
          emptyActionLabel={createBtnLabel} onEmptyAction={() => setShowCreate(true)}
        />
        {selectedOrder ? (
          <OrderInspectorCard
            rpc={rpc} locale={locale} order={selectedOrder} partyFallback={`${vocabulary.partySingular} Mostrador`}
            statusLabel={resolveOrderBadge(selectedOrder.status, selectedOrder.fulfillmentStatus).label}
            statusTone={resolveOrderBadge(selectedOrder.status, selectedOrder.fulfillmentStatus).tone}
            onNavigate={onNavigate}
            onUpdated={(m) => { setErrorMsg(null); setFeedback(m); }}
            onError={setErrorMsg}
          />
        ) : (
          <div className="rounded-xl border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
            <ReceiptText className="mx-auto mb-2 size-7 opacity-60" />
            Selecciona una orden para ver detalle, líneas e imprimir ticket.
          </div>
        )}
      </div>
    </section>
  );
}
