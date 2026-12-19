import { useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { DataTable, KpiCard, StatusBadge } from '@shac/ui';
import { formatMinorUnits, INPUT_CLS, parseMajorToMinor, readApiError, type Phase2ViewProps } from './phase2-format';

export interface ArInvoiceItem {
  id: string;
  invoice_no: string;
  party_id: string | null;
  customerName: string | null;
  source: 'customer_invoice' | 'order';
  currency: string;
  total_minor: number;
  paid_minor: number;
  balance_due_minor: number;
  age_days: number;
  aging_bucket: '0-30' | '31-60' | '61-90' | '90+';
  status: string;
}

export interface AgingSummary {
  totalOpenMinor: number;
  bucket0_30: number;
  bucket31_60: number;
  bucket61_90: number;
  bucket90Plus: number;
}

export function FinanceArPanel({
  rpc,
  arInvoices,
  agingSummary,
  parties,
  onFeedback,
  onError,
}: {
  rpc: Phase2ViewProps['rpc'];
  arInvoices: ArInvoiceItem[];
  agingSummary?: AgingSummary;
  parties: Array<{ id: string; displayName: string; rolesMask?: string[] }>;
  onFeedback: (msg: string) => void;
  onError: (msg: string) => void;
}) {
  const qc = useQueryClient();
  const [invoiceNo, setInvoiceNo] = useState(`FAC-${Date.now().toString().slice(-4)}`);
  const [partyId, setPartyId] = useState('');
  const [totalMajor, setTotalMajor] = useState('250.00');
  const [dueDateStr, setDueDateStr] = useState('');

  const createArMutation = useMutation({
    mutationFn: async () => {
      const res = await rpc.api.finance['ar-invoices'].$post({
        json: {
          invoiceNo: invoiceNo.trim(),
          partyId: partyId || parties[0]?.id || undefined,
          totalMinor: parseMajorToMinor(totalMajor),
          dueAt: dueDateStr ? Math.floor(new Date(dueDateStr).getTime() / 1000) : undefined,
        },
      });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: (d) => {
      setInvoiceNo(`FAC-${Date.now().toString().slice(-4)}`);
      void qc.invalidateQueries({ queryKey: ['finance', 'overview'] });
      onFeedback(`Factura CxC creada (${d.status}).`);
    },
    onError: (err: Error) => onError(err.message),
  });

  const collectMutation = useMutation({
    mutationFn: async ({ id, amountMinor }: { id: string; amountMinor: number }) => {
      const res = await rpc.api.finance['ar-invoices'][':id'].collect.$post(
        { param: { id } },
        { init: { body: JSON.stringify({ amountMinor }), headers: { 'content-type': 'application/json' } } },
      );
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: (d) => {
      void qc.invalidateQueries({ queryKey: ['finance', 'overview'] });
      onFeedback(`Cobro registrado (${d.status}).`);
    },
    onError: (err: Error) => onError(err.message),
  });

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!invoiceNo.trim() || createArMutation.isPending) return;
    createArMutation.mutate();
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <KpiCard title="Por Cobrar Total" value={formatMinorUnits(agingSummary?.totalOpenMinor ?? 0, 'USD')} />
        <KpiCard title="0–30 Días" value={formatMinorUnits(agingSummary?.bucket0_30 ?? 0, 'USD')} />
        <KpiCard title="31–60 Días" value={formatMinorUnits(agingSummary?.bucket31_60 ?? 0, 'USD')} />
        <KpiCard title="61–90+ Días" value={formatMinorUnits((agingSummary?.bucket61_90 ?? 0) + (agingSummary?.bucket90Plus ?? 0), 'USD')} />
      </div>

      <form onSubmit={handleSubmit} className="grid grid-cols-1 items-end gap-2.5 rounded-xl border border-border bg-card p-4 sm:grid-cols-5">
        <label className="space-y-1 text-xs">
          <span className="font-medium text-muted-foreground">N° Factura CxC</span>
          <input value={invoiceNo} onChange={(e) => setInvoiceNo(e.target.value)} className={`${INPUT_CLS} w-full font-mono`} required />
        </label>
        <label className="space-y-1 text-xs">
          <span className="font-medium text-muted-foreground">Cliente / Deudor</span>
          <select value={partyId || parties[0]?.id || ''} onChange={(e) => setPartyId(e.target.value)} className={`${INPUT_CLS} w-full`}>
            <option value="">General</option>
            {parties.map((p) => <option key={p.id} value={p.id}>{p.displayName}</option>)}
          </select>
        </label>
        <label className="space-y-1 text-xs">
          <span className="font-medium text-muted-foreground">Monto Total (USD)</span>
          <input value={totalMajor} onChange={(e) => setTotalMajor(e.target.value)} className={`${INPUT_CLS} w-full font-mono tabular-nums`} required />
        </label>
        <label className="space-y-1 text-xs">
          <span className="font-medium text-muted-foreground">Vencimiento</span>
          <input type="date" value={dueDateStr} onChange={(e) => setDueDateStr(e.target.value)} className={`${INPUT_CLS} w-full font-mono text-[11px]`} />
        </label>
        <button type="submit" disabled={createArMutation.isPending} className="inline-flex h-9 items-center justify-center rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground">
          {createArMutation.isPending ? 'Guardando...' : 'Emitir CxC'}
        </button>
      </form>

      <DataTable
        columns={[
          { id: 'no', header: 'Documento', cell: (r) => <span className="font-mono text-xs font-semibold">{r.invoice_no}</span> },
          { id: 'cust', header: 'Cliente', cell: (r) => <span className="text-xs font-medium">{r.customerName ?? 'General'}</span> },
          { id: 'age', header: 'Antigüedad', cell: (r) => <StatusBadge label={`${r.aging_bucket} (${r.age_days}d)`} tone={r.aging_bucket === '0-30' ? 'info' : 'warning'} /> },
          { id: 'due', header: 'Saldo Pendiente', align: 'right', cell: (r) => <span className="font-mono font-semibold tabular-nums">{formatMinorUnits(r.balance_due_minor, r.currency)}</span> },
          { id: 'st', header: 'Estado', cell: (r) => <StatusBadge label={({ OPEN: 'Abierto', PAID: 'Pagado', PARTIAL: 'Parcial', OVERDUE: 'Vencido' })[r.status] ?? r.status} tone={r.status === 'PAID' ? 'success' : 'warning'} /> },
        ]}
        data={arInvoices}
        getRowId={(r) => r.id}
        emptyTitle="Sin cuentas por cobrar pendientes"
        rowActions={(r) =>
          r.balance_due_minor > 0
            ? [
                { id: 'collect-full', label: 'Cobrar Total', onSelect: () => collectMutation.mutate({ id: r.id, amountMinor: r.balance_due_minor }) },
                { id: 'collect-half', label: 'Abonar 50%', onSelect: () => collectMutation.mutate({ id: r.id, amountMinor: Math.max(100, Math.round(r.balance_due_minor / 2)) }) },
              ]
            : []
        }
      />
    </div>
  );
}
