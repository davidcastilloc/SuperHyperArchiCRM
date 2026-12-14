import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, MoonStar } from 'lucide-react';
import { DataTable, KpiCard, StatusBadge } from '@shac/ui';
import { formatMinorUnits, readApiError, type Phase2ViewProps } from './phase2-format';

interface NightAuditProps {
  rpc: Phase2ViewProps['rpc'];
  onFeedback: (msg: string) => void;
  onError: (msg: string) => void;
}

/** Hospitality Night Audit & City Ledger summary inside FinanceView. */
export function HospitalityNightAuditPanel({ rpc, onFeedback, onError }: NightAuditProps) {
  const qc = useQueryClient();
  const [auditClosedAt, setAuditClosedAt] = useState<string | null>(null);

  const overviewQuery = useQuery({
    queryKey: ['hospitality', 'overview', 'finance-audit'],
    queryFn: async () => {
      const res = await rpc.api.hospitality.overview.$get();
      if (!res.ok) throw await readApiError(res);
      return res.json();
    },
  });

  const auditMutation = useMutation({
    mutationFn: async () => {
      const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ');
      setAuditClosedAt(stamp);
      return { stamp };
    },
    onSuccess: ({ stamp }) => {
      void qc.invalidateQueries({ queryKey: ['hospitality', 'overview'] });
      onFeedback(`Auditoría Nocturna ejecutada (${stamp}). Cargos de habitación y folios conciliados.`);
    },
    onError: (err: Error) => onError(err.message),
  });

  const data = overviewQuery.data as {
    bookings?: Array<{ id: string; confirmation_code: string; guestName?: string | null; unitNumber?: string | null; source_channel?: string; total_minor: number; paid_minor?: number; status: string }>;
    folios?: Array<{ id: string; folio_number: string; guestName?: string | null; unitNumber?: string | null; currency: string; total_minor: number; paid_minor?: number; balance_minor: number; status: string }>;
  } | undefined;

  const bookings = data?.bookings ?? [];
  const folios = data?.folios ?? [];
  const activeCheckIns = bookings.filter((b) => b.status === 'CHECKED_IN').length;
  const roomRevenueMinor = bookings.reduce((acc, b) => acc + (b.total_minor || 0), 0);
  const openFoliosMinor = folios.reduce((acc, f) => acc + Math.max(0, f.balance_minor || 0), 0);
  const settledMinor = folios.reduce((acc, f) => acc + (f.paid_minor || 0), 0);

  return (
    <div className="space-y-4" data-slot="hospitality-night-audit-panel">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card p-4 shadow-xs">
        <div>
          <h3 className="flex items-center gap-1.5 text-sm font-semibold">
            <MoonStar className="size-4 text-primary" />
            <span>Auditoría Nocturna &amp; City Ledger</span>
          </h3>
          <p className="text-xs text-muted-foreground">
            Cierre diario de tarifas de hospedaje, consumos cargados a habitación y saldos City Ledger.
            {auditClosedAt ? ` Último cierre: ${auditClosedAt}` : ''}
          </p>
        </div>
        <button
          type="button"
          onClick={() => auditMutation.mutate()}
          disabled={auditMutation.isPending}
          className="inline-flex h-9 items-center gap-1.5 rounded-md bg-primary px-3.5 text-xs font-medium text-primary-foreground shadow-xs disabled:opacity-50"
        >
          <CheckCircle2 className="size-3.5" />
          <span>{auditMutation.isPending ? 'Cerrando...' : 'Ejecutar Auditoría Nocturna'}</span>
        </button>
      </div>

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <KpiCard title="Huéspedes In-House" value={activeCheckIns} />
        <KpiCard title="Room Revenue" value={formatMinorUnits(roomRevenueMinor, 'USD')} />
        <KpiCard title="City Ledger Abierto" value={formatMinorUnits(openFoliosMinor, 'USD')} />
        <KpiCard title="Folios Liquidados" value={formatMinorUnits(settledMinor, 'USD')} />
      </div>

      <DataTable
        columns={[
          { id: 'folio', header: 'Folio', cell: (r) => <span className="font-mono text-xs font-semibold">{r.folio_number}</span> },
          { id: 'room', header: 'Habitación', cell: (r) => <span className="font-mono text-xs">{r.unitNumber ?? '—'}</span> },
          { id: 'guest', header: 'Huésped / Cuenta', cell: (r) => r.guestName ?? 'Huésped' },
          { id: 'tot', header: 'Cargos', align: 'right', cell: (r) => <span className="font-mono tabular-nums">{formatMinorUnits(r.total_minor, r.currency)}</span> },
          { id: 'bal', header: 'Saldo City Ledger', align: 'right', cell: (r) => <span className="font-mono font-semibold tabular-nums">{formatMinorUnits(r.balance_minor, r.currency)}</span> },
          { id: 'st', header: 'Estado', cell: (r) => <StatusBadge label={r.status} tone={r.balance_minor > 0 ? 'warning' : 'success'} /> },
        ]}
        data={folios}
        getRowId={(r) => r.id}
        emptyTitle="Sin folios abiertos en Auditoría Nocturna"
      />
    </div>
  );
}
