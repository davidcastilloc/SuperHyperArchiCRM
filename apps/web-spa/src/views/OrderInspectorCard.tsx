import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, PackageCheck, ReceiptText, RotateCcw, Warehouse } from 'lucide-react';
import { useState } from 'react';
import { StatusBadge, ThermalReceiptModal } from '@shac/ui';
import { classifyOrderChannel, resolveFulfillmentStep } from '../lib/b2bMeshHelpers';
import { getB2bMeshStrings } from '../lib/b2bMeshLocale';
import { formatMinorUnits, readApiError, type Phase2ViewProps } from './phase2-format';

export interface SalesOrderRowItem {
  id: string;
  orderNumber: string;
  orderKind: string;
  channelId: string | null;
  registerId?: string | null;
  partyName: string | null;
  currency: string;
  netSubtotalMinor: number;
  taxTotalMinor: number;
  grandTotalMinor: number;
  paidTotalMinor: number;
  fulfillmentStatus: string;
  status: string;
  createdAt: number;
}

/** Right-hand 320px sticky inspector for Stitch 7C Sales Orders console with direct Picking link & ticket reprint. */
export function OrderInspectorCard({
  rpc, locale, order, partyFallback, statusLabel, statusTone, onNavigate, onUpdated, onError,
}: {
  rpc: Phase2ViewProps['rpc'];
  locale: 'es' | 'en';
  order: SalesOrderRowItem;
  partyFallback: string;
  statusLabel: string;
  statusTone: 'success' | 'warning' | 'info' | 'error';
  onNavigate: (href: string) => void;
  onUpdated: (msg: string) => void;
  onError: (msg: string) => void;
}) {
  const s = getB2bMeshStrings(locale).orders;
  const queryClient = useQueryClient();
  const [receiptOpen, setReceiptOpen] = useState(false);

  const linesQuery = useQuery({
    queryKey: ['pos', 'orders', order.id, 'lines'],
    queryFn: async () => {
      const res = await rpc.api.pos.orders[':id'].lines.$get({ param: { id: order.id } });
      return res.ok ? res.json() : { lines: [], meta: {} };
    },
  });

  const transitionMutation = useMutation({
    mutationFn: async (action: 'mark_fulfilled' | 'cancel') => {
      const res = await rpc.api.pos.orders[':id'].transition.$post(
        { param: { id: order.id } },
        { init: { body: JSON.stringify({ action }), headers: { 'content-type': 'application/json' } } },
      );
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: (data, action) => {
      void queryClient.invalidateQueries({ queryKey: ['pos', 'orders'] });
      onUpdated(`${data.orderNumber} → ${action === 'cancel' ? 'Reembolsada / Cancelada' : 'Despachada'}`);
    },
    onError: (err: Error) => onError(err.message),
  });

  const orderLines = (linesQuery.data?.lines ?? []) as Array<{ id: string; sku: string; name: string; qty: number; unitPriceMinor: number; lineTotalMinor: number }>;
  const orderMeta = (linesQuery.data?.meta ?? {}) as { notes?: string; paymentTerms?: string };
  const bucket = classifyOrderChannel(order.orderKind, order.channelId);
  const channelLabel = bucket === 'b2b_mesh' ? 'B2B Mesh' : bucket === 'wholesale_b2b' ? 'Wholesale B2B' : 'Venta POS';
  const step = resolveFulfillmentStep(order.status, order.fulfillmentStatus);
  const stepBadge = (idx: 1 | 2 | 3, label: string) => (
    <span className={`rounded-md border px-2 py-1 text-center text-[11px] font-medium ${step >= idx ? 'border-status-success-border bg-status-success-bg text-status-success-text' : 'border-status-warning-border bg-status-warning-bg text-status-warning-text'}`}>
      {label}
    </span>
  );

  return (
    <aside data-slot="order-inspector-card" className="min-w-0 space-y-3 rounded-xl border border-border bg-card p-4 shadow-xs">
      <div className="space-y-1">
        <p className="text-overline font-semibold uppercase text-muted-foreground">{s.inspectorTitle}</p>
        <p className="font-mono text-sm font-bold text-foreground">{order.orderNumber}</p>
        <p className="truncate text-xs text-muted-foreground">{order.partyName ?? partyFallback}</p>
        <div className="flex flex-wrap gap-1.5 pt-0.5">
          <StatusBadge label={channelLabel} tone={bucket === 'pos_sale' ? 'neutral' : 'info'} />
          <StatusBadge label={statusLabel} tone={statusTone} />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 rounded-lg bg-muted/50 p-2.5 text-xs">
        <div><p className="text-[11px] text-muted-foreground">{s.netSubtotal}</p><p className="font-mono font-semibold tabular-nums">{formatMinorUnits(order.netSubtotalMinor, order.currency)}</p></div>
        <div><p className="text-[11px] text-muted-foreground">{s.taxes}</p><p className="font-mono font-semibold tabular-nums">{formatMinorUnits(order.taxTotalMinor, order.currency)}</p></div>
        <div><p className="text-[11px] text-muted-foreground">{s.grossTotal}</p><p className="font-mono font-bold tabular-nums">{formatMinorUnits(order.grandTotalMinor, order.currency)}</p></div>
        <div><p className="text-[11px] text-muted-foreground">{s.paid}</p><p className="font-mono font-semibold text-status-success-text tabular-nums">{formatMinorUnits(order.paidTotalMinor, order.currency)}</p></div>
      </div>

      {orderLines.length > 0 ? (
        <div className="space-y-1 rounded-lg border border-border bg-muted/20 p-2.5 text-[11px]">
          <p className="font-semibold text-muted-foreground">Detalle ({orderLines.length} líneas)</p>
          {orderLines.map((l) => (
            <div key={l.id} className="flex items-center justify-between gap-2">
              <span className="truncate">{l.qty}× {l.name}</span>
              <span className="font-mono tabular-nums">{formatMinorUnits(l.lineTotalMinor, order.currency)}</span>
            </div>
          ))}
          {orderMeta.paymentTerms ? <p className="pt-1 font-mono text-[10px] text-muted-foreground">Condición: {orderMeta.paymentTerms}</p> : null}
          {orderMeta.notes ? <p className="text-[10px] text-muted-foreground">{orderMeta.notes}</p> : null}
        </div>
      ) : null}

      <div className="grid grid-cols-3 gap-1.5">{stepBadge(1, s.step1)}{stepBadge(2, s.step2)}{stepBadge(3, s.step3)}</div>

      <div className="grid grid-cols-2 gap-2">
        <button type="button" onClick={() => onNavigate('/wms')} className="inline-flex h-9 items-center justify-center gap-1.5 rounded-md bg-primary px-2.5 text-xs font-semibold text-primary-foreground shadow-xs hover:bg-primary-hover">
          <Warehouse className="size-3.5" /><span className="truncate">{s.openWms}</span>
        </button>
        <button type="button" onClick={() => onNavigate(`/wms?tab=picking&order=${encodeURIComponent(order.orderNumber)}`)} className="inline-flex h-9 items-center justify-center gap-1 rounded-md border border-primary/40 bg-primary/10 px-2.5 text-xs font-semibold text-primary hover:bg-primary/20">
          <PackageCheck className="size-3.5" /><span className="truncate">Generar Picking</span>
        </button>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <button type="button" disabled={transitionMutation.isPending || step === 3} onClick={() => transitionMutation.mutate('mark_fulfilled')} className="inline-flex h-8 items-center justify-center gap-1 rounded-md bg-checkout px-2 text-xs font-semibold text-white hover:opacity-95 disabled:opacity-45">
          <CheckCircle2 className="size-3.5" /><span className="truncate">{s.markFulfilled}</span>
        </button>
        <button type="button" onClick={() => setReceiptOpen(true)} className="inline-flex h-8 items-center justify-center gap-1 rounded-md border border-border bg-background px-2 text-xs font-medium hover:bg-muted">
          <ReceiptText className="size-3.5 text-muted-foreground" /><span className="truncate">Reimprimir Ticket</span>
        </button>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <button type="button" onClick={() => onNavigate('/pos')} className="inline-flex h-8 items-center justify-center rounded-md border border-border bg-background px-2 text-xs font-medium hover:bg-muted">
          <span className="truncate">{s.newPosSale}</span>
        </button>
        {order.status !== 'cancelled' ? (
          <button type="button" disabled={transitionMutation.isPending} onClick={() => transitionMutation.mutate('cancel')} className="inline-flex h-8 items-center justify-center gap-1 rounded-md border border-destructive/40 bg-background px-2 text-xs font-medium text-destructive hover:bg-destructive/10">
            <RotateCcw className="size-3.5" /><span className="truncate">Devolución / Reembolso</span>
          </button>
        ) : <div />}
      </div>

      <ThermalReceiptModal
        open={receiptOpen} onClose={() => setReceiptOpen(false)} locale={locale}
        receipt={{
          storeName: 'SuperHyperArchiCRM · Sucursal', orderNumber: order.orderNumber, cashierName: order.partyName ?? partyFallback, currencyCode: order.currency,
          lines: orderLines.length > 0 ? orderLines.map((l) => ({ title: l.name, qty: l.qty, lineTotalMinor: l.lineTotalMinor })) : [{ title: order.orderNumber, qty: 1, lineTotalMinor: order.grandTotalMinor }],
          grandTotalMinor: order.grandTotalMinor, kickCashDrawer: false,
        }}
      />
    </aside>
  );
}
