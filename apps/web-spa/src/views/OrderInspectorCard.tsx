import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, ReceiptText, Warehouse } from 'lucide-react';
import { StatusBadge } from '@shac/ui';
import { classifyOrderChannel, resolveFulfillmentStep } from '../lib/b2bMeshHelpers';
import { getB2bMeshStrings } from '../lib/b2bMeshLocale';
import type { UiLocale } from '../lib/posLocale';
import { formatMinorUnits, readApiError, type Phase2ViewProps } from './phase2-format';

export interface SalesOrderRowItem {
  id: string;
  orderNumber: string;
  orderKind: string;
  channelId: string | null;
  registerId: string | null;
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

export function OrderInspectorCard({
  rpc,
  locale,
  order,
  partyFallback,
  statusLabel,
  statusTone,
  onNavigate,
  onUpdated,
  onError,
}: {
  rpc: Phase2ViewProps['rpc'];
  locale: UiLocale;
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

  const fulfillMutation = useMutation({
    mutationFn: async () => {
      const res = await rpc.api.pos.orders[':id'].transition.$post(
        { param: { id: order.id } },
        { init: { body: JSON.stringify({ action: 'mark_fulfilled' }), headers: { 'content-type': 'application/json' } } },
      );
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: (data) => {
      void queryClient.invalidateQueries({ queryKey: ['pos', 'orders'] });
      onUpdated(`${data.orderNumber} → Despachada`);
    },
    onError: (err: Error) => onError(err.message),
  });

  const bucket = classifyOrderChannel(order.orderKind, order.channelId);
  const channelLabel = bucket === 'b2b_mesh' ? 'B2B Mesh' : bucket === 'wholesale_b2b' ? 'Wholesale B2B' : 'POS Sucursal';
  const step = resolveFulfillmentStep(order.status, order.fulfillmentStatus);
  const stepBadge = (idx: 1 | 2 | 3, label: string) => {
    const done = step >= idx;
    return (
      <span
        className={`rounded-md border px-2 py-1 text-center text-[11px] font-medium ${
          done
            ? 'border-status-success-border bg-status-success-bg text-status-success-text'
            : 'border-status-warning-border bg-status-warning-bg text-status-warning-text'
        }`}
      >
        {label}
      </span>
    );
  };

  return (
    <aside
      data-slot="order-inspector-card"
      className="min-w-0 space-y-3 rounded-xl border border-border bg-card p-4 shadow-xs"
    >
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
        <div>
          <p className="text-[11px] text-muted-foreground">{s.netSubtotal}</p>
          <p className="font-mono font-semibold tabular-nums">{formatMinorUnits(order.netSubtotalMinor, order.currency)}</p>
        </div>
        <div>
          <p className="text-[11px] text-muted-foreground">{s.taxes}</p>
          <p className="font-mono font-semibold tabular-nums">{formatMinorUnits(order.taxTotalMinor, order.currency)}</p>
        </div>
        <div>
          <p className="text-[11px] text-muted-foreground">{s.grossTotal}</p>
          <p className="font-mono font-bold tabular-nums">{formatMinorUnits(order.grandTotalMinor, order.currency)}</p>
        </div>
        <div>
          <p className="text-[11px] text-muted-foreground">{s.paid}</p>
          <p className="font-mono font-semibold text-status-success-text tabular-nums">{formatMinorUnits(order.paidTotalMinor, order.currency)}</p>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-1.5">
        {stepBadge(1, s.step1)}
        {stepBadge(2, s.step2)}
        {stepBadge(3, s.step3)}
      </div>

      <button
        type="button"
        onClick={() => onNavigate('/wms')}
        className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-md bg-primary px-3 text-xs font-semibold text-primary-foreground shadow-xs hover:bg-primary-hover"
      >
        <Warehouse className="size-3.5" />
        <span>{s.openWms}</span>
      </button>

      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          disabled={fulfillMutation.isPending || step === 3}
          onClick={() => fulfillMutation.mutate()}
          className="inline-flex h-8 items-center justify-center gap-1 rounded-md bg-checkout px-2 text-xs font-semibold text-white hover:opacity-95 disabled:opacity-45"
        >
          <CheckCircle2 className="size-3.5" />
          <span className="truncate">{s.markFulfilled}</span>
        </button>
        <button
          type="button"
          onClick={() => onNavigate('/pos')}
          className="inline-flex h-8 items-center justify-center gap-1 rounded-md border border-border bg-background px-2 text-xs font-medium hover:bg-muted"
        >
          <ReceiptText className="size-3.5 text-muted-foreground" />
          <span className="truncate">{s.newPosSale}</span>
        </button>
      </div>
    </aside>
  );
}
