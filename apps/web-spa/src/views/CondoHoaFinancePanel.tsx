import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, PiggyBank } from 'lucide-react';
import { DataTable, KpiCard, StatusBadge } from '@shac/ui';
import type { ArInvoiceItem } from './FinanceArPanel';
import { formatMinorUnits, INPUT_CLS, parseMajorToMinor, readApiError, type Phase2ViewProps } from './phase2-format';

interface CondoHoaProps {
  rpc: Phase2ViewProps['rpc'];
  arInvoices: ArInvoiceItem[];
  onFeedback: (msg: string) => void;
  onError: (msg: string) => void;
}

/** HOA Aliquot Billing, Delinquency Tracker & Reserve Fund inside FinanceView. */
export function CondoHoaFinancePanel({ rpc, arInvoices, onFeedback, onError }: CondoHoaProps) {
  const qc = useQueryClient();
  const [unitId, setUnitId] = useState('');
  const [monthlyBudgetMajor, setMonthlyBudgetMajor] = useState('5000.00');
  const [reserveDepositMajor, setReserveDepositMajor] = useState('500.00');
  const [reserveBalanceMinor, setReserveBalanceMinor] = useState(250_000);

  const condoQuery = useQuery({
    queryKey: ['condo', 'overview', 'finance-hoa'],
    queryFn: async () => {
      const res = await rpc.api.condo.overview.$get();
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
  });

  const data = condoQuery.data as {
    units?: Array<{ id: string; unit_number: string; floor_label?: string | null; current_status: string; monthly_rent_minor: number; meta?: { aliquotPct?: number } }>;
    leases?: Array<{ id: string; lease_number: string; unit_id: string; monthly_rent_minor: number; status: string }>;
  } | undefined;

  const units = data?.units ?? [];
  const selectedUnit = units.find((u) => u.id === unitId) ?? units[0];
  const aliquotPct = selectedUnit?.meta?.aliquotPct ?? (units.length > 0 ? Number((100 / units.length).toFixed(2)) : 10);
  const budgetMinor = parseMajorToMinor(monthlyBudgetMajor);
  const computedFeeMinor = Math.max(100, Math.round((budgetMinor * aliquotPct) / 100));

  const issueHoaMutation = useMutation({
    mutationFn: async () => {
      if (!selectedUnit) throw new Error('Crea primero una unidad en /leases.');
      const res = await rpc.api.finance['ar-invoices'].$post({
        json: {
          invoiceNo: `HOA-${selectedUnit.unit_number}-${Date.now().toString().slice(-4)}`,
          totalMinor: computedFeeMinor,
        },
      });
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['finance', 'overview'] });
      onFeedback(`Cuota HOA emitida por alícuota (${aliquotPct}%) para unidad ${selectedUnit?.unit_number ?? ''}.`);
    },
    onError: (err: Error) => onError(err.message),
  });

  const delinquentInvoices = arInvoices.filter((inv) => inv.balance_due_minor > 0);
  const hoaDelinquencyMinor = delinquentInvoices.reduce((acc, inv) => acc + inv.balance_due_minor, 0);

  function handleReserveDeposit(e: FormEvent) {
    e.preventDefault();
    const addMinor = parseMajorToMinor(reserveDepositMajor);
    if (addMinor <= 0) return;
    setReserveBalanceMinor((prev) => prev + addMinor);
    onFeedback(`Aporte de ${formatMinorUnits(addMinor, 'USD')} acreditado al Fondo de Reserva.`);
  }

  return (
    <div className="space-y-4" data-slot="condo-hoa-finance-panel">
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <KpiCard title="Unidades Activas" value={units.length} />
        <KpiCard title="Morosidad HOA" value={formatMinorUnits(hoaDelinquencyMinor, 'USD')} />
        <KpiCard title="Recibos Vencidos" value={delinquentInvoices.length} />
        <KpiCard title="Fondo de Reserva" value={formatMinorUnits(reserveBalanceMinor, 'USD')} />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <form onSubmit={(e) => { e.preventDefault(); issueHoaMutation.mutate(); }} className="grid grid-cols-1 gap-3 rounded-xl border border-border bg-card p-4 shadow-xs sm:grid-cols-3">
          <div className="flex items-center gap-1.5 text-xs font-semibold sm:col-span-3">
            <Building2 className="size-4 text-primary" />
            <span>Emisión de Cuota HOA por Alícuota</span>
          </div>
          <label className="space-y-1 text-xs">
            <span className="font-medium text-muted-foreground">Unidad</span>
            <select value={selectedUnit?.id ?? ''} onChange={(e) => setUnitId(e.target.value)} className={`${INPUT_CLS} w-full`}>
              {units.length === 0 ? <option value="">Sin unidades</option> : units.map((u) => <option key={u.id} value={u.id}>{u.unit_number} ({u.meta?.aliquotPct ?? aliquotPct}%)</option>)}
            </select>
          </label>
          <label className="space-y-1 text-xs">
            <span className="font-medium text-muted-foreground">Presupuesto Mensual ($)</span>
            <input value={monthlyBudgetMajor} onChange={(e) => setMonthlyBudgetMajor(e.target.value)} className={`${INPUT_CLS} w-full font-mono tabular-nums`} />
          </label>
          <div className="flex flex-col justify-end gap-1">
            <span className="font-mono text-[11px] text-muted-foreground">Alícuota {aliquotPct}% = {formatMinorUnits(computedFeeMinor, 'USD')}</span>
            <button type="submit" disabled={issueHoaMutation.isPending || units.length === 0} className="h-9 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground disabled:opacity-50">
              {issueHoaMutation.isPending ? 'Emitiendo...' : 'Emitir Cuota HOA'}
            </button>
          </div>
        </form>

        <form onSubmit={handleReserveDeposit} className="grid grid-cols-1 gap-3 rounded-xl border border-border bg-card p-4 shadow-xs sm:grid-cols-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold sm:col-span-2">
            <PiggyBank className="size-4 text-primary" />
            <span>Fondo de Reserva Condominal</span>
          </div>
          <label className="space-y-1 text-xs">
            <span className="font-medium text-muted-foreground">Aporte Extraordinario (USD)</span>
            <input value={reserveDepositMajor} onChange={(e) => setReserveDepositMajor(e.target.value)} className={`${INPUT_CLS} w-full font-mono tabular-nums`} />
          </label>
          <div className="flex items-end">
            <button type="submit" className="h-9 w-full rounded-md border border-border bg-background px-3 text-xs font-medium hover:bg-muted">Registrar Aporte a Reserva</button>
          </div>
        </form>
      </div>

      <DataTable
        columns={[
          { id: 'unit', header: 'Unidad', cell: (r) => <span className="font-mono text-xs font-semibold">{r.unit_number}</span> },
          { id: 'fl', header: 'Piso', cell: (r) => r.floor_label ?? '—' },
          { id: 'alq', header: 'Alícuota', align: 'right', cell: (r) => <span className="font-mono text-xs tabular-nums">{r.meta?.aliquotPct ?? aliquotPct}%</span> },
          { id: 'quota', header: 'Cuota Estimada', align: 'right', cell: (r) => <span className="font-mono tabular-nums">{formatMinorUnits(Math.round((budgetMinor * (r.meta?.aliquotPct ?? aliquotPct)) / 100), 'USD')}</span> },
          { id: 'st', header: 'Estado', cell: (r) => <StatusBadge label={r.current_status} tone={r.current_status === 'DELINQUENT' ? 'error' : 'success'} /> },
        ]}
        data={units}
        getRowId={(r) => r.id}
        emptyTitle="Sin unidades registradas para facturación HOA"
      />
    </div>
  );
}
